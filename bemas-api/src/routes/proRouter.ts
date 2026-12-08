import crypto from 'crypto';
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
  createInitialProStateForUser,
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
const QRIS_INVOICE_TTL_MS = 15 * 60 * 1000;

function parseStrictNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

function parseOptionalNonNegativeIdr(value: unknown, fallback = 18000): number {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return fallback;
  }
  const rawCost = Number(value);
  return Number.isFinite(rawCost) && rawCost >= 0 ? Math.min(50_000_000, Math.round(rawCost)) : fallback;
}

async function fetchWithAbortTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createProRouter(
  store: BemasDataStore,
  mailSender: MailSender,
  authenticateJWT: AuthMiddleware = defaultAuthenticateJWT,
  enableRateLimit = config.nodeEnv !== 'test'
): Router {
  const router = express.Router();

  const reminderTestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => !enableRateLimit || config.nodeEnv === 'test',
    message: {
      success: false,
      error: 'Terlalu banyak percobaan pengiriman pengingat. Silakan tunggu beberapa menit.'
    }
  });

  const webhookRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => !enableRateLimit || config.nodeEnv === 'test',
    message: {
      success: false,
      error: 'Terlalu banyak permintaan webhook.'
    }
  });

  const reconcileTransactionExpiry = async (
    tx: PaymentTransaction
  ): Promise<PaymentTransaction> => {
    if (tx.status !== 'pending') return tx;
    const createdMs = Date.parse(tx.createdAt);
    if (!Number.isFinite(createdMs) || Date.now() - createdMs < QRIS_INVOICE_TTL_MS) {
      return tx;
    }
    const updated = await store.updatePaymentTransactionStatus(tx.id, 'expired', null);
    return updated ?? { ...tx, status: 'expired' };
  };

  const reconcileTransactionsExpiry = async (
    txs: PaymentTransaction[]
  ): Promise<PaymentTransaction[]> => Promise.all(txs.map(reconcileTransactionExpiry));

  const loadOrCreateUserState = async (userId: string): Promise<UserProState> => {
    const existing = await store.getProState(userId);
    const baseState = existing ?? createInitialProStateForUser(userId);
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
      const [state, places, rawTransactions] = await Promise.all([
        loadOrCreateUserState(userId),
        store.listPlaces({ includeDeleted: false }),
        store.listPaymentTransactions(userId)
      ]);
      const transactions = await reconcileTransactionsExpiry(rawTransactions);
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

      const weeklyBudgetIdr = parseStrictNumber(req.body?.weeklyBudgetIdr);
      const dineOutBudgetIdr = parseStrictNumber(req.body?.dineOutBudgetIdr);
      const defaultServings = parseStrictNumber(req.body?.defaultServings);
      const maxCookMinutes = parseStrictNumber(req.body?.maxCookMinutes);

      if (!Number.isInteger(defaultServings) || defaultServings < 1 || defaultServings > 15) {
        res.status(400).json({
          success: false,
          error: 'Jumlah porsi harus antara 1 sampai 15 orang.'
        });
        return;
      }

      const minWeekly = defaultServings * 7 * 7000;
      if (!Number.isFinite(weeklyBudgetIdr) || weeklyBudgetIdr < minWeekly) {
        res.status(400).json({
          success: false,
          error: `Budget mingguan minimal Rp ${minWeekly.toLocaleString('id-ID')} untuk ${defaultServings} porsi selama 7 hari (min. Rp 7.000/porsi/hari).`
        });
        return;
      }
      if (weeklyBudgetIdr > 10_000_000) {
        res.status(400).json({
          success: false,
          error: 'Budget mingguan maksimal Rp 10.000.000.'
        });
        return;
      }

      if (!Number.isFinite(dineOutBudgetIdr) || dineOutBudgetIdr < 0) {
        res.status(400).json({
          success: false,
          error: 'Budget makan di luar harus berupa angka valid minimal Rp 0.'
        });
        return;
      }

      const roundedWeekly = Math.round(weeklyBudgetIdr);
      const roundedDineOut = Math.round(dineOutBudgetIdr);
      if (roundedDineOut >= roundedWeekly) {
        res.status(400).json({
          success: false,
          error: 'Budget makan di luar harus lebih kecil dari total budget mingguan.'
        });
        return;
      }

      const minCook = defaultServings * 3 * 7000;
      if (roundedWeekly - roundedDineOut < minCook) {
        res.status(400).json({
          success: false,
          error: `Budget makan di luar terlalu besar sehingga sisa budget masak sendiri tidak mencukupi (minimal sisa Rp ${minCook.toLocaleString('id-ID')}).`
        });
        return;
      }

      if (!Number.isInteger(maxCookMinutes) || maxCookMinutes < 5 || maxCookMinutes > 180) {
        res.status(400).json({
          success: false,
          error: 'Maksimal waktu masak harus antara 5 sampai 180 menit.'
        });
        return;
      }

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
          weeklyBudgetIdr: roundedWeekly,
          dineOutBudgetIdr: roundedDineOut,
          defaultServings,
          dietaryRestrictions: restrictions,
          cookingTools: tools.length > 0 ? tools : ['Satu Kompor'],
          maxCookMinutes,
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

  const settlePaidTransaction = async (tx: PaymentTransaction) => {
    const nowMs = Date.now();
    const paidAt = new Date(nowMs).toISOString();
    const updatedTx = await store.updatePaymentTransactionStatus(tx.id, 'paid', paidAt);
    if (!updatedTx) {
      return null;
    }
    const state = await loadOrCreateUserState(tx.userId);
    const pkg = PACKAGE_PRICING[tx.packageId];
    const baseExpiry =
      state.subscriptionEndsAt && state.subscriptionEndsAt > nowMs ? state.subscriptionEndsAt : nowMs;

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
      store.listPaymentTransactions(tx.userId)
    ]);
    return {
      updatedTx,
      overview: summarizeUserProOverview(nextState, places, transactions, nowMs)
    };
  };

  // --- F13: Checkout QRIS (Bulanan Rp15.000 / Semester Rp59.000) ---
  router.post('/pro/subscriptions/checkout', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.authUser!;
      const rawPkg = req.body?.packageId;
      if (rawPkg !== 'monthly_15k' && rawPkg !== 'semester_59k') {
        res.status(400).json({ success: false, error: 'Pilih paket bulanan (Rp 15.000) atau semester (Rp 59.000).' });
        return;
      }
      const pkg = PACKAGE_PRICING[rawPkg as keyof typeof PACKAGE_PRICING];
      const existingTxs = await reconcileTransactionsExpiry(
        await store.listPaymentTransactions(user.id)
      );
      const activePending = existingTxs.filter(t => t.status === 'pending');
      const samePkgTx = activePending.find(t => t.packageId === pkg.id);
      if (samePkgTx) {
        await Promise.all(
          activePending
            .filter(t => t.id !== samePkgTx.id)
            .map(t => store.updatePaymentTransactionStatus(t.id, 'cancelled', null))
        );
        res.status(200).json({ success: true, transaction: samePkgTx, reused: true });
        return;
      }
      const getMidtransBaseUrl = () =>
        config.midtransIsProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
      const getMidtransAuthHeader = () =>
        `Basic ${Buffer.from(`${config.midtransServerKey}:`).toString('base64')}`;

      if (activePending.length > 0) {
        await Promise.all(
          activePending.map(async t => {
            if (config.midtransServerKey) {
              try {
                await fetchWithAbortTimeout(`${getMidtransBaseUrl()}/v2/${encodeURIComponent(t.id)}/cancel`, {
                  method: 'POST',
                  headers: { Authorization: getMidtransAuthHeader(), Accept: 'application/json' }
                });
              } catch {
                // Abaikan error jaringan saat cancel tagihan lama di gateway
              }
            }
            return store.updatePaymentTransactionStatus(t.id, 'cancelled', null);
          })
        );
      }

      const txId = `tx-qris-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      let qrisCode = `BEMAS-QRIS|${pkg.id}|RP${pkg.priceIdr}|${txId}`;

      if (config.midtransServerKey) {
        const midtransRes = await fetchWithAbortTimeout(`${getMidtransBaseUrl()}/v2/charge`, {
          method: 'POST',
          headers: {
            Authorization: getMidtransAuthHeader(),
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            payment_type: 'qris',
            transaction_details: {
              order_id: txId,
              gross_amount: pkg.priceIdr
            },
            qris: {
              acquirer: 'gopay'
            },
            customer_details: {
              first_name: user.name,
              email: user.email
            },
            custom_expiry: {
              expiry_duration: 15,
              unit: 'minute'
            }
          })
        });
        const midtransData = (await midtransRes.json().catch(() => null)) as {
          status_code?: string;
          status_message?: string;
          transaction_id?: string;
          qr_string?: string;
          actions?: Array<{ name?: string; url?: string }>;
        } | null;
        const qrActionUrl =
          midtransData?.actions?.find(a => a.name === 'generate-qr-code')?.url ||
          midtransData?.actions?.find(a => a.name === 'generate-qr-code-v2')?.url ||
          midtransData?.actions?.find(a => typeof a.url === 'string' && a.url.includes('/qr-code'))?.url ||
          (midtransData?.transaction_id
            ? `${getMidtransBaseUrl()}/v2/qris/${encodeURIComponent(midtransData.transaction_id)}/qr-code`
            : undefined);
        const resolvedQr = qrActionUrl || midtransData?.qr_string;
        if (!midtransRes.ok || !resolvedQr || (midtransData?.status_code && !midtransData.status_code.startsWith('2'))) {
          res.status(502).json({
            success: false,
            error: midtransData?.status_message || 'Gagal membuat tagihan QRIS melalui Midtrans.'
          });
          return;
        }
        qrisCode = resolvedQr;
      } else if (config.xenditSecretKey) {
        const authHeader = `Basic ${Buffer.from(`${config.xenditSecretKey}:`).toString('base64')}`;
        const xenditRes = await fetchWithAbortTimeout('https://api.xendit.co/qr_codes', {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
            'api-version': '2022-07-31'
          },
          body: JSON.stringify({
            reference_id: txId,
            type: 'DYNAMIC',
            currency: 'IDR',
            amount: pkg.priceIdr,
            expires_at: new Date(Date.now() + QRIS_INVOICE_TTL_MS).toISOString()
          })
        });
        const xenditData = (await xenditRes.json().catch(() => null)) as {
          qr_string?: string;
          message?: string;
        } | null;
        if (!xenditRes.ok || !xenditData?.qr_string) {
          res.status(502).json({
            success: false,
            error: xenditData?.message || 'Gagal membuat tagihan QRIS melalui Xendit.'
          });
          return;
        }
        qrisCode = xenditData.qr_string;
      } else if (!config.enablePaymentSandbox) {
        res.status(503).json({
          success: false,
          code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
          error: 'Gateway pembayaran belum dikonfigurasi pada server produksi.'
        });
        return;
      }

      const tx: PaymentTransaction = {
        id: txId,
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        packageId: pkg.id,
        amountIdr: pkg.priceIdr,
        method: 'QRIS',
        status: 'pending',
        qrisCode,
        createdAt: new Date().toISOString(),
        paidAt: null
      };
      await store.createPaymentTransaction(tx);
      res.status(201).json({ success: true, transaction: tx });
    } catch (err) {
      next(err);
    }
  });

  // Polling status transaksi QRIS oleh pemilik transaksi
  router.get('/pro/subscriptions/transactions/:transactionId', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const tx = await store.getPaymentTransactionById(req.params.transactionId);
      if (!tx || tx.userId !== userId) {
        res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
        return;
      }
      let reconciledTx = await reconcileTransactionExpiry(tx);

      // Sinkronisasi langsung status Midtrans agar bekerja otomatis meski backend berjalan lokal (tanpa ngrok)
      if (reconciledTx.status === 'pending' && config.midtransServerKey) {
        try {
          const midtransBaseUrl = config.midtransIsProduction
            ? 'https://api.midtrans.com'
            : 'https://api.sandbox.midtrans.com';
          const statusRes = await fetchWithAbortTimeout(
            `${midtransBaseUrl}/v2/${encodeURIComponent(reconciledTx.id)}/status`,
            {
              headers: {
                Authorization: `Basic ${Buffer.from(`${config.midtransServerKey}:`).toString('base64')}`,
                Accept: 'application/json'
              }
            }
          );
          if (statusRes.ok) {
            const mData = (await statusRes.json().catch(() => null)) as {
              transaction_status?: string;
              fraud_status?: string;
            } | null;
            const mStatus = String(mData?.transaction_status || '').toLowerCase();
            if (
              mStatus === 'settlement' ||
              (mStatus === 'capture' && String(mData?.fraud_status || '').toLowerCase() !== 'challenge')
            ) {
              const settled = await settlePaidTransaction(reconciledTx);
              if (settled) {
                res.json({
                  success: true,
                  transaction: settled.updatedTx,
                  overview: settled.overview
                });
                return;
              }
              const refreshed = await store.getPaymentTransactionById(reconciledTx.id);
              if (refreshed) reconciledTx = refreshed;
            } else if (mStatus === 'expire' || mStatus === 'cancel' || mStatus === 'deny') {
              const mappedStatus =
                mStatus === 'expire' ? 'expired' : mStatus === 'cancel' ? 'cancelled' : 'failed';
              const updated = await store.updatePaymentTransactionStatus(reconciledTx.id, mappedStatus, null);
              if (updated) reconciledTx = updated;
            }
          }
        } catch {
          // Abaikan error jaringan sementara; lanjutkan dengan status lokal
        }
      }

      if (reconciledTx.status === 'paid') {
        const [state, places, rawTransactions] = await Promise.all([
          loadOrCreateUserState(userId),
          store.listPlaces({ includeDeleted: false }),
          store.listPaymentTransactions(userId)
        ]);
        const transactions = await reconcileTransactionsExpiry(rawTransactions);
        res.json({
          success: true,
          transaction: reconciledTx,
          overview: summarizeUserProOverview(state, places, transactions)
        });
        return;
      }
      res.json({ success: true, transaction: reconciledTx });
    } catch (err) {
      next(err);
    }
  });

  // Batalkan tagihan QRIS yang masih pending
  router.post('/pro/subscriptions/transactions/:transactionId/cancel', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.authUser!.id;
      const tx = await store.getPaymentTransactionById(req.params.transactionId);
      if (!tx || tx.userId !== userId) {
        res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
        return;
      }
      const reconciledTx = await reconcileTransactionExpiry(tx);
      if (reconciledTx.status !== 'pending') {
        res.status(409).json({
          success: false,
          error:
            reconciledTx.status === 'paid'
              ? 'Pembayaran sudah berhasil diterima dan tidak dapat dibatalkan.'
              : reconciledTx.status === 'expired'
              ? 'Tagihan QRIS sudah kedaluwarsa (batas 15 menit).'
              : 'Tagihan sudah diproses dan tidak dapat dibatalkan.'
        });
        return;
      }
      if (config.midtransServerKey) {
        try {
          const midtransBaseUrl = config.midtransIsProduction
            ? 'https://api.midtrans.com'
            : 'https://api.sandbox.midtrans.com';
          await fetchWithAbortTimeout(`${midtransBaseUrl}/v2/${encodeURIComponent(reconciledTx.id)}/cancel`, {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${config.midtransServerKey}:`).toString('base64')}`,
              Accept: 'application/json'
            }
          });
        } catch {
          // Tetap batalkan di sistem lokal meski Midtrans cancel gagal/belum terbayar
        }
      }
      const updatedTx = await store.updatePaymentTransactionStatus(reconciledTx.id, 'cancelled', null);
      if (!updatedTx) {
        res.status(409).json({ success: false, error: 'Tagihan sudah diproses dan tidak dapat dibatalkan.' });
        return;
      }
      res.json({ success: true, transaction: updatedTx });
    } catch (err) {
      next(err);
    }
  });

  // Pengguna tidak diizinkan mengonfirmasi pembayaran sendiri
  router.post('/pro/subscriptions/confirm-sandbox', authenticateJWT, (_req: AuthenticatedRequest, res: Response) => {
    res.status(403).json({
      success: false,
      error: 'Pembayaran QRIS diverifikasi otomatis oleh sistem setelah dana diterima. Anda tidak dapat mengonfirmasi pembayaran secara manual.'
    });
  });

  // Webhook server-to-server dari Payment Gateway (QRIS Settlement)
  router.post('/pro/subscriptions/webhook', webhookRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const configuredSecret = config.paymentWebhookSecret;
      if (!configuredSecret) {
        res.status(503).json({ success: false, error: 'Webhook pembayaran belum dikonfigurasi.' });
        return;
      }
      const providedSecret = String(req.header('x-webhook-secret') || '').trim();
      const expectedBuf = Buffer.from(configuredSecret, 'utf8');
      const providedBuf = Buffer.from(providedSecret, 'utf8');
      if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        res.status(401).json({ success: false, error: 'Tanda tangan webhook tidak valid.' });
        return;
      }

      const transactionId = typeof req.body?.transactionId === 'string' ? req.body.transactionId.trim() : '';
      const rawStatus = req.body?.status;
      if (!transactionId || (rawStatus !== 'paid' && rawStatus !== 'failed')) {
        res.status(400).json({ success: false, error: 'Payload webhook wajib menyertakan transactionId dan status (paid/failed).' });
        return;
      }

      const rawTx = await store.getPaymentTransactionById(transactionId);
      if (!rawTx) {
        res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
        return;
      }

      const providedAmountRaw =
        req.body?.amountIdr !== undefined
          ? req.body.amountIdr
          : req.body?.grossAmount !== undefined
          ? req.body.grossAmount
          : req.body?.gross_amount;
      if (providedAmountRaw !== undefined) {
        const providedAmount = Number(providedAmountRaw);
        if (!Number.isFinite(providedAmount) || Math.round(providedAmount) !== rawTx.amountIdr) {
          res.status(400).json({ success: false, error: 'Nominal pembayaran tidak sesuai dengan tagihan.' });
          return;
        }
      }

      const tx = await reconcileTransactionExpiry(rawTx);
      if (rawStatus === 'paid' && tx.status === 'paid') {
        res.status(200).json({ success: true, idempotent: true, transaction: tx });
        return;
      }
      if (tx.status !== 'pending') {
        res.status(409).json({
          success: false,
          error:
            tx.status === 'expired'
              ? 'Tagihan QRIS sudah kedaluwarsa (melewati batas 15 menit).'
              : 'Transaksi sudah diproses sebelumnya.'
        });
        return;
      }

      if (rawStatus === 'paid' && providedAmountRaw === undefined) {
        res.status(400).json({ success: false, error: 'Nominal pembayaran wajib disertakan pada webhook.' });
        return;
      }

      if (rawStatus === 'failed') {
        const failedTx = await store.updatePaymentTransactionStatus(tx.id, 'failed', null);
        res.json({ success: true, transaction: failedTx });
        return;
      }

      const settled = await settlePaidTransaction(tx);
      if (!settled) {
        const latest = await store.getPaymentTransactionById(tx.id);
        if (latest?.status === 'paid') {
          res.status(200).json({ success: true, idempotent: true, transaction: latest });
          return;
        }
        res.status(409).json({ success: false, error: 'Transaksi sudah diproses sebelumnya.' });
        return;
      }
      res.json({
        success: true,
        transaction: settled.updatedTx,
        overview: settled.overview
      });
    } catch (err) {
      next(err);
    }
  });

  // Webhook resmi dari Xendit QRIS (menggunakan header x-callback-token)
  router.post('/pro/subscriptions/webhook/xendit', webhookRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expectedToken = config.xenditCallbackToken;
      if (!expectedToken) {
        res.status(503).json({ success: false, error: 'Xendit callback token belum dikonfigurasi.' });
        return;
      }
      const providedToken = String(req.header('x-callback-token') || '').trim();
      const expectedBuf = Buffer.from(expectedToken, 'utf8');
      const providedBuf = Buffer.from(providedToken, 'utf8');
      if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        res.status(401).json({ success: false, error: 'Callback token Xendit tidak valid.' });
        return;
      }

      const payload = (req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body) as Record<string, unknown>;
      const transactionId = String(payload?.reference_id ?? payload?.external_id ?? '').trim();
      const rawStatus = String(payload?.status ?? '').trim().toUpperCase();
      if (!transactionId) {
        res.status(400).json({ success: false, error: 'reference_id tidak ditemukan pada payload Xendit.' });
        return;
      }

      const rawTx = await store.getPaymentTransactionById(transactionId);
      if (!rawTx) {
        res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
        return;
      }

      const isPaidStatus =
        rawStatus === 'SUCCEEDED' || rawStatus === 'COMPLETED' || rawStatus === 'PAID';
      if (payload?.currency !== undefined && String(payload.currency).toUpperCase() !== 'IDR') {
        res.status(400).json({ success: false, error: 'Mata uang pembayaran Xendit harus IDR.' });
        return;
      }
      const providedAmountRaw = payload?.amount ?? payload?.paid_amount;
      if (providedAmountRaw !== undefined) {
        const providedAmount = Number(providedAmountRaw);
        if (!Number.isFinite(providedAmount) || Math.round(providedAmount) !== rawTx.amountIdr) {
          res.status(400).json({ success: false, error: 'Nominal pembayaran Xendit tidak sesuai dengan tagihan.' });
          return;
        }
      }

      if (isPaidStatus) {
        if (rawTx.status === 'paid') {
          res.status(200).json({ success: true, idempotent: true, transaction: rawTx });
          return;
        }
        if (config.xenditSecretKey && providedAmountRaw === undefined) {
          res.status(400).json({ success: false, error: 'Nominal pembayaran Xendit wajib disertakan.' });
          return;
        }
        if (rawTx.status !== 'pending') {
          res.status(409).json({ success: false, error: 'Transaksi sudah diproses atau dibatalkan.' });
          return;
        }
        const settled = await settlePaidTransaction(rawTx);
        if (!settled) {
          res.status(200).json({ success: true, idempotent: true });
          return;
        }
        res.status(200).json({ success: true, transaction: settled.updatedTx });
        return;
      }

      const tx = await reconcileTransactionExpiry(rawTx);
      if ((rawStatus === 'FAILED' || rawStatus === 'EXPIRED') && tx.status === 'pending') {
        await store.updatePaymentTransactionStatus(
          tx.id,
          rawStatus === 'EXPIRED' ? 'expired' : 'failed',
          null
        );
      }
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // Webhook resmi dari Midtrans (verifikasi signature SHA-512)
  router.post('/pro/subscriptions/webhook/midtrans', webhookRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const serverKey = config.midtransServerKey;
      if (!serverKey) {
        res.status(503).json({ success: false, error: 'Midtrans server key belum dikonfigurasi.' });
        return;
      }

      const orderId = typeof req.body?.order_id === 'string' ? req.body.order_id.trim() : '';
      const statusCode = String(req.body?.status_code ?? '').trim();
      const grossAmountRaw = String(req.body?.gross_amount ?? '').trim();
      const signatureKey = typeof req.body?.signature_key === 'string' ? req.body.signature_key.trim().toLowerCase() : '';
      const txStatus = String(req.body?.transaction_status ?? '').trim().toLowerCase();
      const fraudStatus = String(req.body?.fraud_status ?? '').trim().toLowerCase();

      if (!orderId || !statusCode || !grossAmountRaw || !signatureKey || !txStatus) {
        res.status(400).json({ success: false, error: 'Payload notifikasi Midtrans tidak lengkap.' });
        return;
      }

      const expectedSig = crypto
        .createHash('sha512')
        .update(`${orderId}${statusCode}${grossAmountRaw}${serverKey}`)
        .digest('hex')
        .toLowerCase();
      const expectedBuf = Buffer.from(expectedSig, 'utf8');
      const providedBuf = Buffer.from(signatureKey, 'utf8');
      if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        res.status(401).json({ success: false, error: 'Signature key Midtrans tidak valid.' });
        return;
      }

      const rawTx = await store.getPaymentTransactionById(orderId);
      if (!rawTx) {
        res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
        return;
      }

      const parsedGross = Number(grossAmountRaw);
      if (!Number.isFinite(parsedGross) || Math.round(parsedGross) !== rawTx.amountIdr) {
        res.status(400).json({ success: false, error: 'Nominal pembayaran Midtrans tidak sesuai dengan tagihan.' });
        return;
      }

      const isPaidStatus = txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus !== 'challenge');

      if (isPaidStatus) {
        if (rawTx.status === 'paid') {
          res.status(200).json({ success: true, idempotent: true, transaction: rawTx });
          return;
        }
        if (rawTx.status !== 'pending') {
          res.status(409).json({ success: false, error: 'Transaksi sudah diproses atau dibatalkan.' });
          return;
        }
        const settled = await settlePaidTransaction(rawTx);
        if (!settled) {
          res.status(200).json({ success: true, idempotent: true });
          return;
        }
        res.status(200).json({ success: true, transaction: settled.updatedTx });
        return;
      }

      const tx = await reconcileTransactionExpiry(rawTx);
      if ((txStatus === 'expire' || txStatus === 'cancel' || txStatus === 'deny' || txStatus === 'failure') && tx.status === 'pending') {
        const mappedStatus =
          txStatus === 'expire' ? 'expired' : txStatus === 'cancel' ? 'cancelled' : 'failed';
        await store.updatePaymentTransactionStatus(tx.id, mappedStatus, null);
      }

      res.status(200).json({ success: true });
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
        activePackage: null,
        trialEndsAt: null,
        subscriptionEndsAt: null,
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

      if (targetPlan.status === action) {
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
      const nextLogs = state.dineOutLogs.filter(l => l.mealPlanId !== targetPlan.id);
      const nextPlans = [...state.mealPlans];

      if (action === 'cooked') {
        nextPlans[idx] = {
          ...targetPlan,
          status: 'cooked',
          pantryConsumed: true,
          dineOutPlaceId: undefined,
          dineOutPlaceName: undefined,
          dineOutCostIdr: undefined
        };
        if (!targetPlan.pantryConsumed) {
          nextPantry = consumeIngredientsFromPantry(
            nextPantry,
            [...targetPlan.recipe.matchedIngredients, ...targetPlan.recipe.additionalIngredients],
            nowMs
          );
        }
      } else {
        const dineCost =
          action === 'dined_out'
            ? parseOptionalNonNegativeIdr(req.body?.dineOutCostIdr, 18000)
            : undefined;
        nextPlans[idx] = {
          ...targetPlan,
          status: action,
          ...(dineCost !== undefined
            ? { dineOutCostIdr: dineCost }
            : {
                dineOutPlaceId: undefined,
                dineOutPlaceName: undefined,
                dineOutCostIdr: undefined
              })
        };
        if (action === 'dined_out' && dineCost !== undefined) {
          nextLogs.unshift({
            id: `dine-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            mealPlanId: targetPlan.id,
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
      const replanned = replanPendingDaysForPantry(nextState, nowMs);
      if (state.planTier === 'free') {
        const today = getTodayIsoDate(nowMs);
        nextState.mealPlans = nextState.mealPlans.map((orig, idx) =>
          orig.date <= today ? replanned[idx] ?? orig : orig
        );
      } else {
        nextState.mealPlans = replanned;
      }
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

      if (state.usage.monthlyPhotosUsed >= 30) {
        res.status(429).json({
          success: false,
          error: 'Kuota bulanan 30 foto struk/kulkas telah habis. Coba lagi bulan depan.'
        });
        return;
      }

      const rawNames: string[] = Array.isArray(req.body?.detectedIngredients)
        ? req.body.detectedIngredients.map((v: unknown) => sanitizeText(String(v))).filter(Boolean).slice(0, 30)
        : [];
      if (rawNames.length === 0) {
        res.status(400).json({
          success: false,
          error: 'Masukkan minimal satu bahan kulkas untuk disinkronkan.'
        });
        return;
      }

      const nowMs = Date.now();
      const nextPantry = upsertIngredientsIntoPantry(
        [],
        rawNames.map(name => ({
          name,
          quantityLevel: 'full' as const,
          source: 'photo' as const
        })),
        nowMs
      );
      if (nextPantry.length === 0) {
        res.status(400).json({
          success: false,
          error: 'Masukkan minimal satu bahan kulkas untuk disinkronkan.'
        });
        return;
      }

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

      const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 30) : [];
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
              Number.isFinite(shelfDays) && shelfDays >= 1
                ? Math.min(365, Math.round(shelfDays))
                : estimateShelfLifeDays(name),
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
            webPush: false,
            email: emailDispatched,
            telegram: false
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
        const [users, states, rawTransactions] = await Promise.all([
          store.listUsers(),
          store.listAllProStates(),
          store.listPaymentTransactions()
        ]);
        const transactions = await reconcileTransactionsExpiry(rawTransactions);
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
            activePackage: null,
            trialEndsAt: null,
            subscriptionEndsAt: null,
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

  router.post(
    '/admin/pro/transactions/:transactionId/settle',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawTx = await store.getPaymentTransactionById(req.params.transactionId);
        if (!rawTx) {
          res.status(404).json({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' });
          return;
        }
        const tx = await reconcileTransactionExpiry(rawTx);
        if (tx.status !== 'pending') {
          res.status(409).json({
            success: false,
            error:
              tx.status === 'expired'
                ? 'Tagihan QRIS sudah kedaluwarsa (melewati batas 15 menit).'
                : 'Transaksi sudah diproses atau tidak lagi pending.'
          });
          return;
        }
        const settled = await settlePaidTransaction(tx);
        if (!settled) {
          res.status(409).json({ success: false, error: 'Transaksi sudah diproses atau tidak lagi pending.' });
          return;
        }
        res.json({
          success: true,
          transaction: settled.updatedTx,
          overview: settled.overview
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
