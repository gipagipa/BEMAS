import { INITIAL_PLACES } from '../data/initialPlaces';
import {
  CulinaryPlace,
  DailyMealPlan,
  IssueReport,
  IssueReportCategory,
  IssueReportStatus,
  MenuItem,
  PantryItem,
  PantryQuantityLevel,
  PaymentTransaction,
  ProOverviewResponse,
  ReceiptScanDraftItem,
  Recipe,
  ShoppingListItem,
  User,
  UserProState
} from '../types';
import {
  calculateDistance,
  isValidCoordinate,
  isValidEmail,
  sanitizeText
} from '../services/storage';
import { sanitizeImageUrl } from '../services/gemini';

interface MockStoredUser extends User {
  password: string;
  tokenVersion: number;
}

interface MockLoginAttempt {
  attemptCount: number;
  lockedUntil: number | null;
}

interface MockResetToken {
  userId: string;
  token: string;
  expiresAt: number;
  used: boolean;
}

interface MockAiCacheEntry {
  cacheKey: string;
  ingredientsKey: string;
  recipes: Recipe[];
  modelUsed: string;
  createdAt: string;
  expiresAt: number | null;
}

interface MockApiState {
  users: MockStoredUser[];
  loginAttempts: Map<string, MockLoginAttempt>;
  resetTokens: MockResetToken[];
  places: CulinaryPlace[];
  favoriteRecipes: Map<string, Recipe[]>;
  favoritePlaces: Map<string, string[]>;
  reports: IssueReport[];
  aiCache: Map<string, MockAiCacheEntry>;
  proStates: Map<string, UserProState>;
  paymentTransactions: PaymentTransaction[];
  aiServerKeyConfigured: boolean;
}

const VALID_REPORT_CATEGORIES: ReadonlyArray<IssueReportCategory> = [
  'Bug / Error Aplikasi',
  'Data Kuliner Tidak Akurat',
  'Kendala Resep AI',
  'Kendala Peta / GPS',
  'Saran & Lainnya'
];

const VALID_CATEGORIES: ReadonlyArray<CulinaryPlace['category']> = [
  'Warung Makan',
  'Cafe',
  'Restoran',
  'Street Food',
  'Bakso & Mie'
];

const VALID_PRICE_RANGES: ReadonlyArray<CulinaryPlace['priceRange']> = ['Murah', 'Sedang', 'Mahal'];

export const MOCK_PAYMENT_SECRETS = {
  webhookSecret: 'bemas-dev-webhook-secret',
  xenditCallbackToken: 'bemas-dev-xendit-token',
  midtransServerKey: 'bemas-dev-midtrans-server-key'
} as const;

const originalFetch = globalThis.fetch.bind(globalThis);
let state: MockApiState = createInitialState();
let lastMockResetToken: string | null = null;

function createInitialState(): MockApiState {
  return {
    users: [
      {
        id: 'usr-1',
        name: 'Giva Asilah (Mahasiswa)',
        email: 'giva@student.itk.ac.id',
        role: 'user',
        avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-23',
        password: 'Password123!',
        tokenVersion: 0
      },
      {
        id: 'usr-pro-1',
        name: 'Rina Mahasiswa (Pro 1)',
        email: 'pro1@student.itk.ac.id',
        role: 'user',
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-25',
        password: 'Password123!',
        tokenVersion: 0
      },
      {
        id: 'usr-pro-2',
        name: 'Dimas Kos (Pro 2)',
        email: 'pro2@student.itk.ac.id',
        role: 'user',
        avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-26',
        password: 'Password123!',
        tokenVersion: 0
      },
      {
        id: 'adm-1',
        name: 'Admin BEMAS Pusat',
        email: 'admin@bemas.id',
        role: 'admin',
        avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-01',
        password: 'Password123!',
        tokenVersion: 0
      }
    ],
    loginAttempts: new Map(),
    resetTokens: [],
    places: INITIAL_PLACES.map(p => ({
      ...p,
      deletedAt: null,
      menuList: p.menuList.map(m => ({ ...m }))
    })),
    favoriteRecipes: new Map(),
    favoritePlaces: new Map(),
    reports: [],
    aiCache: new Map(),
    proStates: new Map(),
    paymentTransactions: [],
    aiServerKeyConfigured: false
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

function getTodayIsoDateWita(nowMs = Date.now()): string {
  return new Date(nowMs + WITA_OFFSET_MS).toISOString().slice(0, 10);
}

function getMonthKeyWita(nowMs = Date.now()): string {
  return getTodayIsoDateWita(nowMs).slice(0, 7);
}

function parseStrictNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return Number.NaN;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

function parseOptionalNonNegativeIdr(value: unknown, fallback: number): number | undefined {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(10_000_000, Math.max(0, Math.round(parsed)));
}

function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Kata sandi minimal 8 karakter.';
  }
  if (password.length > 128) {
    return 'Kata sandi maksimal 128 karakter.';
  }
  if (/\s/.test(password)) {
    return 'Kata sandi tidak boleh mengandung spasi.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Kata sandi wajib mengandung huruf besar, huruf kecil, dan angka.';
  }
  return null;
}

function ingredientsMatch(a: string, b: string): boolean {
  const normA = a.toLowerCase().trim().replace(/\s+/g, ' ');
  const normB = b.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const tokensA = normA.split(' ').filter(t => t.length >= 3);
  const tokensB = normB.split(' ').filter(t => t.length >= 3);
  const shared = tokensA.filter(t => tokensB.includes(t));
  if (shared.length === 0) return false;
  if (tokensA.length === 1 || tokensB.length === 1) {
    return tokensA[0] === tokensB[0];
  }
  return true;
}

function upsertMockPantry(
  pantry: PantryItem[],
  items: Array<{ name: string; quantityLevel?: PantryQuantityLevel; shelfLifeDays?: number; source: PantryItem['source'] }>,
  nowMs = Date.now()
): PantryItem[] {
  const next = [...pantry];
  for (const incoming of items) {
    const cleanName = sanitizeText(incoming.name);
    if (cleanName.length < 2) continue;
    const key = cleanName.toLowerCase();
    const shelfDays = incoming.shelfLifeDays ?? 5;
    const expiryAt = nowMs + shelfDays * DAY_MS;
    const idx = next.findIndex(p => p.name.toLowerCase() === key);
    if (idx >= 0) {
      next[idx] = {
        ...next[idx],
        quantityLevel: incoming.quantityLevel ?? 'full',
        estimatedExpiryAt: expiryAt,
        source: incoming.source,
        updatedAt: new Date(nowMs).toISOString()
      };
    } else {
      next.unshift({
        id: `pan-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        quantityLevel: incoming.quantityLevel ?? 'full',
        estimatedExpiryAt: expiryAt,
        source: incoming.source,
        updatedAt: new Date(nowMs).toISOString()
      });
    }
  }
  return next;
}

function consumeMockPantry(pantry: PantryItem[], ingredientNames: string[], nowMs = Date.now()): PantryItem[] {
  const targets = ingredientNames.map(n => n.toLowerCase().trim()).filter(Boolean);
  const degrade = (lvl: PantryQuantityLevel): PantryQuantityLevel =>
    lvl === 'full' ? 'half' : lvl === 'half' ? 'low' : 'empty';
  return pantry.map(item => {
    if (item.quantityLevel === 'empty') return item;
    if (!targets.some(t => ingredientsMatch(item.name, t))) return item;
    return { ...item, quantityLevel: degrade(item.quantityLevel), updatedAt: new Date(nowMs).toISOString() };
  });
}

function recomputeMockShoppingList(
  mealPlans: DailyMealPlan[],
  pantry: PantryItem[],
  previousList: ShoppingListItem[]
): ShoppingListItem[] {
  const activePantryNames = pantry.filter(p => p.quantityLevel !== 'empty').map(p => p.name.toLowerCase());
  const prevByKey = new Map(previousList.map(i => [i.name.toLowerCase(), i]));
  const needed = new Map<string, ShoppingListItem>();

  for (const plan of mealPlans) {
    if (plan.status === 'cooked' || plan.status === 'skipped' || plan.status === 'dined_out') continue;
    const allIng = [...plan.recipe.matchedIngredients, ...plan.recipe.additionalIngredients];
    for (const rawName of allIng) {
      const cleanName = sanitizeText(rawName);
      const key = cleanName.toLowerCase();
      if (!key) continue;
      if (activePantryNames.some(p => ingredientsMatch(p, key))) continue;
      const existing = needed.get(key);
      if (existing) {
        if (!existing.fromMealPlanIds.includes(plan.id)) existing.fromMealPlanIds.push(plan.id);
      } else {
        const prev = prevByKey.get(key);
        needed.set(key, {
          id: prev?.id || `shop-${key.replace(/[^a-z0-9]+/g, '-')}`,
          name: cleanName.replace(/\b\w/g, c => c.toUpperCase()),
          amount: '1 porsi / secukupnya',
          estimatedCostIdr: prev?.estimatedCostIdr ?? 6000,
          isChecked: prev?.isChecked ?? false,
          isExcluded: prev?.isExcluded ?? false,
          fromMealPlanIds: [plan.id]
        });
      }
    }
  }
  return Array.from(needed.values());
}

function reconcileMockProState(st: UserProState, nowMs = Date.now()): UserProState {
  const today = getTodayIsoDateWita(nowMs);
  const month = getMonthKeyWita(nowMs);
  let nextPlanTier = st.planTier;
  let nextSubStatus = st.subscriptionStatus;
  let nextActivePackage = st.activePackage;

  if (st.planTier === 'trial' && st.trialEndsAt && nowMs >= st.trialEndsAt) {
    nextPlanTier = 'free';
    nextSubStatus = 'expired';
    nextActivePackage = null;
  } else if (st.planTier === 'pro' && st.subscriptionEndsAt && nowMs >= st.subscriptionEndsAt) {
    nextPlanTier = 'free';
    nextSubStatus = 'expired';
    nextActivePackage = null;
  }

  return {
    ...st,
    planTier: nextPlanTier,
    subscriptionStatus: nextSubStatus,
    activePackage: nextActivePackage,
    usage: {
      dailyAiDate: today,
      dailyAiUsed: st.usage.dailyAiDate === today ? st.usage.dailyAiUsed : 0,
      monthlyPhotoMonth: month,
      monthlyPhotosUsed: st.usage.monthlyPhotoMonth === month ? st.usage.monthlyPhotosUsed : 0
    }
  };
}

const MOCK_RECIPE_TITLES = [
  'Telur Orak-Arik Tempe Kecap',
  'Tumis Tahu Sawi Kilat',
  'Sayur Bening Bayam & Telur Dadar',
  'Orek Tempe Pedas Manis',
  'Nasi Goreng Telur Sosis Express',
  'Ayam Tumis Bawang Kecap',
  'Sup Telur Wortel Hangat',
  'Cah Kangkung Bawang Putih & Tahu'
];

function getOrInitProState(userId: string): UserProState {
  const existing = state.proStates.get(userId);
  if (existing) {
    const reconciled = reconcileMockProState(existing);
    state.proStates.set(userId, reconciled);
    return reconciled;
  }
  const nowMs = Date.now();
  const today = getTodayIsoDateWita(nowMs);
  const month = getMonthKeyWita(nowMs);
  const sampleRecipe: Recipe = {
    id: 'pro-rec-1',
    title: MOCK_RECIPE_TITLES[0],
    description: 'Menu anak kos hemat 15 menit memanfaatkan stok kulkas.',
    matchedIngredients: ['Telur Ayam', 'Tempe'],
    additionalIngredients: ['Bawang Putih', 'Kecap Manis'],
    prepTime: '12 Menit',
    difficulty: 'Mudah',
    servings: 1,
    steps: ['Tumis bawang putih hingga harum.', 'Masukkan telur & tempe, beri kecap manis.'],
    source: 'Curated'
  };
  const mealPlans: DailyMealPlan[] = Array.from({ length: 7 }, (_, i) => {
    const dt = getTodayIsoDateWita(nowMs + i * DAY_MS);
    return {
      id: `plan-${i + 1}`,
      date: dt,
      dayLabel: i === 0 ? 'Hari Ini' : `Hari ke-${i + 1}`,
      recipe: {
        ...sampleRecipe,
        id: `pro-rec-${i + 1}`,
        title: MOCK_RECIPE_TITLES[i % MOCK_RECIPE_TITLES.length]
      },
      estimatedCookCostIdr: 12000 + (i % 3) * 1500,
      urgentIngredientsUsed: i === 0 ? ['Telur Ayam'] : [],
      status: 'pending'
    };
  });
  const isDemoPro = userId === 'usr-pro-1' || userId === 'usr-pro-2';
  const isSemester = userId === 'usr-pro-2';
  const initial: UserProState = {
    userId,
    planTier: isDemoPro ? 'pro' : 'free',
    subscriptionStatus: isDemoPro ? 'active' : 'free',
    activePackage: isDemoPro ? (isSemester ? 'semester_59k' : 'monthly_15k') : null,
    trialUsed: false,
    trialEndsAt: null,
    subscriptionEndsAt: isDemoPro ? nowMs + (isSemester ? 180 : 30) * DAY_MS : null,
    cancelledAt: null,
    preferences: {
      onboardingCompleted: isDemoPro,
      weeklyBudgetIdr: 150000,
      dineOutBudgetIdr: 50000,
      defaultServings: 1,
      dietaryRestrictions: [],
      cookingTools: ['Satu Kompor', 'Wajan / Teflon'],
      maxCookMinutes: 25,
      reminderChannels: { webPush: true, email: true, telegram: false },
      lastActiveDate: today
    },
    usage: {
      dailyAiDate: today,
      dailyAiUsed: 0,
      monthlyPhotoMonth: month,
      monthlyPhotosUsed: 0
    },
    pantry: [],
    mealPlans,
    shoppingList: recomputeMockShoppingList(mealPlans, [], [
      {
        id: 'shop-1',
        name: 'Tempe',
        amount: '1 porsi / secukupnya',
        estimatedCostIdr: 6000,
        isChecked: false,
        isExcluded: false,
        fromMealPlanIds: ['plan-1']
      }
    ]),
    dineOutLogs: [],
    updatedAt: new Date(nowMs).toISOString()
  };
  state.proStates.set(userId, initial);
  return initial;
}

function buildMockProOverview(st: UserProState, replanTriggered = false): ProOverviewResponse & { replanTriggered?: boolean } {
  const isPro = st.planTier !== 'free';
  const cookedPlans = st.mealPlans.filter(p => p.status === 'cooked');
  const dinedOutPlans = st.mealPlans.filter(p => p.status === 'dined_out');
  const logsSpend = st.dineOutLogs.reduce((s, l) => s + l.estimatedCostIdr, 0);
  const planDineSpend = dinedOutPlans.reduce((s, p) => s + (p.dineOutCostIdr ?? 18000), 0);
  const dineOutSpent = logsSpend > 0 ? logsSpend : planDineSpend;
  const cookedCount = cookedPlans.length;
  const cookSpend = cookedPlans.reduce((s, p) => s + p.estimatedCookCostIdr, 0);
  const remainingDine = Math.max(0, st.preferences.dineOutBudgetIdr - dineOutSpent);
  const activePlaces = state.places.filter(p => !p.deletedAt);
  const affordablePlaces = activePlaces.filter(p => {
    const cheapest = p.menuList.length > 0 ? Math.min(...p.menuList.map(m => m.price)) : 15000;
    return cheapest <= remainingDine;
  });
  const avgWarungPricePerServingIdr = 19000;
  const savedFoodUnitValueIdr = 7500;
  const urgentSavedCount = cookedPlans.reduce((sum, p) => sum + p.urgentIngredientsUsed.length, 0);
  const cookSavingsVsWarungIdr = cookedPlans.reduce(
    (sum, p) => sum + Math.max(0, avgWarungPricePerServingIdr * st.preferences.defaultServings - p.estimatedCookCostIdr),
    0
  );
  const estimatedSavedFoodValueIdr = urgentSavedCount * savedFoodUnitValueIdr;

  return {
    success: true,
    replanTriggered,
    state: st,
    limits: {
      dailyAiLimit: isPro ? 20 : 5,
      monthlyPhotoLimit: isPro ? 30 : 0,
      mealPlanVisibleDays: isPro ? 7 : 1
    },
    reminders: isPro
      ? [
          {
            id: 'rem-morning',
            type: 'morning_expiry',
            title: 'Cek Bahan Hampir Kedaluwarsa',
            message: 'Telur Ayam sebaiknya dimasak dalam 2 hari.'
          }
        ]
      : [],
    weeklyReport: {
      isEstimate: true,
      weeklyBudgetIdr: st.preferences.weeklyBudgetIdr,
      dineOutBudgetIdr: st.preferences.dineOutBudgetIdr,
      estimatedCookSpendIdr: cookSpend,
      estimatedDineOutSpendIdr: dineOutSpent,
      estimatedRemainingWeeklyBudgetIdr: Math.max(0, st.preferences.weeklyBudgetIdr - cookSpend - dineOutSpent),
      estimatedRemainingDineOutBudgetIdr: remainingDine,
      cookedCount,
      dinedOutCount: Math.max(dinedOutPlans.length, st.dineOutLogs.length),
      skippedCount: st.mealPlans.filter(p => p.status === 'skipped').length,
      estimatedSavedFoodValueIdr,
      estimatedTotalSavingsIdr: cookSavingsVsWarungIdr + estimatedSavedFoodValueIdr,
      cookSavingsVsWarungIdr,
      avgWarungPricePerServingIdr,
      urgentSavedCount,
      savedFoodUnitValueIdr
    },
    tiredMode: {
      fastRecipe: {
        id: 'fast-1',
        title: 'Nasi Telur Dadar Kecap 7 Menit',
        description: 'Super cepat untuk hari capek.',
        matchedIngredients: ['Telur Ayam'],
        additionalIngredients: ['Kecap Manis'],
        prepTime: '7 Menit',
        difficulty: 'Mudah',
        servings: 1,
        steps: ['Kocok telur.', 'Goreng sebentar dan tuang kecap.'],
        source: 'Curated'
      },
      affordablePlaces,
      remainingDineOutBudgetIdr: remainingDine
    },
    affordablePlaces,
    weeklySyncDue: isPro && !st.preferences.lastWeeklySyncAt,
    transactions: state.paymentTransactions.filter(t => t.userId === st.userId)
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function toPublicUser(u: MockStoredUser): User {
  const { password: _unused, tokenVersion, avatar, ...rest } = u;
  return {
    ...rest,
    ...(avatar ? { avatar } : {}),
    tokenVersion
  };
}

function issueMockToken(user: MockStoredUser): string {
  return `mock-token:${user.id}:v${user.tokenVersion}`;
}

function getHeader(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  const h = new Headers(headers);
  return h.get(name);
}

function getAuthenticatedUser(init?: RequestInit): MockStoredUser | null {
  const authHeader = getHeader(init?.headers, 'Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const match = token.match(/^mock-token:([^:]+):v(\d+)$/);
  if (!match) return null;
  const [, userId, verRaw] = match;
  const user = state.users.find(u => u.id === userId);
  if (!user || Number(verRaw) !== user.tokenVersion) return null;
  return user;
}

function requireAdminUser(init?: RequestInit): { user?: MockStoredUser; errorResponse?: Response } {
  const authUser = getAuthenticatedUser(init);
  if (!authUser) {
    return { errorResponse: jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401) };
  }
  if (authUser.role !== 'admin') {
    return { errorResponse: jsonResponse({ success: false, error: 'Akses ditolak. Khusus Administrator.' }, 403) };
  }
  return { user: authUser };
}

async function sha512Hex(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-512', encoded);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function parseJsonBody(init?: RequestInit): Record<string, unknown> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    const parsed = JSON.parse(init.body);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function mockApiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const urlStr =
    typeof input === 'string'
      ? input
      : input instanceof URL
      ? input.toString()
      : input.url;

  const parsedUrl = new URL(urlStr, 'http://localhost');
  if (!parsedUrl.pathname.startsWith('/api/v1/')) {
    return originalFetch(input, init);
  }

  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const path = parsedUrl.pathname;

  if (method === 'GET' && path === '/api/v1/health') {
    return jsonResponse({
      success: true,
      status: 'ok',
      service: 'bemas-api',
      database: 'connected',
      aiServerKeyConfigured: state.aiServerKeyConfigured,
      timestamp: new Date().toISOString()
    });
  }

  if (method === 'GET' && path === '/api/v1/ai/status') {
    return jsonResponse({ success: true, serverKeyConfigured: state.aiServerKeyConfigured });
  }

  if (method === 'GET' && path === '/api/v1/ai/models') {
    const clientKey =
      getHeader(init?.headers, 'x-gemini-api-key') || getHeader(init?.headers, 'x-goog-api-key');
    if (!clientKey && !state.aiServerKeyConfigured) {
      return jsonResponse(
        { success: false, code: 'NO_API_KEY', models: [], error: 'Kunci Gemini AI server belum dikonfigurasi.' },
        503
      );
    }
    return jsonResponse({
      success: true,
      source: 'mock',
      models: ['gemini-flash-lite-latest', 'gemini-2.5-flash']
    });
  }

  if (method === 'POST' && path === '/api/v1/ai/generate') {
    const clientKey =
      (getHeader(init?.headers, 'x-gemini-api-key') || getHeader(init?.headers, 'x-goog-api-key') || '').trim();
    const activeKey = clientKey || (state.aiServerKeyConfigured ? 'mock-server-gemini-key' : '');
    if (!activeKey) {
      return jsonResponse(
        {
          success: false,
          code: 'NO_API_KEY',
          error: 'Kunci Gemini AI server belum dikonfigurasi. Gunakan mode lokal.'
        },
        503
      );
    }
    const authUser = getAuthenticatedUser(init);
    if (!clientKey && !authUser) {
      return jsonResponse(
        {
          success: false,
          code: 'AUTH_REQUIRED',
          error: 'Silakan masuk terlebih dahulu untuk menggunakan layanan AI server, atau masukkan Gemini API Key Anda sendiri.'
        },
        401
      );
    }
    const body = parseJsonBody(init);
    const payload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : Array.isArray(body.contents)
        ? { contents: body.contents }
        : null;
    if (!payload || !Array.isArray(payload.contents) || payload.contents.length === 0) {
      return jsonResponse({ success: false, error: 'Payload permintaan AI tidak valid.' }, 400);
    }
    if (authUser) {
      const st = getOrInitProState(authUser.id);
      const dailyLimit = st.planTier === 'free' ? 5 : 20;
      if (st.usage.dailyAiUsed >= dailyLimit) {
        return jsonResponse(
          {
            success: false,
            code: 'AI_QUOTA_EXCEEDED',
            error: 'Kuota harian Resep AI tercapai. Tingkatkan ke BEMAS Pro untuk batas lebih tinggi.'
          },
          429
        );
      }
      st.usage.dailyAiUsed += 1;
      st.updatedAt = new Date().toISOString();
      state.proStates.set(authUser.id, st);
    }
    return jsonResponse({
      candidates: [
        {
          content: {
            parts: [{ text: 'OK' }]
          }
        }
      ]
    });
  }

  const aiCacheGetMatch = path.match(/^\/api\/v1\/ai\/cache\/([^/]+)$/);
  if (method === 'GET' && aiCacheGetMatch) {
    const cacheKey = decodeURIComponent(aiCacheGetMatch[1]);
    const entry = state.aiCache.get(cacheKey);
    if (!entry || (entry.expiresAt !== null && entry.expiresAt <= Date.now())) {
      return jsonResponse({ success: false, error: 'Cache tidak ditemukan.' }, 404);
    }
    return jsonResponse({ success: true, entry: structuredClone(entry) });
  }

  if (method === 'POST' && path === '/api/v1/ai/cache') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    }
    const body = parseJsonBody(init);
    const cleanCacheKey = typeof body.cacheKey === 'string' ? sanitizeText(body.cacheKey).slice(0, 160) : '';
    const recipes = body.recipes;
    if (cleanCacheKey.length < 2 || !Array.isArray(recipes) || recipes.length === 0 || recipes.length > 12) {
      return jsonResponse({ success: false, error: 'Data cache resep tidak valid.' }, 400);
    }
    const sanitizedRecipes: Recipe[] = [];
    for (const raw of recipes) {
      const r = raw as Record<string, unknown> | null;
      const id = r && typeof r.id === 'string' ? sanitizeText(r.id) : '';
      const title = r && typeof r.title === 'string' ? sanitizeText(r.title) : '';
      const steps =
        r && Array.isArray(r.steps)
          ? r.steps.map(s => sanitizeText(String(s || ''))).filter(Boolean)
          : [];
      if (!id || title.length < 2 || steps.length === 0) {
        return jsonResponse(
          { success: false, error: 'Setiap resep cache wajib memiliki id, title, dan langkah memasak yang valid.' },
          400
        );
      }
      sanitizedRecipes.push({
        ...(r as unknown as Recipe),
        id,
        title,
        steps
      });
    }
    const existing = state.aiCache.get(cleanCacheKey);
    if (existing && (!existing.expiresAt || existing.expiresAt > Date.now()) && authUser.role !== 'admin') {
      return jsonResponse({ success: true, cached: true }, 200);
    }
    const maxTtlMs = 7 * DAY_MS;
    const rawExp = typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt) ? body.expiresAt : Date.now() + maxTtlMs;
    state.aiCache.set(cleanCacheKey, {
      cacheKey: cleanCacheKey,
      ingredientsKey: sanitizeText(String(body.ingredientsKey || '')).slice(0, 512),
      recipes: structuredClone(sanitizedRecipes),
      modelUsed: sanitizeText(String(body.modelUsed || 'BEMAS AI')).slice(0, 80),
      createdAt: new Date().toISOString(),
      expiresAt: Math.min(rawExp, Date.now() + maxTtlMs)
    });
    return jsonResponse({ success: true }, 201);
  }

  if (method === 'POST' && path === '/api/v1/auth/register') {
    const body = parseJsonBody(init);
    const name = sanitizeText(String(body.name || ''));
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = String(body.role || 'user');

    if (name.length < 2) {
      return jsonResponse({ success: false, error: 'Nama lengkap minimal 2 karakter.' }, 400);
    }
    if (!isValidEmail(email)) {
      return jsonResponse({ success: false, error: 'Format alamat email tidak valid.' }, 400);
    }
    if (role !== 'user') {
      return jsonResponse(
        { success: false, error: 'Registrasi publik hanya tersedia untuk akun Pengguna Umum (user).' },
        403
      );
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      return jsonResponse({ success: false, error: pwErr }, 400);
    }
    if (state.users.some(u => u.email.toLowerCase() === email)) {
      return jsonResponse({ success: false, error: 'Email sudah digunakan oleh akun lain.' }, 409);
    }

    const created: MockStoredUser = {
      id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      email,
      role: 'user',
      password,
      tokenVersion: 0,
      createdAt: new Date().toISOString()
    };
    state.users.push(created);
    return jsonResponse({ success: true, user: toPublicUser(created) }, 201);
  }

  if (method === 'POST' && path === '/api/v1/auth/login') {
    const body = parseJsonBody(init);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return jsonResponse({ success: false, error: 'Email dan kata sandi wajib diisi.' }, 400);
    }
    if (!isValidEmail(email)) {
      return jsonResponse({ success: false, error: 'Format alamat email tidak valid.' }, 400);
    }

    const now = Date.now();
    const attempt = state.loginAttempts.get(email);
    if (attempt?.lockedUntil && attempt.lockedUntil > now) {
      return jsonResponse(
        {
          success: false,
          error: 'Akun diblokir sementara karena terlalu banyak percobaan gagal. Silakan coba lagi nanti.',
          lockedUntil: attempt.lockedUntil,
          remainingAttempts: 0
        },
        429
      );
    }

    const user = state.users.find(u => u.email.toLowerCase() === email);
    if (!user || user.password !== password) {
      const prev = attempt && attempt.lockedUntil && attempt.lockedUntil <= now ? 0 : attempt?.attemptCount ?? 0;
      const nextCount = prev + 1;
      const lockedUntil = nextCount >= 5 ? now + 15 * 60 * 1000 : null;
      state.loginAttempts.set(email, { attemptCount: nextCount, lockedUntil });
      const remainingAttempts = Math.max(0, 5 - nextCount);

      if (lockedUntil) {
        return jsonResponse(
          {
            success: false,
            error:
              'Terlalu banyak percobaan login gagal (5x). Akun diblokir sementara selama 15 menit sesuai kebijakan keamanan.',
            lockedUntil,
            remainingAttempts: 0
          },
          429
        );
      }

      return jsonResponse(
        {
          success: false,
          error: `Email atau kata sandi salah. Sisa percobaan: ${remainingAttempts}x.`,
          remainingAttempts
        },
        401
      );
    }

    state.loginAttempts.delete(email);
    return jsonResponse({
      success: true,
      user: toPublicUser(user),
      token: issueMockToken(user)
    });
  }

  if (method === 'GET' && path === '/api/v1/auth/me') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Sesi login tidak valid atau kedaluwarsa.' }, 401);
    }
    return jsonResponse({ success: true, user: toPublicUser(authUser) });
  }

  if (method === 'PATCH' && path === '/api/v1/auth/profile') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    }
    const body = parseJsonBody(init);
    const cleanName = sanitizeText(String(body.name || ''));
    if (cleanName.length < 2 || cleanName.length > 120) {
      return jsonResponse({ success: false, error: 'Nama lengkap harus antara 2 sampai 120 karakter.' }, 400);
    }
    authUser.name = cleanName;
    return jsonResponse({ success: true, user: toPublicUser(authUser) });
  }

  if (method === 'PATCH' && path === '/api/v1/auth/password') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    }
    const body = parseJsonBody(init);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const nextPass = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword || currentPassword.length > 128) {
      return jsonResponse(
        { success: false, error: currentPassword ? 'Kata sandi saat ini tidak sesuai.' : 'Kata sandi saat ini wajib diisi.' },
        currentPassword ? 401 : 400
      );
    }
    const pwErr = validatePasswordStrength(nextPass);
    if (pwErr) {
      return jsonResponse({ success: false, error: pwErr }, 400);
    }
    if (currentPassword !== authUser.password) {
      return jsonResponse({ success: false, error: 'Kata sandi saat ini tidak sesuai.' }, 401);
    }
    authUser.password = nextPass;
    authUser.tokenVersion += 1;
    return jsonResponse({
      success: true,
      message: 'Kata sandi berhasil diperbarui.',
      user: toPublicUser(authUser),
      token: issueMockToken(authUser)
    });
  }

  if (method === 'POST' && path === '/api/v1/auth/forgot-password') {
    const body = parseJsonBody(init);
    const email = String(body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      return jsonResponse({ success: false, error: 'Format alamat email tidak valid.' }, 400);
    }
    const user = state.users.find(u => u.email.toLowerCase() === email);
    if (user) {
      for (const t of state.resetTokens) {
        if (t.userId === user.id && !t.used) t.used = true;
      }
      const hexPart = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(64, 'a').slice(0, 64);
      lastMockResetToken = hexPart;
      state.resetTokens.push({
        userId: user.id,
        token: hexPart,
        expiresAt: Date.now() + 30 * 60 * 1000,
        used: false
      });
    }
    return jsonResponse({
      success: true,
      message: 'Jika alamat email terdaftar di sistem BEMAS, instruksi pemulihan kata sandi telah dikirimkan.'
    });
  }

  if (method === 'POST' && path === '/api/v1/auth/reset-password') {
    const body = parseJsonBody(init);
    const token = String(body.token || '').trim();
    const newPassword = String(body.newPassword || '');
    if (token.length < 32 || !/^[a-f0-9]{64}$/i.test(token)) {
      return jsonResponse({ success: false, error: 'Tautan atau token reset kata sandi tidak valid.' }, 400);
    }
    if (
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      return jsonResponse(
        { success: false, error: 'Kata sandi wajib minimal 8 karakter dengan huruf besar, huruf kecil, dan angka.' },
        400
      );
    }
    const entry = state.resetTokens.find(t => t.token === token && !t.used && t.expiresAt > Date.now());
    if (!entry) {
      return jsonResponse(
        { success: false, error: 'Tautan reset kata sandi tidak valid, sudah digunakan, atau telah kedaluwarsa.' },
        400
      );
    }
    const user = state.users.find(u => u.id === entry.userId);
    if (!user) {
      return jsonResponse({ success: false, error: 'Akun tidak ditemukan.' }, 404);
    }
    entry.used = true;
    user.password = newPassword;
    user.tokenVersion += 1;
    state.loginAttempts.delete(user.email.toLowerCase());
    return jsonResponse({
      success: true,
      message: 'Kata sandi berhasil diperbarui. Silakan masuk menggunakan kata sandi baru Anda.'
    });
  }

  if (method === 'GET' && path === '/api/v1/places') {
    const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
    const category = (parsedUrl.searchParams.get('category') || '').trim();
    const priceRange = (parsedUrl.searchParams.get('priceRange') || '').trim();
    const sort = (parsedUrl.searchParams.get('sort') || 'default').trim();
    const latRaw = parsedUrl.searchParams.get('lat');
    const lngRaw = parsedUrl.searchParams.get('lng');
    const lat = latRaw !== null ? Number(latRaw) : null;
    const lng = lngRaw !== null ? Number(lngRaw) : null;
    const hasCoords = lat !== null && lng !== null && isValidCoordinate(lat, lng);

    let list: Array<CulinaryPlace & { distanceKm?: number }> = state.places
      .filter(p => !p.deletedAt)
      .map(p => ({ ...p, menuList: p.menuList.map(m => ({ ...m })) }));

    if (q) {
      list = list.filter(p => {
        const menuText = p.menuList.map(m => m.name.toLowerCase()).join(' ');
        return (
          p.name.toLowerCase().includes(q) ||
          p.address.toLowerCase().includes(q) ||
          p.featuredMenu.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          menuText.includes(q)
        );
      });
    }
    if (category && category !== 'Semua') {
      list = list.filter(p => p.category === category);
    }
    if (priceRange && priceRange !== 'Semua Harga') {
      list = list.filter(p => p.priceRange === priceRange);
    }
    if (hasCoords) {
      list = list.map(p => ({
        ...p,
        distanceKm: calculateDistance(lat!, lng!, p.lat, p.lng)
      }));
    }
    if (sort === 'nearest' && hasCoords) {
      list.sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
    } else if (sort === 'rating') {
      list.sort((a, b) => b.rating - a.rating);
    }

    return jsonResponse({ success: true, places: list });
  }

  if (path.startsWith('/api/v1/admin/')) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    }
    if (authUser.role !== 'admin') {
      return jsonResponse({ success: false, error: 'Akses ditolak. Khusus Administrator.' }, 403);
    }

    if (method === 'GET' && path === '/api/v1/admin/places') {
      const includeDeleted = parsedUrl.searchParams.get('includeDeleted') === 'true';
      const places = state.places
        .filter(p => includeDeleted || !p.deletedAt)
        .map(p => ({ ...p, menuList: p.menuList.map(m => ({ ...m })) }));
      return jsonResponse({ success: true, places, usersCount: state.users.length });
    }

    if (method === 'POST' && path === '/api/v1/admin/places') {
      const body = parseJsonBody(init);
      if (
        body.lat === '' ||
        body.lat === null ||
        body.lat === undefined ||
        body.lng === '' ||
        body.lng === null ||
        body.lng === undefined
      ) {
        return jsonResponse({ success: false, error: 'Format koordinat latitude/longitude tidak valid.' }, 400);
      }
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      if (!isValidCoordinate(lat, lng)) {
        return jsonResponse({ success: false, error: 'Format koordinat latitude/longitude tidak valid.' }, 400);
      }
      const category = body.category as CulinaryPlace['category'];
      if (!VALID_CATEGORIES.includes(category)) {
        return jsonResponse({ success: false, error: 'Kategori tempat kuliner tidak valid.' }, 400);
      }
      const priceRange = (body.priceRange as CulinaryPlace['priceRange']) || 'Murah';
      if (!VALID_PRICE_RANGES.includes(priceRange)) {
        return jsonResponse({ success: false, error: 'Rentang harga tidak valid.' }, 400);
      }
      const cleanName = sanitizeText(String(body.name || ''));
      const cleanAddress = sanitizeText(String(body.address || ''));
      const cleanHours = sanitizeText(String(body.operatingHours || ''));
      const featuredMenu = sanitizeText(String(body.featuredMenu || ''));
      if (cleanName.length < 2 || cleanAddress.length < 4 || cleanHours.length < 3 || featuredMenu.length < 2) {
        return jsonResponse(
          { success: false, error: 'Data teks tempat kuliner tidak valid atau mengandung karakter terlarang.' },
          400
        );
      }
      const id = `place-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const rawMenus = Array.isArray(body.menuList) ? body.menuList : [];
      const fallbackPrice = priceRange === 'Mahal' ? 55000 : priceRange === 'Sedang' ? 28000 : 15000;
      const cleanedMenus: MenuItem[] = rawMenus
        .map((m: Record<string, unknown>, idx) => ({
          id: `${id}-m-${Date.now().toString(36)}-${idx}`.slice(0, 64),
          name: sanitizeText(String(m.name || '')),
          price: Math.max(0, Math.round(Number(m.price) || 0)),
          ...(m.description ? { description: sanitizeText(String(m.description)) } : {}),
          ...(m.isPopular ? { isPopular: true } : {})
        }))
        .filter(item => item.name.length > 0);
      const menuList: MenuItem[] =
        cleanedMenus.length > 0
          ? cleanedMenus
          : [
              {
                id: `${id}-m-${Date.now().toString(36)}-0`,
                name: featuredMenu,
                price: fallbackPrice,
                description: 'Menu unggulan',
                isPopular: true
              }
            ];
      const cleanPhone = typeof body.phone === 'string' ? sanitizeText(body.phone) : '';
      const created: CulinaryPlace = {
        id,
        name: cleanName,
        category,
        address: cleanAddress,
        lat,
        lng,
        operatingHours: cleanHours,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        featuredMenu,
        priceRange,
        imageUrl: sanitizeImageUrl(typeof body.imageUrl === 'string' ? body.imageUrl : undefined),
        isVerified: body.isVerified !== undefined ? Boolean(body.isVerified) : true,
        rating: 4.5,
        reviewsCount: 0,
        deletedAt: null,
        menuList
      };
      state.places.unshift(created);
      return jsonResponse({ success: true, place: created }, 201);
    }

    if (method === 'GET' && path === '/api/v1/admin/osm/nearby') {
      const latParam = parsedUrl.searchParams.get('lat');
      const lngParam = parsedUrl.searchParams.get('lng');
      const radiusParam = parsedUrl.searchParams.get('radius');
      const lat = latParam !== null ? Number(latParam) : -1.1525;
      const lng = lngParam !== null ? Number(lngParam) : 116.863;
      const rawRadius = radiusParam !== null ? Number(radiusParam) : 3000;
      if (!isValidCoordinate(lat, lng) || !Number.isFinite(rawRadius)) {
        return jsonResponse({ success: false, error: 'Parameter koordinat atau radius pencarian tidak valid.' }, 400);
      }
      const radiusMeters = Math.min(10000, Math.max(500, Math.round(rawRadius)));
      return jsonResponse({
        success: true,
        origin: { lat, lng },
        radiusMeters,
        source: 'fallback',
        total: 0,
        candidates: []
      });
    }

    if (method === 'GET' && path === '/api/v1/admin/geocode/search') {
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      if (q.length < 2) {
        return jsonResponse({ success: false, error: 'Masukkan minimal 2 karakter untuk mencari alamat.' }, 400);
      }
      return jsonResponse({
        success: true,
        results: [
          {
            displayName: `${q}, Karang Joang, Balikpapan Utara, Kalimantan Timur`,
            lat: -1.1525,
            lng: 116.863
          }
        ]
      });
    }

    if (method === 'GET' && path === '/api/v1/admin/geocode/reverse') {
      const lat = Number(parsedUrl.searchParams.get('lat'));
      const lng = Number(parsedUrl.searchParams.get('lng'));
      if (!isValidCoordinate(lat, lng)) {
        return jsonResponse({ success: false, error: 'Koordinat tidak valid.' }, 400);
      }
      return jsonResponse({
        success: true,
        address: `Jl. Soekarno Hatta, Balikpapan (${lat.toFixed(4)}, ${lng.toFixed(4)})`
      });
    }

    const patchPlaceMatch = path.match(/^\/api\/v1\/admin\/places\/([^/]+)$/);
    if (method === 'PATCH' && patchPlaceMatch) {
      const id = decodeURIComponent(patchPlaceMatch[1]);
      const idx = state.places.findIndex(p => p.id === id && !p.deletedAt);
      if (idx === -1) {
        return jsonResponse({ success: false, error: 'Data tempat kuliner tidak ditemukan.' }, 404);
      }
      const body = parseJsonBody(init);
      const next = { ...state.places[idx] };
      if (body.name !== undefined) {
        const cleanName = sanitizeText(String(body.name));
        if (cleanName.length < 2) {
          return jsonResponse({ success: false, error: 'Pembaruan data teks tempat kuliner terlalu pendek setelah sanitasi.' }, 400);
        }
        next.name = cleanName;
      }
      if (body.category !== undefined) {
        if (!VALID_CATEGORIES.includes(body.category as CulinaryPlace['category'])) {
          return jsonResponse({ success: false, error: 'Kategori tempat kuliner tidak valid.' }, 400);
        }
        next.category = body.category as CulinaryPlace['category'];
      }
      if (body.address !== undefined) {
        const cleanAddr = sanitizeText(String(body.address));
        if (cleanAddr.length < 4) {
          return jsonResponse({ success: false, error: 'Pembaruan data teks tempat kuliner terlalu pendek setelah sanitasi.' }, 400);
        }
        next.address = cleanAddr;
      }
      if (body.lat !== undefined) {
        if (body.lat === '' || body.lat === null || !isValidCoordinate(Number(body.lat), 0)) {
          return jsonResponse({ success: false, error: 'Format koordinat latitude tidak valid.' }, 400);
        }
        next.lat = Number(body.lat);
      }
      if (body.lng !== undefined) {
        if (body.lng === '' || body.lng === null || !isValidCoordinate(0, Number(body.lng))) {
          return jsonResponse({ success: false, error: 'Format koordinat longitude tidak valid.' }, 400);
        }
        next.lng = Number(body.lng);
      }
      if (body.operatingHours !== undefined) {
        const cleanHours = sanitizeText(String(body.operatingHours));
        if (cleanHours.length < 3) {
          return jsonResponse({ success: false, error: 'Pembaruan data teks tempat kuliner terlalu pendek setelah sanitasi.' }, 400);
        }
        next.operatingHours = cleanHours;
      }
      if (body.phone !== undefined) {
        const cleanPhone = sanitizeText(String(body.phone));
        if (cleanPhone) next.phone = cleanPhone;
        else delete next.phone;
      }
      if (body.featuredMenu !== undefined) {
        const cleanMenu = sanitizeText(String(body.featuredMenu));
        if (cleanMenu.length < 2) {
          return jsonResponse({ success: false, error: 'Pembaruan data teks tempat kuliner terlalu pendek setelah sanitasi.' }, 400);
        }
        next.featuredMenu = cleanMenu;
      }
      if (body.priceRange !== undefined) {
        if (!VALID_PRICE_RANGES.includes(body.priceRange as CulinaryPlace['priceRange'])) {
          return jsonResponse({ success: false, error: 'Rentang harga tidak valid.' }, 400);
        }
        next.priceRange = body.priceRange as CulinaryPlace['priceRange'];
      }
      if (body.imageUrl !== undefined) next.imageUrl = sanitizeImageUrl(String(body.imageUrl));
      if (body.isVerified !== undefined) next.isVerified = Boolean(body.isVerified);
      if (Array.isArray(body.menuList)) {
        const ownedIds = new Set(state.places[idx].menuList.map(m => m.id));
        const usedIds = new Set<string>();
        next.menuList = body.menuList
          .map((m: Record<string, unknown>, mIdx) => {
            const rawId = typeof m.id === 'string' && m.id.trim() ? sanitizeText(m.id) : '';
            const safeId =
              rawId && ownedIds.has(rawId) && !usedIds.has(rawId)
                ? rawId
                : `${id}-m-${Date.now().toString(36)}-${mIdx}`.slice(0, 64);
            usedIds.add(safeId);
            return {
              id: safeId,
              name: sanitizeText(String(m.name || '')),
              price: Math.max(0, Math.round(Number(m.price) || 0)),
              ...(m.description ? { description: sanitizeText(String(m.description)) } : {}),
              ...(m.isPopular ? { isPopular: true } : {})
            };
          })
          .filter(m => m.name.length > 0);
      }
      state.places[idx] = next;
      return jsonResponse({ success: true, place: next });
    }

    if (method === 'DELETE' && patchPlaceMatch) {
      const id = decodeURIComponent(patchPlaceMatch[1]);
      const found = state.places.find(p => p.id === id && !p.deletedAt);
      if (!found) {
        return jsonResponse({ success: false, error: 'Data tempat kuliner tidak ditemukan.' }, 404);
      }
      found.deletedAt = new Date().toISOString();
      return jsonResponse({ success: true, deletedId: id });
    }

    const restoreMatch = path.match(/^\/api\/v1\/admin\/places\/([^/]+)\/restore$/);
    if (method === 'POST' && restoreMatch) {
      const id = decodeURIComponent(restoreMatch[1]);
      const found = state.places.find(p => p.id === id && Boolean(p.deletedAt));
      if (!found) {
        return jsonResponse({ success: false, error: 'Data kuliner tidak ditemukan atau belum dihapus.' }, 404);
      }
      found.deletedAt = null;
      return jsonResponse({ success: true, place: found });
    }

    if (method === 'GET' && path === '/api/v1/admin/reports') {
      const status = parsedUrl.searchParams.get('status');
      const reports = (status ? state.reports.filter(r => r.status === status) : [...state.reports])
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(r => ({ ...r, repliedBy: r.repliedBy ?? null, repliedAt: r.repliedAt ?? null }));
      return jsonResponse({ success: true, reports });
    }

    const replyMatch = path.match(/^\/api\/v1\/admin\/reports\/([^/]+)\/reply$/);
    if (method === 'PATCH' && replyMatch) {
      const id = decodeURIComponent(replyMatch[1]);
      const found = state.reports.find(r => r.id === id);
      if (!found) {
        return jsonResponse({ success: false, error: 'Laporan kendala tidak ditemukan.' }, 404);
      }
      const body = parseJsonBody(init);
      const replyText = sanitizeText(String(body.adminReply || ''));
      if (replyText.length < 3) {
        return jsonResponse({ success: false, error: 'Balasan admin minimal 3 karakter.' }, 400);
      }
      const nextStatus: IssueReportStatus =
        body.status === 'Baru' || body.status === 'Diproses' || body.status === 'Selesai'
          ? body.status
          : 'Selesai';
      const nowIso = new Date().toISOString();
      found.status = nextStatus;
      found.adminReply = replyText;
      found.repliedBy = authUser.id;
      found.repliedAt = nowIso;
      found.emailSentAt = nowIso;
      found.updatedAt = nowIso;
      return jsonResponse({
        success: true,
        report: { ...found },
        emailSent: true,
        emailProvider: 'log-fallback'
      });
    }
  }

  if (path.startsWith('/api/v1/favorites/')) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Silakan login terlebih dahulu.' }, 401);
    }

    if (method === 'GET' && path === '/api/v1/favorites/recipes') {
      return jsonResponse({ success: true, recipes: [...(state.favoriteRecipes.get(authUser.id) ?? [])] });
    }

    if (method === 'POST' && path === '/api/v1/favorites/recipes/toggle') {
      const body = parseJsonBody(init);
      const recipe = body.recipe as Recipe | undefined;
      if (!recipe || !recipe.id || !recipe.title) {
        return jsonResponse({ success: false, error: 'Data resep favorit tidak valid.' }, 400);
      }
      const list = state.favoriteRecipes.get(authUser.id) ?? [];
      const idx = list.findIndex(r => r.id === recipe.id);
      if (idx >= 0) {
        list.splice(idx, 1);
        state.favoriteRecipes.set(authUser.id, list);
        return jsonResponse({ success: true, favorited: false, recipe });
      }
      list.unshift(recipe);
      state.favoriteRecipes.set(authUser.id, list);
      return jsonResponse({ success: true, favorited: true, recipe });
    }

    const delRecipeMatch = path.match(/^\/api\/v1\/favorites\/recipes\/([^/]+)$/);
    if (method === 'DELETE' && delRecipeMatch) {
      const recipeId = decodeURIComponent(delRecipeMatch[1]);
      const list = state.favoriteRecipes.get(authUser.id) ?? [];
      const next = list.filter(r => r.id !== recipeId);
      const removed = next.length !== list.length;
      state.favoriteRecipes.set(authUser.id, next);
      return jsonResponse({ success: true, removed });
    }

    if (method === 'GET' && path === '/api/v1/favorites/places') {
      const ids = state.favoritePlaces.get(authUser.id) ?? [];
      const places = ids
        .map(id => state.places.find(p => p.id === id && !p.deletedAt))
        .filter((p): p is CulinaryPlace => Boolean(p));
      return jsonResponse({ success: true, places });
    }

    if (method === 'POST' && path === '/api/v1/favorites/places/toggle') {
      const body = parseJsonBody(init);
      const placeId = String(body.placeId || '').trim();
      const place = state.places.find(p => p.id === placeId && !p.deletedAt);
      if (!place) {
        return jsonResponse({ success: false, error: 'Tempat kuliner tidak ditemukan.' }, 404);
      }
      const ids = state.favoritePlaces.get(authUser.id) ?? [];
      const idx = ids.indexOf(placeId);
      if (idx >= 0) {
        ids.splice(idx, 1);
        state.favoritePlaces.set(authUser.id, ids);
        return jsonResponse({ success: true, favorited: false, place });
      }
      ids.unshift(placeId);
      state.favoritePlaces.set(authUser.id, ids);
      return jsonResponse({ success: true, favorited: true, place });
    }

    const delPlaceMatch = path.match(/^\/api\/v1\/favorites\/places\/([^/]+)$/);
    if (method === 'DELETE' && delPlaceMatch) {
      const placeId = decodeURIComponent(delPlaceMatch[1]);
      const ids = state.favoritePlaces.get(authUser.id) ?? [];
      const next = ids.filter(id => id !== placeId);
      const removed = next.length !== ids.length;
      state.favoritePlaces.set(authUser.id, next);
      return jsonResponse({ success: true, removed });
    }
  }

  if (method === 'POST' && path === '/api/v1/reports') {
    const authUser = getAuthenticatedUser(init);
    const body = parseJsonBody(init);
    const name = sanitizeText(String(body.name || ''));
    const email = String(body.email || '').trim().toLowerCase();
    const subject = sanitizeText(String(body.subject || ''));
    const description = sanitizeText(String(body.description || ''));
    const rawCategory = String(body.category || '').trim() as IssueReportCategory;

    if (name.length < 2) {
      return jsonResponse({ success: false, error: 'Nama pelapor minimal 2 karakter.' }, 400);
    }
    if (!isValidEmail(email)) {
      return jsonResponse({ success: false, error: 'Format email pelapor tidak valid.' }, 400);
    }
    if (subject.length < 3) {
      return jsonResponse({ success: false, error: 'Subjek kendala minimal 3 karakter.' }, 400);
    }
    if (description.length < 8) {
      return jsonResponse({ success: false, error: 'Deskripsi kendala wajib diisi (minimal 8 karakter).' }, 400);
    }

    const category = VALID_REPORT_CATEGORIES.includes(rawCategory)
      ? rawCategory
      : 'Saran & Lainnya';
    const now = new Date().toISOString();
    const report: IssueReport = {
      id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: authUser?.id ?? null,
      name,
      email,
      category,
      subject,
      description,
      status: 'Baru',
      createdAt: now,
      updatedAt: now
    };
    state.reports.unshift(report);
    return jsonResponse({ success: true, report }, 201);
  }

  if (method === 'GET' && path === '/api/v1/reports/my') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) {
      return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    }
    const reports = state.reports
      .filter(r => r.userId === authUser.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(r => ({ ...r, repliedBy: r.repliedBy ?? null, repliedAt: r.repliedAt ?? null }));
    return jsonResponse({ success: true, reports });
  }

  // --- PRO KITCHEN & BILLING SANDBOX ENDPOINTS ---
  if (method === 'GET' && path === '/api/v1/pro/state') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    return jsonResponse(buildMockProOverview(getOrInitProState(authUser.id)));
  }

  if (method === 'POST' && path === '/api/v1/pro/onboarding') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const body = parseJsonBody(init);
    const st = getOrInitProState(authUser.id);
    const defaultServings = parseStrictNumber(body.defaultServings);
    const weeklyBudgetIdr = parseStrictNumber(body.weeklyBudgetIdr);
    const dineOutBudgetIdr = parseStrictNumber(body.dineOutBudgetIdr);
    const maxCookMinutes = parseStrictNumber(body.maxCookMinutes);
    if (!Number.isInteger(defaultServings) || defaultServings < 1 || defaultServings > 15) {
      return jsonResponse({ success: false, error: 'Jumlah porsi harus antara 1 sampai 15 orang.' }, 400);
    }
    const minWeekly = defaultServings * 7 * 7000;
    if (!Number.isFinite(weeklyBudgetIdr) || weeklyBudgetIdr < minWeekly || weeklyBudgetIdr > 10_000_000) {
      return jsonResponse(
        {
          success: false,
          error:
            weeklyBudgetIdr > 10_000_000
              ? 'Budget mingguan maksimal Rp 10.000.000.'
              : `Budget mingguan minimal Rp ${minWeekly.toLocaleString('id-ID')}.`
        },
        400
      );
    }
    if (!Number.isFinite(dineOutBudgetIdr) || dineOutBudgetIdr < 0) {
      return jsonResponse({ success: false, error: 'Budget makan di luar harus berupa angka valid minimal Rp 0.' }, 400);
    }
    const roundedWeekly = Math.round(weeklyBudgetIdr);
    const roundedDineOut = Math.round(dineOutBudgetIdr);
    if (roundedDineOut >= roundedWeekly) {
      return jsonResponse(
        { success: false, error: 'Budget makan di luar harus lebih kecil dari total budget mingguan.' },
        400
      );
    }
    const minCook = defaultServings * 3 * 7000;
    if (roundedWeekly - roundedDineOut < minCook) {
      return jsonResponse(
        {
          success: false,
          error: `Budget makan di luar terlalu besar sehingga sisa budget masak sendiri tidak mencukupi (minimal sisa Rp ${minCook.toLocaleString('id-ID')}).`
        },
        400
      );
    }
    if (!Number.isInteger(maxCookMinutes) || maxCookMinutes < 5 || maxCookMinutes > 180) {
      return jsonResponse({ success: false, error: 'Maksimal waktu masak harus antara 5 sampai 180 menit.' }, 400);
    }
    const initialIngredients: string[] = Array.isArray(body.initialIngredients)
      ? body.initialIngredients.map((v: unknown) => sanitizeText(String(v))).filter(Boolean).slice(0, 25)
      : typeof body.initialIngredientsText === 'string'
      ? body.initialIngredientsText
          .split(/[,;\n]/)
          .map((s: string) => sanitizeText(s))
          .filter(Boolean)
          .slice(0, 25)
      : [];
    const pantry =
      initialIngredients.length > 0
        ? upsertMockPantry(
            st.pantry,
            initialIngredients.map(name => ({ name, quantityLevel: 'full' as const, source: 'photo' as const }))
          )
        : [...st.pantry];
    const nextState: UserProState = {
      ...st,
      preferences: {
        ...st.preferences,
        onboardingCompleted: true,
        weeklyBudgetIdr: roundedWeekly,
        dineOutBudgetIdr: roundedDineOut,
        defaultServings,
        maxCookMinutes,
        cookingTools: Array.isArray(body.cookingTools)
          ? body.cookingTools.map(v => sanitizeText(String(v))).filter(Boolean).slice(0, 10)
          : st.preferences.cookingTools,
        dietaryRestrictions: Array.isArray(body.dietaryRestrictions)
          ? body.dietaryRestrictions.map(v => sanitizeText(String(v))).filter(Boolean).slice(0, 10)
          : []
      },
      pantry,
      shoppingList: recomputeMockShoppingList(st.mealPlans, pantry, st.shoppingList),
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/trial/start') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'pro') {
      return jsonResponse({ success: false, error: 'Akun Anda sudah memiliki paket BEMAS Pro aktif.' }, 400);
    }
    if (st.trialUsed) {
      return jsonResponse({ success: false, error: 'Masa uji coba gratis 7 hari sudah pernah digunakan pada akun ini.' }, 400);
    }
    const nextState: UserProState = {
      ...st,
      planTier: 'trial',
      subscriptionStatus: 'trialing',
      activePackage: 'trial_7d',
      trialUsed: true,
      trialEndsAt: Date.now() + 7 * DAY_MS,
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  const QRIS_TTL_MS = 15 * 60 * 1000;
  const reconcileMockExpiry = (tx: PaymentTransaction): PaymentTransaction => {
    if (tx.status !== 'pending') return tx;
    const createdMs = Date.parse(tx.createdAt);
    if (Number.isFinite(createdMs) && Date.now() - createdMs >= QRIS_TTL_MS) {
      tx.status = 'expired';
    }
    return tx;
  };

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/checkout') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const body = parseJsonBody(init);
    if (body.packageId !== 'monthly_15k' && body.packageId !== 'semester_59k') {
      return jsonResponse({ success: false, error: 'Pilih paket bulanan (Rp 15.000) atau semester (Rp 59.000).' }, 400);
    }
    const packageId = body.packageId;
    const amountIdr = packageId === 'semester_59k' ? 59000 : 15000;
    state.paymentTransactions.filter(t => t.userId === authUser.id).forEach(reconcileMockExpiry);
    const activePending = state.paymentTransactions.filter(
      t => t.userId === authUser.id && t.status === 'pending'
    );
    const existingSame = activePending.find(t => t.packageId === packageId);
    if (existingSame) {
      activePending.filter(t => t.id !== existingSame.id).forEach(t => { t.status = 'cancelled'; });
      return jsonResponse({ success: true, transaction: existingSame, reused: true }, 200);
    }
    activePending.forEach(t => { t.status = 'cancelled'; });

    const txId = `tx-qris-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const tx: PaymentTransaction = {
      id: txId,
      userId: authUser.id,
      userName: authUser.name,
      userEmail: authUser.email,
      packageId,
      amountIdr,
      method: 'QRIS',
      status: 'pending',
      qrisCode: `BEMAS-QRIS|${packageId}|RP${amountIdr}|${txId}`,
      createdAt: new Date().toISOString(),
      paidAt: null
    };
    state.paymentTransactions.unshift(tx);
    return jsonResponse({ success: true, transaction: tx }, 201);
  }

  const settleMockTx = (tx: PaymentTransaction) => {
    const nowMs = Date.now();
    const paidAt = new Date(nowMs).toISOString();
    tx.status = 'paid';
    tx.paidAt = paidAt;
    const st = getOrInitProState(tx.userId);
    const durationDays = tx.packageId === 'semester_59k' ? 180 : 30;
    const baseExpiry =
      st.subscriptionEndsAt && st.subscriptionEndsAt > nowMs ? st.subscriptionEndsAt : nowMs;
    const nextState: UserProState = {
      ...st,
      planTier: 'pro',
      subscriptionStatus: 'active',
      activePackage: tx.packageId,
      subscriptionEndsAt: baseExpiry + durationDays * DAY_MS,
      cancelledAt: null,
      updatedAt: paidAt
    };
    state.proStates.set(tx.userId, nextState);
    return buildMockProOverview(nextState);
  };

  const txStatusMatch = path.match(/^\/api\/v1\/pro\/subscriptions\/transactions\/([^/]+)$/);
  if (method === 'GET' && txStatusMatch) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const txId = decodeURIComponent(txStatusMatch[1]);
    const tx = state.paymentTransactions.find(t => t.id === txId && t.userId === authUser.id);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi tidak ditemukan.' }, 404);
    reconcileMockExpiry(tx);
    if (tx.status === 'paid') {
      return jsonResponse({
        success: true,
        transaction: tx,
        overview: buildMockProOverview(getOrInitProState(authUser.id))
      });
    }
    return jsonResponse({ success: true, transaction: tx });
  }

  const txCancelMatch = path.match(/^\/api\/v1\/pro\/subscriptions\/transactions\/([^/]+)\/cancel$/);
  if (method === 'POST' && txCancelMatch) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const txId = decodeURIComponent(txCancelMatch[1]);
    const tx = state.paymentTransactions.find(t => t.id === txId && t.userId === authUser.id);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi tidak ditemukan.' }, 404);
    reconcileMockExpiry(tx);
    if (tx.status !== 'pending') return jsonResponse({ success: false, error: 'Transaksi sudah diproses.' }, 409);
    tx.status = 'cancelled';
    return jsonResponse({ success: true, transaction: tx });
  }

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/confirm-sandbox') {
    return jsonResponse(
      {
        success: false,
        error: 'Pembayaran QRIS diverifikasi otomatis oleh sistem setelah dana diterima.'
      },
      403
    );
  }

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/webhook') {
    const secret = (getHeader(init?.headers, 'x-webhook-secret') || '').trim();
    if (secret !== MOCK_PAYMENT_SECRETS.webhookSecret) {
      return jsonResponse({ success: false, error: 'Tanda tangan webhook tidak valid.' }, 401);
    }
    const body = parseJsonBody(init);
    const transactionId = typeof body.transactionId === 'string' ? body.transactionId.trim() : '';
    const rawStatus = body.status;
    if (!transactionId || (rawStatus !== 'paid' && rawStatus !== 'failed')) {
      return jsonResponse(
        { success: false, error: 'Payload webhook wajib menyertakan transactionId dan status (paid/failed).' },
        400
      );
    }
    const tx = state.paymentTransactions.find(t => t.id === transactionId);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' }, 404);
    const providedAmountRaw =
      body.amountIdr !== undefined
        ? body.amountIdr
        : body.grossAmount !== undefined
        ? body.grossAmount
        : body.gross_amount;
    if (providedAmountRaw !== undefined) {
      const providedAmount = Number(providedAmountRaw);
      if (!Number.isFinite(providedAmount) || Math.round(providedAmount) !== tx.amountIdr) {
        return jsonResponse({ success: false, error: 'Nominal pembayaran tidak sesuai dengan tagihan.' }, 400);
      }
    }
    reconcileMockExpiry(tx);
    if (rawStatus === 'paid' && tx.status === 'paid') {
      return jsonResponse({ success: true, idempotent: true, transaction: tx });
    }
    if (tx.status !== 'pending') {
      return jsonResponse(
        {
          success: false,
          error:
            tx.status === 'expired'
              ? 'Tagihan QRIS sudah kedaluwarsa (melewati batas 15 menit).'
              : 'Transaksi sudah diproses sebelumnya.'
        },
        409
      );
    }
    if (rawStatus === 'paid' && providedAmountRaw === undefined) {
      return jsonResponse({ success: false, error: 'Nominal pembayaran wajib disertakan pada webhook.' }, 400);
    }
    if (rawStatus === 'failed') {
      tx.status = 'failed';
      return jsonResponse({ success: true, transaction: tx });
    }
    const overview = settleMockTx(tx);
    return jsonResponse({ success: true, transaction: tx, overview });
  }

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/webhook/xendit') {
    const providedToken = (getHeader(init?.headers, 'x-callback-token') || '').trim();
    if (providedToken !== MOCK_PAYMENT_SECRETS.xenditCallbackToken) {
      return jsonResponse({ success: false, error: 'Callback token Xendit tidak valid.' }, 401);
    }
    const body = parseJsonBody(init);
    const payload = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
    const transactionId = String(payload.reference_id ?? payload.external_id ?? '').trim();
    const rawStatus = String(payload.status ?? '').trim().toUpperCase();
    if (!transactionId) {
      return jsonResponse({ success: false, error: 'reference_id tidak ditemukan pada payload Xendit.' }, 400);
    }
    const tx = state.paymentTransactions.find(t => t.id === transactionId);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' }, 404);
    if (payload.currency !== undefined && String(payload.currency).toUpperCase() !== 'IDR') {
      return jsonResponse({ success: false, error: 'Mata uang pembayaran Xendit harus IDR.' }, 400);
    }
    const providedAmountRaw = payload.amount ?? payload.paid_amount;
    if (providedAmountRaw !== undefined) {
      const providedAmount = Number(providedAmountRaw);
      if (!Number.isFinite(providedAmount) || Math.round(providedAmount) !== tx.amountIdr) {
        return jsonResponse({ success: false, error: 'Nominal pembayaran Xendit tidak sesuai dengan tagihan.' }, 400);
      }
    }
    const isPaidStatus = rawStatus === 'SUCCEEDED' || rawStatus === 'COMPLETED' || rawStatus === 'PAID';
    if (isPaidStatus) {
      if (tx.status === 'paid') {
        return jsonResponse({ success: true, idempotent: true, transaction: tx });
      }
      if (tx.status !== 'pending') {
        return jsonResponse({ success: false, error: 'Transaksi sudah diproses atau dibatalkan.' }, 409);
      }
      settleMockTx(tx);
      return jsonResponse({ success: true, transaction: tx });
    }
    reconcileMockExpiry(tx);
    if ((rawStatus === 'FAILED' || rawStatus === 'EXPIRED') && tx.status === 'pending') {
      tx.status = rawStatus === 'EXPIRED' ? 'expired' : 'failed';
    }
    return jsonResponse({ success: true });
  }

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/webhook/midtrans') {
    const body = parseJsonBody(init);
    const orderId = typeof body.order_id === 'string' ? body.order_id.trim() : '';
    const statusCode = String(body.status_code ?? '').trim();
    const grossAmountRaw = String(body.gross_amount ?? '').trim();
    const signatureKey = typeof body.signature_key === 'string' ? body.signature_key.trim().toLowerCase() : '';
    const txStatus = String(body.transaction_status ?? '').trim().toLowerCase();
    const fraudStatus = String(body.fraud_status ?? '').trim().toLowerCase();
    if (!orderId || !statusCode || !grossAmountRaw || !signatureKey || !txStatus) {
      return jsonResponse({ success: false, error: 'Payload notifikasi Midtrans tidak lengkap.' }, 400);
    }
    const expectedSig = await sha512Hex(`${orderId}${statusCode}${grossAmountRaw}${MOCK_PAYMENT_SECRETS.midtransServerKey}`);
    if (signatureKey !== expectedSig.toLowerCase()) {
      return jsonResponse({ success: false, error: 'Signature key Midtrans tidak valid.' }, 401);
    }
    const tx = state.paymentTransactions.find(t => t.id === orderId);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' }, 404);
    const parsedGross = Number(grossAmountRaw);
    if (!Number.isFinite(parsedGross) || Math.round(parsedGross) !== tx.amountIdr) {
      return jsonResponse({ success: false, error: 'Nominal pembayaran Midtrans tidak sesuai dengan tagihan.' }, 400);
    }
    const isPaidStatus = txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus !== 'challenge');
    if (isPaidStatus) {
      if (tx.status === 'paid') {
        return jsonResponse({ success: true, idempotent: true, transaction: tx });
      }
      if (tx.status !== 'pending') {
        return jsonResponse({ success: false, error: 'Transaksi sudah diproses atau dibatalkan.' }, 409);
      }
      settleMockTx(tx);
      return jsonResponse({ success: true, transaction: tx });
    }
    reconcileMockExpiry(tx);
    if ((txStatus === 'expire' || txStatus === 'cancel' || txStatus === 'deny' || txStatus === 'failure') && tx.status === 'pending') {
      tx.status = txStatus === 'expire' ? 'expired' : txStatus === 'cancel' ? 'cancelled' : 'failed';
    }
    return jsonResponse({ success: true });
  }

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/cancel') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free' && st.subscriptionStatus !== 'active' && st.subscriptionStatus !== 'trialing') {
      return jsonResponse({ success: false, error: 'Tidak ada langganan aktif yang perlu dibatalkan.' }, 400);
    }
    const nextState: UserProState = {
      ...st,
      planTier: 'free',
      subscriptionStatus: 'cancelled',
      activePackage: null,
      trialEndsAt: null,
      subscriptionEndsAt: null,
      cancelledAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  const mealActionMatch = path.match(/^\/api\/v1\/pro\/meal-plans\/([^/]+)\/action$/);
  if (method === 'POST' && mealActionMatch) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const dayId = decodeURIComponent(mealActionMatch[1]);
    const body = parseJsonBody(init);
    const action = body.action;
    if (action !== 'cooked' && action !== 'dined_out' && action !== 'skipped') {
      return jsonResponse({ success: false, error: 'Aksi harian tidak valid.' }, 400);
    }
    const st = getOrInitProState(authUser.id);
    const idx = st.mealPlans.findIndex(p => p.id === dayId);
    if (idx === -1) return jsonResponse({ success: false, error: 'Rencana harian tidak ditemukan.' }, 404);
    const nowMs = Date.now();
    const today = getTodayIsoDateWita(nowMs);
    const targetPlan = st.mealPlans[idx];
    if (targetPlan.date > today && st.planTier === 'free') {
      return jsonResponse(
        {
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Rencana makan 7 hari dan replan otomatis tersedia di BEMAS Pro atau Trial 7 Hari.'
        },
        403
      );
    }
    if (targetPlan.status === action) {
      return jsonResponse(buildMockProOverview(st, false));
    }

    let nextPantry = st.pantry;
    const nextLogs = st.dineOutLogs.filter(l => l.mealPlanId !== targetPlan.id);
    const nextPlans = [...st.mealPlans];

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
        nextPantry = consumeMockPantry(
          nextPantry,
          [...targetPlan.recipe.matchedIngredients, ...targetPlan.recipe.additionalIngredients],
          nowMs
        );
      }
    } else {
      const dineCost = action === 'dined_out' ? parseOptionalNonNegativeIdr(body.dineOutCostIdr, 18000) : undefined;
      nextPlans[idx] = {
        ...targetPlan,
        status: action,
        ...(dineCost !== undefined
          ? { dineOutCostIdr: dineCost }
          : { dineOutPlaceId: undefined, dineOutPlaceName: undefined, dineOutCostIdr: undefined })
      };
      if (action === 'dined_out' && dineCost !== undefined) {
        nextLogs.unshift({
          id: `dine-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          mealPlanId: targetPlan.id,
          placeId: typeof body.placeId === 'string' ? body.placeId : 'manual-dine',
          placeName: sanitizeText(String(body.placeName || 'Makan di Luar')) || 'Makan di Luar',
          menuName: 'Pilihan Menu Harian',
          estimatedCostIdr: dineCost,
          loggedAt: new Date(nowMs).toISOString()
        });
      }
    }

    const nextState: UserProState = {
      ...st,
      pantry: nextPantry,
      mealPlans: nextPlans,
      dineOutLogs: nextLogs,
      shoppingList: recomputeMockShoppingList(nextPlans, nextPantry, st.shoppingList),
      updatedAt: new Date(nowMs).toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState, (action === 'dined_out' || action === 'skipped') && st.planTier !== 'free'));
  }

  const mealSwapMatch = path.match(/^\/api\/v1\/pro\/meal-plans\/([^/]+)\/swap$/);
  if (method === 'POST' && mealSwapMatch) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const dayId = decodeURIComponent(mealSwapMatch[1]);
    const st = getOrInitProState(authUser.id);
    const targetPlan = st.mealPlans.find(p => p.id === dayId);
    if (!targetPlan) return jsonResponse({ success: false, error: 'Rencana harian tidak ditemukan.' }, 404);
    const today = getTodayIsoDateWita();
    if (targetPlan.date > today && st.planTier === 'free') {
      return jsonResponse(
        {
          success: false,
          code: 'PRO_REQUIRED',
          error: 'Ganti menu untuk hari ke-2 s.d. ke-7 tersedia pada BEMAS Pro / Trial.'
        },
        403
      );
    }
    const usedTitles = new Set(st.mealPlans.map(p => p.recipe.title));
    const altTitle =
      MOCK_RECIPE_TITLES.find(t => !usedTitles.has(t) && t !== targetPlan.recipe.title) ||
      MOCK_RECIPE_TITLES.find(t => t !== targetPlan.recipe.title) ||
      'Sup Telur Wortel Hangat';
    const nextPlans = st.mealPlans.map(p =>
      p.id === dayId
        ? { ...p, recipe: { ...p.recipe, title: altTitle }, status: 'pending' as const }
        : p
    );
    const nextState: UserProState = {
      ...st,
      mealPlans: nextPlans,
      shoppingList: recomputeMockShoppingList(nextPlans, st.pantry, st.shoppingList),
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/shopping-list/toggle') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') {
      return jsonResponse({ success: false, code: 'PRO_REQUIRED', error: 'Khusus BEMAS Pro / Trial.' }, 403);
    }
    const body = parseJsonBody(init);
    const nowMs = Date.now();
    let pantry = [...st.pantry];
    let shoppingList: ShoppingListItem[] = [...st.shoppingList];
    if (body.mode === 'buy_all') {
      const toBuy = shoppingList.filter(i => !i.isExcluded && !i.isChecked);
      pantry = upsertMockPantry(
        pantry,
        toBuy.map(i => ({ name: i.name, quantityLevel: 'full' as const, source: 'shopping' as const })),
        nowMs
      );
      shoppingList = shoppingList.map(i => (i.isExcluded ? i : { ...i, isChecked: true }));
    } else {
      const itemId = typeof body.itemId === 'string' ? body.itemId : '';
      const target = shoppingList.find(i => i.id === itemId);
      if (!target) {
        return jsonResponse({ success: false, error: 'Item belanja tidak ditemukan.' }, 404);
      }
      if (body.mode === 'exclude') {
        shoppingList = shoppingList.map(i => (i.id === itemId ? { ...i, isExcluded: !i.isExcluded } : i));
      } else {
        const nextChecked = !target.isChecked;
        shoppingList = shoppingList.map(i => (i.id === itemId ? { ...i, isChecked: nextChecked } : i));
        if (nextChecked) {
          pantry = upsertMockPantry(
            pantry,
            [{ name: target.name, quantityLevel: 'full' as const, source: 'shopping' as const }],
            nowMs
          );
        }
      }
    }
    const nextState: UserProState = { ...st, pantry, shoppingList, updatedAt: new Date(nowMs).toISOString() };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/pantry/adjust') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    const body = parseJsonBody(init);
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    const addName = typeof body.addName === 'string' ? sanitizeText(body.addName) : '';
    const rawLevel = body.quantityLevel as PantryQuantityLevel | undefined;
    const lvl: PantryQuantityLevel =
      rawLevel === 'full' || rawLevel === 'half' || rawLevel === 'low' || rawLevel === 'empty'
        ? rawLevel
        : 'full';
    const nowMs = Date.now();
    let pantry = [...st.pantry];
    if (addName.length >= 2) {
      pantry = upsertMockPantry(pantry, [{ name: addName, quantityLevel: lvl, source: 'manual' }], nowMs);
    } else if (itemId) {
      pantry = pantry
        .map(p => (p.id === itemId ? { ...p, quantityLevel: lvl, updatedAt: new Date(nowMs).toISOString() } : p))
        .filter(p => p.quantityLevel !== 'empty');
    } else {
      return jsonResponse({ success: false, error: 'Sertakan nama bahan atau ID stok.' }, 400);
    }
    const nextState: UserProState = {
      ...st,
      pantry,
      shoppingList: recomputeMockShoppingList(st.mealPlans, pantry, st.shoppingList),
      updatedAt: new Date(nowMs).toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/pantry/weekly-sync') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') {
      return jsonResponse({ success: false, code: 'PRO_REQUIRED', error: 'Khusus BEMAS Pro / Trial.' }, 403);
    }
    if (st.usage.monthlyPhotosUsed >= 30) {
      return jsonResponse(
        { success: false, error: 'Kuota bulanan 30 foto struk/kulkas telah habis. Coba lagi bulan depan.' },
        429
      );
    }
    const body = parseJsonBody(init);
    const names = Array.isArray(body.detectedIngredients)
      ? (body.detectedIngredients as unknown[]).map(x => sanitizeText(String(x || ''))).filter(Boolean).slice(0, 30)
      : [];
    if (names.length === 0) {
      return jsonResponse({ success: false, error: 'Masukkan minimal satu bahan kulkas untuk disinkronkan.' }, 400);
    }
    const nowMs = Date.now();
    const pantry = upsertMockPantry(
      [],
      names.map(name => ({ name, quantityLevel: 'full' as const, source: 'photo' as const })),
      nowMs
    );
    if (pantry.length === 0) {
      return jsonResponse({ success: false, error: 'Masukkan minimal satu bahan kulkas untuk disinkronkan.' }, 400);
    }
    const nextState: UserProState = {
      ...st,
      preferences: { ...st.preferences, lastWeeklySyncAt: new Date(nowMs).toISOString() },
      usage: { ...st.usage, monthlyPhotosUsed: Math.min(30, st.usage.monthlyPhotosUsed + 1) },
      pantry,
      shoppingList: recomputeMockShoppingList(st.mealPlans, pantry, []),
      updatedAt: new Date(nowMs).toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/dine-out/log') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') {
      return jsonResponse({ success: false, code: 'PRO_REQUIRED', error: 'Khusus BEMAS Pro / Trial.' }, 403);
    }
    const body = parseJsonBody(init);
    const nowMs = Date.now();
    const today = getTodayIsoDateWita(nowMs);
    const placeId = sanitizeText(String(body.placeId || 'custom-place'));
    const placeName = sanitizeText(String(body.placeName || 'Warung Kuliner Pilihan'));
    const menuName = sanitizeText(String(body.menuName || 'Menu Pilihan'));
    const estimatedCostIdr = parseOptionalNonNegativeIdr(body.estimatedCostIdr, 18000) ?? 18000;
    const nextPlans = st.mealPlans.map(p =>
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
      ...st,
      mealPlans: nextPlans,
      dineOutLogs: [
        {
          id: `dine-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          placeId,
          placeName,
          menuName,
          estimatedCostIdr,
          loggedAt: new Date(nowMs).toISOString()
        },
        ...st.dineOutLogs
      ],
      shoppingList: recomputeMockShoppingList(nextPlans, st.pantry, st.shoppingList),
      updatedAt: new Date(nowMs).toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/receipts/parse') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') {
      return jsonResponse({ success: false, code: 'PRO_REQUIRED', error: 'Khusus BEMAS Pro / Trial.' }, 403);
    }
    if (st.usage.monthlyPhotosUsed >= 30) {
      return jsonResponse(
        { success: false, error: 'Kuota bulanan 30 foto struk/bahan telah habis. Coba lagi bulan depan atau edit stok manual.' },
        429
      );
    }
    const body = parseJsonBody(init);
    const isMarket = body.mode === 'traditional_market';
    const rawNames = isMarket
      ? String(body.marketItemsText || 'Ayam, Sayur').split(/[,;\n]/).map(s => s.trim()).filter(Boolean)
      : String(body.rawText || 'Telur Ayam Rp 28.000').split(/\n/).map(s => s.replace(/rp[\s\d.,]+/gi, '').trim()).filter(Boolean);
    const draftItems: ReceiptScanDraftItem[] = (rawNames.length ? rawNames : ['Bahan Belanjaan']).map((name, idx) => ({
      id: `draft-${idx}-${Date.now()}`,
      name,
      priceIdr: 15000,
      quantityLevel: 'full',
      estimatedShelfLifeDays: 5
    }));
    st.usage.monthlyPhotosUsed += 1;
    state.proStates.set(authUser.id, st);
    return jsonResponse({ success: true, requiresConfirmation: true, draftItems, monthlyPhotosUsed: st.usage.monthlyPhotosUsed });
  }

  if (method === 'POST' && path === '/api/v1/pro/receipts/confirm') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') return jsonResponse({ success: false, error: 'Khusus BEMAS Pro / Trial.' }, 403);
    const body = parseJsonBody(init);
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>).slice(0, 30) : [];
    if (items.length === 0) {
      return jsonResponse({ success: false, error: 'Minimal 1 bahan belanjaan harus dikonfirmasi.' }, 400);
    }
    const mapped = items
      .map(raw => {
        const name = sanitizeText(String(raw?.name || ''));
        if (name.length < 2) return null;
        const level: PantryQuantityLevel =
          raw?.quantityLevel === 'half' || raw?.quantityLevel === 'low' ? raw.quantityLevel : 'full';
        const shelf = Number(raw?.estimatedShelfLifeDays);
        return {
          name,
          quantityLevel: level,
          shelfLifeDays: Number.isFinite(shelf) && shelf >= 1 ? Math.min(365, Math.round(shelf)) : 5,
          source: 'receipt' as const
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (mapped.length === 0) {
      return jsonResponse({ success: false, error: 'Nama bahan tidak valid.' }, 400);
    }
    const nowMs = Date.now();
    const pantry = upsertMockPantry(st.pantry, mapped, nowMs);
    const nextState: UserProState = {
      ...st,
      pantry,
      shoppingList: recomputeMockShoppingList(st.mealPlans, pantry, st.shoppingList),
      updatedAt: new Date(nowMs).toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if ((method === 'POST' || method === 'PUT') && path === '/api/v1/pro/reminders/preferences') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    const body = parseJsonBody(init);
    const channels = (body.reminderChannels as Record<string, unknown>) || {};
    const rawChatId = channels.telegramChatId !== undefined ? channels.telegramChatId : body.telegramChatId;
    const nextTelegramChatId =
      rawChatId === undefined
        ? st.preferences.reminderChannels.telegramChatId
        : typeof rawChatId === 'string' && rawChatId.trim()
        ? sanitizeText(rawChatId).slice(0, 64)
        : undefined;
    st.preferences.reminderChannels = {
      webPush: Boolean(channels.webPush ?? st.preferences.reminderChannels.webPush),
      email: Boolean(channels.email ?? st.preferences.reminderChannels.email),
      telegram: Boolean(channels.telegram ?? st.preferences.reminderChannels.telegram),
      ...(nextTelegramChatId ? { telegramChatId: nextTelegramChatId } : {})
    };
    state.proStates.set(authUser.id, st);
    return jsonResponse({ success: true, reminderChannels: st.preferences.reminderChannels, reminders: buildMockProOverview(st).reminders });
  }

  if (method === 'POST' && path === '/api/v1/pro/reminders/test') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') {
      return jsonResponse(
        { success: false, code: 'PRO_REQUIRED', error: 'Fitur pengingat dapur harian tersedia di paket BEMAS Pro / Trial.' },
        403
      );
    }
    return jsonResponse({
      success: true,
      reminders: buildMockProOverview(st).reminders,
      dispatched: {
        webPush: false,
        email: st.preferences.reminderChannels.email,
        telegram: false
      }
    });
  }

  if (method === 'GET' && path === '/api/v1/admin/pro/overview') {
    const adminCheck = requireAdminUser(init);
    if (adminCheck.errorResponse) return adminCheck.errorResponse;
    state.paymentTransactions.forEach(reconcileMockExpiry);
    const subscribers = state.users.map(u => {
      const st = state.proStates.get(u.id);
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
    const totalRevenueIdr = state.paymentTransactions
      .filter(t => t.status === 'paid')
      .reduce((sum, t) => sum + t.amountIdr, 0);
    return jsonResponse({ success: true, subscribers, transactions: state.paymentTransactions, totalRevenueIdr });
  }

  const adminProUserMatch = path.match(/^\/api\/v1\/admin\/pro\/users\/([^/]+)$/);
  if (method === 'PATCH' && adminProUserMatch) {
    const adminCheck = requireAdminUser(init);
    if (adminCheck.errorResponse) return adminCheck.errorResponse;
    const userId = decodeURIComponent(adminProUserMatch[1]);
    const targetUser = state.users.find(u => u.id === userId);
    if (!targetUser) {
      return jsonResponse({ success: false, error: 'Pengguna tidak ditemukan.' }, 404);
    }
    const body = parseJsonBody(init);
    const st = getOrInitProState(userId);
    const nowMs = Date.now();
    let nextState: UserProState;
    if (body.action === 'activate_monthly' || body.action === 'activate_semester') {
      const pkg = body.action === 'activate_semester' ? 'semester_59k' : 'monthly_15k';
      const days = pkg === 'semester_59k' ? 180 : 30;
      nextState = {
        ...st,
        planTier: 'pro',
        subscriptionStatus: 'active',
        activePackage: pkg,
        subscriptionEndsAt: nowMs + days * DAY_MS,
        cancelledAt: null,
        updatedAt: new Date(nowMs).toISOString()
      };
    } else if (body.action === 'revoke_free') {
      nextState = {
        ...st,
        planTier: 'free',
        subscriptionStatus: 'cancelled',
        activePackage: null,
        trialEndsAt: null,
        subscriptionEndsAt: null,
        cancelledAt: new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString()
      };
    } else {
      return jsonResponse({ success: false, error: 'Aksi admin langganan tidak valid.' }, 400);
    }
    state.proStates.set(userId, nextState);
    return jsonResponse({ success: true, state: nextState });
  }

  const adminSettleMatch = path.match(/^\/api\/v1\/admin\/pro\/transactions\/([^/]+)\/settle$/);
  if (method === 'POST' && adminSettleMatch) {
    const adminCheck = requireAdminUser(init);
    if (adminCheck.errorResponse) return adminCheck.errorResponse;
    const txId = decodeURIComponent(adminSettleMatch[1]);
    const tx = state.paymentTransactions.find(t => t.id === txId);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi pembayaran tidak ditemukan.' }, 404);
    reconcileMockExpiry(tx);
    if (tx.status !== 'pending') {
      return jsonResponse(
        {
          success: false,
          error:
            tx.status === 'expired'
              ? 'Tagihan QRIS sudah kedaluwarsa (melewati batas 15 menit).'
              : 'Transaksi sudah diproses atau tidak lagi pending.'
        },
        409
      );
    }
    const overview = settleMockTx(tx);
    return jsonResponse({ success: true, transaction: tx, overview });
  }

  return jsonResponse({ success: false, error: 'Endpoint mock tidak ditemukan.' }, 404);
}

export function getLastMockResetToken(): string | null {
  return lastMockResetToken;
}

export function configureMockServer(options?: { aiServerKeyConfigured?: boolean }): void {
  if (options?.aiServerKeyConfigured !== undefined) {
    state.aiServerKeyConfigured = options.aiServerKeyConfigured;
  }
}

export function resetMockApiServer(): void {
  state = createInitialState();
  lastMockResetToken = null;
  globalThis.fetch = mockApiFetch;
}
