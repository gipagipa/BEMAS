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

interface MockApiState {
  users: MockStoredUser[];
  loginAttempts: Map<string, MockLoginAttempt>;
  resetTokens: MockResetToken[];
  places: CulinaryPlace[];
  favoriteRecipes: Map<string, Recipe[]>;
  favoritePlaces: Map<string, string[]>;
  reports: IssueReport[];
  proStates: Map<string, UserProState>;
  paymentTransactions: PaymentTransaction[];
}

const VALID_REPORT_CATEGORIES: ReadonlyArray<IssueReportCategory> = [
  'Bug / Error Aplikasi',
  'Data Kuliner Tidak Akurat',
  'Kendala Resep AI',
  'Kendala Peta / GPS',
  'Saran & Lainnya'
];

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
        password: 'Password123!'
      },
      {
        id: 'usr-pro-1',
        name: 'Rina Mahasiswa (Pro 1)',
        email: 'pro1@student.itk.ac.id',
        role: 'user',
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-25',
        password: 'Password123!'
      },
      {
        id: 'usr-pro-2',
        name: 'Dimas Kos (Pro 2)',
        email: 'pro2@student.itk.ac.id',
        role: 'user',
        avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-26',
        password: 'Password123!'
      },
      {
        id: 'adm-1',
        name: 'Admin BEMAS Pusat',
        email: 'admin@bemas.id',
        role: 'admin',
        avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=200&q=80',
        createdAt: '2026-09-01',
        password: 'Password123!'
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
    proStates: new Map(),
    paymentTransactions: []
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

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
  if (existing) return existing;
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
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
    const dt = new Date(Date.now() + i * DAY_MS).toISOString().slice(0, 10);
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
    subscriptionEndsAt: isDemoPro ? Date.now() + (isSemester ? 180 : 30) * DAY_MS : null,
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
    shoppingList: [
      {
        id: 'shop-1',
        name: 'Tempe Papan',
        amount: '2 papan',
        estimatedCostIdr: 6000,
        isChecked: false,
        isExcluded: false,
        fromMealPlanIds: ['plan-1']
      }
    ],
    dineOutLogs: [],
    updatedAt: new Date().toISOString()
  };
  state.proStates.set(userId, initial);
  return initial;
}

function buildMockProOverview(st: UserProState, replanTriggered = false): ProOverviewResponse & { replanTriggered?: boolean } {
  const isPro = st.planTier !== 'free';
  const dineOutSpent = st.dineOutLogs.reduce((s, l) => s + l.estimatedCostIdr, 0);
  const cookedCount = st.mealPlans.filter(p => p.status === 'cooked').length;
  const cookSpend = st.mealPlans
    .filter(p => p.status === 'cooked')
    .reduce((s, p) => s + p.estimatedCookCostIdr, 0);
  const remainingDine = Math.max(0, st.preferences.dineOutBudgetIdr - dineOutSpent);
  const activePlaces = state.places.filter(p => !p.deletedAt);
  const affordablePlaces = activePlaces.filter(p => {
    const cheapest = p.menuList.length > 0 ? Math.min(...p.menuList.map(m => m.price)) : 15000;
    return cheapest <= Math.max(remainingDine, 25000);
  });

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
      dinedOutCount: st.dineOutLogs.length,
      skippedCount: st.mealPlans.filter(p => p.status === 'skipped').length,
      estimatedSavedFoodValueIdr: cookedCount * 7500,
      estimatedTotalSavingsIdr: cookedCount * 14500,
      cookSavingsVsWarungIdr: cookedCount * 7000,
      avgWarungPricePerServingIdr: 19000,
      urgentSavedCount: cookedCount,
      savedFoodUnitValueIdr: 7500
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
    weeklySyncDue: !st.preferences.lastWeeklySyncAt,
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
  const { password: _unused, ...pub } = u;
  return { ...pub };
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
  if (!token.startsWith('mock-token:')) return null;
  const userId = token.slice('mock-token:'.length);
  return state.users.find(u => u.id === userId) ?? null;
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
      aiServerKeyConfigured: false
    });
  }

  if (method === 'GET' && path === '/api/v1/ai/status') {
    return jsonResponse({ success: true, serverKeyConfigured: false });
  }

  if (method === 'GET' && path === '/api/v1/ai/models') {
    return jsonResponse(
      { success: false, code: 'NO_API_KEY', models: [], error: 'Kunci Gemini AI server belum dikonfigurasi.' },
      503
    );
  }

  if (method === 'POST' && path === '/api/v1/ai/generate') {
    return jsonResponse(
      {
        success: false,
        code: 'NO_API_KEY',
        error: 'Kunci Gemini AI server belum dikonfigurasi. Gunakan mode lokal.'
      },
      503
    );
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
    if (password.length < 8 || /\s/.test(password)) {
      return jsonResponse(
        { success: false, error: 'Kata sandi minimal 8 karakter dan tanpa spasi.' },
        400
      );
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
      token: `mock-token:${user.id}`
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
    if (cleanName.length < 2) {
      return jsonResponse({ success: false, error: 'Nama lengkap minimal 2 karakter.' }, 400);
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
    if (String(body.currentPassword || '') !== authUser.password) {
      return jsonResponse({ success: false, error: 'Kata sandi saat ini tidak sesuai.' }, 401);
    }
    const nextPass = String(body.newPassword || '');
    if (nextPass.length < 8) {
      return jsonResponse({ success: false, error: 'Kata sandi minimal 8 karakter.' }, 400);
    }
    authUser.password = nextPass;
    return jsonResponse({ success: true, message: 'Kata sandi berhasil diperbarui.' });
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
      const id = `place-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const rawMenus = Array.isArray(body.menuList) ? body.menuList : [];
      const fallbackPrice =
        body.priceRange === 'Mahal' ? 55000 : body.priceRange === 'Sedang' ? 28000 : 15000;
      const cleanedMenus: MenuItem[] = rawMenus
        .map((m: Record<string, unknown>, idx) => ({
          id: typeof m.id === 'string' && m.id.trim() ? sanitizeText(m.id) : `${id}-m-${idx}`,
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
                id: `${id}-m-0`,
                name: sanitizeText(String(body.featuredMenu || 'Menu Unggulan')),
                price: fallbackPrice,
                description: 'Menu unggulan',
                isPopular: true
              }
            ];
      const created: CulinaryPlace = {
        id,
        name: sanitizeText(String(body.name || '')),
        category: body.category as CulinaryPlace['category'],
        address: sanitizeText(String(body.address || '')),
        lat,
        lng,
        operatingHours: sanitizeText(String(body.operatingHours || '08:00 - 21:00 WITA')),
        ...(body.phone ? { phone: sanitizeText(String(body.phone)) } : {}),
        featuredMenu: sanitizeText(String(body.featuredMenu || '')),
        priceRange: (body.priceRange as CulinaryPlace['priceRange']) || 'Murah',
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
      if (body.name !== undefined) next.name = sanitizeText(String(body.name));
      if (body.category !== undefined) next.category = body.category as CulinaryPlace['category'];
      if (body.address !== undefined) next.address = sanitizeText(String(body.address));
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
      if (body.operatingHours !== undefined) next.operatingHours = sanitizeText(String(body.operatingHours));
      if (body.featuredMenu !== undefined) next.featuredMenu = sanitizeText(String(body.featuredMenu));
      if (body.priceRange !== undefined) next.priceRange = body.priceRange as CulinaryPlace['priceRange'];
      if (body.imageUrl !== undefined) next.imageUrl = sanitizeImageUrl(String(body.imageUrl));
      if (Array.isArray(body.menuList)) {
        next.menuList = body.menuList.map((m: Record<string, unknown>, mIdx) => ({
          id: typeof m.id === 'string' && m.id.trim() ? sanitizeText(m.id) : `${id}-m-${mIdx}`,
          name: sanitizeText(String(m.name || '')),
          price: Math.max(0, Math.round(Number(m.price) || 0)),
          ...(m.description ? { description: sanitizeText(String(m.description)) } : {}),
          ...(m.isPopular ? { isPopular: true } : {})
        }));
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
      const reports = status ? state.reports.filter(r => r.status === status) : [...state.reports];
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
      found.status = (body.status === 'Diproses' ? 'Diproses' : 'Selesai') as IssueReportStatus;
      found.adminReply = replyText;
      found.repliedAt = new Date().toISOString();
      found.updatedAt = found.repliedAt;
      return jsonResponse({ success: true, report: { ...found } });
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
    const reports = state.reports.filter(
      r => r.userId === authUser.id || r.email.toLowerCase() === authUser.email.toLowerCase()
    );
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
    const defaultServings = Number(body.defaultServings ?? 1);
    const weeklyBudgetIdr = Number(body.weeklyBudgetIdr ?? 150000);
    const dineOutBudgetIdr = Number(body.dineOutBudgetIdr ?? 50000);
    const minWeekly = defaultServings * 7 * 7000;
    if (!Number.isInteger(defaultServings) || defaultServings < 1 || defaultServings > 15) {
      return jsonResponse({ success: false, error: 'Jumlah porsi harus antara 1 sampai 15 orang.' }, 400);
    }
    if (!Number.isFinite(weeklyBudgetIdr) || weeklyBudgetIdr < minWeekly || weeklyBudgetIdr > 10000000) {
      return jsonResponse(
        { success: false, error: `Budget mingguan minimal Rp ${minWeekly.toLocaleString('id-ID')}.` },
        400
      );
    }
    if (!Number.isFinite(dineOutBudgetIdr) || dineOutBudgetIdr < 0 || dineOutBudgetIdr >= weeklyBudgetIdr) {
      return jsonResponse(
        { success: false, error: 'Budget makan di luar harus lebih kecil dari total budget mingguan.' },
        400
      );
    }
    const minCook = defaultServings * 3 * 7000;
    if (weeklyBudgetIdr - dineOutBudgetIdr < minCook) {
      return jsonResponse(
        {
          success: false,
          error: `Budget makan di luar terlalu besar sehingga sisa budget masak sendiri tidak mencukupi (minimal sisa Rp ${minCook.toLocaleString('id-ID')}).`
        },
        400
      );
    }
    const rawIngredients = String(body.initialIngredientsText || '')
      .split(/[,;\n]/)
      .map(s => s.trim())
      .filter(Boolean);
    const pantry: PantryItem[] = [...st.pantry];
    rawIngredients.forEach(name => {
      if (!pantry.some(p => p.name.toLowerCase() === name.toLowerCase())) {
        pantry.push({
          id: `pan-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name,
          quantityLevel: 'full',
          estimatedExpiryAt: Date.now() + 5 * DAY_MS,
          source: 'photo',
          updatedAt: new Date().toISOString()
        });
      }
    });
    const nextState: UserProState = {
      ...st,
      preferences: {
        ...st.preferences,
        onboardingCompleted: true,
        weeklyBudgetIdr,
        dineOutBudgetIdr,
        defaultServings: Number(body.defaultServings) || 1,
        maxCookMinutes: Number(body.maxCookMinutes) || 25,
        cookingTools: Array.isArray(body.cookingTools) ? (body.cookingTools as string[]) : st.preferences.cookingTools,
        dietaryRestrictions: Array.isArray(body.dietaryRestrictions) ? (body.dietaryRestrictions as string[]) : []
      },
      pantry,
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/trial/start') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.trialUsed) {
      return jsonResponse({ success: false, error: 'Trial 7 hari sudah pernah digunakan.' }, 400);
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
    const packageId = body.packageId === 'semester_59k' ? 'semester_59k' : 'monthly_15k';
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
    tx.status = 'paid';
    tx.paidAt = new Date().toISOString();
    const st = getOrInitProState(tx.userId);
    const durationDays = tx.packageId === 'semester_59k' ? 180 : 30;
    const nextState: UserProState = {
      ...st,
      planTier: 'pro',
      subscriptionStatus: 'active',
      activePackage: tx.packageId,
      subscriptionEndsAt: Date.now() + durationDays * DAY_MS,
      cancelledAt: null,
      updatedAt: new Date().toISOString()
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
    const headersObj = (init?.headers as Record<string, string>) || {};
    const secret = headersObj['x-webhook-secret'] || headersObj['X-Webhook-Secret'];
    if (secret !== 'bemas-dev-webhook-secret') {
      return jsonResponse({ success: false, error: 'Tanda tangan webhook tidak valid.' }, 401);
    }
    const body = parseJsonBody(init);
    const tx = state.paymentTransactions.find(t => t.id === body.transactionId);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi tidak ditemukan.' }, 404);
    if (body.amountIdr !== undefined && Number(body.amountIdr) !== tx.amountIdr) {
      return jsonResponse({ success: false, error: 'Nominal pembayaran tidak sesuai.' }, 400);
    }
    reconcileMockExpiry(tx);
    if (body.status === 'paid' && tx.status === 'paid') {
      return jsonResponse({ success: true, idempotent: true, transaction: tx });
    }
    if (tx.status !== 'pending') return jsonResponse({ success: false, error: 'Transaksi sudah diproses.' }, 409);
    if (body.status === 'failed') {
      tx.status = 'failed';
      return jsonResponse({ success: true, transaction: tx });
    }
    const overview = settleMockTx(tx);
    return jsonResponse({ success: true, transaction: tx, overview });
  }

  if (method === 'POST' && path === '/api/v1/pro/subscriptions/cancel') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    const nextState: UserProState = {
      ...st,
      planTier: 'free',
      subscriptionStatus: 'cancelled',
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
    const action = body.action as 'cooked' | 'dined_out' | 'skipped';
    const st = getOrInitProState(authUser.id);
    const mealPlans = st.mealPlans.map(p =>
      p.id === dayId
        ? {
            ...p,
            status: action,
            ...(action === 'dined_out' ? { dineOutCostIdr: Number(body.dineOutCostIdr) || 18000 } : {})
          }
        : p
    );
    const dineOutLogs =
      action === 'dined_out'
        ? [
            {
              id: `dine-${Date.now()}`,
              placeId: 'manual-dine',
              placeName: String(body.placeName || 'Makan di Luar'),
              menuName: 'Pilihan Menu Harian',
              estimatedCostIdr: Number(body.dineOutCostIdr) || 18000,
              loggedAt: new Date().toISOString()
            },
            ...st.dineOutLogs
          ]
        : st.dineOutLogs;
    const nextState: UserProState = {
      ...st,
      mealPlans,
      dineOutLogs,
      updatedAt: new Date().toISOString()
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
    const nextState: UserProState = { ...st, mealPlans: nextPlans, updatedAt: new Date().toISOString() };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/shopping-list/toggle') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') return jsonResponse({ success: false, error: 'Khusus BEMAS Pro / Trial.' }, 403);
    const body = parseJsonBody(init);
    let pantry = [...st.pantry];
    let shoppingList: ShoppingListItem[] = [...st.shoppingList];
    if (body.mode === 'buy_all') {
      shoppingList.forEach(item => {
        if (!item.isExcluded && !item.isChecked && !pantry.some(p => p.name.toLowerCase() === item.name.toLowerCase())) {
          pantry.push({
            id: `pan-${Date.now()}-${item.id}`,
            name: item.name,
            quantityLevel: 'full',
            estimatedExpiryAt: Date.now() + 5 * DAY_MS,
            source: 'shopping',
            updatedAt: new Date().toISOString()
          });
        }
      });
      shoppingList = shoppingList.map(i => (i.isExcluded ? i : { ...i, isChecked: true }));
    } else if (body.mode === 'exclude') {
      shoppingList = shoppingList.map(i => (i.id === body.itemId ? { ...i, isExcluded: !i.isExcluded } : i));
    } else {
      shoppingList = shoppingList.map(i => (i.id === body.itemId ? { ...i, isChecked: !i.isChecked } : i));
    }
    const nextState: UserProState = { ...st, pantry, shoppingList, updatedAt: new Date().toISOString() };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/pantry/adjust') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    const body = parseJsonBody(init);
    const lvl = (body.quantityLevel as PantryQuantityLevel) || 'full';
    let pantry = [...st.pantry];
    if (typeof body.addName === 'string' && body.addName.trim().length >= 2) {
      pantry.push({
        id: `pan-${Date.now()}`,
        name: sanitizeText(body.addName),
        quantityLevel: lvl,
        estimatedExpiryAt: Date.now() + 5 * DAY_MS,
        source: 'manual',
        updatedAt: new Date().toISOString()
      });
    } else if (typeof body.itemId === 'string') {
      pantry = pantry
        .map(p => (p.id === body.itemId ? { ...p, quantityLevel: lvl } : p))
        .filter(p => p.quantityLevel !== 'empty');
    }
    const nextState: UserProState = { ...st, pantry, updatedAt: new Date().toISOString() };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/pantry/weekly-sync') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') return jsonResponse({ success: false, error: 'Khusus BEMAS Pro / Trial.' }, 403);
    const body = parseJsonBody(init);
    const names = Array.isArray(body.detectedIngredients)
      ? (body.detectedIngredients as unknown[]).map(x => String(x || '').trim()).filter(Boolean)
      : [];
    if (names.length === 0) {
      return jsonResponse({ success: false, error: 'Masukkan minimal satu bahan kulkas untuk disinkronkan.' }, 400);
    }
    const pantry: PantryItem[] = names.map((name, i) => ({
      id: `pan-sync-${i}-${Date.now()}`,
      name,
      quantityLevel: 'full',
      estimatedExpiryAt: Date.now() + 5 * DAY_MS,
      source: 'photo',
      updatedAt: new Date().toISOString()
    }));
    const nextState: UserProState = {
      ...st,
      preferences: { ...st.preferences, lastWeeklySyncAt: new Date().toISOString() },
      usage: { ...st.usage, monthlyPhotosUsed: st.usage.monthlyPhotosUsed + 1 },
      pantry,
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/dine-out/log') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') return jsonResponse({ success: false, error: 'Khusus BEMAS Pro / Trial.' }, 403);
    const body = parseJsonBody(init);
    const nextState: UserProState = {
      ...st,
      dineOutLogs: [
        {
          id: `dine-${Date.now()}`,
          placeId: String(body.placeId || 'place-1'),
          placeName: String(body.placeName || 'Warung Hemat'),
          menuName: String(body.menuName || 'Menu Hemat'),
          estimatedCostIdr: Number(body.estimatedCostIdr) || 15000,
          loggedAt: new Date().toISOString()
        },
        ...st.dineOutLogs
      ],
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/receipts/parse') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    if (st.planTier === 'free') return jsonResponse({ success: false, error: 'Khusus BEMAS Pro / Trial.' }, 403);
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
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    const added: PantryItem[] = items.map((it, idx) => ({
      id: `pan-rec-${idx}-${Date.now()}`,
      name: String(it.name || 'Bahan Dapur'),
      quantityLevel: (it.quantityLevel as PantryQuantityLevel) || 'full',
      estimatedExpiryAt: Date.now() + (Number(it.estimatedShelfLifeDays) || 5) * DAY_MS,
      source: 'receipt',
      updatedAt: new Date().toISOString()
    }));
    const nextState: UserProState = {
      ...st,
      pantry: [...added, ...st.pantry],
      updatedAt: new Date().toISOString()
    };
    state.proStates.set(authUser.id, nextState);
    return jsonResponse(buildMockProOverview(nextState));
  }

  if (method === 'POST' && path === '/api/v1/pro/reminders/preferences') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    const body = parseJsonBody(init);
    const channels = (body.reminderChannels as Record<string, unknown>) || {};
    st.preferences.reminderChannels = {
      webPush: Boolean(channels.webPush ?? true),
      email: Boolean(channels.email ?? true),
      telegram: Boolean(channels.telegram ?? false),
      ...(typeof channels.telegramChatId === 'string' ? { telegramChatId: channels.telegramChatId } : {})
    };
    state.proStates.set(authUser.id, st);
    return jsonResponse({ success: true, reminderChannels: st.preferences.reminderChannels, reminders: buildMockProOverview(st).reminders });
  }

  if (method === 'POST' && path === '/api/v1/pro/reminders/test') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser) return jsonResponse({ success: false, error: 'Autentikasi diperlukan.' }, 401);
    const st = getOrInitProState(authUser.id);
    return jsonResponse({
      success: true,
      reminders: buildMockProOverview(st).reminders,
      dispatched: {
        webPush: st.preferences.reminderChannels.webPush,
        email: st.preferences.reminderChannels.email,
        telegram: st.preferences.reminderChannels.telegram
      }
    });
  }

  if (method === 'GET' && path === '/api/v1/admin/pro/overview') {
    const authUser = getAuthenticatedUser(init);
    if (!authUser || authUser.role !== 'admin') {
      return jsonResponse({ success: false, error: 'Akses khusus Admin.' }, 403);
    }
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
    const authUser = getAuthenticatedUser(init);
    if (!authUser || authUser.role !== 'admin') {
      return jsonResponse({ success: false, error: 'Akses khusus Admin.' }, 403);
    }
    const userId = decodeURIComponent(adminProUserMatch[1]);
    const body = parseJsonBody(init);
    const st = getOrInitProState(userId);
    const nextState: UserProState =
      body.action === 'revoke_free'
        ? { ...st, planTier: 'free', subscriptionStatus: 'cancelled', cancelledAt: new Date().toISOString() }
        : {
            ...st,
            planTier: 'pro',
            subscriptionStatus: 'active',
            activePackage: body.action === 'activate_semester' ? 'semester_59k' : 'monthly_15k',
            subscriptionEndsAt: Date.now() + (body.action === 'activate_semester' ? 180 : 30) * DAY_MS,
            cancelledAt: null
          };
    state.proStates.set(userId, nextState);
    return jsonResponse({ success: true, state: nextState });
  }

  const adminSettleMatch = path.match(/^\/api\/v1\/admin\/pro\/transactions\/([^/]+)\/settle$/);
  if (method === 'POST' && adminSettleMatch) {
    const authUser = getAuthenticatedUser(init);
    if (!authUser || authUser.role !== 'admin') {
      return jsonResponse({ success: false, error: 'Akses khusus Admin.' }, 403);
    }
    const txId = decodeURIComponent(adminSettleMatch[1]);
    const tx = state.paymentTransactions.find(t => t.id === txId);
    if (!tx) return jsonResponse({ success: false, error: 'Transaksi tidak ditemukan.' }, 404);
    if (tx.status !== 'pending') return jsonResponse({ success: false, error: 'Transaksi sudah diproses.' }, 409);
    const overview = settleMockTx(tx);
    return jsonResponse({ success: true, transaction: tx, overview });
  }

  return jsonResponse({ success: false, error: 'Endpoint mock tidak ditemukan.' }, 404);
}

export function getLastMockResetToken(): string | null {
  return lastMockResetToken;
}

export function resetMockApiServer(): void {
  state = createInitialState();
  lastMockResetToken = null;
  globalThis.fetch = mockApiFetch;
}
