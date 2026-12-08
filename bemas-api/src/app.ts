import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config, normalizeCorsOrigin } from './config/env';
import { BemasDataStore } from './db/store';
import { fetchOsmNearbyPlaces, OsmFetcher } from './services/osmOverpass';
import { createDefaultMailSender, hasConfiguredEmailProvider, MailSender } from './services/mailService';
import { createProRouter } from './routes/proRouter';
import {
  AuthenticatedRequest,
  createAuthMiddlewares,
  requireRole,
  signAuthToken
} from './middlewares/auth';
import {
  CulinaryPlace,
  DetailedIngredient,
  IssueReportCategory,
  IssueReportStatus,
  MenuItem,
  NutritionFacts,
  Recipe,
  RecipeCategoryTag
} from './types';
import {
  LOCKOUT_DURATION_MS,
  MAX_LOGIN_ATTEMPTS,
  PASSWORD_RESET_TTL_MS,
  calculateHaversineKm,
  generatePasswordResetToken,
  hashPassword,
  hashResetToken,
  isValidCoordinate,
  isValidEmail,
  sanitizeImageUrl,
  sanitizeText,
  validatePasswordStrength,
  verifyPassword
} from './utils/security';

const VALID_PLACE_CATEGORIES = [
  'Warung Makan',
  'Cafe',
  'Restoran',
  'Street Food',
  'Bakso & Mie'
] as const;

const VALID_PRICE_RANGES = ['Murah', 'Sedang', 'Mahal'] as const;

const VALID_REPORT_CATEGORIES: ReadonlyArray<IssueReportCategory> = [
  'Bug / Error Aplikasi',
  'Data Kuliner Tidak Akurat',
  'Kendala Resep AI',
  'Kendala Peta / GPS',
  'Saran & Lainnya'
];

const GEMINI_MODEL_NAME_REGEX = /^gemini-[a-z0-9][a-z0-9.-]{1,62}$/i;

function isValidGeminiModelName(model: unknown): model is string {
  return (
    typeof model === 'string' &&
    GEMINI_MODEL_NAME_REGEX.test(model.trim()) &&
    !model.includes('..')
  );
}

const ALLOWED_GEMINI_VERSIONS = new Set(['v1beta', 'v1']);
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

interface BalikpapanGeocodeArea {
  shortName: string;
  areaLabel: string;
  displayName: string;
  lat: number;
  lng: number;
  keywords: string[];
}

const BALIKPAPAN_GEOCODE_AREAS: BalikpapanGeocodeArea[] = [
  {
    shortName: 'Karang Joang',
    areaLabel: 'Balikpapan Utara',
    displayName: 'Karang Joang, Balikpapan Utara, Kalimantan Timur',
    lat: -1.1525,
    lng: 116.863,
    keywords: ['karang joang', 'soekarno hatta', 'km 15', 'km 14', 'km 13', 'balikpapan utara']
  },
  {
    shortName: 'Kampus ITK',
    areaLabel: 'Karang Joang, Balikpapan Utara',
    displayName: 'Institut Teknologi Kalimantan (ITK), Karang Joang, Balikpapan Utara',
    lat: -1.1501,
    lng: 116.8617,
    keywords: ['itk', 'institut teknologi kalimantan', 'kampus', 'karang joang', 'sei wain']
  },
  {
    shortName: 'Klandasan',
    areaLabel: 'Balikpapan Kota',
    displayName: 'Klandasan, Balikpapan Kota, Kalimantan Timur',
    lat: -1.275,
    lng: 116.8355,
    keywords: ['klandasan', 'jendral sudirman', 'sudirman', 'balikpapan kota']
  },
  {
    shortName: 'Balikpapan Baru',
    areaLabel: 'Balikpapan Selatan',
    displayName: 'Balikpapan Baru, Balikpapan Selatan, Kalimantan Timur',
    lat: -1.2395,
    lng: 116.8625,
    keywords: ['balikpapan baru', 'bb', 'mall fantasy', 'balikpapan selatan']
  },
  {
    shortName: 'Gunung Sari',
    areaLabel: 'Balikpapan Tengah',
    displayName: 'Gunung Sari, Balikpapan Tengah, Kalimantan Timur',
    lat: -1.2585,
    lng: 116.835,
    keywords: ['gunung sari', 'balikpapan tengah', 'ahmad yani']
  },
  {
    shortName: 'Sepinggan',
    areaLabel: 'Balikpapan Selatan',
    displayName: 'Sepinggan, Balikpapan Selatan, Kalimantan Timur',
    lat: -1.257,
    lng: 116.893,
    keywords: ['sepinggan', 'bandara', 'marsma iswahyudi', 'balikpapan selatan']
  },
  {
    shortName: 'Manggar',
    areaLabel: 'Balikpapan Timur',
    displayName: 'Manggar, Balikpapan Timur, Kalimantan Timur',
    lat: -1.2135,
    lng: 116.974,
    keywords: ['manggar', 'pantai manggar', 'mulawarman', 'balikpapan timur']
  },
  {
    shortName: 'Damai',
    areaLabel: 'Balikpapan Kota',
    displayName: 'Damai, Balikpapan Kota, Kalimantan Timur',
    lat: -1.2665,
    lng: 116.854,
    keywords: ['damai', 'mt haryono', 'bsb', 'balikpapan kota']
  },
  {
    shortName: 'Pasar Baru',
    areaLabel: 'Balikpapan Kota',
    displayName: 'Pasar Baru, Klandasan Ilir, Balikpapan Kota',
    lat: -1.274,
    lng: 116.846,
    keywords: ['pasar baru', 'klandasan ilir', 'balikpapan kota']
  }
];

function findLocalBalikpapanMatches(query: string): Array<{ displayName: string; lat: number; lng: number }> {
  const lower = query.toLowerCase().trim();
  const tokens = lower.split(/[\s,]+/).filter(t => t.length >= 2);
  const scored = BALIKPAPAN_GEOCODE_AREAS.map(area => {
    const haystack = `${area.displayName} ${area.keywords.join(' ')}`.toLowerCase();
    let score = 0;
    if (haystack.includes(lower)) score += 10;
    for (const tok of tokens) {
      if (haystack.includes(tok)) score += 2;
    }
    return { area, score };
  })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ area }) => ({
      displayName: area.displayName,
      lat: area.lat,
      lng: area.lng
    }));

  if (scored.length > 0) return scored;
  return BALIKPAPAN_GEOCODE_AREAS.slice(0, 3).map(area => ({
    displayName: area.displayName,
    lat: area.lat,
    lng: area.lng
  }));
}

function buildFallbackReverseAddress(lat: number, lng: number): string {
  let nearest: BalikpapanGeocodeArea | null = null;
  let minDist = Number.POSITIVE_INFINITY;
  for (const area of BALIKPAPAN_GEOCODE_AREAS) {
    const dist = calculateHaversineKm(lat, lng, area.lat, area.lng);
    if (dist < minDist) {
      minDist = dist;
      nearest = area;
    }
  }
  if (nearest && minDist <= 5) {
    return `Sekitar ${nearest.shortName}, ${nearest.areaLabel}`;
  }
  return `Sekitar Balikpapan (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
}

function parseQueryNumber(val: unknown): number | null {
  if (typeof val !== 'string' || val.trim() === '') return null;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : null;
}

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120),
  email: z.string().trim(),
  password: z.string(),
  role: z.enum(['user', 'mitra', 'admin']).optional().default('user')
});

const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email wajib diisi'),
  password: z.string().min(1, 'Kata sandi wajib diisi')
});

function strictFiniteNumber(errorMessage: string) {
  return z.preprocess(
    val => {
      if (typeof val === 'number') return val;
      if (typeof val === 'string' && val.trim() !== '') return Number(val);
      return Number.NaN;
    },
    z.number({ invalid_type_error: errorMessage }).finite(errorMessage)
  );
}

const menuItemSchema = z.object({
  id: z.string().max(64, 'ID menu maksimal 64 karakter.').optional(),
  name: z.string().trim().min(1, 'Nama menu wajib diisi').max(160),
  price: strictFiniteNumber('Harga menu harus berupa angka yang valid.')
    .refine(val => Number.isInteger(val) && val >= 0 && val <= 50_000_000, {
      message: 'Harga menu tidak valid.'
    }),
  description: z.string().max(255).optional(),
  isPopular: z.boolean().optional()
});

const createPlaceSchema = z.object({
  name: z
    .string({ required_error: 'Nama tempat wajib diisi.' })
    .trim()
    .min(2, 'Nama tempat minimal 2 karakter.')
    .max(160, 'Nama tempat maksimal 160 karakter.'),
  category: z.enum(VALID_PLACE_CATEGORIES, {
    errorMap: () => ({ message: 'Kategori tempat kuliner tidak valid.' })
  }),
  address: z
    .string({ required_error: 'Alamat wajib diisi.' })
    .trim()
    .min(4, 'Alamat minimal 4 karakter.')
    .max(255, 'Alamat maksimal 255 karakter.'),
  lat: strictFiniteNumber('Format koordinat latitude/longitude tidak valid.'),
  lng: strictFiniteNumber('Format koordinat latitude/longitude tidak valid.'),
  operatingHours: z
    .string({ required_error: 'Jam operasional wajib diisi.' })
    .trim()
    .min(3, 'Jam operasional minimal 3 karakter.')
    .max(100, 'Jam operasional maksimal 100 karakter.'),
  phone: z.string().max(40).optional(),
  featuredMenu: z
    .string({ required_error: 'Menu unggulan wajib diisi.' })
    .trim()
    .min(2, 'Menu unggulan minimal 2 karakter.')
    .max(255, 'Menu unggulan maksimal 255 karakter.'),
  priceRange: z.enum(VALID_PRICE_RANGES, {
    errorMap: () => ({ message: 'Rentang harga tidak valid.' })
  }),
  imageUrl: z
    .string()
    .max(512, 'URL foto maksimal 512 karakter.')
    .optional()
    .refine(
      val => {
        if (val === undefined) return true;
        const trimmed = val.trim();
        if (!trimmed) return true;
        try {
          const parsed = new URL(trimmed);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'Format URL foto harus diawali http:// atau https://.' }
    ),
  isVerified: z.boolean().optional().default(true),
  menuList: z.array(menuItemSchema).optional().default([])
});

const updatePlaceSchema = createPlaceSchema
  .omit({ isVerified: true, menuList: true })
  .partial()
  .extend({
    isVerified: z.boolean().optional(),
    menuList: z.array(menuItemSchema).optional()
  });

const createReportSchema = z.object({
  name: z.string().trim().min(2, 'Nama pelapor minimal 2 karakter').max(120),
  email: z.string().trim(),
  category: z.string().trim(),
  subject: z.string().trim().min(3, 'Subjek kendala minimal 3 karakter').max(160),
  description: z.string().trim().min(8, 'Deskripsi kendala wajib diisi (minimal 8 karakter)').max(4000)
});

const replyReportSchema = z.object({
  status: z.enum(['Diproses', 'Selesai']),
  adminReply: z.string().trim().min(3, 'Balasan admin minimal 3 karakter').max(4000)
});

function normalizeMenuItems(
  items: z.infer<typeof menuItemSchema>[],
  prefix: string,
  forceUniqueIds = false
): MenuItem[] {
  const seenIds = new Set<string>();
  return items
    .map((item, idx) => {
      const cleanName = sanitizeText(item.name);
      if (!cleanName) return null;
      const rawId = !forceUniqueIds && item.id ? sanitizeText(item.id).trim().slice(0, 64) : '';
      let resolvedId = rawId && !seenIds.has(rawId) ? rawId : `${prefix}-m-${Date.now().toString(36)}-${idx}`.slice(0, 64);
      while (seenIds.has(resolvedId)) {
        resolvedId = `${prefix}-m-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`.slice(0, 64);
      }
      seenIds.add(resolvedId);
      const cleanDesc = item.description ? sanitizeText(item.description) : '';
      return {
        id: resolvedId,
        name: cleanName,
        price: Math.max(0, Math.round(item.price)),
        ...(cleanDesc ? { description: cleanDesc } : {}),
        ...(item.isPopular ? { isPopular: true } : {})
      };
    })
    .filter((m): m is MenuItem => m !== null);
}

const ALLOWED_RECIPE_TAGS = new Set<RecipeCategoryTag>([
  'Semua Resep',
  '⚡ Menu Cepat (< 20 Mnt)',
  '🏠 Masakan Rumahan',
  '💰 Hemat / Tanggal Tua',
  '🥗 Sehat & Sayur'
]);

function sanitizeStringList(raw: unknown, maxItems = 30, maxLen = 240): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(v => sanitizeText(String(v)).slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sanitizeRecipeObject(input: unknown): Recipe | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }
  const raw = input as Record<string, unknown>;
  const rawId = typeof raw.id === 'string' ? sanitizeText(raw.id).trim() : '';
  const rawTitle = typeof raw.title === 'string' ? sanitizeText(raw.title).trim() : '';
  if (!rawId || rawId.length > 120 || !rawTitle) {
    return null;
  }

  const title = rawTitle.slice(0, 160);
  const description = typeof raw.description === 'string' ? sanitizeText(raw.description).slice(0, 1000) : '';
  const prepTimeRaw = typeof raw.prepTime === 'string' ? sanitizeText(raw.prepTime).slice(0, 60) : '';
  const prepTime = prepTimeRaw || '15 Menit';
  const difficulty: Recipe['difficulty'] =
    raw.difficulty === 'Sedang' || raw.difficulty === 'Sulit' ? raw.difficulty : 'Mudah';
  const servings =
    typeof raw.servings === 'number' && Number.isFinite(raw.servings)
      ? Math.max(1, Math.min(50, Math.round(raw.servings)))
      : 1;
  const source: Recipe['source'] = raw.source === 'Curated' ? 'Curated' : 'AI-Generated';

  const rawImg = typeof raw.imageUrl === 'string' ? raw.imageUrl.trim() : '';
  const imageUrl = rawImg ? sanitizeImageUrl(rawImg) : undefined;
  const tips =
    typeof raw.tips === 'string' && sanitizeText(raw.tips)
      ? sanitizeText(raw.tips).slice(0, 600)
      : undefined;
  const engineName =
    typeof raw.engineName === 'string' && sanitizeText(raw.engineName)
      ? sanitizeText(raw.engineName).slice(0, 80)
      : undefined;
  const caloriesApprox =
    typeof raw.caloriesApprox === 'number' && Number.isFinite(raw.caloriesApprox)
      ? Math.max(0, Math.min(10000, Math.round(raw.caloriesApprox)))
      : undefined;
  const rating =
    typeof raw.rating === 'number' && Number.isFinite(raw.rating)
      ? Math.max(0, Math.min(5, Number(raw.rating.toFixed(2))))
      : undefined;
  const reviewsCount =
    typeof raw.reviewsCount === 'number' && Number.isFinite(raw.reviewsCount)
      ? Math.max(0, Math.round(raw.reviewsCount))
      : undefined;

  let detailedIngredients: DetailedIngredient[] | undefined;
  if (Array.isArray(raw.detailedIngredients)) {
    const mapped = raw.detailedIngredients
      .filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === 'object' && !Array.isArray(d))
      .map(d => {
        const name = sanitizeText(String(d.name ?? '')).slice(0, 120);
        const amount = sanitizeText(String(d.amount ?? '')).slice(0, 80);
        if (!name) return null;
        const notes = typeof d.notes === 'string' && sanitizeText(d.notes) ? sanitizeText(d.notes).slice(0, 160) : undefined;
        const item: DetailedIngredient = {
          name,
          amount: amount || 'Secukupnya',
          ...(notes ? { notes } : {}),
          ...(typeof d.isMain === 'boolean' ? { isMain: d.isMain } : {})
        };
        return item;
      })
      .filter((d): d is DetailedIngredient => d !== null)
      .slice(0, 40);
    if (mapped.length > 0) detailedIngredients = mapped;
  }

  let nutritionFacts: NutritionFacts | undefined;
  if (raw.nutritionFacts && typeof raw.nutritionFacts === 'object' && !Array.isArray(raw.nutritionFacts)) {
    const nf = raw.nutritionFacts as Record<string, unknown>;
    const calories = Number(nf.calories);
    if (Number.isFinite(calories) && calories >= 0) {
      const fiber = typeof nf.fiber === 'string' && sanitizeText(nf.fiber) ? sanitizeText(nf.fiber).slice(0, 40) : undefined;
      nutritionFacts = {
        calories: Math.min(10000, Math.round(calories)),
        protein: sanitizeText(String(nf.protein ?? '0g')).slice(0, 40) || '0g',
        carbs: sanitizeText(String(nf.carbs ?? '0g')).slice(0, 40) || '0g',
        fat: sanitizeText(String(nf.fat ?? '0g')).slice(0, 40) || '0g',
        ...(fiber ? { fiber } : {})
      };
    }
  }

  let categoryTags: RecipeCategoryTag[] | undefined;
  if (Array.isArray(raw.categoryTags)) {
    const filtered = raw.categoryTags
      .map(t => (typeof t === 'string' ? (t.trim() as RecipeCategoryTag) : null))
      .filter((t): t is RecipeCategoryTag => t !== null && ALLOWED_RECIPE_TAGS.has(t))
      .slice(0, 6);
    if (filtered.length > 0) categoryTags = filtered;
  }

  return {
    id: rawId,
    title,
    description,
    matchedIngredients: sanitizeStringList(raw.matchedIngredients, 30, 120),
    additionalIngredients: sanitizeStringList(raw.additionalIngredients, 30, 120),
    ...(detailedIngredients ? { detailedIngredients } : {}),
    ...(nutritionFacts ? { nutritionFacts } : {}),
    prepTime,
    difficulty,
    servings,
    ...(caloriesApprox !== undefined ? { caloriesApprox } : {}),
    steps: sanitizeStringList(raw.steps, 30, 500),
    ...(tips ? { tips } : {}),
    source,
    ...(rating !== undefined ? { rating } : {}),
    ...(reviewsCount !== undefined ? { reviewsCount } : {}),
    ...(categoryTags ? { categoryTags } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(engineName ? { engineName } : {})
  };
}

export interface CreateAppOptions {
  enableRateLimit?: boolean;
  osmFetcher?: OsmFetcher;
  mailSender?: MailSender;
}

export function createApp(store: BemasDataStore, options: CreateAppOptions = {}) {
  const app = express();
  const enableRateLimit = options.enableRateLimit ?? config.nodeEnv !== 'test';
  const osmFetcher = options.osmFetcher ?? fetchOsmNearbyPlaces;
  const mailSender = options.mailSender ?? createDefaultMailSender();
  const { authenticateJWT, optionalAuthJWT } = createAuthMiddlewares(store);

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      xContentTypeOptions: true
    })
  );
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
    next();
  });
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalizedOrigin = normalizeCorsOrigin(origin);
        if (config.corsOrigins.includes('*') || config.corsOrigins.includes(normalizedOrigin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true
    })
  );

  const defaultJsonParser = express.json({ limit: '256kb' });
  const aiJsonParser = express.json({ limit: '8mb' });
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.path === '/api/v1/ai/generate' ? next() : defaultJsonParser(req, res, next)
  );

  if (enableRateLimit) {
    app.use(
      '/api/v1/',
      rateLimit({
        windowMs: 60 * 1000,
        max: 240,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          success: false,
          error: 'Terlalu banyak permintaan ke server. Silakan tunggu sebentar dan coba lagi.'
        }
      })
    );

    const authLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 25,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: 'Terlalu banyak percobaan autentikasi. Silakan tunggu 15 menit sebelum mencoba lagi.'
      }
    });
    app.use('/api/v1/auth/login', authLimiter);
    app.use('/api/v1/auth/register', authLimiter);
    app.use('/api/v1/auth/password', authLimiter);
    app.use('/api/v1/auth/forgot-password', authLimiter);
    app.use('/api/v1/auth/reset-password', authLimiter);

    const aiLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: config.aiRateLimitPerMin,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: 'Batas permintaan layanan AI per menit tercapai. Silakan tunggu sebentar atau gunakan Mode Lokal.'
      }
    });
    app.use('/api/v1/ai/generate', aiLimiter);
    app.use('/api/v1/ai/models', aiLimiter);

    const reportLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: 'Terlalu banyak pengiriman laporan kendala. Silakan tunggu beberapa menit sebelum mengirim kembali.'
      }
    });
    app.post('/api/v1/reports', reportLimiter);
  }

  // Health Check
  app.get('/api/v1/health', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      await store.ping();
      res.json({
        success: true,
        status: 'ok',
        service: 'bemas-api',
        database: 'connected',
        aiServerKeyConfigured: Boolean(config.geminiApiKey),
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      next(err);
    }
  });

  // --- FR-01: Registrasi Akun Baru ---
  app.post('/api/v1/auth/register', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || 'Data registrasi tidak valid.'
        });
        return;
      }

      const cleanName = sanitizeText(parsed.data.name);
      const cleanEmail = parsed.data.email.trim().toLowerCase();

      if (cleanName.length < 2) {
        res.status(400).json({ success: false, error: 'Nama lengkap minimal 2 karakter.' });
        return;
      }
      if (!isValidEmail(cleanEmail)) {
        res.status(400).json({ success: false, error: 'Format alamat email tidak valid.' });
        return;
      }
      if (parsed.data.role !== 'user') {
        res.status(403).json({
          success: false,
          error: 'Registrasi publik hanya tersedia untuk akun Pengguna Umum (user).'
        });
        return;
      }

      const passwordError = validatePasswordStrength(parsed.data.password);
      if (passwordError) {
        res.status(400).json({ success: false, error: passwordError });
        return;
      }

      const existing = await store.findUserByEmail(cleanEmail);
      if (existing) {
        res.status(409).json({
          success: false,
          error: 'Email sudah digunakan oleh akun lain.'
        });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const user = await store.createUser({
        id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: cleanName,
        email: cleanEmail,
        role: 'user',
        passwordHash,
        createdAt: new Date().toISOString()
      });

      res.status(201).json({
        success: true,
        user
      });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({
          success: false,
          error: 'Email sudah digunakan oleh akun lain.'
        });
        return;
      }
      next(err);
    }
  });

  // --- FR-02 & NFR-05: Login Akun + JWT + Lockout 5x ---
  app.post('/api/v1/auth/login', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || 'Email dan kata sandi wajib diisi.'
        });
        return;
      }

      const cleanEmail = parsed.data.email.trim().toLowerCase();
      if (!isValidEmail(cleanEmail)) {
        res.status(400).json({ success: false, error: 'Format alamat email tidak valid.' });
        return;
      }

      const now = Date.now();
      const attempt = await store.getLoginAttempt(cleanEmail);
      if (attempt?.lockedUntil && attempt.lockedUntil > now) {
        const remainingMinutes = Math.max(1, Math.ceil((attempt.lockedUntil - now) / 60000));
        res.status(429).json({
          success: false,
          error: `Akun diblokir sementara karena terlalu banyak percobaan gagal. Silakan coba lagi dalam ${remainingMinutes} menit.`,
          lockedUntil: attempt.lockedUntil,
          remainingAttempts: 0
        });
        return;
      }

      const storedUser = await store.findUserByEmail(cleanEmail);
      let isMatch = false;
      if (parsed.data.password.length <= 128) {
        const targetHash = storedUser ? storedUser.passwordHash : DUMMY_BCRYPT_HASH;
        const verified = await verifyPassword(parsed.data.password, targetHash);
        isMatch = Boolean(storedUser) && verified;
      }

      if (!storedUser || !isMatch) {
        const nextAttempt = await store.recordFailedLoginAttempt(
          cleanEmail,
          now,
          MAX_LOGIN_ATTEMPTS,
          LOCKOUT_DURATION_MS
        );

        const remainingAttempts = Math.max(0, MAX_LOGIN_ATTEMPTS - nextAttempt.attemptCount);
        if (nextAttempt.lockedUntil && nextAttempt.lockedUntil > now) {
          res.status(429).json({
            success: false,
            error:
              'Terlalu banyak percobaan login gagal (5x). Akun diblokir sementara selama 15 menit sesuai kebijakan keamanan.',
            lockedUntil: nextAttempt.lockedUntil,
            remainingAttempts: 0
          });
          return;
        }

        res.status(401).json({
          success: false,
          error: `Email atau kata sandi salah. Sisa percobaan: ${remainingAttempts}x.`,
          remainingAttempts
        });
        return;
      }

      await store.clearLoginAttempt(cleanEmail);
      const { passwordHash: _ignored, ...publicUser } = storedUser;
      const token = signAuthToken(publicUser);

      res.json({
        success: true,
        user: publicUser,
        token
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/auth/me', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = await store.findUserById(req.authUser!.id);
      if (!user) {
        res.status(404).json({ success: false, error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      res.json({ success: true, user });
    } catch (err) {
      next(err);
    }
  });

  app.patch(
    '/api/v1/auth/profile',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
        const cleanName = sanitizeText(rawName);
        if (cleanName.length < 2 || cleanName.length > 120) {
          res.status(400).json({
            success: false,
            error: 'Nama lengkap harus antara 2 sampai 120 karakter.'
          });
          return;
        }
        const updated = await store.updateUserProfile(req.authUser!.id, cleanName);
        if (!updated) {
          res.status(404).json({ success: false, error: 'Akun pengguna tidak ditemukan.' });
          return;
        }
        res.json({ success: true, user: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/v1/auth/password',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const currentPassword =
          typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

        if (!currentPassword || currentPassword.length > 128) {
          res.status(currentPassword ? 401 : 400).json({
            success: false,
            error: currentPassword ? 'Kata sandi saat ini tidak sesuai.' : 'Kata sandi saat ini wajib diisi.'
          });
          return;
        }

        const strengthError = validatePasswordStrength(newPassword);
        if (strengthError) {
          res.status(400).json({ success: false, error: strengthError });
          return;
        }

        const currentUser = await store.findUserById(req.authUser!.id);
        const storedUser = currentUser ? await store.findUserByEmail(currentUser.email) : null;
        if (!storedUser) {
          res.status(404).json({ success: false, error: 'Akun pengguna tidak ditemukan.' });
          return;
        }

        const isCurrentValid = await verifyPassword(currentPassword, storedUser.passwordHash);
        if (!isCurrentValid) {
          res.status(401).json({
            success: false,
            error: 'Kata sandi saat ini tidak sesuai.'
          });
          return;
        }

        const nextHash = await hashPassword(newPassword);
        await store.updateUserPassword(storedUser.id, nextHash);
        const updatedUser = await store.findUserById(storedUser.id);
        res.json({
          success: true,
          message: 'Kata sandi berhasil diperbarui.',
          ...(updatedUser ? { user: updatedUser, token: signAuthToken(updatedUser) } : {})
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- UC-02 Langkah 2a: Lupa & Reset Kata Sandi ---
  app.post('/api/v1/auth/forgot-password', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!isValidEmail(cleanEmail)) {
        res.status(400).json({ success: false, error: 'Format alamat email tidak valid.' });
        return;
      }

      if (!options.mailSender && config.nodeEnv === 'production' && !hasConfiguredEmailProvider(config)) {
        res.status(503).json({
          success: false,
          code: 'EMAIL_NOT_CONFIGURED',
          error:
            'Layanan email pemulihan kata sandi belum dikonfigurasi di server. Pastikan RESEND_API_KEY, BREVO_API_KEY, atau SMTP_HOST sudah diisi.'
        });
        return;
      }

      const rawOrigin = typeof req.headers.origin === 'string' ? normalizeCorsOrigin(req.headers.origin) : '';
      const resolvedPublicAppUrl =
        process.env.APP_PUBLIC_URL?.trim()
          ? config.appPublicUrl
          : rawOrigin && rawOrigin !== '*' && config.corsOrigins.includes(rawOrigin)
          ? rawOrigin
          : config.appPublicUrl;

      const user = await store.findUserByEmail(cleanEmail);
      if (user) {
        const { rawToken, tokenHash } = generatePasswordResetToken();
        await store.createPasswordResetToken({
          id: `rst-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId: user.id,
          tokenHash,
          expiresAt: Date.now() + PASSWORD_RESET_TTL_MS,
          usedAt: null,
          createdAt: new Date().toISOString()
        });
        const resetUrl = `${resolvedPublicAppUrl}/#reset-password?token=${encodeURIComponent(rawToken)}`;
        await mailSender.sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl,
          expiresMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60000)
        });
      }

      res.json({
        success: true,
        message:
          'Jika alamat email terdaftar di sistem BEMAS, instruksi pemulihan kata sandi telah dikirimkan.'
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/auth/reset-password', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (rawToken.length < 32 || !/^[a-f0-9]{64}$/i.test(rawToken)) {
        res.status(400).json({
          success: false,
          error: 'Tautan atau token reset kata sandi tidak valid.'
        });
        return;
      }

      const strengthError = validatePasswordStrength(newPassword);
      if (strengthError) {
        res.status(400).json({ success: false, error: strengthError });
        return;
      }

      const userId = await store.consumePasswordResetToken(hashResetToken(rawToken), Date.now());
      if (!userId) {
        res.status(400).json({
          success: false,
          error: 'Tautan reset kata sandi tidak valid, sudah digunakan, atau telah kedaluwarsa.'
        });
        return;
      }

      const nextHash = await hashPassword(newPassword);
      await store.updateUserPassword(userId, nextHash);
      const user = await store.findUserById(userId);
      if (user) {
        await store.clearLoginAttempt(user.email);
      }

      res.json({
        success: true,
        message: 'Kata sandi berhasil diperbarui. Silakan masuk menggunakan kata sandi baru Anda.'
      });
    } catch (err) {
      next(err);
    }
  });

  // --- FR-04 / UC-04: Pencarian Tempat Kuliner GIS Publik ---
  app.get('/api/v1/places', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const priceRange = typeof req.query.priceRange === 'string' ? req.query.priceRange.trim() : '';
      const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'default';
      const lat = parseQueryNumber(req.query.lat);
      const lng = parseQueryNumber(req.query.lng);
      const hasCoords = lat !== null && lng !== null && isValidCoordinate(lat, lng);

      let places = await store.listPlaces({ includeDeleted: false });

      if (q) {
        places = places.filter(p => {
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
        places = places.filter(p => p.category === category);
      }

      if (priceRange && priceRange !== 'Semua Harga') {
        places = places.filter(p => p.priceRange === priceRange);
      }

      if (hasCoords) {
        places = places.map(p => ({
          ...p,
          distanceKm: calculateHaversineKm(lat!, lng!, p.lat, p.lng)
        }));
      }

      if (sort === 'nearest' && hasCoords) {
        places.sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
      } else if (sort === 'rating') {
        places.sort((a, b) => b.rating - a.rating);
      }

      res.json({ success: true, places });
    } catch (err) {
      next(err);
    }
  });

  // --- FR-08, FR-09, FR-10: Admin CRUD & Soft Delete + Restore Tempat Kuliner ---
  app.get(
    '/api/v1/admin/places',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const includeDeleted = req.query.includeDeleted === 'true';
        const [places, usersCount] = await Promise.all([
          store.listPlaces({ includeDeleted }),
          store.countUsers()
        ]);
        res.json({ success: true, places, usersCount });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/admin/places',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = createPlaceSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            success: false,
            error: parsed.error.issues[0]?.message || 'Data tempat kuliner tidak valid.'
          });
          return;
        }
        const data = parsed.data;
        if (!isValidCoordinate(data.lat, data.lng)) {
          res.status(400).json({
            success: false,
            error: 'Format koordinat latitude/longitude tidak valid.'
          });
          return;
        }
        const id = `place-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const cleanName = sanitizeText(data.name);
        const cleanAddress = sanitizeText(data.address);
        const cleanHours = sanitizeText(data.operatingHours);
        const featuredMenu = sanitizeText(data.featuredMenu);
        if (cleanName.length < 2 || cleanAddress.length < 4 || cleanHours.length < 3 || featuredMenu.length < 2) {
          res.status(400).json({
            success: false,
            error: 'Data teks tempat kuliner tidak valid atau mengandung karakter terlarang.'
          });
          return;
        }
        const normalizedMenus = normalizeMenuItems(data.menuList, id, true);
        const menuList =
          normalizedMenus.length > 0
            ? normalizedMenus
            : [
                {
                  id: `${id}-m-${Date.now()}-0`,
                  name: featuredMenu,
                  price: data.priceRange === 'Mahal' ? 55000 : data.priceRange === 'Sedang' ? 28000 : 15000,
                  description: 'Menu unggulan',
                  isPopular: true
                }
              ];
        const created = await store.createPlace({
          id,
          name: cleanName,
          category: data.category,
          address: cleanAddress,
          lat: data.lat,
          lng: data.lng,
          operatingHours: cleanHours,
          phone: data.phone ? sanitizeText(data.phone) : undefined,
          featuredMenu,
          priceRange: data.priceRange,
          imageUrl: sanitizeImageUrl(data.imageUrl),
          isVerified: Boolean(data.isVerified),
          menuList
        });
        res.status(201).json({ success: true, place: created });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/v1/admin/places/:id',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = updatePlaceSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            success: false,
            error: parsed.error.issues[0]?.message || 'Pembaruan data kuliner tidak valid.'
          });
          return;
        }
        const data = parsed.data;
        if (data.lat !== undefined && !isValidCoordinate(data.lat, 0)) {
          res.status(400).json({
            success: false,
            error: 'Format koordinat latitude tidak valid (-90 sampai 90).'
          });
          return;
        }
        if (data.lng !== undefined && !isValidCoordinate(0, data.lng)) {
          res.status(400).json({
            success: false,
            error: 'Format koordinat longitude tidak valid (-180 sampai 180).'
          });
          return;
        }

        const cleanName = data.name !== undefined ? sanitizeText(data.name) : undefined;
        const cleanAddress = data.address !== undefined ? sanitizeText(data.address) : undefined;
        const cleanHours = data.operatingHours !== undefined ? sanitizeText(data.operatingHours) : undefined;
        const cleanFeaturedMenu = data.featuredMenu !== undefined ? sanitizeText(data.featuredMenu) : undefined;
        if (
          (cleanName !== undefined && cleanName.length < 2) ||
          (cleanAddress !== undefined && cleanAddress.length < 4) ||
          (cleanHours !== undefined && cleanHours.length < 3) ||
          (cleanFeaturedMenu !== undefined && cleanFeaturedMenu.length < 2)
        ) {
          res.status(400).json({
            success: false,
            error: 'Pembaruan data teks tempat kuliner terlalu pendek setelah sanitasi.'
          });
          return;
        }

        const updated = await store.updatePlace(req.params.id, {
          ...(cleanName !== undefined ? { name: cleanName } : {}),
          ...(data.category !== undefined ? { category: data.category } : {}),
          ...(cleanAddress !== undefined ? { address: cleanAddress } : {}),
          ...(data.lat !== undefined ? { lat: data.lat } : {}),
          ...(data.lng !== undefined ? { lng: data.lng } : {}),
          ...(cleanHours !== undefined ? { operatingHours: cleanHours } : {}),
          ...(data.phone !== undefined ? { phone: sanitizeText(data.phone) } : {}),
          ...(cleanFeaturedMenu !== undefined ? { featuredMenu: cleanFeaturedMenu } : {}),
          ...(data.priceRange !== undefined ? { priceRange: data.priceRange } : {}),
          ...(data.imageUrl !== undefined ? { imageUrl: sanitizeImageUrl(data.imageUrl) } : {}),
          ...(data.isVerified !== undefined ? { isVerified: Boolean(data.isVerified) } : {}),
          ...(data.menuList !== undefined
            ? { menuList: normalizeMenuItems(data.menuList, req.params.id) }
            : {})
        });

        if (!updated) {
          res.status(404).json({ success: false, error: 'Data tempat kuliner tidak ditemukan.' });
          return;
        }
        res.json({ success: true, place: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/v1/admin/places/:id',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const deleted = await store.softDeletePlace(req.params.id);
        if (!deleted) {
          res.status(404).json({ success: false, error: 'Data tempat kuliner tidak ditemukan.' });
          return;
        }
        res.json({ success: true, deletedId: req.params.id });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/admin/places/:id/restore',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const restored = await store.restorePlace(req.params.id);
        if (!restored) {
          res.status(404).json({
            success: false,
            error: 'Data kuliner tidak ditemukan atau belum dihapus.'
          });
          return;
        }
        res.json({ success: true, place: restored });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Admin Helper: Impor Kandidat Kuliner dari OpenStreetMap Overpass API ---
  app.get(
    '/api/v1/admin/osm/nearby',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response) => {
      const lat =
        req.query.lat !== undefined ? (parseQueryNumber(req.query.lat) ?? Number.NaN) : -1.1525;
      const lng =
        req.query.lng !== undefined ? (parseQueryNumber(req.query.lng) ?? Number.NaN) : 116.863;
      const rawRadius =
        req.query.radius !== undefined ? (parseQueryNumber(req.query.radius) ?? Number.NaN) : 3000;

      if (!isValidCoordinate(lat, lng) || !Number.isFinite(rawRadius)) {
        res.status(400).json({
          success: false,
          error: 'Parameter koordinat atau radius pencarian tidak valid.'
        });
        return;
      }

      const radiusMeters = Math.min(10000, Math.max(500, Math.round(rawRadius)));

      try {
        const existingPlaces = await store.listPlaces({ includeDeleted: false });
        const { candidates, source } = await osmFetcher({
          lat,
          lng,
          radiusMeters,
          existingPlaces
        });
        res.json({
          success: true,
          origin: { lat, lng },
          radiusMeters,
          source,
          total: candidates.length,
          candidates
        });
      } catch (err) {
        res.status(502).json({
          success: false,
          error: err instanceof Error ? err.message : 'Gagal mengambil data dari OpenStreetMap.'
        });
      }
    }
  );

  // --- Admin Helper: Server-Side Nominatim Geocode Search & Reverse ---
  app.get(
    '/api/v1/admin/geocode/search',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response) => {
      const q = typeof req.query.q === 'string' ? sanitizeText(req.query.q).trim() : '';
      if (q.length < 2) {
        res.status(400).json({
          success: false,
          error: 'Masukkan minimal 2 karakter kata kunci lokasi.'
        });
        return;
      }

      const qWithBalikpapan = /balikpapan/i.test(q) ? q : `${q}, Balikpapan`;
      if (config.nodeEnv !== 'test') {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        try {
          const upstream = await fetch(
            `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=id&q=${encodeURIComponent(
              qWithBalikpapan
            )}`,
            {
              headers: {
                'User-Agent': 'BEMAS-GIS-Admin/1.0',
                Accept: 'application/json'
              },
              signal: controller.signal
            }
          );
          if (upstream.ok) {
            const payload = (await upstream.json().catch(() => null)) as
              | Array<{ display_name?: unknown; lat?: unknown; lon?: unknown }>
              | null;
            if (Array.isArray(payload)) {
              const results = payload
                .map(item => {
                  const lat = Number(item?.lat);
                  const lng = Number(item?.lon);
                  const displayName =
                    typeof item?.display_name === 'string' ? sanitizeText(item.display_name) : '';
                  if (!displayName || !isValidCoordinate(lat, lng)) return null;
                  return { displayName, lat, lng };
                })
                .filter((x): x is { displayName: string; lat: number; lng: number } => x !== null);
              if (results.length > 0) {
                res.json({ success: true, results });
                return;
              }
            }
          }
        } catch {
          // Fallback ke daftar area lokal Balikpapan saat offline/timeout
        } finally {
          clearTimeout(timer);
        }
      }

      res.json({
        success: true,
        results: findLocalBalikpapanMatches(q)
      });
    }
  );

  app.get(
    '/api/v1/admin/geocode/reverse',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response) => {
      const lat = parseQueryNumber(req.query.lat);
      const lng = parseQueryNumber(req.query.lng);
      if (lat === null || lng === null || !isValidCoordinate(lat, lng)) {
        res.status(400).json({
          success: false,
          error: 'Parameter koordinat latitude/longitude tidak valid.'
        });
        return;
      }

      if (config.nodeEnv !== 'test') {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        try {
          const upstream = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
            {
              headers: {
                'User-Agent': 'BEMAS-GIS-Admin/1.0',
                Accept: 'application/json'
              },
              signal: controller.signal
            }
          );
          if (upstream.ok) {
            const payload = (await upstream.json().catch(() => null)) as {
              display_name?: unknown;
              address?: Record<string, unknown>;
            } | null;
            if (payload) {
              const addr = payload.address ?? {};
              const parts = [
                addr.road,
                addr.suburb || addr.village || addr.neighbourhood,
                addr.city_district || addr.district,
                addr.city || addr.town
              ]
                .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
                .map(v => sanitizeText(v));
              const formatted =
                parts.length > 0
                  ? parts.join(', ')
                  : typeof payload.display_name === 'string'
                  ? sanitizeText(payload.display_name)
                  : '';
              if (formatted) {
                res.json({ success: true, address: formatted });
                return;
              }
            }
          }
        } catch {
          // Fallback ke wilayah Balikpapan terdekat saat offline/timeout
        } finally {
          clearTimeout(timer);
        }
      }

      res.json({
        success: true,
        address: buildFallbackReverseAddress(lat, lng)
      });
    }
  );

  // --- FR-05 & FR-06: Favorit Resep & Tempat Kuliner ---
  app.get(
    '/api/v1/favorites/recipes',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const recipes = await store.listFavoriteRecipes(req.authUser!.id);
        res.json({ success: true, recipes });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/favorites/recipes/toggle',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sanitizedRecipe = sanitizeRecipeObject(req.body?.recipe);
        if (!sanitizedRecipe) {
          res.status(400).json({ success: false, error: 'Data resep favorit tidak valid.' });
          return;
        }
        const result = await store.toggleFavoriteRecipe(req.authUser!.id, sanitizedRecipe);
        res.json({ success: true, ...result });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/v1/favorites/recipes/:recipeId',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const removed = await store.removeFavoriteRecipe(req.authUser!.id, req.params.recipeId);
        res.json({ success: true, removed });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/v1/favorites/places',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const places = await store.listFavoritePlaces(req.authUser!.id);
        res.json({ success: true, places });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/favorites/places/toggle',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const placeId = typeof req.body?.placeId === 'string' ? req.body.placeId.trim() : '';
        if (!placeId) {
          res.status(400).json({ success: false, error: 'ID tempat kuliner wajib disertakan.' });
          return;
        }
        const result = await store.toggleFavoritePlace(req.authUser!.id, placeId);
        if (!result) {
          res.status(404).json({ success: false, error: 'Tempat kuliner tidak ditemukan.' });
          return;
        }
        res.json({ success: true, ...result });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/v1/favorites/places/:placeId',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const removed = await store.removeFavoritePlace(req.authUser!.id, req.params.placeId);
        res.json({ success: true, removed });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- FR-07 & FR-11: Laporan Kendala Pengguna & Balasan Admin ---
  app.post(
    '/api/v1/reports',
    optionalAuthJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = createReportSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            success: false,
            error: parsed.error.issues[0]?.message || 'Formulir laporan kendala belum lengkap.'
          });
          return;
        }
        const cleanEmail = parsed.data.email.trim().toLowerCase();
        if (!isValidEmail(cleanEmail)) {
          res.status(400).json({ success: false, error: 'Format email pelapor tidak valid.' });
          return;
        }
        const cleanName = sanitizeText(parsed.data.name);
        const cleanSubject = sanitizeText(parsed.data.subject);
        const cleanDescription = sanitizeText(parsed.data.description);
        if (cleanName.length < 2 || cleanSubject.length < 3 || cleanDescription.length < 8) {
          res.status(400).json({
            success: false,
            error: 'Nama, subjek, atau deskripsi kendala tidak valid setelah sanitasi.'
          });
          return;
        }
        const category = VALID_REPORT_CATEGORIES.includes(parsed.data.category as IssueReportCategory)
          ? (parsed.data.category as IssueReportCategory)
          : 'Saran & Lainnya';

        const report = await store.createReport({
          id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          userId: req.authUser?.id ?? null,
          name: cleanName,
          email: cleanEmail,
          category,
          subject: cleanSubject,
          description: cleanDescription,
          createdAt: new Date().toISOString()
        });

        res.status(201).json({ success: true, report });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/v1/reports/my',
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const reports = await store.listReports({
          userId: req.authUser!.id
        });
        res.json({ success: true, reports });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/v1/admin/reports',
    authenticateJWT,
    requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
        const status =
          statusParam === 'Baru' || statusParam === 'Diproses' || statusParam === 'Selesai'
            ? (statusParam as IssueReportStatus)
            : undefined;
        const reports = await store.listReports(status ? { status } : undefined);
        res.json({ success: true, reports });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/v1/admin/reports/:id/reply',
    authenticateJWT,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = replyReportSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            success: false,
            error: parsed.error.issues[0]?.message || 'Isi balasan dan status laporan wajib diisi.'
          });
          return;
        }
        const cleanReply = sanitizeText(parsed.data.adminReply);
        if (cleanReply.length < 3) {
          res.status(400).json({ success: false, error: 'Balasan admin minimal 3 karakter.' });
          return;
        }
        const updated = await store.replyReport(req.params.id, {
          status: parsed.data.status,
          adminReply: cleanReply,
          repliedBy: req.authUser!.id,
          repliedAt: new Date().toISOString()
        });
        if (!updated) {
          res.status(404).json({ success: false, error: 'Laporan kendala tidak ditemukan.' });
          return;
        }

        const mailResult = await mailSender.sendIssueReplyEmail({
          to: updated.email,
          reporterName: updated.name,
          reportId: updated.id,
          subject: updated.subject,
          status: updated.status,
          adminReply: updated.adminReply || sanitizeText(parsed.data.adminReply)
        });

        if (mailResult.sent) {
          const sentAt = new Date().toISOString();
          await store.markReportEmailSent(updated.id, sentAt);
          updated.emailSentAt = sentAt;
        }

        res.json({
          success: true,
          report: updated,
          emailSent: mailResult.sent,
          emailProvider: mailResult.provider
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- FR-03: Proxy Google Gemini AI Server-Side & Shared Cache ---
  const extractClientGeminiKey = (req: Request): string => {
    const customHeader = req.headers['x-gemini-api-key'];
    const googHeader = req.headers['x-goog-api-key'];
    const raw =
      typeof customHeader === 'string' && customHeader.trim()
        ? customHeader
        : typeof googHeader === 'string'
        ? googHeader
        : '';
    return raw.trim();
  };

  const resolveGeminiHeaderKey = (req: Request): string => {
    return extractClientGeminiKey(req) || config.geminiApiKey;
  };

  app.get('/api/v1/ai/status', (_req: Request, res: Response) => {
    res.json({
      success: true,
      serverKeyConfigured: Boolean(config.geminiApiKey)
    });
  });

  app.get('/api/v1/ai/models', async (req: Request, res: Response) => {
    const activeKey = resolveGeminiHeaderKey(req);
    if (!activeKey) {
      res.status(503).json({
        success: false,
        code: 'NO_API_KEY',
        models: [],
        error: 'Kunci Gemini AI server belum dikonfigurasi.'
      });
      return;
    }

    for (const version of ['v1beta', 'v1'] as const) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const listRes = await fetch(`https://generativelanguage.googleapis.com/${version}/models`, {
          headers: { 'x-goog-api-key': activeKey },
          signal: controller.signal
        });
        if (listRes.ok) {
          const data = (await listRes.json().catch(() => null)) as {
            models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
          } | null;
          if (Array.isArray(data?.models)) {
            const supported = data.models
              .filter(
                m =>
                  typeof m?.name === 'string' &&
                  Array.isArray(m.supportedGenerationMethods) &&
                  m.supportedGenerationMethods.includes('generateContent')
              )
              .map(m => String(m.name).replace(/^models\//, ''));
            if (supported.length > 0) {
              res.json({ success: true, version, models: supported });
              return;
            }
          }
        }
      } catch {
        // Coba versi API berikutnya
      } finally {
        clearTimeout(timer);
      }
    }

    res.json({ success: true, version: 'v1beta', models: [] });
  });

  app.post('/api/v1/ai/generate', optionalAuthJWT, aiJsonParser, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const clientKey = extractClientGeminiKey(req);
      const activeKey = clientKey || config.geminiApiKey;

      if (!activeKey) {
        res.status(503).json({
          success: false,
          code: 'NO_API_KEY',
          error: 'Kunci Gemini AI server belum dikonfigurasi. Gunakan mode lokal.'
        });
        return;
      }

      if (!clientKey && !req.authUser) {
        res.status(401).json({
          success: false,
          code: 'AUTH_REQUIRED',
          error: 'Silakan masuk terlebih dahulu untuk menggunakan layanan AI server, atau masukkan Gemini API Key Anda sendiri.'
        });
        return;
      }

      const model = isValidGeminiModelName(req.body?.model)
        ? req.body.model.trim()
        : 'gemini-flash-lite-latest';
      const version =
        typeof req.body?.version === 'string' && ALLOWED_GEMINI_VERSIONS.has(req.body.version)
          ? req.body.version
          : 'v1beta';

      let payload: Record<string, unknown> | null =
        req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload)
          ? (req.body.payload as Record<string, unknown>)
          : null;

      if (!payload && Array.isArray(req.body?.contents)) {
        payload = {
          contents: req.body.contents,
          ...(req.body.systemInstruction !== undefined
            ? { systemInstruction: req.body.systemInstruction }
            : {}),
          ...(req.body.generationConfig !== undefined
            ? { generationConfig: req.body.generationConfig }
            : {})
        };
      }

      if (!payload || !Array.isArray(payload.contents) || payload.contents.length === 0) {
        res.status(400).json({ success: false, error: 'Payload permintaan AI tidak valid.' });
        return;
      }

      let quotaReserved = false;
      if (req.authUser) {
        const reservation = await store.reserveAiQuotaSlot(req.authUser.id);
        if (!reservation.allowed) {
          res.status(429).json({
            success: false,
            code: 'AI_QUOTA_EXCEEDED',
            error: 'Kuota harian Resep AI tercapai. Tingkatkan ke BEMAS Pro untuk batas lebih tinggi.'
          });
          return;
        }
        quotaReserved = true;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const upstream = await fetch(
          `https://generativelanguage.googleapis.com/${version}/models/${encodeURIComponent(
            model
          )}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': activeKey
            },
            body: JSON.stringify(payload),
            signal: controller.signal
          }
        );
        const bodyText = await upstream.text();
        if (!upstream.ok) {
          if (quotaReserved && req.authUser) {
            await store.releaseAiQuotaSlot(req.authUser.id);
          }
          let safeMessage = 'Layanan AI Gemini sedang sibuk atau menolak permintaan. Silakan coba lagi.';
          try {
            const parsedErr = JSON.parse(bodyText) as { error?: { message?: unknown } };
            if (typeof parsedErr?.error?.message === 'string') {
              const cleaned = sanitizeText(parsedErr.error.message).slice(0, 240);
              if (cleaned && !/stack|trace|at\s+\w+\s*\(/i.test(cleaned)) {
                safeMessage = cleaned;
              }
            }
          } catch {
            // Abaikan body non-JSON/HTML agar detail internal tidak bocor
          }
          const safeStatus = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
          res.status(safeStatus).json({
            success: false,
            error: safeMessage
          });
          return;
        }

        res.status(upstream.status).type('application/json').send(bodyText);
      } catch (fetchErr) {
        if (quotaReserved && req.authUser) {
          await store.releaseAiQuotaSlot(req.authUser.id);
        }
        if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
          res.status(504).json({
            success: false,
            error: 'Permintaan ke layanan AI Gemini melebihi batas waktu. Silakan coba lagi.'
          });
          return;
        }
        throw fetchErr;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/ai/cache/:key', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const entry = await store.getAiCache(req.params.key);
      if (!entry) {
        res.status(404).json({ success: false, error: 'Cache tidak ditemukan.' });
        return;
      }
      res.json({ success: true, entry });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/ai/cache', authenticateJWT, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { cacheKey, ingredientsKey, recipes, modelUsed, expiresAt } = req.body ?? {};
      const cleanCacheKey = typeof cacheKey === 'string' ? sanitizeText(cacheKey).slice(0, 160) : '';
      if (
        cleanCacheKey.length < 2 ||
        !Array.isArray(recipes) ||
        recipes.length === 0 ||
        recipes.length > 12
      ) {
        res.status(400).json({ success: false, error: 'Data cache resep tidak valid.' });
        return;
      }

      const sanitizedRecipes: Recipe[] = [];
      for (const item of recipes) {
        const sanitized = sanitizeRecipeObject(item);
        if (!sanitized || sanitized.steps.length === 0) {
          res.status(400).json({ success: false, error: 'Setiap resep cache wajib memiliki id, title, dan langkah memasak yang valid.' });
          return;
        }
        sanitizedRecipes.push(sanitized);
      }

      const existing = await store.getAiCache(cleanCacheKey);
      if (existing && req.authUser?.role !== 'admin') {
        res.status(200).json({ success: true, cached: true });
        return;
      }

      const maxTtlMs = 7 * 24 * 60 * 60 * 1000;
      const boundedExpiresAt =
        typeof expiresAt === 'number' && Number.isFinite(expiresAt)
          ? Math.min(expiresAt, Date.now() + maxTtlMs)
          : undefined;

      await store.setAiCache({
        cacheKey: cleanCacheKey,
        ingredientsKey: sanitizeText(String(ingredientsKey || '')).slice(0, 512),
        recipes: sanitizedRecipes,
        modelUsed: sanitizeText(String(modelUsed || 'BEMAS AI')).slice(0, 80),
        createdAt: new Date().toISOString(),
        ...(boundedExpiresAt !== undefined ? { expiresAt: boundedExpiresAt } : {})
      });
      res.status(201).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // Mount BEMAS Pro Routes (/api/v1/pro/* & /api/v1/admin/pro/*)
  app.use('/api/v1', createProRouter(store, mailSender, authenticateJWT, enableRateLimit));

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ success: false, error: 'Endpoint API tidak ditemukan.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const errObj = err as { status?: number; statusCode?: number; type?: string } | null;
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413 || errObj?.statusCode === 413) {
      res.status(413).json({
        success: false,
        error: 'Ukuran data permintaan melebihi batas aman server.'
      });
      return;
    }
    if (err instanceof SyntaxError && (errObj?.status === 400 || errObj?.statusCode === 400) && 'body' in err) {
      res.status(400).json({
        success: false,
        error: 'Format JSON permintaan tidak valid.'
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal pada server.';
    if (config.nodeEnv !== 'test') {
      console.error('[bemas-api] Unhandled error:', err);
    }
    res.status(500).json({
      success: false,
      error: config.nodeEnv === 'production' ? 'Terjadi kesalahan internal server.' : message
    });
  });

  return app;
}
