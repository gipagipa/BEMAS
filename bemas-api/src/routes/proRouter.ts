import express, { NextFunction, Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config/env';
import { BemasDataStore } from '../db/store';
import {
  AuthenticatedRequest,
  AuthMiddleware,
  authenticateJWT as defaultAuthenticateJWT,
  requireRole
} from '../middlewares/auth';
import { MailSender } from '../services/mailService';
import { PantryQuantityLevel, PaymentTransaction, ProReminderItem, UserProState } from '../types';
import {
  PACKAGE_PRICING,
  activateSevenDayTrial,
  buildReminders,
  consumeIngredientsFromPantry,
  createInitialProState,
  estimateShelfLifeDays,
  generateSevenDayMealPlans,
  getTodayIsoDate,
  parseReceiptTextOrMarketPhoto,
  recomputeShoppingList,
  reconcileProStateOnLoad,
  replanPendingDaysForPantry,
  replanUpcomingDays,
  summarizeUserProOverview,
  swapMealPlanRecipe,
  upsertIngredientsIntoPantry
} from '../services/proKitchenService';
import { sanitizeText } from '../utils/security';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseOptionalNonNegativeIdr(value: unknown, fallback = 18000): number {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return fallback;
  }
  const rawCost = Number(value);
  return Number.isFinite(rawCost) && rawCost >= 0 ? Math.round(rawCost) : fallback;
}

export function createProRouter(
  store: BemasDataStore,
  mailSender: MailSender,
  authenticateJWT: AuthMiddleware = defaultAuthenticateJWT
): Router {
  const router = express.Router();

  const reminderTestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === 'test',
    message: {
      success: false,
      error: 'Terlalu banyak percobaan pengiriman pengingat. Silakan tunggu beberapa menit.'
    }
  });

  const loadOrCreateUserState = async (userId: string): Promise<UserProState> => {
    const existing = await store.getProState(userId);
    let baseState: UserProState;
    if (existing) {
      baseState = existing;
    } else {
      baseState = createInitialProState(userId);
      if (userId === 'usr-pro-1' || userId === 'usr-pro-2') {
        const isSemester = userId === 'usr-pro-2';
        baseState = {
          ...baseState,
          planTier: 'pro',
          subscriptionStatus: 'active',
          activePackage: isSemester ? 'semester_59k' : 'monthly_15k',
          subscriptionEndsAt: Date.now() + (isSemester ? 180 : 30) * DAY_MS,
          preferences: {
            ...baseState.preferences,
            onboardingCompleted: true
          }
        };
      }
    }
    const reconciled = reconcileProStateOnLoad(baseState);
    if (!existing || JSON.stringify(reconciled) !== JSON.stringify(existing)) {
      await store.saveProState(reconciled);
    }
    return reconciled;
  };

  // --- GET /api/v1/pro/state ---
  router.get('/pro/state', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const [state, places, transactions] = await Promise.all([
        loadOrCreateUserState(userId),
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(state, places, transactions));
    } catch (err) {
      next(err);
    }
  });

  // --- F1: Onboarding Pro (±1 Menit) ---
  router.post('/pro/onboarding', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);

      const weeklyBudgetIdr = Number(req.body?.weeklyBudgetIdr);
      const dineOutBudgetIdr = Number(req.body?.dineOutBudgetIdr);
      const defaultServings = Number(req.body?.defaultServings);
      const maxCookMinutes = Number(req.body?.maxCookMinutes);

      if (!Number.isFinite(weeklyBudgetIdr) || weeklyBudgetIdr < 20000 || weeklyBudgetIdr > 10000000) {
        res.status(400).json({ success: false, error: 'Budget makan mingguan harus antara Rp 20.000 - Rp 10.000.000.' });
        return;
      }

      const safeDineOut =
        Number.isFinite(dineOutBudgetIdr) && dineOutBudgetIdr >= 0
          ? Math.min(weeklyBudgetIdr, Math.round(dineOutBudgetIdr))
          : Math.round(weeklyBudgetIdr * 0.35);

      const restrictions = Array.isArray(req.body?.dietaryRestrictions)
        ? req.body.dietaryRestrictions.map((v: unknown) => sanitizeText(String(v))).filter(Boolean).slice(0, 10)
        : [];
      const tools = Array.isArray(req.body?.cookingTools)
        ? req.body.cookingTools.map((v: unknown) => sanitizeText(String(v))).filter(Boolean).slice(0, 10)
        : ['Satu Kompor', 'Wajan / Teflon'];

      const initialIngredients: string[] = Array.isArray(req.body?.initialIngredients)
        ? req.body.initialIngredients.map((v: unknown) => sanitizeText(String(v))).filter(Boolean).slice(0, 25)
        : typeof req.body?.initialIngredientsText === 'string'
        ? req.body.initialIngredientsText.split(/[,;\n]/).map((s: string) => sanitizeText(s)).filter(Boolean).slice(0, 25)
        : [];

      const nowMs = Date.now();
      const today = getTodayIsoDate(nowMs);
      let updatedPantry = state.pantry;
      if (initialIngredients.length > 0) {
        updatedPantry = upsertIngredientsIntoPantry(
          updatedPantry,
          initialIngredients.map(name => ({ name, quantityLevel: 'full' as const, source: 'photo' as const })),
          nowMs
        );
      }

      const nextState: UserProState = {
        ...state,
        preferences: {
          ...state.preferences,
          onboardingCompleted: true,
          weeklyBudgetIdr: Math.round(weeklyBudgetIdr),
          dineOutBudgetIdr: safeDineOut,
          defaultServings: Number.isFinite(defaultServings) && defaultServings >= 1 && defaultServings <= 20
            ? Math.round(defaultServings)
            : 1,
          dietaryRestrictions: restrictions,
          cookingTools: tools.length > 0 ? tools : ['Satu Kompor'],
          maxCookMinutes: Number.isFinite(maxCookMinutes) && maxCookMinutes >= 5 && maxCookMinutes <= 180
            ? Math.round(maxCookMinutes)
            : 25,
          lastActiveDate: today
        },
        pantry: updatedPantry,
        updatedAt: new Date(nowMs).toISOString()
      };

      nextState.mealPlans = generateSevenDayMealPlans(nextState, today, 0, nowMs);
      nextState.shoppingList = recomputeShoppingList(nextState.mealPlans, nextState.pantry, []);
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F13: Trial 7 Hari Gratis ---
  router.post('/pro/trial/start', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'pro') {
        res.status(400).json({ success: false, error: 'Akun Anda sudah memiliki paket BEMAS Pro aktif.' });
        return;
      }
      if (state.trialUsed) {
        res.status(400).json({ success: false, error: 'Masa uji coba gratis 7 hari sudah pernah digunakan pada akun ini.' });
        return;
      }

      const nextState = activateSevenDayTrial(state);
      await store.saveProState(nextState);
      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions));
    } catch (err) {
      next(err);
    }
  });

  // --- F13: Checkout QRIS Sandbox (Bulanan Rp15.000 / Semester Rp59.000) ---
  router.post('/pro/subscriptions/checkout', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.authUser!;
      const rawPkg = req.body?.packageId;
      if (rawPkg !== 'monthly_15k' && rawPkg !== 'semester_59k') {
        res.status(400).json({ success: false, error: 'Pilih paket bulanan (Rp 15.000) atau semester (Rp 59.000).' });
        return;
      }
      const pkg = PACKAGE_PRICING[rawPkg as keyof typeof PACKAGE_PRICING];
      const txId = `tx-qris-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const tx: PaymentTransaction = {
        id: txId,
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        packageId: pkg.id,
        amountIdr: pkg.priceIdr,
        method: 'QRIS_SANDBOX',
        status: 'pending',
        qrisCode: `BEMAS-QRIS-SANDBOX|${pkg.id}|RP${pkg.priceIdr}|${txId}`,
        createdAt: new Date().toISOString(),
        paidAt: null
      };
      await store.createPaymentTransaction(tx);
      res.status(201).json({ success: true, transaction: tx });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pro/subscriptions/confirm-sandbox', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!config.enablePaymentSandbox) {
        res.status(403).json({
          success: false,
          error: 'Konfirmasi QRIS sandbox dinonaktifkan di lingkungan produksi.'
        });
        return;
      }

      const userId = req.authUser!.id;
      const transactionId = typeof req.body?.transactionId === 'string' ? req.body.transactionId.trim() : '';
      if (!transactionId) {
        res.status(400).json({ success: false, error: 'ID transaksi wajib disertakan.' });
        return;
      }

      const tx = await store.getPaymentTransactionById(transactionId);
      if (!tx || tx.userId !== userId) {
        res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
        return;
      }
      if (tx.status !== 'pending') {
        res.status(409).json({ success: false, error: 'Transaksi sudah diproses atau tidak lagi pending.' });
        return;
      }

      const nowMs = Date.now();
      const paidAt = new Date(nowMs).toISOString();
      const updatedTx = await store.updatePaymentTransactionStatus(tx.id, 'paid', paidAt);
      if (!updatedTx) {
        res.status(409).json({ success: false, error: 'Transaksi sudah diproses atau tidak lagi pending.' });
        return;
      }
      const state = await loadOrCreateUserState(userId);
      const pkg = PACKAGE_PRICING[tx.packageId];
      const baseExpiry = state.subscriptionEndsAt && state.subscriptionEndsAt > nowMs ? state.subscriptionEndsAt : nowMs;

      const nextState: UserProState = {
        ...state,
        planTier: 'pro',
        subscriptionStatus: 'active',
        activePackage: pkg.id,
        subscriptionEndsAt: baseExpiry + pkg.durationDays * DAY_MS,
        cancelledAt: null,
        updatedAt: paidAt
      };
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json({
        ...summarizeUserProOverview(nextState, places, transactions, nowMs),
        paidTransaction: updatedTx
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pro/subscriptions/cancel', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'free' && state.subscriptionStatus !== 'active' && state.subscriptionStatus !== 'trialing') {
        res.status(400).json({ success: false, error: 'Tidak ada langganan aktif yang perlu dibatalkan.' });
        return;
      }

      const nextState: UserProState = {
        ...state,
        planTier: 'free',
        subscriptionStatus: 'cancelled',
        cancelledAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions));
    } catch (err) {
      next(err);
    }
  });

  // --- F2, F4, F5: Aksi Rencana Makan Harian (Masak / Makan di luar / Lewat) & Replan ---
  router.post('/pro/meal-plans/:dayId/action', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const action = req.body?.action;
      if (action !== 'cooked' && action !== 'dined_out' && action !== 'skipped') {
        res.status(400).json({ success: false, error: 'Aksi harian tidak valid.' });
        return;
      }

      const state = await loadOrCreateUserState(userId);
      const idx = state.mealPlans.findIndex(p => p.id === req.params.dayId);
      if (idx === -1) {
        res.status(404).json({ success: false, error: 'Rencana harian tidak ditemukan.' });
        return;
      }
      const nowMs = Date.now();
      const today = getTodayIsoDate(nowMs);
      const targetPlan = state.mealPlans[idx];
      if (targetPlan.date > today && state.planTier === 'free') {
        res.status(403).json({
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Rencana makan 7 hari dan replan otomatis tersedia di BEMAS Pro atau Trial 7 Hari.'
        });
        return;
      }

      if (targetPlan.status === action && (action === 'cooked' || action === 'dined_out')) {
        const [places, transactions] = await Promise.all([
          store.listPlaces({ includeDeleted: false }),
          store.listPaymentTransactions(userId)
        ]);
        res.json({
          ...summarizeUserProOverview(state, places, transactions, nowMs),
          replanTriggered: false
        });
        return;
      }

      let nextPantry = state.pantry;
      const nextLogs = [...state.dineOutLogs];
      const nextPlans = [...state.mealPlans];

      if (action === 'cooked') {
        nextPlans[idx] = { ...targetPlan, status: 'cooked' };
        nextPantry = consumeIngredientsFromPantry(
          nextPantry,
          [...targetPlan.recipe.matchedIngredients, ...targetPlan.recipe.additionalIngredients],
          nowMs
        );
      } else {
        const dineCost =
          action === 'dined_out'
            ? parseOptionalNonNegativeIdr(req.body?.dineOutCostIdr, 18000)
            : undefined;
        nextPlans[idx] = {
          ...targetPlan,
          status: action,
          ...(dineCost !== undefined ? { dineOutCostIdr: dineCost } : {})
        };
        if (action === 'dined_out' && dineCost !== undefined) {
          nextLogs.unshift({
            id: `dine-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            placeId: typeof req.body?.placeId === 'string' ? req.body.placeId : 'manual-dine',
            placeName: sanitizeText(String(req.body?.placeName || 'Makan di Luar')) || 'Makan di Luar',
            menuName: 'Pilihan Menu Harian',
            estimatedCostIdr: dineCost,
            loggedAt: new Date(nowMs).toISOString()
          });
        }
      }

      let replanTriggered = false;
      const workingState: UserProState = {
        ...state,
        pantry: nextPantry,
        mealPlans: nextPlans,
        dineOutLogs: nextLogs,
        updatedAt: new Date(nowMs).toISOString()
      };

      // F5: Jika user memilih Makan di luar atau Lewat (dan tier Pro/Trial), replan hari berikutnya otomatis
      if ((action === 'dined_out' || action === 'skipped') && state.planTier !== 'free') {
        workingState.mealPlans = replanUpcomingDays(workingState, targetPlan.date, nowMs);
        replanTriggered = true;
      }

      workingState.shoppingList = recomputeShoppingList(workingState.mealPlans, workingState.pantry, workingState.shoppingList);
      await store.saveProState(workingState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json({
        ...summarizeUserProOverview(workingState, places, transactions, nowMs),
        replanTriggered
      });
    } catch (err) {
      next(err);
    }
  });

  // --- F2/F5: Ganti Menu 1 Hari ke Resep Lain ---
  router.post('/pro/meal-plans/:dayId/swap', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      const idx = state.mealPlans.findIndex(p => p.id === req.params.dayId);
      if (idx === -1) {
        res.status(404).json({ success: false, error: 'Rencana harian tidak ditemukan.' });
        return;
      }
      const nowMs = Date.now();
      const today = getTodayIsoDate(nowMs);
      const targetPlan = state.mealPlans[idx];
      if (targetPlan.date > today && state.planTier === 'free') {
        res.status(403).json({
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Ganti menu untuk hari ke-2 s.d. ke-7 tersedia pada BEMAS Pro / Trial.'
        });
        return;
      }
      const nextState: UserProState = {
        ...state,
        mealPlans: swapMealPlanRecipe(state, req.params.dayId, nowMs),
        updatedAt: new Date(nowMs).toISOString()
      };
      nextState.shoppingList = recomputeShoppingList(nextState.mealPlans, nextState.pantry, nextState.shoppingList);
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F4: Koreksi / Tambah Stok Bahan Kulkas ---
  router.post('/pro/pantry/adjust', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      const nowMs = Date.now();
      const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId : '';
      const addName = typeof req.body?.addName === 'string' ? sanitizeText(req.body.addName) : '';
      const rawLevel = req.body?.quantityLevel as PantryQuantityLevel | undefined;
      const validLevel: PantryQuantityLevel =
        rawLevel === 'full' || rawLevel === 'half' || rawLevel === 'low' || rawLevel === 'empty'
          ? rawLevel
          : 'full';

      let nextPantry = [...state.pantry];
      if (addName.length >= 2) {
        nextPantry = upsertIngredientsIntoPantry(
          nextPantry,
          [{ name: addName, quantityLevel: validLevel, source: 'manual' }],
          nowMs
        );
      } else if (itemId) {
        nextPantry = nextPantry
          .map(p =>
            p.id === itemId
              ? { ...p, quantityLevel: validLevel, updatedAt: new Date(nowMs).toISOString() }
              : p
          )
          .filter(p => p.quantityLevel !== 'empty');
      } else {
        res.status(400).json({ success: false, error: 'Sertakan nama bahan atau ID stok.' });
        return;
      }

      const nextState: UserProState = {
        ...state,
        pantry: nextPantry,
        updatedAt: new Date(nowMs).toISOString()
      };
      nextState.mealPlans = replanPendingDaysForPantry(nextState, nowMs);
      nextState.shoppingList = recomputeShoppingList(nextState.mealPlans, nextState.pantry, nextState.shoppingList);
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F10: Sinkron Stok Kulkas Mingguan (1 Foto Kulkas) ---
  router.post('/pro/pantry/weekly-sync', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'free') {
        res.status(403).json({
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Sinkronisasi foto kulkas mingguan tersedia pada paket BEMAS Pro / Trial.'
        });
        return;
      }

      const rawNames: string[] = Array.isArray(req.body?.detectedIngredients)
        ? req.body.detectedIngredients.map((v: unknown) => sanitizeText(String(v))).filter(Boolean)
        : [];
      const nowMs = Date.now();
      const nextPantry = upsertIngredientsIntoPantry(
        [],
        (rawNames.length > 0 ? rawNames : ['Telur Ayam', 'Tahu Putih', 'Bawang Putih']).map(name => ({
          name,
          quantityLevel: 'full' as const,
          source: 'photo' as const
        })),
        nowMs
      );

      const today = getTodayIsoDate(nowMs);
      const nextState: UserProState = {
        ...state,
        preferences: {
          ...state.preferences,
          lastWeeklySyncAt: new Date(nowMs).toISOString()
        },
        usage: {
          ...state.usage,
          monthlyPhotosUsed: Math.min(30, state.usage.monthlyPhotosUsed + 1)
        },
        pantry: nextPantry,
        updatedAt: new Date(nowMs).toISOString()
      };
      nextState.mealPlans = generateSevenDayMealPlans(nextState, today, 0, nowMs);
      nextState.shoppingList = recomputeShoppingList(nextState.mealPlans, nextState.pantry, []);
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F3: Daftar Belanja Otomatis (Centang / Kecualikan / Beli Semua -> Masuk Stok) ---
  router.post('/pro/shopping-list/toggle', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'free') {
        res.status(403).json({
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Daftar belanja otomatis yang sinkron dengan stok tersedia di BEMAS Pro / Trial.'
        });
        return;
      }

      const nowMs = Date.now();
      const mode = req.body?.mode;
      let nextPantry = [...state.pantry];
      let nextList = [...state.shoppingList];

      if (mode === 'buy_all') {
        const toBuy = nextList.filter(i => !i.isExcluded && !i.isChecked);
        nextPantry = upsertIngredientsIntoPantry(
          nextPantry,
          toBuy.map(i => ({ name: i.name, quantityLevel: 'full' as const, source: 'shopping' as const })),
          nowMs
        );
        nextList = nextList.map(i => (!i.isExcluded ? { ...i, isChecked: true } : i));
      } else {
        const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId : '';
        const target = nextList.find(i => i.id === itemId);
        if (!target) {
          res.status(404).json({ success: false, error: 'Item belanja tidak ditemukan.' });
          return;
        }
        if (mode === 'exclude') {
          nextList = nextList.map(i =>
            i.id === itemId ? { ...i, isExcluded: !i.isExcluded } : i
          );
        } else {
          const nextChecked = !target.isChecked;
          nextList = nextList.map(i =>
            i.id === itemId ? { ...i, isChecked: nextChecked } : i
          );
          if (nextChecked) {
            nextPantry = upsertIngredientsIntoPantry(
              nextPantry,
              [{ name: target.name, quantityLevel: 'full' as const, source: 'shopping' as const }],
              nowMs
            );
          }
        }
      }

      const nextState: UserProState = {
        ...state,
        pantry: nextPantry,
        shoppingList: nextList,
        updatedAt: new Date(nowMs).toISOString()
      };
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F7: Jatah Makan di Luar Terhubung Peta ("Jadi Makan di Sini") ---
  router.post('/pro/dine-out/log', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'free') {
        res.status(403).json({
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Pelacakan jatah makan di luar terhubung peta tersedia di BEMAS Pro / Trial.'
        });
        return;
      }

      const placeId = sanitizeText(String(req.body?.placeId || 'custom-place'));
      const placeName = sanitizeText(String(req.body?.placeName || 'Warung Kuliner Pilihan'));
      const menuName = sanitizeText(String(req.body?.menuName || 'Menu Pilihan'));
      const estimatedCostIdr = parseOptionalNonNegativeIdr(req.body?.estimatedCostIdr, 18000);

      const nowMs = Date.now();
      const today = getTodayIsoDate(nowMs);
      const nextLogs = [
        {
          id: `dine-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          placeId,
          placeName,
          menuName,
          estimatedCostIdr,
          loggedAt: new Date(nowMs).toISOString()
        },
        ...state.dineOutLogs
      ];

      let nextPlans = state.mealPlans.map(p =>
        p.date === today && (p.status === 'pending' || p.status === 'unconfirmed')
          ? {
              ...p,
              status: 'dined_out' as const,
              dineOutPlaceId: placeId,
              dineOutPlaceName: placeName,
              dineOutCostIdr: estimatedCostIdr
            }
          : p
      );

      const nextState: UserProState = {
        ...state,
        mealPlans: nextPlans,
        dineOutLogs: nextLogs,
        updatedAt: new Date(nowMs).toISOString()
      };
      nextPlans = replanUpcomingDays(nextState, today, nowMs);
      nextState.mealPlans = nextPlans;
      nextState.shoppingList = recomputeShoppingList(nextPlans, nextState.pantry, nextState.shoppingList);
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F9: Foto Struk / Belanjaan Pasar -> Draft Layar Edit Wajib -> Konfirmasi Masuk Stok ---
  router.post('/pro/receipts/parse', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'free') {
        res.status(403).json({
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Fitur foto struk / belanjaan otomatis tersedia di paket BEMAS Pro (kuota 30 foto/bulan).'
        });
        return;
      }
      if (state.usage.monthlyPhotosUsed >= 30) {
        res.status(429).json({
          success: false,
          error: 'Kuota bulanan 30 foto struk/bahan telah habis. Coba lagi bulan depan atau edit stok manual.'
        });
        return;
      }

      const mode = req.body?.mode === 'traditional_market' ? 'traditional_market' : 'receipt';
      const draftItems = parseReceiptTextOrMarketPhoto({
        mode,
        rawText: typeof req.body?.rawText === 'string' ? req.body.rawText : '',
        totalSpentIdr: Number(req.body?.totalSpentIdr),
        marketItemsText: typeof req.body?.marketItemsText === 'string' ? req.body.marketItemsText : ''
      });

      const nextState: UserProState = {
        ...state,
        usage: {
          ...state.usage,
          monthlyPhotosUsed: state.usage.monthlyPhotosUsed + 1
        },
        updatedAt: new Date().toISOString()
      };
      await store.saveProState(nextState);

      res.json({
        success: true,
        requiresConfirmation: true,
        draftItems,
        monthlyPhotosUsed: nextState.usage.monthlyPhotosUsed
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pro/receipts/confirm', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      if (state.planTier === 'free') {
        res.status(403).json({ success: false, error: 'Khusus paket BEMAS Pro / Trial.' });
        return;
      }

      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (items.length === 0) {
        res.status(400).json({ success: false, error: 'Minimal 1 bahan belanjaan harus dikonfirmasi.' });
        return;
      }

      const nowMs = Date.now();
      const mapped = items
        .map((raw: Record<string, unknown>) => {
          const name = sanitizeText(String(raw?.name || ''));
          if (name.length < 2) return null;
          const level =
            raw?.quantityLevel === 'half' || raw?.quantityLevel === 'low' ? raw.quantityLevel : 'full';
          const shelfDays = Number(raw?.estimatedShelfLifeDays);
          return {
            name,
            quantityLevel: level as PantryQuantityLevel,
            shelfLifeDays:
              Number.isFinite(shelfDays) && shelfDays >= 1 ? Math.round(shelfDays) : estimateShelfLifeDays(name),
            source: 'receipt' as const
          };
        })
        .filter((x: { name: string } | null): x is { name: string; quantityLevel: PantryQuantityLevel; shelfLifeDays: number; source: 'receipt' } => x !== null);

      if (mapped.length === 0) {
        res.status(400).json({ success: false, error: 'Nama bahan tidak valid.' });
        return;
      }

      const nextPantry = upsertIngredientsIntoPantry(state.pantry, mapped, nowMs);
      const nextState: UserProState = {
        ...state,
        pantry: nextPantry,
        updatedAt: new Date(nowMs).toISOString()
      };
      nextState.mealPlans = replanPendingDaysForPantry(nextState, nowMs);
      nextState.shoppingList = recomputeShoppingList(nextState.mealPlans, nextState.pantry, nextState.shoppingList);
      await store.saveProState(nextState);

      const [places, transactions] = await Promise.all([
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      res.json(summarizeUserProOverview(nextState, places, transactions, nowMs));
    } catch (err) {
      next(err);
    }
  });

  // --- F6: Preferensi & Tes Pengingat (Maks 2/hari: Web Push / Email / Telegram opsional) ---
  const handleUpdateReminderPreferences = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const userId = req.authUser!.id;
      const state = await loadOrCreateUserState(userId);
      const channels = req.body?.reminderChannels ?? {};
      const rawChatId =
        channels.telegramChatId !== undefined ? channels.telegramChatId : req.body?.telegramChatId;
      const nextTelegramChatId =
        rawChatId === undefined
          ? state.preferences.reminderChannels.telegramChatId
          : typeof rawChatId === 'string' && rawChatId.trim()
          ? sanitizeText(rawChatId).slice(0, 64)
          : undefined;

      const nextState: UserProState = {
        ...state,
        preferences: {
          ...state.preferences,
          reminderChannels: {
            webPush: Boolean(channels.webPush ?? state.preferences.reminderChannels.webPush),
            email: Boolean(channels.email ?? state.preferences.reminderChannels.email),
            telegram: Boolean(channels.telegram ?? state.preferences.reminderChannels.telegram),
            ...(nextTelegramChatId ? { telegramChatId: nextTelegramChatId } : {})
          }
        },
        updatedAt: new Date().toISOString()
      };
      await store.saveProState(nextState);
      res.json({
        success: true,
        reminderChannels: nextState.preferences.reminderChannels,
        reminders: buildReminders(nextState)
      });
    } catch (err) {
      next(err);
    }
  };

  router.post('/pro/reminders/preferences', authenticateJWT, handleUpdateReminderPreferences);
  router.put('/pro/reminders/preferences', authenticateJWT, handleUpdateReminderPreferences);

  router.post(
    '/pro/reminders/test',
    authenticateJWT,
    reminderTestLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const user = req.authUser!;
        const state = await loadOrCreateUserState(user.id);
        if (state.planTier === 'free') {
          res.status(403).json({
            success: false,
            code: 'PRO_REQUIRED',
            error: 'Fitur pengingat dapur harian tersedia di paket BEMAS Pro / Trial.'
          });
          return;
        }

        const reminders = buildReminders(state);
        const summaryText =
          reminders.length > 0
            ? reminders.map((r: ProReminderItem) => `${r.title}: ${r.message}`).join(' | ')
            : 'Malam ini cek dapurmu di BEMAS!';

        let emailDispatched = false;
        if (state.preferences.reminderChannels.email) {
          const result = await mailSender.sendKitchenReminderEmail({
            to: user.email,
            userName: user.name,
            title: reminders[0]?.title ?? 'Pengingat Dapur Harian BEMAS Pro',
            message: summaryText
          });
          emailDispatched = result.sent;
        }

        res.json({
          success: true,
          reminders,
          dispatched: {
            webPush: state.preferences.reminderChannels.webPush,
            email: emailDispatched,
            telegram: state.preferences.reminderChannels.telegram
          }
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- F14: Admin Panel (Daftar Pelanggan, Transaksi QRIS Sandbox, & Status Langganan) ---
  router.get(
    '/admin/pro/overview',
    authenticateJWT,
    requireRole('admin'),
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const [users, states, transactions] = await Promise.all([
          store.listUsers(),
          store.listAllProStates(),
          store.listPaymentTransactions()
        ]);
        const stateByUser = new Map(states.map(s => [s.userId, reconcileProStateOnLoad(s)]));
        const subscribers = users.map(u => {
          const st = stateByUser.get(u.id);
          return {
            userId: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            planTier: st?.planTier ?? 'free',
            subscriptionStatus: st?.subscriptionStatus ?? 'free',
            activePackage: st?.activePackage ?? null,
            trialEndsAt: st?.trialEndsAt ?? null,
            subscriptionEndsAt: st?.subscriptionEndsAt ?? null,
            weeklyBudgetIdr: st?.preferences.weeklyBudgetIdr ?? 150000
          };
        });
        const totalRevenueIdr = transactions
          .filter(t => t.status === 'paid')
          .reduce((sum, t) => sum + t.amountIdr, 0);

        res.json({
          success: true,
          subscribers,
          transactions,
          totalRevenueIdr
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/admin/pro/users/:userId',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const targetUser = await store.findUserById(req.params.userId);
        if (!targetUser) {
          res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.' });
          return;
        }
        const state = await loadOrCreateUserState(targetUser.id);
        const rawAction = req.body?.action;
        const nowMs = Date.now();
        let nextState: UserProState;

        if (rawAction === 'activate_monthly' || rawAction === 'activate_semester') {
          const pkgId = rawAction === 'activate_semester' ? 'semester_59k' : 'monthly_15k';
          const pkg = PACKAGE_PRICING[pkgId];
          nextState = {
            ...state,
            planTier: 'pro',
            subscriptionStatus: 'active',
            activePackage: pkg.id,
            subscriptionEndsAt: nowMs + pkg.durationDays * DAY_MS,
            cancelledAt: null,
            updatedAt: new Date(nowMs).toISOString()
          };
        } else if (rawAction === 'revoke_free') {
          nextState = {
            ...state,
            planTier: 'free',
            subscriptionStatus: 'cancelled',
            cancelledAt: new Date(nowMs).toISOString(),
            updatedAt: new Date(nowMs).toISOString()
          };
        } else {
          res.status(400).json({ success: false, error: 'Aksi admin langganan tidak valid.' });
          return;
        }

        await store.saveProState(nextState);
        res.json({ success: true, state: nextState });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
