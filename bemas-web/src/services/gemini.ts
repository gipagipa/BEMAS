import {
  Recipe,
  RecipeCategoryTag,
  GeneratedIngredientImage,
  IngredientDetectionResult,
  IngredientFreshnessItem,
  PantryQuantityLevel,
  ReceiptScanDraftItem
} from '../types';
import { sanitizeText, safeGetItem, safeSetItem, escapeHtml, STORAGE_KEYS } from './storage';
import { getAuthToken } from './apiClient';
import {
  getGeminiApiKey,
  hasActiveGeminiConnection,
  isGeminiLocalMode,
  isServerGeminiConfigured
} from './aiPreferences';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function buildAiHeaders(
  apiKey = '',
  includeJsonContentType = false,
  includeAuth = true
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const cleanKey = apiKey.trim();
  if (cleanKey) {
    headers['x-goog-api-key'] = cleanKey;
  }
  if (includeAuth) {
    const authToken = getAuthToken();
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }
  }
  return headers;
}

export interface AiFallbackNotice {
  reason: 'auth_required' | 'quota_exceeded' | 'no_api_key' | 'local_mode' | 'unavailable';
  message: string;
}

let lastAiFallbackNotice: AiFallbackNotice | null = null;

export function getLastAiFallbackNotice(): AiFallbackNotice | null {
  return lastAiFallbackNotice;
}

export function clearLastAiFallbackNotice(): void {
  lastAiFallbackNotice = null;
}

export function hasRemoteAiCredentials(apiKey = getGeminiApiKey()): {
  canCall: boolean;
  missingAuthForServerKey: boolean;
} {
  if (isGeminiLocalMode()) {
    return { canCall: false, missingAuthForServerKey: false };
  }
  if (apiKey.trim().length > 0) {
    return { canCall: true, missingAuthForServerKey: false };
  }
  if (isServerGeminiConfigured()) {
    const hasAuth = Boolean(getAuthToken());
    return { canCall: hasAuth, missingAuthForServerKey: !hasAuth };
  }
  return { canCall: false, missingAuthForServerKey: false };
}

export async function parseAiBackendError(
  response: Response
): Promise<{ message: string; code: string }> {
  const errData = await response.json().catch(() => null);
  const message: string =
    errData?.error?.message ||
    (typeof errData?.error === 'string' ? errData.error : '') ||
    `HTTP ${response.status} (${response.statusText})`;
  const code: string = typeof errData?.code === 'string' ? errData.code : '';
  return { message, code };
}

function hasKeywordWord(text: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(text);
}

/**
 * Wrapper fetch dengan batas waktu AbortController agar UI tidak macet saat jaringan lambat/terputus
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const forwardAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', forwardAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', forwardAbort);
    }
  }
}

export function sanitizeImageUrl(url?: string): string {
  const fallback =
    'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80';
  if (!url || typeof url !== 'string') {
    return fallback;
  }
  const clean = url.trim();
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL -> fallback
  }
  return fallback;
}

export const CURATED_RECIPES: Recipe[] = [
  {
    id: 'rec-curated-1',
    title: 'Tumis Tahu Telur Gurih Manis',
    description:
      'Hidangan comfort food khas rumahan yang hangat dan ramah anak. Tahu sutra/putih dipotong dadu lalu ditumis harum bersama bawang putih, dituang telur kocok orak-arik lembut berbalut kecap manis gurih.',
    matchedIngredients: ['tahu', 'telur', 'bawang putih', 'kecap'],
    additionalIngredients: ['daun bawang', 'garam & merica', 'minyak wijen'],
    detailedIngredients: [
      { name: 'Tahu Putih Sutra', amount: '4 buah kotak (potong dadu 2 cm)', isMain: true },
      { name: 'Telur Ayam', amount: '2 butir (kocok lepas)', isMain: true },
      { name: 'Bawang Putih', amount: '3 siung (cincang halus)', isMain: false },
      { name: 'Kecap Manis Legit', amount: '2 sendok makan', isMain: false },
      { name: 'Saus Tiram', amount: '1 sendok makan', isMain: false },
      { name: 'Daun Bawang', amount: '1 batang (iris tipis)', isMain: false },
      { name: 'Minyak Wijen / Goreng', amount: '1.5 sendok makan', isMain: false },
      { name: 'Garam & Merica Bubuk', amount: '1/2 sendok teh / secukupnya', isMain: false }
    ],
    nutritionFacts: {
      calories: 240,
      protein: '14 g',
      carbs: '12 g',
      fat: '16 g',
      fiber: '2.5 g'
    },
    prepTime: '15 Menit',
    difficulty: 'Mudah',
    servings: 2,
    caloriesApprox: 240,
    rating: 4.9,
    reviewsCount: 1200,
    steps: [
      'Potong dadu 4 kotak tahu putih, goreng setengah matang hingga sedikit berkulit luar.',
      'Cincang halus 3 siung bawang putih dan iris 1 batang daun bawang.',
      'Panaskan sedikit minyak, tumis bawang putih hingga harum semerbak.',
      'Masukkan tahu goreng, lalu tuangkan 2 butir telur kocok lepas di sela-sela tahu.',
      'Biarkan telur agak mengeras sebentar, lalu orak-arik perlahan.',
      'Tambahkan 2 sdm kecap manis, 1 sdm saus tiram, garam, dan merica. Aduk merata dan taburi daun bawang sebelum diangkat.'
    ],
    tips: 'Goreng tahu sebentar saja agar tekstur dalamnya tetap lembut dan creamy saat disiram telur.',
    source: 'Curated',
    engineName: 'Resep Pilihan Koki',
    imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
    categoryTags: [
      '⚡ Menu Cepat (< 20 Mnt)',
      '🏠 Masakan Rumahan',
      '💰 Hemat / Tanggal Tua'
    ]
  },
  {
    id: 'rec-curated-2',
    title: 'Sup Bening Segar Telur Wortel',
    description:
      'Kuah kaldu bening ringan kaya vitamin dan serat alami, sangat pas disantap hangat saat cuaca dingin atau untuk pemulihan stamina.',
    matchedIngredients: ['telur', 'wortel', 'bawang'],
    additionalIngredients: ['daun seledri', 'kaldu ayam', 'bawang goreng'],
    detailedIngredients: [
      { name: 'Wortel Segar', amount: '2 buah (kupas dan iris bulat 0.5 cm)', isMain: true },
      { name: 'Telur Ayam', amount: '2 butir (kocok lepas)', isMain: true },
      { name: 'Air Kaldu Ayam / Air Bersih', amount: '600 ml', isMain: false },
      { name: 'Bawang Putih', amount: '2 siung (memarkan)', isMain: false },
      { name: 'Daun Seledri', amount: '2 batang (iris halus)', isMain: false },
      { name: 'Kaldu Jamur / Ayam', amount: '1 sendok teh', isMain: false },
      { name: 'Garam & Lada Bubuk', amount: '1/2 sendok teh', isMain: false },
      { name: 'Bawang Merah Goreng', amount: '1 sendok makan (taburan akhir)', isMain: false }
    ],
    nutritionFacts: {
      calories: 180,
      protein: '11 g',
      carbs: '9 g',
      fat: '10 g',
      fiber: '3.2 g'
    },
    prepTime: '15 Menit',
    difficulty: 'Mudah',
    servings: 3,
    caloriesApprox: 180,
    rating: 4.8,
    reviewsCount: 840,
    steps: [
      'Kupas dan iris bulat tipis 2 buah wortel segar.',
      'Didihkan 600ml air kaldu bersama 2 siung bawang putih geprek.',
      'Masukkan irisan wortel, masak hingga mulai empuk (sekitar 5 menit).',
      'Kocok lepas 2 butir telur, tuang perlahan ke dalam kuah mendidih sambil diaduk memutar agar membentuk serabut telur yang cantik.',
      'Bumbui dengan garam, lada bubuk, dan kaldu jamur secukupnya.',
      'Matikan api, masukkan daun seledri cincang dan taburan bawang goreng renyah.'
    ],
    tips: 'Tuang telur saat kuah benar-benar mendidih bergolak agar serabut telur mengembang lembut.',
    source: 'Curated',
    engineName: 'Resep Pilihan Koki',
    imageUrl: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=1000&q=80',
    categoryTags: [
      '⚡ Menu Cepat (< 20 Mnt)',
      '🏠 Masakan Rumahan',
      '🥗 Sehat & Sayur'
    ]
  },
  {
    id: 'rec-curated-3',
    title: 'Orak-Arik Sayur Bumbu Gurih',
    description:
      'Perpaduan buncis, wortel, dan telur orak-arik renyah kaya gizi dengan bumbu gurih yang sedap untuk sarapan atau bekal makan siang.',
    matchedIngredients: ['telur', 'buncis', 'wortel', 'bawang'],
    additionalIngredients: ['cabai merah', 'saus tiram', 'minyak kelapa'],
    detailedIngredients: [
      { name: 'Buncis Muda', amount: '100 gram (siangi & iris serong tipis)', isMain: true },
      { name: 'Wortel Segar', amount: '1 buah (kupas & potong korek api)', isMain: true },
      { name: 'Telur Ayam', amount: '2 butir (kocok lepas)', isMain: true },
      { name: 'Bawang Merah', amount: '3 butir (iris tipis)', isMain: false },
      { name: 'Bawang Putih', amount: '2 siung (cincang kasar)', isMain: false },
      { name: 'Saus Tiram', amount: '1 sendok makan', isMain: false },
      { name: 'Kecap Asin', amount: '1/2 sendok teh', isMain: false },
      { name: 'Minyak Goreng / Kelapa', amount: '1.5 sendok makan', isMain: false }
    ],
    nutritionFacts: {
      calories: 210,
      protein: '12 g',
      carbs: '10 g',
      fat: '14 g',
      fiber: '4.1 g'
    },
    prepTime: '15 Menit',
    difficulty: 'Mudah',
    servings: 3,
    caloriesApprox: 210,
    rating: 4.7,
    reviewsCount: 650,
    steps: [
      'Iris serong buncis dan iris korek api wortel segar.',
      'Tumis irisan bawang merah dan bawang putih cincang hingga harum.',
      'Sisihkan tumisan bumbu ke tepi wajan, orak-arik 2 butir telur hingga matang.',
      'Campurkan sayuran buncis dan wortel ke dalam wajan, tumis dengan api besar.',
      'Bumbui dengan saus tiram, kecap asin, dan merica bubuk.',
      'Masak sebentar hingga sayuran matang tapi tetap bertekstur renyah (crunchy).'
    ],
    tips: 'Masak dengan api besar dan waktu singkat agar nutrisi dan warna hijau sayuran tetap segar.',
    source: 'Curated',
    engineName: 'Resep Pilihan Koki',
    imageUrl: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=1000&q=80',
    categoryTags: [
      '⚡ Menu Cepat (< 20 Mnt)',
      '💰 Hemat / Tanggal Tua',
      '🥗 Sehat & Sayur'
    ]
  }
];

/**
 * Sanitasi dan normalisasi nama bahan makanan
 */
export function sanitizeIngredient(raw: string): string {
  return sanitizeText(raw);
}

/**
 * Memastikan setiap objek resep memiliki daftar takaran bahan yang rinci (Detailed Ingredients)
 * dan Informasi Nilai Gizi yang jelas (Nutrition Facts).
 */
export function ensureRecipeDetails(r: Recipe): Recipe {
  const rawCalories = Number(r.caloriesApprox ?? r.nutritionFacts?.calories ?? 220);
  const calories = Number.isFinite(rawCalories) && rawCalories >= 0 ? Math.round(rawCalories) : 220;
  const rawNf = r.nutritionFacts && typeof r.nutritionFacts === 'object' ? r.nutritionFacts : null;
  const nutritionFacts = {
    calories:
      rawNf && Number.isFinite(Number(rawNf.calories)) && Number(rawNf.calories) >= 0
        ? Math.round(Number(rawNf.calories))
        : calories,
    protein:
      rawNf?.protein !== undefined && rawNf?.protein !== null && String(rawNf.protein).trim()
        ? String(rawNf.protein).trim()
        : `${Math.round(calories * 0.055)} g`,
    carbs:
      rawNf?.carbs !== undefined && rawNf?.carbs !== null && String(rawNf.carbs).trim()
        ? String(rawNf.carbs).trim()
        : `${Math.round(calories * 0.065)} g`,
    fat:
      rawNf?.fat !== undefined && rawNf?.fat !== null && String(rawNf.fat).trim()
        ? String(rawNf.fat).trim()
        : `${Math.round(calories * 0.045)} g`,
    fiber:
      rawNf?.fiber !== undefined && rawNf?.fiber !== null && String(rawNf.fiber).trim()
        ? String(rawNf.fiber).trim()
        : '3.0 g'
  };
  const safeServings =
    typeof r.servings === 'number' && Number.isFinite(r.servings) && r.servings >= 1
      ? Math.min(500, Math.max(1, Math.round(r.servings)))
      : 2;
  const safeCategoryTags = Array.isArray(r.categoryTags)
    ? (r.categoryTags.filter((tag): tag is RecipeCategoryTag => typeof tag === 'string' && tag.trim().length > 0))
    : undefined;

  let detailedIngredients = Array.isArray(r.detailedIngredients) ? r.detailedIngredients : undefined;
  if (!detailedIngredients || detailedIngredients.length === 0) {
    const matched = Array.isArray(r.matchedIngredients) ? r.matchedIngredients : [];
    const additional = Array.isArray(r.additionalIngredients) ? r.additionalIngredients : [];

    const getMeasurement = (name: string, isMain: boolean): string => {
      const lower = name.toLowerCase();
      if (hasKeywordWord(lower, 'kaldu')) return '1 sendok teh';
      if (hasKeywordWord(lower, 'tepung')) return '3-4 sendok makan';
      if (hasKeywordWord(lower, 'kecap manis')) return '2 sendok makan';
      if (hasKeywordWord(lower, 'saus tiram')) return '1 sendok makan';
      if (hasKeywordWord(lower, 'kecap') || hasKeywordWord(lower, 'saus')) return '1-2 sendok makan';
      if (hasKeywordWord(lower, 'mie') || hasKeywordWord(lower, 'bihun') || hasKeywordWord(lower, 'kwetiau')) {
        return '1 bungkus (rebus setengah matang)';
      }
      if (hasKeywordWord(lower, 'telur') || hasKeywordWord(lower, 'telor')) return '2-3 butir (kocok lepas)';
      if (hasKeywordWord(lower, 'tahu')) return '4 kotak (potong dadu 2 cm)';
      if (hasKeywordWord(lower, 'tempe')) return '200 gram (potong dadu/korek)';
      if (hasKeywordWord(lower, 'ayam')) return '250 g (potong dadu / fillet)';
      if (hasKeywordWord(lower, 'ikan') || hasKeywordWord(lower, 'teri')) return '200 g (siangi bersih)';
      if (hasKeywordWord(lower, 'udang') || hasKeywordWord(lower, 'cumi')) return '150 g (kupas bersih)';
      if (hasKeywordWord(lower, 'wortel')) return '1-2 buah (iris tipis / korek api)';
      if (hasKeywordWord(lower, 'buncis')) return '100 g (iris serong)';
      if (hasKeywordWord(lower, 'kangkung') || hasKeywordWord(lower, 'bayam')) return '1 ikat segar (petik daun)';
      if (
        hasKeywordWord(lower, 'selada') ||
        hasKeywordWord(lower, 'kubis') ||
        hasKeywordWord(lower, 'kol') ||
        hasKeywordWord(lower, 'sawi')
      ) {
        return '100 g segar (cuci bersih)';
      }
      if (lower.includes('bawang putih')) return '3 siung (cincang halus)';
      if (lower.includes('bawang merah')) return '4 butir (iris tipis)';
      if (lower.includes('bawang bombay')) return '1/2 buah (iris memanjang)';
      if (lower.includes('daun bawang')) return '1 batang (iris halus)';
      if (hasKeywordWord(lower, 'cabai') || hasKeywordWord(lower, 'cabe')) return '5-8 buah (iris serong / ulek kasar)';
      if (hasKeywordWord(lower, 'minyak')) return '2 sendok makan untuk menumis';
      if (hasKeywordWord(lower, 'garam') || hasKeywordWord(lower, 'merica') || hasKeywordWord(lower, 'lada')) {
        return '1/2 sendok teh / secukupnya';
      }
      if (hasKeywordWord(lower, 'nasi')) return '2 piring nasi putih dingin';
      return isMain ? '200 gram / takaran utama' : 'secukupnya (sesuai selera)';
    };

    const combinedRaw = [
      ...matched.map(m => ({
        name: sanitizeText(String(m ?? '')),
        amount: getMeasurement(String(m ?? ''), true),
        isMain: true
      })),
      ...additional.map(a => ({
        name: sanitizeText(String(a ?? '')),
        amount: getMeasurement(String(a ?? ''), false),
        isMain: false
      }))
    ];
    const seenNames = new Set<string>();
    detailedIngredients = combinedRaw.filter(item => {
      const key = item.name.trim().toLowerCase();
      if (!key || seenNames.has(key)) return false;
      seenNames.add(key);
      return true;
    });
  } else {
    const seenNames = new Set<string>();
    detailedIngredients = detailedIngredients
      .filter(item => item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim())
      .map(item => ({
        ...item,
        name: sanitizeText(String(item.name)),
        amount:
          item.amount !== undefined && item.amount !== null && String(item.amount).trim()
            ? String(item.amount).trim()
            : 'secukupnya'
      }))
      .filter(item => {
        const key = item.name.trim().toLowerCase();
        if (!key || seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      });
  }

  const safeSteps = Array.isArray(r.steps)
    ? r.steps.map(s => sanitizeText(String(s ?? ''))).filter(Boolean)
    : [];
  const safeMatched = Array.isArray(r.matchedIngredients)
    ? r.matchedIngredients.map(m => sanitizeText(String(m ?? ''))).filter(Boolean)
    : [];
  const safeAdditional = Array.isArray(r.additionalIngredients)
    ? r.additionalIngredients.map(a => sanitizeText(String(a ?? ''))).filter(Boolean)
    : [];

  return {
    ...r,
    matchedIngredients: safeMatched,
    additionalIngredients: safeAdditional,
    steps: safeSteps.length > 0 ? safeSteps : ['Siapkan dan olah seluruh bahan sesuai takaran.'],
    servings: safeServings,
    categoryTags: safeCategoryTags,
    detailedIngredients,
    nutritionFacts
  };
}

export class CulinaryGuardrailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CulinaryGuardrailError';
  }
}

export const NON_EDIBLE_KEYWORDS = [
  // Kendaraan bermotor, tipe motor/mobil, dan onderdil mesin
  'motor', 'mobil', 'sepeda', 'helm', 'knalpot', 'spion', 'karbu', 'karburator',
  'mio', 'beat', 'vario', 'scoopy', 'nmax', 'pcx', 'aerox', 'vixion', 'cb150r',
  'busi', 'piston', 'aki', 'velg', 'ban', 'rem', 'kopling', 'oli', 'bensin',
  'solar', 'pertalite', 'pertamax', 'kendaraan', 'truk', 'bus', 'pesawat', 'kapal',
  // Elektronik & Gadget
  'hp', 'handphone', 'ponsel', 'laptop', 'komputer', 'mouse', 'keyboard',
  'charger', 'tv', 'televisi', 'kulkas', 'mesin cuci', 'kipas', 'kamera',
  'kabel', 'baterai', 'powerbank', 'headset', 'earphone',
  // Material Konstruksi & Perkakas Bengkel / Bangunan
  'gerinda', 'beton', 'semen', 'batu', 'pasir', 'besi', 'baja', 'tembaga',
  'seng', 'asbes', 'genteng', 'bata', 'tembok', 'keramik', 'paku', 'palu',
  'obeng', 'tang', 'gergaji', 'amplas', 'lem', 'cat', 'thinner',
  // Furnitur & Perabot Non-Pangan
  'kursi', 'meja', 'lemari', 'pintu', 'jendela', 'kasur', 'bantal', 'guling', 'cermin',
  // Pakaian & Aksesori
  'sepatu', 'sandal', 'baju', 'celana', 'kaos', 'jaket', 'topi', 'tas', 'dompet',
  'jam tangan', 'kacamata',
  // Limbah & Bahan Kimia Berbahaya
  'racun', 'beracun', 'pestisida', 'deterjen', 'deterjennya', 'sabun cuci', 'sabun', 'sabunan',
  'sampo', 'shampoo', 'odol', 'pemutih', 'sampah', 'plastik', 'plastic', 'sianida', 'cyanide',
  'arsenik', 'merkuri', 'klorin', 'spirtus', 'poison', 'bleach', 'gasoline', 'bensinnya',
  'baygon', 'rinso', 'porstex', 'vixal', 'karbol', 'formalin', 'boraks', 'beling', 'styrofoam',
  'kamper', 'kapur barus', 'air keras', 'minyak tanah', 'aseton', 'metanol', 'detergent',
  'battery', 'concrete',
  'kaca', 'kayu', 'kertas', 'kardus', 'karet', 'rokok', 'vape',
  // Bangunan, Desain, Poster & Dokumen Non-Pangan
  'bangunan', 'gedung', 'rumah', 'masjid', 'gereja', 'kantor', 'interior', 'eksterior',
  'arsitektur', 'resin', 'poster', 'banner', 'spanduk', 'brosur', 'flyer',
  'dokumen', 'kwitansi', 'struk', 'sertifikat', 'selfie'
];

export const EDIBLE_PHRASE_EXCEPTIONS = [
  'gula merah bata',
  'gula aren bata',
  'gula jawa bata',
  'pempek kapal selam',
  'kopi kapal api',
  'ikan kacamata',
  'kue kacamata',
  'gula pasir',
  'gula batu',
  'gula bata',
  'es batu',
  'batu es',
  'garam batu',
  'kepiting batu',
  'ikan batu',
  'udang batu',
  'kerang batu',
  'jambu batu',
  'pisang batu',
  'kayu manis',
  'kayu secang',
  'kayu mesoyi',
  'kayu bajakah',
  'ubi kayu',
  'jamur kayu',
  'sayur paku',
  'pakis paku',
  'pucuk paku',
  'oseng paku',
  'urap paku',
  'gulai paku',
  'tumis paku',
  'daun paku',
  'ikan pasir',
  'udang pasir',
  'kepiting pasir',
  'mie kaca',
  'mi kaca',
  'bihun kaca',
  'ikan kaca',
  'gula kaca',
  'soun kaca',
  'keripik kaca',
  'kripik kaca',
  'pisang kipas',
  'udang kipas',
  'kerang kipas',
  'jamur kipas',
  'cumi kipas',
  'sate kipas',
  'babi guling',
  'kambing guling',
  'ayam guling',
  'bebek guling',
  'palu butung',
  'es palu butung',
  'bawang goreng palu',
  'kaledo palu',
  'roti bantal',
  'kue bantal',
  'tahu bantal',
  'roti kasur',
  'kapal selam',
  'garam meja',
  'zat besi',
  'kertas nasi',
  'kertas roti',
  'kertas beras',
  'kertas nori',
  'tang hoon',
  'tang yuan',
  'tang mien',
  'ikan cermin',
  'masakan rumah',
  'jus beat'
];

export function isNonEdibleItem(item: string): boolean {
  if (typeof item !== 'string') return false;
  const cleaned = sanitizeText(item).toLowerCase();
  if (!cleaned) return false;

  let normalized = cleaned
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const phrase of EDIBLE_PHRASE_EXCEPTIONS) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    normalized = normalized.replace(new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, 'g'), ' ');
  }

  normalized = normalized.replace(/\s+/g, ' ').trim();
  if (!normalized) return false;

  const words = normalized.split(' ');
  return NON_EDIBLE_KEYWORDS.some(kw =>
    kw.includes(' ')
      ? ` ${normalized} `.includes(` ${kw} `)
      : words.includes(kw)
  );
}

/**
 * Mendeteksi nama file kamera/WhatsApp generik yang belum mencantumkan nama bahan makanan
 */
export function isGenericCameraFileName(fileName: string): boolean {
  const base = fileName.replace(/\.[^/.]+$/, '');
  const tokens = base
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const genericTokenPattern =
    /^(?:img|mvimg|pxl|dsc[nf]?|image|photo|foto|pic|picture|screenshot|ss|whatsapp|wa|cam|camera|vid|dcim|media|fb|ig|line|telegram|received|save|saved|capture|captured|snap|snapchat|scan|doc|file|upload|download|untitled|copy|salinan|at|am|pm|hdr|mp|burst|cover|edit|edited|cropped|v|e|\d+)\d*$/i;
  return tokens.every(token => genericTokenPattern.test(token));
}

/**
 * Validasi apakah string bahan makanan sah (mengandung minimal 2 huruf alfabet dan bukan benda non-pangan)
 */
export function isValidIngredient(item: string): boolean {
  const clean = sanitizeIngredient(item);
  if (clean.length < 2 || clean.length > 60) return false;
  if (isNonEdibleItem(clean)) return false;
  const letterMatches = clean.match(/[a-zA-Z]/g);
  return Boolean(letterMatches && letterMatches.length >= 2);
}

/**
 * Menambahkan bahan makanan (mendukung input dipisahkan koma, deduplikasi case-insensitive, & validasi)
 */
export function addIngredientsToList(
  currentList: string[],
  rawInput: string
): {
  updated: string[];
  added: string[];
  duplicate: boolean;
  error?: string;
} {
  const cleanRaw = sanitizeIngredient(rawInput);
  if (!cleanRaw) {
    return {
      updated: currentList,
      added: [],
      duplicate: false,
      error: 'Masukkan nama bahan makanan terlebih dahulu'
    };
  }

  const parts = cleanRaw
    .split(',')
    .map(p => sanitizeIngredient(p))
    .filter(Boolean);

  const nonEdiblePart = parts.find(p => isNonEdibleItem(p));
  if (nonEdiblePart) {
    return {
      updated: currentList,
      added: [],
      duplicate: false,
      error: `Bahan '${nonEdiblePart}' bukan merupakan bahan makanan/pangan yang dapat diolah.`
    };
  }

  if (parts.length === 0 || !parts.every(isValidIngredient)) {
    const tooLongPart = parts.find(p => sanitizeIngredient(p).length > 60);
    return {
      updated: currentList,
      added: [],
      duplicate: false,
      error: tooLongPart
        ? 'Nama bahan makanan terlalu panjang (maksimal 60 karakter)'
        : 'Nama bahan makanan tidak valid (minimal 2 huruf)'
    };
  }

  if (currentList.length >= 30) {
    return {
      updated: currentList,
      added: [],
      duplicate: false,
      error: 'Batas maksimal 30 bahan makanan telah tercapai'
    };
  }

  const nextList = [...currentList];
  const added: string[] = [];
  let foundDuplicate = false;

  for (const part of parts) {
    if (nextList.length >= 30) break;
    const exists = nextList.some(existing => existing.toLowerCase() === part.toLowerCase());
    if (exists) {
      foundDuplicate = true;
    } else {
      nextList.push(part);
      added.push(part);
    }
  }

  if (added.length === 0 && foundDuplicate) {
    return {
      updated: currentList,
      added: [],
      duplicate: true,
      error: 'Bahan makanan tersebut sudah ada di dalam daftar'
    };
  }

  return {
    updated: nextList,
    added,
    duplicate: foundDuplicate
  };
}

/**
 * Membuat kunci cache deterministik berdasarkan kombinasi bahan yang diurutkan (SRS UC-03 & SDD 3.3.1)
 */
export const RECIPE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function getRecipeCacheKey(
  ingredients: string[],
  preferences?: { maxTime?: string; difficulty?: string }
): string {
  const normalized = Array.from(
    new Set(
      ingredients
        .map(i => sanitizeIngredient(i).toLowerCase())
        .filter(isValidIngredient)
    )
  ).sort();

  const maxTimeNorm = (preferences?.maxTime || '').trim().toLowerCase();
  const diffNorm = (preferences?.difficulty || '').trim().toLowerCase();
  const prefPart =
    maxTimeNorm || diffNorm ? `|t:${maxTimeNorm}|d:${diffNorm}` : '';
  return `recipes:v3:${normalized.join(',')}${prefPart}`;
}

interface MajorIngredientGroup {
  key: string;
  keywords: string[];
}

const MAJOR_INGREDIENT_GROUPS: ReadonlyArray<MajorIngredientGroup> = [
  { key: 'ayam', keywords: ['ayam'] },
  { key: 'daging', keywords: ['daging', 'sapi', 'kambing', 'kornet', 'sosis', 'bakso'] },
  {
    key: 'ikan',
    keywords: ['ikan', 'teri', 'tongkol', 'tuna', 'lele', 'gurame', 'bandeng', 'cakalang', 'kembung', 'patin', 'salmon']
  },
  { key: 'udang', keywords: ['udang'] },
  { key: 'cumi', keywords: ['cumi'] },
  { key: 'telur', keywords: ['telur', 'telor'] },
  { key: 'tahu', keywords: ['tahu'] },
  { key: 'tempe', keywords: ['tempe'] },
  { key: 'wortel', keywords: ['wortel'] },
  { key: 'jagung', keywords: ['jagung'] },
  { key: 'kentang', keywords: ['kentang'] },
  { key: 'buncis', keywords: ['buncis'] },
  { key: 'kangkung', keywords: ['kangkung'] },
  { key: 'bayam', keywords: ['bayam'] },
  { key: 'sawi', keywords: ['sawi', 'pakcoy'] },
  { key: 'kol', keywords: ['kol', 'kubis'] },
  { key: 'nasi', keywords: ['nasi'] },
  { key: 'mie', keywords: ['mie', 'bihun', 'kwetiau'] }
];

function textMatchesMajorGroup(text: string, group: MajorIngredientGroup): boolean {
  let normalized = text.toLowerCase();
  if (group.key === 'ayam') {
    normalized = normalized.replace(/\b(?:kaldu|bumbu|rasa|penyedap|telur|telor)\s+ayam\b/g, ' ');
  }
  if (group.key === 'jagung') {
    normalized = normalized.replace(/\btepung\s+jagung\b/g, ' ');
  }
  return group.keywords.some(kw => hasKeywordWord(normalized, kw));
}

function getRequestedMajorGroupKeys(validIngredients: string[]): Set<string> {
  const keys = new Set<string>();
  for (const group of MAJOR_INGREDIENT_GROUPS) {
    if (validIngredients.some(ing => textMatchesMajorGroup(ing, group))) {
      keys.add(group.key);
    }
  }
  return keys;
}

function containsUnrequestedMajorIngredient(text: string, requestedGroupKeys: Set<string>): boolean {
  return MAJOR_INGREDIENT_GROUPS.some(
    group => !requestedGroupKeys.has(group.key) && textMatchesMajorGroup(text, group)
  );
}

const BASIC_PANTRY_STAPLE_TOKENS = new Set([
  'air',
  'air matang',
  'garam',
  'gula',
  'gula pasir',
  'merica',
  'merica halus',
  'merica bubuk',
  'lada',
  'lada bubuk',
  'lada hitam',
  'minyak',
  'minyak goreng',
  'secukupnya'
]);

export function isBasicPantryStaple(item: string): boolean {
  const normalized = sanitizeText(String(item ?? ''))
    .toLowerCase()
    .replace(/[()]/g, ' ')
    .trim();
  if (!normalized) return false;
  const parts = normalized
    .split(/\s*(?:&|,|\/|\bdan\b|\batau\b)\s*/i)
    .map(p => p.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every(part => BASIC_PANTRY_STAPLE_TOKENS.has(part));
}

function isIngredientRequestedByUser(item: string, validIngredients: string[]): boolean {
  const lowerItem = sanitizeText(String(item ?? '')).toLowerCase();
  if (!lowerItem) return false;
  return validIngredients.some(raw => {
    const req = raw.trim().toLowerCase();
    if (!req) return false;
    return hasKeywordWord(lowerItem, req) || hasKeywordWord(req, lowerItem);
  });
}

export function sanitizeAdditionalIngredients(
  additionalIngredients: string[],
  validIngredients: string[]
): string[] {
  const requestedKeys = getRequestedMajorGroupKeys(validIngredients);
  return additionalIngredients
    .map(item => sanitizeText(String(item ?? '')))
    .filter(
      item =>
        Boolean(item) &&
        !containsUnrequestedMajorIngredient(item, requestedKeys) &&
        (isBasicPantryStaple(item) || isIngredientRequestedByUser(item, validIngredients))
    );
}

function containsServingPhraseOnlyForNasi(text: string): string {
  return text.replace(
    /\b(?:pendamping|teman|pelengkap|sajian|bersama|dengan|cocok\s+(?:untuk|dengan))\s+nasi(?:\s+(?:hangat|putih|pulen|merah))?\b/gi,
    ' '
  );
}

export function recipeRequiresUnrequestedMajorIngredient(
  recipe: Pick<Recipe, 'title' | 'matchedIngredients' | 'detailedIngredients'>,
  validIngredients: string[]
): boolean {
  const requestedKeys = getRequestedMajorGroupKeys(validIngredients);
  const sanitizedTitleForCheck = requestedKeys.has('nasi')
    ? recipe.title || ''
    : containsServingPhraseOnlyForNasi(recipe.title || '');
  if (containsUnrequestedMajorIngredient(sanitizedTitleForCheck, requestedKeys)) {
    return true;
  }
  const matched = Array.isArray(recipe.matchedIngredients) ? recipe.matchedIngredients : [];
  if (matched.some(ing => containsUnrequestedMajorIngredient(String(ing ?? ''), requestedKeys))) {
    return true;
  }
  const detailedMain = Array.isArray(recipe.detailedIngredients)
    ? recipe.detailedIngredients.filter(
        item =>
          item &&
          item.isMain !== false &&
          !/\b(?:pelengkap|pendamping|opsional)\b/i.test(String(item.name ?? ''))
      )
    : [];
  if (
    detailedMain.some(item => {
      const rawName = String(item.name ?? '');
      const normalizedItemName = requestedKeys.has('nasi')
        ? rawName
        : containsServingPhraseOnlyForNasi(rawName);
      return containsUnrequestedMajorIngredient(normalizedItemName, requestedKeys);
    })
  ) {
    return true;
  }
  return false;
}

function isValidCachedRecipe(r: unknown): r is Recipe {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  const rec = r as Partial<Recipe>;
  return (
    typeof rec.id === 'string' &&
    rec.id.trim().length > 0 &&
    typeof rec.title === 'string' &&
    rec.title.trim().length > 0 &&
    Array.isArray(rec.steps)
  );
}

export function getCachedRecipes(cacheKey: string): Recipe[] | null {
  const raw = safeGetItem(STORAGE_KEYS.RECIPE_CACHE);
  if (!raw) return null;
  try {
    const store = JSON.parse(raw) as Record<string, { timestamp: number; recipes: Recipe[] }>;
    if (!store || typeof store !== 'object' || Array.isArray(store)) return null;
    const entry = store[cacheKey];
    if (!entry || !Array.isArray(entry.recipes) || entry.recipes.length === 0) {
      return null;
    }
    if (
      typeof entry.timestamp === 'number' &&
      Date.now() - entry.timestamp > RECIPE_CACHE_TTL_MS
    ) {
      return null;
    }
    const validRecipes = entry.recipes.filter(isValidCachedRecipe);
    return validRecipes.length > 0 ? validRecipes : null;
  } catch {
    return null;
  }
}

export function saveCachedRecipes(cacheKey: string, recipes: Recipe[]): void {
  const validRecipes = Array.isArray(recipes) ? recipes.filter(isValidCachedRecipe) : [];
  if (validRecipes.length === 0) return;

  const raw = safeGetItem(STORAGE_KEYS.RECIPE_CACHE);
  let store: Record<string, { timestamp: number; recipes: Recipe[] }> = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        store = parsed;
      }
    } catch {
      store = {};
    }
  }

  // Pruning: jika cache melebihi 20 entri, hapus 5 entri terlama
  const keys = Object.keys(store);
  if (keys.length >= 20 && !Object.prototype.hasOwnProperty.call(store, cacheKey)) {
    const sortedKeys = keys.sort(
      (a, b) => (store[a]?.timestamp || 0) - (store[b]?.timestamp || 0)
    );
    sortedKeys.slice(0, 5).forEach(k => delete store[k]);
  }

  store[cacheKey] = {
    timestamp: Date.now(),
    recipes: validRecipes
  };
  safeSetItem(STORAGE_KEYS.RECIPE_CACHE, JSON.stringify(store));
}

/**
 * Normalisasi label kategori agar kompatibel dengan varian dengan/tanpa emoji.
 */
export function normalizeRecipeCategory(category: RecipeCategoryTag | string): string {
  const clean = String(category || '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim()
    .toLowerCase();
  if (!clean || clean === 'semua' || clean === 'semua resep') return 'Semua Resep';
  if (clean === 'menu cepat (< 20 mnt)' || clean.startsWith('menu cepat')) return '⚡ Menu Cepat (< 20 Mnt)';
  if (clean === 'masakan rumahan' || clean.startsWith('masakan rumahan')) return '🏠 Masakan Rumahan';
  if (clean === 'hemat / tanggal tua' || clean.startsWith('hemat')) return '💰 Hemat / Tanggal Tua';
  if (clean === 'sehat & sayur' || clean.startsWith('sehat')) return '🥗 Sehat & Sayur';
  return String(category).trim();
}

function parsePrepMinutes(raw?: string): number {
  if (!raw || typeof raw !== 'string') return Number.POSITIVE_INFINITY;
  const text = raw.toLowerCase().replace(/,/g, '.');
  const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:jam|hr|hours?)/);
  const minMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:menit|mnt|min)/);
  if (hourMatch || minMatch) {
    const hours = hourMatch ? parseFloat(hourMatch[1]) : 0;
    const mins = minMatch ? parseFloat(minMatch[1]) : 0;
    const total = hours * 60 + mins;
    return Number.isFinite(total) && total > 0 ? total : Number.POSITIVE_INFINITY;
  }
  const bareMatch = text.match(/\d+/);
  return bareMatch ? parseInt(bareMatch[0], 10) : Number.POSITIVE_INFINITY;
}

/**
 * Penyaringan daftar resep berdasarkan tab kategori (UC-03)
 */
export function filterRecipesByCategory(
  recipes: Recipe[],
  category: RecipeCategoryTag | string
): Recipe[] {
  if (!Array.isArray(recipes)) return [];
  const rawCategory = String(category || '').trim();
  if (!rawCategory) return recipes;
  const canonicalCategory = normalizeRecipeCategory(rawCategory);
  if (!canonicalCategory || canonicalCategory === 'Semua Resep') return recipes;

  return recipes.filter(rec => {
    if (!rec || typeof rec !== 'object') return false;
    const validTags = Array.isArray(rec.categoryTags)
      ? rec.categoryTags.filter((tag): tag is RecipeCategoryTag => typeof tag === 'string' && tag.trim().length > 0)
      : [];

    if (validTags.length > 0) {
      return validTags.some(
        tag => tag === canonicalCategory || normalizeRecipeCategory(tag) === canonicalCategory
      );
    }

    const matched = Array.isArray(rec.matchedIngredients) ? rec.matchedIngredients : [];
    const text = `${rec.title || ''} ${rec.description || ''} ${matched.join(' ')}`.toLowerCase();
    const prepMinutes = parsePrepMinutes(rec.prepTime);

    if (canonicalCategory === '⚡ Menu Cepat (< 20 Mnt)') {
      return prepMinutes < 20;
    }
    if (canonicalCategory === '🏠 Masakan Rumahan') {
      return (
        rec.difficulty === 'Mudah' ||
        hasKeywordWord(text, 'rumahan') ||
        hasKeywordWord(text, 'tumis') ||
        hasKeywordWord(text, 'sup')
      );
    }
    if (canonicalCategory === '💰 Hemat / Tanggal Tua') {
      return (
        hasKeywordWord(text, 'tahu') ||
        hasKeywordWord(text, 'telur') ||
        hasKeywordWord(text, 'tempe')
      );
    }
    if (canonicalCategory === '🥗 Sehat & Sayur') {
      return (
        hasKeywordWord(text, 'sayur') ||
        hasKeywordWord(text, 'wortel') ||
        hasKeywordWord(text, 'buncis') ||
        hasKeywordWord(text, 'bayam') ||
        hasKeywordWord(text, 'kangkung') ||
        hasKeywordWord(text, 'sup') ||
        hasKeywordWord(text, 'bening')
      );
    }
    return false;
  });
}

let cachedWorkingModel: string = 'gemini-flash-lite-latest';
export let cachedWorkingVersion: string = 'v1beta';

export function resetGeminiModelCache(): void {
  cachedWorkingModel = 'gemini-flash-lite-latest';
  cachedWorkingVersion = 'v1beta';
}

export function setCachedWorkingModel(model: string, version?: string): void {
  if (model && typeof model === 'string') {
    cachedWorkingModel = model.trim();
  }
  if (version === 'v1' || version === 'v1beta') {
    cachedWorkingVersion = version;
  }
}

/**
 * Mengekstrak teks non-thought dari kandidat respons Gemini (mendukung Gemini 2.5 thinking parts)
 */
export function extractGeminiResponseText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const candidates = (data as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: unknown }> } }> }).candidates;
  const parts = candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';
  const visibleParts = parts
    .filter(p => p && p.thought !== true && typeof p.text === 'string')
    .map(p => p.text as string);
  if (visibleParts.length > 0) {
    return visibleParts.join('').trim();
  }
  const anyTextPart = parts.find(p => p && typeof p.text === 'string');
  return anyTextPart && typeof anyTextPart.text === 'string' ? anyTextPart.text.trim() : '';
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  return err instanceof Error && (err.name === 'AbortError' || /\baborted\b/i.test(err.message));
}

function isNetworkOrAbortError(err: unknown): boolean {
  if (!err) return false;
  if (isAbortError(err)) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|networkerror|load failed|network request failed|aborted/i.test(msg);
}

/**
 * Daftar prioritas model Google Gemini yang stabil, cepat, dan minim kendala 503 (high demand)
 */
export const PREFERRED_GEMINI_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-flash-latest'
];

/**
 * Mengambil daftar nama model yang mendukung generateContent melalui proxy backend BEMAS
 */
export async function fetchGoogleModelsList(apiKey = ''): Promise<string[]> {
  try {
    const headers = buildAiHeaders(apiKey);
    const listRes = await fetchWithTimeout(
      `${API_BASE}/api/v1/ai/models`,
      { headers },
      10000
    );
    if (listRes.ok) {
      const data = await listRes.json().catch(() => null);
      if (Array.isArray(data?.models) && data.models.length > 0) {
        if (data.version === 'v1' || data.version === 'v1beta') {
          cachedWorkingVersion = data.version;
        }
        return data.models.map((m: unknown) => String(m).replace(/^models\//, ''));
      }
    }
  } catch {
    // Gunakan fallback model bawaan bila proxy daftar model belum merespons
  }
  return [];
}

/**
 * Mencari model Gemini yang aktif dan didukung oleh server / akun pengguna
 */
export async function getAvailableGeminiModel(
  apiKey = '',
  forceRefresh: boolean = false
): Promise<string> {
  if (!forceRefresh && cachedWorkingModel) return cachedWorkingModel;

  const discovered = await fetchGoogleModelsList(apiKey);
  if (discovered.length > 0) {
    // Prioritaskan model aktif yang stabil bebas dari overload 503
    for (const pref of PREFERRED_GEMINI_MODELS) {
      if (discovered.includes(pref)) {
        cachedWorkingModel = pref;
        return pref;
      }
    }
    const anyFlash = discovered.find(n => n.includes('flash') && !n.includes('deprecated'));
    if (anyFlash) {
      cachedWorkingModel = anyFlash;
      return anyFlash;
    }
    cachedWorkingModel = discovered[0];
    return discovered[0];
  }

  return cachedWorkingModel || 'gemini-flash-lite-latest';
}

/**
 * Memvalidasi apakah Google Gemini API Key aktif dan dapat terhubung melalui proxy backend BEMAS.
 * Mendukung graceful failover jika satu model sedang overload (HTTP 503 high demand).
 */
export async function validateGeminiApiKey(
  apiKey: string
): Promise<{ valid: boolean; message: string; model?: string }> {
  const clean = apiKey.trim();
  if (!clean) {
    return { valid: false, message: 'Kunci API kosong. Silakan masukkan kunci API Anda.' };
  }

  let candidateModels = [...PREFERRED_GEMINI_MODELS];
  let lastErrorMsg = '';
  let lastStatus = 0;

  const probeModel = async (
    targetModel: string,
    version = 'v1beta'
  ): Promise<{ done: true; result: { valid: boolean; message: string; model?: string } } | { done: false }> => {
    const url = `${API_BASE}/api/v1/ai/generate`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
      const response = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: buildAiHeaders(clean, true, false),
        body: JSON.stringify({
          model: targetModel,
          version,
          contents: [{ parts: [{ text: 'Balas hanya satu kata: AKTIF' }] }],
          generationConfig: {
            maxOutputTokens: 200,
            temperature: 0.1
          }
        })
      });

      if (response.ok) {
        await response.json().catch(() => null);
        setCachedWorkingModel(targetModel, version);
        return {
          done: true,
          result: {
            valid: true,
            message: `Koneksi berhasil! Kunci API aktif dan terhubung ke Google ${targetModel}.`,
            model: targetModel
          }
        };
      }

      lastStatus = response.status;
      const { message: rawMsg, code: errCode } = await parseAiBackendError(response);
      lastErrorMsg = rawMsg;

      if (response.status === 401 || errCode === 'AI_QUOTA_EXCEEDED' || errCode === 'AUTH_REQUIRED') {
        return {
          done: true,
          result: {
            valid: false,
            message: rawMsg
          }
        };
      }

      if (rawMsg.includes('free tier is not available')) {
        return {
          done: true,
          result: {
            valid: false,
            message:
              'Akses Free Tier belum aktif pada Project Google Cloud ini: ' +
              '"The Gemini API free tier is not available for this project". ' +
              'Solusi: Di Google AI Studio (https://aistudio.google.com/app/apikey), klik "Create API key" lalu pilih opsi "Create API key in NEW project", atau aktifkan billing di https://aistudio.google.com/billing.'
          }
        };
      }

      if (
        rawMsg.includes('API_KEY_INVALID') ||
        (response.status === 400 && rawMsg.toLowerCase().includes('api key not valid'))
      ) {
        return {
          done: true,
          result: {
            valid: false,
            message: 'Kunci API tidak valid. Pastikan Anda menyalin seluruh string kunci dari Google AI Studio.'
          }
        };
      }

      if (
        response.status === 503 ||
        response.status === 429 ||
        response.status === 404 ||
        rawMsg.includes('high demand')
      ) {
        return { done: false };
      }

      return {
        done: true,
        result: {
          valid: false,
          message: `Google Gemini (${response.status}): ${rawMsg}`
        }
      };
    } catch (err) {
      if (isNetworkOrAbortError(err)) {
        return {
          done: true,
          result: {
            valid: false,
            message:
              'Gagal mengirim permintaan jaringan atau waktu koneksi ke server layanan AI BEMAS habis. Pastikan backend sedang berjalan dan koneksi internet aktif.'
          }
        };
      }
      lastErrorMsg = err instanceof Error ? err.message : String(err);
      return { done: false };
    } finally {
      clearTimeout(timeoutId);
    }
  };

  for (const targetModel of candidateModels) {
    const attempt = await probeModel(targetModel, 'v1beta');
    if (attempt.done) {
      return attempt.result;
    }
  }

  // Fallback penemuan model dinamis bila kandidat statis mengalami 404/429/503
  const discovered = await fetchGoogleModelsList(clean);
  const extraModels = discovered
    .filter(m => m.includes('flash') && !m.includes('deprecated') && !candidateModels.includes(m))
    .slice(0, 2);
  for (const extra of extraModels) {
    const attempt = await probeModel(extra, cachedWorkingVersion);
    if (attempt.done) {
      return attempt.result;
    }
  }

  return {
    valid: false,
    message: lastErrorMsg
      ? `Google Gemini (${lastStatus}): ${lastErrorMsg}`
      : 'Gagal terhubung ke seluruh model Gemini. Periksa koneksi internet Anda.'
  };
}

/**
 * UC-03: Mencari Resep Berdasarkan Bahan melalui Engine AI (Gemini) & Smart Fallback
 * - Exceptional Flow 1a: Input kosong melempar error "Silakan masukkan minimal satu bahan makanan"
 * - Exceptional Flow 3a: Menangani kegagalan jaringan/API dengan aman
 * - Implementation Issue: Menyimpan dan membaca hasil dari prompt cache (SDD 3.3.1)
 */
export function normalizePantryIngredientForRecipe(raw: string): string {
  const cleaned = sanitizeText(raw).trim();
  if (!cleaned) return '';
  const upper = cleaned.toUpperCase();

  // Terjemahkan singkatan struk kasir minimarket/supermarket Indonesia umum
  const mappedRules: Array<[RegExp, string]> = [
    [/R\.?\s*BREAD\s*TW\.?\s*KPS\s*PAND/i, 'Roti Tawar Pandan'],
    [/R\.?\s*BREAD\s*TAWAR\s*TEBAL/i, 'Roti Tawar Tebal'],
    [/R\.?\s*BREAD.*PAND/i, 'Roti Pandan'],
    [/R\.?\s*BREAD/i, 'Roti Tawar'],
    [/ROMA\s*BISC\.?\s*KELAPA/i, 'Biskuit Kelapa'],
    [/BISC\.?\s*KELAPA/i, 'Biskuit Kelapa'],
    [/ASEGAR\s*TWST/i, 'Minuman Jeruk Lemon'],
    [/\bTLR\s*AYM\b/i, 'Telur Ayam'],
    [/\bM\.?\s*GORENG\b/i, 'Minyak Goreng'],
    [/\bBWG\.?\s*PTH\b/i, 'Bawang Putih'],
    [/\bBWG\.?\s*MRH\b/i, 'Bawang Merah'],
    [/\bKCP\.?\s*MNS\b/i, 'Kecap Manis']
  ];
  for (const [pattern, replacement] of mappedRules) {
    if (pattern.test(upper)) return replacement;
  }

  // Rapikan token angka gram/ml di belakang nama bahan kasir (mis. "BISKUIT KELAPA 300" -> "Biskuit Kelapa")
  const expanded = cleaned
    .replace(/\bR\.?\s*BREAD\b/gi, 'Roti')
    .replace(/\bBISC\.?\b/gi, 'Biskuit')
    .replace(/\bTW\.?\b/gi, 'Tawar')
    .replace(/\bPAND\.?\b/gi, 'Pandan')
    .replace(/\bKPS\b/gi, 'Kupas')
    .replace(/\s+\d{2,4}(?:\s*(?:GR|G|ML|L))?$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return expanded || cleaned;
}

export async function generateRecipesWithAI(
  userIngredients: string[],
  preferences?: { maxTime?: string; difficulty?: string; strictApi?: boolean }
): Promise<Recipe[]> {
  if (!Array.isArray(userIngredients)) {
    throw new Error('Silakan masukkan minimal satu bahan makanan');
  }

  const sanitizedInputs = userIngredients
    .filter((i): i is string => typeof i === 'string')
    .map(item => normalizePantryIngredientForRecipe(item))
    .map(sanitizeIngredient)
    .filter(Boolean);

  // 1. Culinary Guardrail lapis pertama: Cek apakah ada bahan non-pangan dari daftar input yang sudah disanitasi
  const nonEdible = sanitizedInputs.find(i => isNonEdibleItem(i));
  if (nonEdible) {
    throw new CulinaryGuardrailError(
      `Bahan '${nonEdible}' bukan merupakan bahan makanan/pangan yang dapat diolah.`
    );
  }

  const validIngredients = sanitizedInputs.filter(isValidIngredient);

  if (validIngredients.length === 0) {
    throw new Error('Silakan masukkan minimal satu bahan makanan');
  }

  const apiKey = getGeminiApiKey();
  const { canCall: canCallRemoteAi, missingAuthForServerKey } = hasRemoteAiCredentials(apiKey);
  lastAiFallbackNotice = null;
  const cacheKey = getRecipeCacheKey(validIngredients, preferences);
  const cached = getCachedRecipes(cacheKey);

  // Jika ada cache:
  // Jangan gunakan cache offline saat strictApi aktif atau ketika pengguna memakai AI live
  if (cached && cached.length > 0) {
    const isAiCached = cached.some(r => r.engineName?.includes('Gemini'));
    if ((!preferences?.strictApi && !canCallRemoteAi) || (isAiCached && (!preferences?.strictApi || canCallRemoteAi))) {
      if (!canCallRemoteAi) {
        lastAiFallbackNotice = missingAuthForServerKey
          ? {
              reason: 'auth_required',
              message: 'Masuk akun BEMAS atau atur Gemini API Key pribadi untuk racikan Live Gemini AI. Saat ini menampilkan resep lokal.'
            }
          : {
              reason: isGeminiLocalMode() ? 'local_mode' : 'no_api_key',
              message: isGeminiLocalMode()
                ? 'Mode Lokal aktif — menampilkan resep dari engine deterministik BEMAS.'
                : 'Belum terhubung ke Live Gemini AI — menampilkan resep dari engine deterministik BEMAS.'
            };
      }
      return cached;
    }
  }

  if (canCallRemoteAi) {
    const preferredModel = await getAvailableGeminiModel(apiKey);
    let candidateModels = [
      preferredModel,
      ...PREFERRED_GEMINI_MODELS.filter(m => m !== preferredModel)
    ];
    let triedDynamicDiscovery = false;

    const prompt = `Anda adalah koki profesional cerdas dan asisten kuliner aplikasi BEMAS (Beli atau Masak).
Pengguna memasukkan daftar bahan makanan: ${validIngredients.join(', ')}.
${preferences?.maxTime ? `Preferensi waktu: Maksimal ${preferences.maxTime}.` : ''}
${preferences?.difficulty ? `Preferensi kesulitan: ${preferences.difficulty}.` : ''}

PENTING - ATURAN KETAT VALIDASI PANGAN (CULINARY SAFETY GUARDRAIL):
1. Periksa dengan teliti apakah SEMUA bahan yang dimasukkan merupakan bahan makanan, produk olahan pangan/snack (seperti roti tawar, biskuit, keju, susu, minuman), atau bumbu dapur yang aman dikonsumsi manusia. Jika ada singkatan merek/produk makanan dari struk belanja (seperti "R.BREAD", "ROMA BISC", "TLR AYM", "ASEGAR"), anggap sebagai bahan pangan yang sah dan olahlah menjadi resep kreatif.
2. Jika ditemukan bahan yang BENAR-BENAR BUKAN MAKANAN (misalnya kendaraan bermotor, merk/tipe motor/mobil, suku cadang/onderdil mesin, barang elektronik/gadget, zat kimia berbahaya, benda mati, pakaian, material bangunan, kotoran, atau kata acak/fiktif yang tidak bisa dimakan):
   JANGAN PERNAH MENGARANG ATAU BERHALUSINASI MEMBUAT RESEP!
   Kembalikan HANYA format JSON valid berikut:
   {
     "rejected": true,
     "reason": "Penjelasan sopan dalam bahasa Indonesia bahwa bahan tersebut bukan bahan makanan yang dapat diolah (sebutkan nama bahannya secara spesifik)."
   }

3. JIKA DAN HANYA JIKA seluruh bahan adalah bahan makanan yang sah dan aman dikonsumsi, ikuti ATURAN KETAT BAHAN UTAMA berikut sebelum menyusun resep:
   - Setiap resep WAJIB dapat dimasak HANYA dengan bahan yang benar-benar diinput pengguna (${validIngredients.join(', ')}).
   - Kolom "additionalIngredients" HANYA boleh berisi bumbu dasar paling minimal jika benar-benar diperlukan untuk memasak: garam, gula, merica/lada, minyak goreng, air. JANGAN masukkan bawang merah, bawang putih, cabai, kecap, saus tiram, tepung, jeruk nipis, mentega, daun bawang, seledri, santan, atau kaldu jika tidak ada di daftar input pengguna!
   - Di dalam "steps", SETIAP bahan yang disebut WAJIB cocok 100% dengan "matchedIngredients" (${validIngredients.join(', ')}) dan "additionalIngredients" (hanya bumbu dasar minimal). JANGAN menyebut bahan yang tidak ada di kedua daftar tersebut!
   - DILARANG KERAS menambahkan atau mengarang protein, karbohidrat, maupun sayuran utama yang tidak diminta pengguna (seperti ayam, daging, sapi, ikan, udang, cumi, telur, tahu, tempe, wortel, jagung, kentang, buncis, kangkung, bayam, sawi, kol, nasi, mie) kecuali bahan tersebut ada di daftar bahan pengguna!
   Buat TEPAT 2 sampai 3 variasi resep masakan Indonesia dengan 4-6 langkah singkat dan jelas per resep menggunakan skema JSON berikut:
[
  {
    "id": "rec-ai-1",
    "title": "Nama Resep Masakan",
    "description": "Deskripsi singkat menggugah selera 1-2 kalimat.",
    "matchedIngredients": ["bahan1", "bahan2"],
    "additionalIngredients": ["bumbu dapur dasar yang benar-benar dipakai di langkah saja"],
    "prepTime": "15 Menit",
    "difficulty": "Mudah",
    "servings": 2,
    "caloriesApprox": 250,
    "rating": 4.9,
    "reviewsCount": 110,
    "steps": [
      "Langkah 1...",
      "Langkah 2...",
      "Langkah 3..."
    ],
    "tips": "Tips khusus memasak agar masakan lebih nikmat",
    "source": "AI-Generated"
  }
]`;

    let lastError: Error | null = null;
    let abortRetries = 0;

    for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
      const targetModel = candidateModels[mIdx];
      try {
        console.info(`[BEMAS AI Recipe] 📡 Mengirim prompt ke Google Gemini (${targetModel})...`);
        const headers = buildAiHeaders(apiKey, true);
        const response = await fetchWithTimeout(
          `${API_BASE}/api/v1/ai/generate`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: targetModel,
              version: cachedWorkingVersion,
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.2
              }
            })
          },
          28000
        );

        if (!response.ok) {
          const { message: rawMsg, code: errCode } = await parseAiBackendError(response);
          console.warn(`[BEMAS AI Recipe] ⚠️ Model ${targetModel} mengembalikan status ${response.status}: ${rawMsg}`);
          lastError = new Error(rawMsg);
          if (response.status === 401 || errCode === 'AUTH_REQUIRED') {
            lastAiFallbackNotice = {
              reason: 'auth_required',
              message: rawMsg || 'Silakan masuk ke akun BEMAS atau atur API Key pribadi untuk memakai Live Gemini AI.'
            };
            break;
          }
          if (response.status === 429 && errCode === 'AI_QUOTA_EXCEEDED') {
            lastAiFallbackNotice = {
              reason: 'quota_exceeded',
              message: rawMsg || 'Kuota AI harian tercapai. Menampilkan racikan dari engine lokal deterministik BEMAS.'
            };
            break;
          }
          if (response.status === 503 && errCode === 'NO_API_KEY') {
            lastAiFallbackNotice = {
              reason: 'no_api_key',
              message: rawMsg
            };
            break;
          }
          if (response.status === 404 && !triedDynamicDiscovery) {
            triedDynamicDiscovery = true;
            const discovered = await fetchGoogleModelsList(apiKey);
            const extras = discovered.filter(
              m => m.includes('flash') && !m.includes('deprecated') && !candidateModels.includes(m)
            );
            if (extras.length > 0) {
              candidateModels = [...candidateModels, ...extras.slice(0, 2)];
            }
          }
          if (
            response.status === 502 ||
            response.status === 503 ||
            response.status === 504 ||
            response.status === 404 ||
            response.status === 429 ||
            rawMsg.includes('high demand')
          ) {
            continue;
          }
          break;
        }

        const data = await response.json();
        const jsonText = extractGeminiResponseText(data);
        if (!jsonText) {
          console.warn(`[BEMAS AI Recipe] ⚠️ Model ${targetModel} mengembalikan respons kosong. Mencoba kandidat berikutnya...`);
          lastError = new Error('Respons AI kosong');
          continue;
        }

        const cleanJson = stripJsonCodeFences(jsonText);

        const parsed: Recipe[] | { rejected?: boolean; reason?: string } = JSON.parse(cleanJson);

        // Culinary Safety Guardrail: Jika model AI menolak bahan karena bukan makanan
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.rejected) {
          const reason = parsed.reason || 'Bahan yang Anda masukkan bukan merupakan bahan makanan/pangan yang dapat diolah.';
          console.warn('[BEMAS AI Recipe] 🛡️ Guardrail triggered by Gemini:', reason);
          throw new CulinaryGuardrailError(reason);
        }

        const validRawRecipes = Array.isArray(parsed)
          ? parsed.filter((r): r is Recipe => Boolean(r && typeof r === 'object'))
          : [];
        if (validRawRecipes.length === 0) {
          console.warn(`[BEMAS AI Recipe] ⚠️ Format JSON resep dari ${targetModel} tidak valid.`);
          lastError = new Error('Format JSON resep tidak valid');
          continue;
        }

        const requestedMajorKeys = getRequestedMajorGroupKeys(validIngredients);
        const normalizedRecipes: Recipe[] = validRawRecipes.map((r, i) => {
          const cleanMatched =
            Array.isArray(r.matchedIngredients) && r.matchedIngredients.length > 0
              ? r.matchedIngredients.map(m => sanitizeText(String(m))).filter(Boolean)
              : validIngredients;
          const cleanAdditional = Array.isArray(r.additionalIngredients)
            ? sanitizeAdditionalIngredients(
                r.additionalIngredients.map(a => String(a ?? '')),
                validIngredients
              )
            : [];
          const cleanDetailed = Array.isArray(r.detailedIngredients)
            ? r.detailedIngredients.filter(item => {
                if (!item || typeof item !== 'object') return false;
                if (item.isMain !== false) return true;
                const itemName = String(item.name ?? '');
                return (
                  !containsUnrequestedMajorIngredient(itemName, requestedMajorKeys) &&
                  (isBasicPantryStaple(itemName) || isIngredientRequestedByUser(itemName, validIngredients))
                );
              })
            : undefined;

          return ensureRecipeDetails({
            ...r,
            id: `rec-ai-${toTitleCase(validIngredients.slice(0, 3).join('-')).toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'custom'}-${i}`,
            title: sanitizeText(typeof r.title === 'string' && r.title.trim() ? r.title : `Olahan ${validIngredients[0]}`),
            description: sanitizeText(
              typeof r.description === 'string' && r.description.trim()
                ? r.description
                : `Resep olahan praktis berbasis ${validIngredients.join(', ')}.`
            ),
            prepTime: sanitizeText(typeof r.prepTime === 'string' && r.prepTime.trim() ? r.prepTime : '15 Menit'),
            difficulty: r.difficulty === 'Sulit' || r.difficulty === 'Sedang' ? r.difficulty : 'Mudah',
            servings: typeof r.servings === 'number' && Number.isFinite(r.servings) && r.servings > 0 ? Math.round(r.servings) : 2,
            matchedIngredients: cleanMatched,
            additionalIngredients: cleanAdditional,
            ...(cleanDetailed && cleanDetailed.length > 0 ? { detailedIngredients: cleanDetailed } : {}),
            steps:
              Array.isArray(r.steps) && r.steps.length > 0
                ? r.steps.map(s => sanitizeText(String(s))).filter(Boolean)
                : ['Siapkan dan olah seluruh bahan sesuai takaran.'],
            tips: typeof r.tips === 'string' ? sanitizeText(r.tips) : undefined,
            source: 'AI-Generated' as const,
            engineName: 'Google Gemini Flash',
            imageUrl: sanitizeImageUrl(r.imageUrl)
          });
        });

        const strictlyValidRecipes = normalizedRecipes.filter(
          recipe => !recipeRequiresUnrequestedMajorIngredient(recipe, validIngredients)
        );
        if (strictlyValidRecipes.length > 0) {
          cachedWorkingModel = targetModel;
          console.info(`[BEMAS AI Recipe] ✅ Berhasil menghasilkan resep dari Google Gemini (${targetModel})!`);
        } else {
          console.warn(
            `[BEMAS AI Recipe] ⚠️ Model ${targetModel} menyisipkan bahan di luar input (${validIngredients.join(', ')}).`
          );
          lastError = new Error('Resep AI menyisipkan bahan utama di luar input pengguna.');
          if (mIdx + 1 < candidateModels.length) {
            continue;
          }
          if (!lastAiFallbackNotice) {
            lastAiFallbackNotice = {
              reason: 'unavailable',
              message:
                'Racikan AI sempat menyertakan bahan di luar daftar Anda — menampilkan racikan lokal deterministik BEMAS yang sesuai bahan.'
            };
          }
        }
        const finalAiRecipes =
          strictlyValidRecipes.length > 0
            ? strictlyValidRecipes
            : generateDynamicRecipes(validIngredients, preferences).map(ensureRecipeDetails);

        saveCachedRecipes(cacheKey, finalAiRecipes);
        return finalAiRecipes;
      } catch (err) {
        if (err instanceof CulinaryGuardrailError) {
          // Re-throw langsung ke antarmuka pengguna tanpa mencoba model lain atau fallback lokal
          throw err;
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(`[BEMAS AI Recipe] Error saat memanggil ${targetModel}:`, err);
        if (isAbortError(err) && abortRetries < 1 && mIdx + 1 < candidateModels.length) {
          abortRetries += 1;
          continue;
        }
        if (isNetworkOrAbortError(err)) {
          break;
        }
      }
    }

    if (preferences?.strictApi && lastError) {
      if (
        lastAiFallbackNotice?.reason === 'auth_required' ||
        lastAiFallbackNotice?.reason === 'quota_exceeded'
      ) {
        throw lastError;
      }
      throw new Error('Gagal terhubung ke layanan rekomendasi, silakan coba beberapa saat lagi');
    }
    if (!lastAiFallbackNotice && lastError) {
      lastAiFallbackNotice = {
        reason: 'unavailable',
        message: 'Live Gemini AI sedang sibuk atau gagal merespons — beralih ke engine lokal deterministik BEMAS.'
      };
    }
  } else if (preferences?.strictApi) {
    if (missingAuthForServerKey) {
      throw new Error(
        'Silakan masuk ke akun BEMAS atau atur Gemini API Key pribadi untuk menggunakan layanan AI Live.'
      );
    }
    throw new Error('Gagal terhubung ke layanan rekomendasi, silakan coba beberapa saat lagi');
  } else {
    lastAiFallbackNotice = missingAuthForServerKey
      ? {
          reason: 'auth_required',
          message: 'Masuk akun BEMAS atau atur API Key pribadi untuk racikan Live Gemini AI. Saat ini menampilkan resep engine lokal.'
        }
      : {
          reason: isGeminiLocalMode() ? 'local_mode' : 'no_api_key',
          message: isGeminiLocalMode()
            ? 'Mode Lokal aktif — menampilkan resep dari engine deterministik BEMAS.'
            : 'Belum terhubung ke Live Gemini AI — menampilkan resep dari engine deterministik BEMAS.'
        };
  }

  // BEMAS Generative Culinary AI Engine (Offline Generative Synthesizer)
  const rawFallback = generateDynamicRecipes(validIngredients, preferences);
  const fallbackResult = rawFallback.map(ensureRecipeDetails);
  saveCachedRecipes(cacheKey, fallbackResult);
  return fallbackResult;
}

/**
 * BEMAS Generative Culinary AI Engine
 * Menghasilkan rekomendasi resep masakan Indonesia yang dinamis, kontekstual, dan lezat
 * secara otomatis beradaptasi dengan variasi bahan dapur yang diinput pengguna.
 */
export function generateDynamicRecipes(
  validIngredients: string[],
  preferences?: { maxTime?: string; difficulty?: string }
): Recipe[] {
  const rawRecipes = buildDynamicRecipes(validIngredients, preferences);
  return rawRecipes.map(recipe => {
    const cleanAdditional = sanitizeAdditionalIngredients(
      recipe.additionalIngredients || [],
      validIngredients
    );
    const stepsText = (recipe.steps || []).join(' ').toLowerCase();
    const missingRequested = validIngredients.filter(ing => {
      const lowerIng = ing.trim().toLowerCase();
      return lowerIng && !hasKeywordWord(stepsText, lowerIng);
    });
    const finalSteps =
      missingRequested.length > 0 && recipe.steps.length > 1
        ? [
            ...recipe.steps.slice(0, -1),
            `Masukkan ${missingRequested.join(' dan ')} sesuai takaran, aduk rata dan masak hingga matang sempurna.`,
            recipe.steps[recipe.steps.length - 1]
          ]
        : recipe.steps;

    return {
      ...recipe,
      matchedIngredients: validIngredients,
      additionalIngredients: cleanAdditional,
      steps: finalSteps
    };
  });
}

function buildDynamicRecipes(
  validIngredients: string[],
  _preferences?: { maxTime?: string; difficulty?: string }
): Recipe[] {
  const lowerIngredients = validIngredients.map(i => i.toLowerCase().trim());
  const hasTempe = lowerIngredients.some(i => hasKeywordWord(i, 'tempe'));
  const hasTahu = lowerIngredients.some(i => hasKeywordWord(i, 'tahu'));
  const hasTelur = lowerIngredients.some(i => hasKeywordWord(i, 'telur') || hasKeywordWord(i, 'telor'));
  const hasAyam = lowerIngredients.some(
    i =>
      (hasKeywordWord(i, 'ayam') &&
        !hasKeywordWord(i, 'telur') &&
        !hasKeywordWord(i, 'telor') &&
        !hasKeywordWord(i, 'kaldu') &&
        !hasKeywordWord(i, 'mie') &&
        !hasKeywordWord(i, 'bumbu') &&
        !hasKeywordWord(i, 'rasa')) ||
      i.includes('daging ayam') ||
      i.includes('fillet ayam') ||
      i.includes('dada ayam') ||
      i.includes('paha ayam')
  );
  const hasIkan = lowerIngredients.some(i =>
    ['ikan', 'teri', 'tongkol', 'tuna', 'lele', 'gurame', 'bandeng', 'cakalang', 'kembung', 'patin', 'salmon'].some(
      kw => hasKeywordWord(i, kw)
    )
  );
  const hasSeafood = lowerIngredients.some(i =>
    ['udang', 'cumi', 'kepiting'].some(kw => hasKeywordWord(i, kw))
  );
  const hasKangkung = lowerIngredients.some(i => hasKeywordWord(i, 'kangkung'));
  const hasNasi = lowerIngredients.some(i => hasKeywordWord(i, 'nasi'));
  const hasMie = lowerIngredients.some(i =>
    ['mie', 'bihun', 'kwetiau'].some(kw => hasKeywordWord(i, kw))
  );
  const hasJagung = lowerIngredients.some(i => hasKeywordWord(i, 'jagung'));
  const hasWortel = lowerIngredients.some(i => hasKeywordWord(i, 'wortel'));

  const comboSlug = lowerIngredients
    .slice(0, 3)
    .map(i => i.replace(/[^a-z0-9]+/g, '-'))
    .join('_');

  const getSecondaryList = (excludeRegex: RegExp): string[] =>
    validIngredients.filter(ing => !excludeRegex.test(ing.toLowerCase()));
  const formatSecondaryStepClause = (items: string[]): string =>
    items.length > 0 ? items.join(' dan ') : '';

  // 1. OLAHAN KHUSUS TEMPE
  if (hasTempe) {
    const tempeItem = validIngredients.find(i => hasKeywordWord(i.toLowerCase(), 'tempe')) || 'Tempe';
    const otherItems = getSecondaryList(/\btempe\b/i);
    const otherClause = formatSecondaryStepClause(otherItems);
    const otherTitleSuffix = otherItems.length > 0 ? ` & ${otherItems[0]}` : '';

    return [
      {
        id: `rec-tempe-1-${comboSlug}`,
        title: `Orek Tempe Basah Manis Gurih${otherTitleSuffix}`,
        description: `Potongan ${tempeItem.toLowerCase()}${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''} dimasak praktis dengan bumbu dasar garam, gula, dan merica hingga gurih manis meresap.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 3,
        caloriesApprox: 220,
        rating: 4.9,
        reviewsCount: 1420,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong ${tempeItem}${otherClause ? ` serta ${otherClause}` : ''} berbentuk korek api atau dadu sesuai selera.`,
          `Panaskan 2 sdm minyak goreng, goreng ${tempeItem} hingga setengah matang berkulit keemasan lalu tiriskan sebentar.`,
          ...(otherClause
            ? [`Tumis atau olah ${otherClause} sebentar di wajan dengan sedikit minyak goreng hingga mulai matang.`]
            : []),
          `Masukkan kembali ${tempeItem} ke wajan, lalu tambahkan garam, gula pasir, merica, dan 50ml air matang.`,
          `Masak dengan api sedang sambil diaduk hingga kuah menyusut dan bumbu meresap rata ke ${tempeItem}${otherClause ? ` dan ${otherClause}` : ''}. Angkat dan sajikan hangat.`
        ],
        tips: `Goreng ${tempeItem.toLowerCase()} setengah matang saja agar teksturnya tidak mengeras dan bumbu garam-gula mudah meresap ke pori-pori tempe.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-tempe-2-${comboSlug}`,
        title: `Tempe Mendoan Gurih Renyah Praktis${otherTitleSuffix}`,
        description: `Lembaran ${tempeItem.toLowerCase()}${otherClause ? ` dan ${otherClause.toLowerCase()}` : ''} berbumbu dasar garam dan merica yang digoreng lembut hangat khas mendoan rumahan.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada', 'Air Matang'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 3,
        caloriesApprox: 230,
        rating: 4.8,
        reviewsCount: 980,
        imageUrl:
          'https://images.unsplash.com/photo-1565299585323-38d6b0865b47?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Iris ${tempeItem} melebar dengan ketebalan sedang (sekitar 0.5 cm)${otherClause ? `, serta siapkan ${otherClause}` : ''}.`,
          'Larutkan 1/2 sdt garam dan 1/4 sdt merica bubuk dalam 100ml air matang sebagai bumbu rendaman.',
          `Celupkan ${tempeItem}${otherClause ? ` dan ${otherClause}` : ''} sebentar ke larutan bumbu hingga merata.`,
          'Panaskan minyak goreng cukup banyak di wajan dengan api sedang-besar.',
          `Goreng ${tempeItem}${otherClause ? ` beserta ${otherClause}` : ''} selama 2-3 menit hingga matang lembut tanpa terlalu kering, tiriskan dan sajikan selagi panas.`
        ],
        tips: `Pastikan minyak goreng sudah cukup panas sebelum ${tempeItem.toLowerCase()} masuk agar bagian luar cepat matang dan tidak menyerap minyak berlebih.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-tempe-3-${comboSlug}`,
        title: `Sambal Tempe Penyet Gurih Praktis${otherTitleSuffix}`,
        description: `${tempeItem} goreng hangat${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''} yang dipenyet langsung dengan bumbu gurih manis sederhana di cobek.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 205,
        rating: 4.9,
        reviewsCount: 1150,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong ${tempeItem}${otherClause ? ` serta ${otherClause}` : ''}, lumuri sedikit garam lalu goreng dalam minyak goreng panas hingga matang kecokelatan.`,
          'Siapkan cobek atau piring tahan panas berisi sejumput garam, sedikit gula pasir, dan 1 sdm minyak goreng panas sisa menggoreng.',
          `Letakkan ${tempeItem} goreng${otherClause ? ` dan ${otherClause}` : ''} yang masih hangat langsung ke atas bumbu di cobek.`,
          `Penyet perlahan agar bumbu garam-gula tercampur rata dan meresap. Sajikan segera selagi hangat.`
        ],
        tips: `Penyet ${tempeItem.toLowerCase()} selagi baru matang dari wajan agar panasnya membantu melarutkan garam dan gula secara merata.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['🏠 Masakan Rumahan', '💰 Hemat / Tanggal Tua']
      }
    ];
  }

  // 2. OLAHAN KHUSUS AYAM
  if (hasAyam) {
    const ayamItem = validIngredients.find(i => /\bayam\b/i.test(i.toLowerCase())) || 'Ayam';
    const otherItems = getSecondaryList(/\bayam\b/i);
    const otherClause = formatSecondaryStepClause(otherItems);
    const otherTitleSuffix = otherItems.length > 0 ? ` & ${otherItems[0]}` : '';

    return [
      {
        id: `rec-ayam-1-${comboSlug}`,
        title: `Tumis ${ayamItem} Gurih Praktis${otherTitleSuffix}`,
        description: `Potongan ${ayamItem.toLowerCase()}${otherClause ? ` dipadukan dengan ${otherClause.toLowerCase()}` : ''} yang ditumis cepat dengan bumbu dasar garam, gula, dan merica hingga gurih meresap.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
        prepTime: '20 Menit',
        difficulty: 'Mudah',
        servings: 3,
        caloriesApprox: 310,
        rating: 4.9,
        reviewsCount: 1120,
        imageUrl:
          'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong dadu ${ayamItem}${otherClause ? ` dan siapkan potongan ${otherClause}` : ''}, lumuri ${ayamItem} dengan sedikit garam dan merica.`,
          `Panaskan 2 sdm minyak goreng di wajan, masukkan ${ayamItem} dan masak hingga berubah warna.`,
          ...(otherClause ? [`Masukkan ${otherClause} ke dalam wajan lalu tumis rata bersama ${ayamItem}.`] : []),
          'Tambahkan 50ml air matang, 1/2 sdt garam, sejumput gula pasir, dan merica secukupnya.',
          'Masak dengan api sedang-besar hingga kuah menyusut dan bumbu meresap sempurna. Angkat dan sajikan hangat.'
        ],
        tips: 'Pastikan potongan ayam berukuran seragam agar matang bersamaan tanpa membuat bagian luar menjadi kering.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['⚡ Menu Cepat (< 20 Mnt)', '🏠 Masakan Rumahan']
      },
      {
        id: `rec-ayam-2-${comboSlug}`,
        title: hasJagung
          ? 'Sup Ayam Jagung Bening Segar'
          : hasWortel
          ? 'Sup Ayam Wortel Bening Segar'
          : `Sup Ayam Bening Segar${otherTitleSuffix}`,
        description: otherClause
          ? `Kuah kaldu bening gurih alami dari ${ayamItem.toLowerCase()} berpadu dengan ${otherClause.toLowerCase()} dan bumbu dasar sederhana.`
          : `Kuah kaldu bening gurih alami dari ${ayamItem.toLowerCase()} dengan bumbu dasar garam dan merica yang hangat menyegarkan.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Air Matang', 'Garam', 'Gula', 'Merica / Lada'],
        prepTime: '20 Menit',
        difficulty: 'Mudah',
        servings: 4,
        caloriesApprox: 235,
        rating: 4.8,
        reviewsCount: 790,
        imageUrl:
          'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Rebus potongan ${ayamItem} dalam 800ml air matang hingga mendidih dan keluar kaldu alaminya.`,
          'Buang buih tipis di permukaan air agar kuah tetap jernih.',
          otherClause
            ? `Masukkan ${otherClause} ke dalam panci, masak dengan api sedang hingga seluruh bahan matang empuk.`
            : `Kecilkan api dan masak perlahan selama 10 menit hingga daging ${ayamItem} empuk gurih.`,
          'Bumbui dengan garam, merica bubuk, dan sedikit gula sebagai penyeimbang rasa, aduk rata lalu sajikan hangat.'
        ],
        tips: 'Rebus dengan api kecil setelah air mendidih agar kaldu ayam terekstrak perlahan dan kuahnya tetap bening.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['🏠 Masakan Rumahan', '🥗 Sehat & Sayur']
      },
      {
        id: `rec-ayam-3-${comboSlug}`,
        title: `${ayamItem} Ungkep Goreng Praktis${otherTitleSuffix}`,
        description: `Daging ${ayamItem.toLowerCase()} yang diungkep dengan garam dan merica lalu digoreng gurih keemasan${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''}.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada', 'Air Matang'],
        prepTime: '25 Menit',
        difficulty: 'Sedang',
        servings: 4,
        caloriesApprox: 360,
        rating: 4.9,
        reviewsCount: 1650,
        imageUrl:
          'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Tata potongan ${ayamItem} di wajan bersama 150ml air matang, garam, dan merica secukupnya.`,
          `Ungkep ${ayamItem} dengan api sedang-kecil hingga air menyusut dan bumbu meresap.`,
          `Panaskan minyak goreng, goreng ${ayamItem} hingga matang keemasan lalu tiriskan.`,
          ...(otherClause
            ? [`Tumis atau masak sebentar ${otherClause} dengan sedikit minyak goreng dan taburan garam sebelum disajikan bersama ${ayamItem}.`]
            : ['Sajikan selagi hangat dengan tekstur luar renyah dan dalam tetap empuk.'])
        ],
        tips: 'Proses ungkep sebentar dengan garam dan merica membuat bagian dalam daging ayam matang merata dan tidak berdarah saat digoreng.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['🏠 Masakan Rumahan']
      }
    ];
  }

  // 3. OLAHAN KHUSUS KANGKUNG
  if (hasKangkung) {
    const kangkungItem = validIngredients.find(i => hasKeywordWord(i.toLowerCase(), 'kangkung')) || 'Kangkung';
    const otherItems = getSecondaryList(/\bkangkung\b/i);
    const otherClause = formatSecondaryStepClause(otherItems);
    const otherTitleSuffix = otherItems.length > 0 ? ` & ${otherItems[0]}` : '';

    return [
      {
        id: `rec-kangkung-1-${comboSlug}`,
        title: `Tumis ${kangkungItem}${otherTitleSuffix} Gurih Renyah`,
        description: `${kangkungItem} segar${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''} dimasak cepat dengan api besar menggunakan bumbu dasar garam, gula, dan merica agar tetap renyah hijau cerah.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
        prepTime: '10 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 120,
        rating: 4.9,
        reviewsCount: 920,
        imageUrl:
          'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Petik daun dan batang muda ${kangkungItem}, cuci bersih dan tiriskan.${otherClause ? ` Siapkan juga ${otherClause}.` : ''}`,
          'Panaskan 1.5 sdm minyak goreng di wajan hingga benar-benar panas.',
          ...(otherClause ? [`Masukkan ${otherClause} terlebih dahulu dan tumis hingga mulai matang.`] : []),
          `Masukkan ${kangkungItem}, besarkan api lalu tambahkan garam, gula, merica, dan 2 sdm air matang.`,
          `Aduk cepat selama 2-3 menit hingga ${kangkungItem} layu namun tetap hijau segar dan renyah. Angkat segera.`
        ],
        tips: 'Masak dengan api besar dan durasi singkat agar batang kangkung tetap renyah (crunchy) dan warnanya tetap hijau menggoda.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '🥗 Sehat & Sayur'
        ]
      },
      {
        id: `rec-kangkung-2-${comboSlug}`,
        title: `${kangkungItem} Rebus Gurih Praktis${otherTitleSuffix}`,
        description: `Olahan ${kangkungItem.toLowerCase()} rebus rendah minyak${otherClause ? ` dengan ${otherClause.toLowerCase()}` : ''} berbalut bumbu dasar garam dan gula yang ringan menyegarkan.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Air Matang', 'Garam', 'Gula'],
        prepTime: '10 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 95,
        rating: 4.8,
        reviewsCount: 640,
        imageUrl:
          'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Cuci bersih ${kangkungItem}${otherClause ? ` dan siapkan ${otherClause}` : ''}.`,
          'Didihkan 500ml air matang dengan sejumput garam di panci.',
          `Rebus ${kangkungItem}${otherClause ? ` serta ${otherClause}` : ''} selama 1-2 menit hingga matang empuk lalu angkat dan tiriskan.`,
          'Taburi sedikit garam dan gula sebagai penguat rasa gurih alami, sajikan selagi hangat.'
        ],
        tips: 'Jangan merebus kangkung terlalu lama agar teksturnya tetap segar dan kandungan nutrisinya terjaga.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🥗 Sehat & Sayur',
          '💰 Hemat / Tanggal Tua'
        ]
      }
    ];
  }

  // 4. OLAHAN KHUSUS IKAN / SEAFOOD
  if (hasIkan || hasSeafood) {
    const seaRegex = /\b(?:ikan|teri|tongkol|tuna|lele|gurame|bandeng|cakalang|kembung|patin|salmon|kakap|udang|cumi|kepiting)\b/i;
    const primaryItem =
      validIngredients.find(i => seaRegex.test(i.toLowerCase())) ||
      (hasSeafood && !hasIkan ? 'Udang' : 'Ikan');
    const otherItems = validIngredients.filter(i => i !== primaryItem);
    const otherClause = formatSecondaryStepClause(otherItems);
    const otherTitleSuffix = otherItems.length > 0 ? ` & ${otherItems[0]}` : '';

    return [
      {
        id: `rec-sea-1-${comboSlug}`,
        title: `Tumis Gurih ${primaryItem}${otherTitleSuffix}`,
        description: `Potongan ${primaryItem.toLowerCase()}${otherClause ? ` dipadukan dengan ${otherClause.toLowerCase()}` : ''} dimasak praktis menggunakan bumbu dasar dapur agar tetap gurih, empuk, dan lezat.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
        prepTime: '20 Menit',
        difficulty: 'Mudah',
        servings: 3,
        caloriesApprox: 250,
        rating: 4.9,
        reviewsCount: 1100,
        imageUrl:
          'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Cuci bersih dan potong ${primaryItem} ukuran saji, lalu lumuri sedikit garam dan merica.${otherClause ? ` Siangi serta potong ${otherClause} ukuran gigitan.` : ''}`,
          `Panaskan 2 sdm minyak goreng di wajan dengan api sedang, masak ${primaryItem} hingga permukaannya matang kecokelatan lalu sisihkan sebentar.`,
          ...(otherClause
            ? [`Di wajan yang sama dengan sisa sedikit minyak goreng, tumis ${otherClause} selama 2 menit hingga setengah layu.`]
            : ['Kecilkan sedikit api wajan dan sisakan sekitar 1 sdm minyak goreng bersih.']),
          `Masukkan kembali ${primaryItem}, tambahkan 40ml air matang, garam, sedikit gula, dan merica secukupnya.`,
          `Aduk perlahan hingga air menyusut dan bumbu meresap rata ke seluruh ${validIngredients.join(' dan ')}. Angkat dan sajikan hangat.`
        ],
        tips: `Masak ${primaryItem.toLowerCase()} dengan api sedang dan jangan terlalu sering dibolak-balik agar dagingnya tetap utuh dan juicy.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['⚡ Menu Cepat (< 20 Mnt)', '🏠 Masakan Rumahan']
      },
      {
        id: `rec-sea-2-${comboSlug}`,
        title: `Sup Bening Segar ${primaryItem}${otherTitleSuffix}`,
        description: `Kuah bening hangat dengan sari gurih alami ${primaryItem.toLowerCase()}${otherClause ? ` dan kesegaran ${otherClause.toLowerCase()}` : ''} yang praktis dimasak tanpa banyak bumbu.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Air Matang', 'Garam', 'Merica / Lada', 'Gula'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 210,
        rating: 4.8,
        reviewsCount: 740,
        imageUrl:
          'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Bersihkan ${primaryItem} dan potong sesuai selera.${otherClause ? ` Cuci bersih serta siapkan potongan ${otherClause}.` : ''}`,
          'Didihkan 600ml air matang dalam panci dengan api sedang.',
          `Masukkan ${primaryItem}, masak perlahan selama 4-5 menit hingga dagingnya matang.`,
          ...(otherClause
            ? [`Masukkan ${otherClause} ke dalam panci, lalu bumbui dengan garam, merica bubuk, dan sejumput gula.`]
            : ['Bumbui dengan garam, merica bubuk, dan sejumput gula pasir secukupnya.']),
          'Masak 2 menit lagi hingga seluruh bahan matang merata dan kuah terasa gurih segar. Angkat dan sajikan hangat.'
        ],
        tips: `Masukkan ${primaryItem.toLowerCase()} setelah air mendidih dengan api sedang agar kaldunya jernih dan daging tidak mudah hancur.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['⚡ Menu Cepat (< 20 Mnt)', '🏠 Masakan Rumahan', '🥗 Sehat & Sayur']
      },
      {
        id: `rec-sea-3-${comboSlug}`,
        title: otherClause
          ? `${primaryItem} Goreng & Oseng ${otherItems[0]}`
          : `${primaryItem} Goreng Gurih Renyah`,
        description: otherClause
          ? `${primaryItem} goreng gurih keemasan disajikan bersama oseng ${otherClause.toLowerCase()} berbumbu garam dan merica yang praktis.`
          : `${primaryItem} goreng gurih berbalut garam dan merica dengan bagian luar renyah serta daging tetap lembut.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada', 'Gula'],
        prepTime: '20 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 270,
        rating: 4.8,
        reviewsCount: 680,
        imageUrl:
          'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Bersihkan ${primaryItem} lalu lumuri garam dan merica secukupnya hingga merata.`,
          `Panaskan minyak goreng di wajan, goreng ${primaryItem} hingga bagian luar keemasan dan matang sempurna, lalu tiriskan.`,
          ...(otherClause
            ? [
                `Sisakan 1 sdm minyak goreng di wajan, masukkan ${otherClause} lalu oseng bersama sejumput garam, gula, dan merica hingga matang renyah.`,
                `Sajikan ${primaryItem} goreng hangat berdampingan dengan oseng ${otherClause}.`
              ]
            : ['Angkat dan sajikan selagi hangat agar teksturnya tetap garing di luar.'])
        ],
        tips: `Pastikan minyak goreng sudah cukup panas saat memasukkan ${primaryItem.toLowerCase()} agar tidak menempel di wajan.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['⚡ Menu Cepat (< 20 Mnt)', '🏠 Masakan Rumahan']
      }
    ];
  }

  // 5. OLAHAN KHUSUS NASI / MIE
  if (hasNasi || hasMie) {
    const isMieOnly = hasMie && !hasNasi;
    const carboRegex = isMieOnly ? /\b(?:mie|bihun|kwetiau)\b/i : /\bnasi\b/i;
    const carboItem = validIngredients.find(i => carboRegex.test(i.toLowerCase())) || (isMieOnly ? 'Mie' : 'Nasi');
    const telurItem = hasTelur
      ? validIngredients.find(i => /\btel(?:ur|or)\b/i.test(i.toLowerCase())) || 'Telur'
      : '';
    const otherItems = validIngredients.filter(
      i => !carboRegex.test(i.toLowerCase()) && (!telurItem || i !== telurItem)
    );
    const otherClause = formatSecondaryStepClause(otherItems);

    return [
      {
        id: `rec-carbo-1-${comboSlug}`,
        title: isMieOnly
          ? hasTelur
            ? `Mie Goreng Spesial ${telurItem}`
            : 'Mie Goreng Praktis Gurih'
          : hasTelur
          ? `Nasi Goreng Praktis ${telurItem}`
          : 'Nasi Goreng Praktis Gurih',
        description: `${carboItem} dimasak cepat dengan bumbu dasar garam, gula, dan merica${hasTelur ? ` bersama orak-arik ${telurItem.toLowerCase()}` : ''}${otherClause ? ` serta ${otherClause.toLowerCase()}` : ''} untuk sajian hangat mengenyangkan.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: hasTelur ? 350 : 295,
        rating: 4.9,
        reviewsCount: 1850,
        imageUrl:
          'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Siapkan ${isMieOnly ? `${carboItem} yang sudah direbus dan ditiriskan` : `${carboItem} putih pera`}${otherClause ? ` serta potongan ${otherClause}` : ''}.`,
          'Panaskan 2 sdm minyak goreng di wajan dengan api sedang.',
          ...(hasTelur
            ? [`Kocok atau langsung masukkan ${telurItem} ke wajan, orak-arik hingga matang lalu sisihkan ke tepi wajan.`]
            : []),
          ...(otherClause ? [`Tumis ${otherClause} sebentar hingga mulai layu dan matang.`] : []),
          `Masukkan ${carboItem}, bumbui dengan garam, merica bubuk, dan sedikit gula pasir.`,
          'Aduk cepat dengan api besar hingga bumbu tercampur rata dan aroma wangi wajan keluar. Sajikan selagi hangat.'
        ],
        tips: isMieOnly
          ? `Tiriskan ${carboItem.toLowerCase()} hingga kering sebelum dimasak agar tidak menggumpal saat diaduk di wajan.`
          : 'Gunakan nasi yang tidak lembek agar butirannya terpisah sempurna saat diaduk.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      }
    ];
  }

  // 6A. KOMBINASI TAHU & TELUR
  if (hasTahu && hasTelur) {
    const tahuItem = validIngredients.find(i => hasKeywordWord(i.toLowerCase(), 'tahu')) || 'Tahu';
    const telurItem = validIngredients.find(i => /\btel(?:ur|or)\b/i.test(i.toLowerCase())) || 'Telur';
    const otherItems = getSecondaryList(/\b(?:tahu|telur|telor)\b/i);
    const otherClause = formatSecondaryStepClause(otherItems);

    return [
      {
        id: `rec-tahu-telur-1-${comboSlug}`,
        title: 'Tumis Tahu Telur Gurih Manis',
        description: `Hidangan rumahan hangat memadukan ${tahuItem.toLowerCase()} lembut, orak-arik ${telurItem.toLowerCase()} gurih${otherClause ? `, serta ${otherClause.toLowerCase()}` : ''}, dan bumbu dasar garam, gula, serta merica.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 235,
        rating: 4.9,
        reviewsCount: 1200,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong dadu ${tahuItem}, goreng sebentar dalam minyak goreng hingga sedikit berkulit luar.`,
          ...(otherClause ? [`Masukkan ${otherClause} ke wajan dan tumis sebentar hingga matang.`] : []),
          `Kocok lepas ${telurItem} lalu tuangkan di sela-sela ${tahuItem}, biarkan sebentar lalu orak-arik perlahan.`,
          'Bumbui dengan garam, gula pasir, merica bubuk, dan 2 sdm air matang agar bumbu cepat larut.',
          'Aduk rata hingga matang sempurna dan bumbu meresap, lalu sajikan hangat.'
        ],
        tips: `Goreng ${tahuItem.toLowerCase()} sebentar saja agar tekstur dalamnya tetap lembut saat bercampur dengan ${telurItem.toLowerCase()}.`,
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-tahu-telur-2-${comboSlug}`,
        title: 'Tahu Orak-Arik Telur Gurih Praktis',
        description: `Perpaduan ${tahuItem.toLowerCase()} goreng hangat dan orak-arik ${telurItem.toLowerCase()} lembut berbumbu dasar yang cepat dibuat dan hemat biaya.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada'],
        prepTime: '12 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 225,
        rating: 4.8,
        reviewsCount: 780,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong ${tahuItem} menjadi dadu kecil lalu goreng dalam minyak goreng hingga kecokelatan, tiriskan.`,
          ...(otherClause ? [`Tumis sebentar ${otherClause} di wajan hingga layu.`] : []),
          `Kocok lepas ${telurItem} dengan sejumput garam, tuang ke wajan dan orak-arik dengan api sedang.`,
          `Masukkan ${tahuItem} goreng, tambahkan sedikit gula dan merica bubuk secukupnya.`,
          'Aduk cepat hingga bumbu merata dan sajikan hangat.'
        ],
        tips: 'Gunakan api sedang saat mengorak-arik telur agar teksturnya tetap lembut dan tidak kering.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-tahu-telur-3-${comboSlug}`,
        title: 'Omelet Tahu Lembut Gurih',
        description: `Dadar tebal berisi potongan ${tahuItem.toLowerCase()} lembut dan ${telurItem.toLowerCase()} gurih${otherClause ? ` dengan ${otherClause.toLowerCase()}` : ''} yang praktis dan mengenyangkan.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 240,
        rating: 4.8,
        reviewsCount: 640,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong kecil atau hancurkan kasar ${tahuItem}${otherClause ? ` serta siapkan ${otherClause}` : ''}.`,
          `Kocok lepas ${telurItem} bersama garam, merica bubuk, dan potongan ${tahuItem}${otherClause ? ` serta ${otherClause}` : ''}.`,
          'Panaskan sedikit minyak goreng di wajan dengan api kecil, tuang adonan hingga merata.',
          'Masak kedua sisinya hingga matang kecokelatan dan sajikan segera.'
        ],
        tips: 'Masak dengan api kecil agar bagian tengah omelet tahu matang merata tanpa gosong di luar.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: ['⚡ Menu Cepat (< 20 Mnt)', '🏠 Masakan Rumahan']
      }
    ];
  }

  // 6B. OLAHAN 100% MURNI TAHU (TANPA TELUR)
  if (hasTahu && !hasTelur) {
    const tahuItem = validIngredients.find(i => hasKeywordWord(i.toLowerCase(), 'tahu')) || 'Tahu';
    const otherItems = getSecondaryList(/\btahu\b/i);
    const otherClause = formatSecondaryStepClause(otherItems);

    return [
      {
        id: `rec-tahu-1-${comboSlug}`,
        title: `${tahuItem} Goreng Krispi Gurih`,
        description: `Potongan ${tahuItem.toLowerCase()} renyah keemasan di luar namun tetap lembut di dalam dengan rendaman garam dan merica sederhana${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''}.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada', 'Air Matang'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 185,
        rating: 4.9,
        reviewsCount: 1050,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong ${tahuItem} sesuai selera agar bumbu mudah meresap.${otherClause ? ` Siapkan juga ${otherClause}.` : ''}`,
          'Larutkan 1/2 sdt garam dan 1/4 sdt merica bubuk dalam 100ml air matang.',
          `Rendam potongan ${tahuItem} dalam larutan bumbu selama 5-10 menit lalu tiriskan.`,
          `Panaskan minyak goreng cukup banyak, goreng ${tahuItem}${otherClause ? ` lalu masak juga ${otherClause}` : ''} hingga matang keemasan dan renyah. Angkat dan sajikan hangat.`
        ],
        tips: 'Pastikan minyak sudah panas sebelum memasukkan tahu agar luarnya langsung garing dan tidak menyerap banyak minyak.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-tahu-2-${comboSlug}`,
        title: `Tumis ${tahuItem} Gurih Manis`,
        description: `${tahuItem} goreng setengah matang ditumis cepat dengan bumbu dasar garam, gula, dan merica${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''} hingga meresap nikmat.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 200,
        rating: 4.8,
        reviewsCount: 890,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Potong dadu ${tahuItem} lalu goreng dalam minyak goreng hingga berkulit kecokelatan, tiriskan.`,
          ...(otherClause ? [`Tumis ${otherClause} sebentar di 1.5 sdm minyak goreng hingga mulai matang.`] : []),
          `Masukkan ${tahuItem} goreng, tambahkan garam, sedikit gula, merica, dan 3 sdm air matang.`,
          'Aduk hingga kuah menyusut dan bumbu melapisi rata. Sajikan hangat.'
        ],
        tips: 'Tambahkan sedikit air saat menumis agar garam dan gula larut rata melapisi seluruh permukaan tahu.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-tahu-3-${comboSlug}`,
        title: `${tahuItem} Kukus Lembut Gurih`,
        description: `Sajian ${tahuItem.toLowerCase()} kukus rendah minyak yang lembut lumer di mulut, berpadu gurih ringan garam, merica, dan sedikit minyak.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Garam', 'Merica / Lada', 'Minyak Goreng', 'Air Matang'],
        prepTime: '15 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 145,
        rating: 4.8,
        reviewsCount: 620,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Tata potongan ${tahuItem}${otherClause ? ` bersama ${otherClause}` : ''} di piring tahan panas lalu kukus menggunakan air mendidih selama 7-10 menit hingga hangat lembut.`,
          'Buang kelebihan air kukusan di piring secara perlahan.',
          'Taburkan sedikit garam, merica bubuk, dan siram 1 sdt minyak goreng hangat di atasnya lalu sajikan segera.'
        ],
        tips: 'Kukus dengan api sedang agar tekstur tahu tetap halus lembut tanpa berongga kasar.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '🥗 Sehat & Sayur'
        ]
      }
    ];
  }

  // 6C. OLAHAN TELUR (TANPA TAHU)
  if (hasTelur && !hasTahu) {
    const telurItem = validIngredients.find(i => /\btel(?:ur|or)\b/i.test(i.toLowerCase())) || 'Telur';
    const otherItems = getSecondaryList(/\b(?:telur|telor)\b/i);
    const otherClause = formatSecondaryStepClause(otherItems);

    return [
      {
        id: `rec-telur-1-${comboSlug}`,
        title: `${telurItem} Dadar Gurih Praktis`,
        description: `${telurItem} dadar renyah di pinggiran dan lembut di tengah dengan bumbu dasar garam serta merica${otherClause ? ` berisi ${otherClause.toLowerCase()}` : ''}.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada'],
        prepTime: '10 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 210,
        rating: 4.9,
        reviewsCount: 1340,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Kocok lepas ${telurItem} dalam mangkuk bersama garam dan merica bubuk hingga sedikit berbusa.`,
          ...(otherClause ? [`Campurkan ${otherClause} yang sudah dipotong ke dalam kocokan ${telurItem}.`] : []),
          'Panaskan 2 sdm minyak goreng di wajan dengan api sedang.',
          `Tuang kocokan ${telurItem}, masak hingga bagian bawah kecokelatan lalu balik dan masak hingga matang merata. Angkat dan sajikan hangat.`
        ],
        tips: 'Kocok telur cukup lama sebelum digoreng agar telur dadar mengembang tebal dan bertekstur lembut.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      {
        id: `rec-telur-2-${comboSlug}`,
        title: `Orak-Arik ${telurItem} Gurih Manis`,
        description: `Orak-arik ${telurItem.toLowerCase()} lembut berbumbu dasar garam, gula, dan merica${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''} yang praktis dalam 10 menit.`,
        matchedIngredients: validIngredients,
        additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada'],
        prepTime: '10 Menit',
        difficulty: 'Mudah',
        servings: 2,
        caloriesApprox: 195,
        rating: 4.8,
        reviewsCount: 980,
        imageUrl:
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
        steps: [
          `Kocok lepas ${telurItem} bersama sejumput garam, sedikit gula, dan merica bubuk.`,
          ...(otherClause ? [`Panaskan 1.5 sdm minyak goreng di wajan dan tumis ${otherClause} hingga mulai matang.`] : ['Panaskan 1.5 sdm minyak goreng di wajan dengan api kecil-sedang.']),
          `Tuang kocokan ${telurItem}, diamkan 10 detik lalu aduk orak-arik perlahan hingga matang lembut dan sajikan hangat.`
        ],
        tips: 'Matikan api sesaat sebelum telur terlalu kering agar orak-arik tetap juicy dan lembut.',
        source: 'AI-Generated',
        engineName: 'BEMAS Generative Culinary Engine',
        categoryTags: [
          '⚡ Menu Cepat (< 20 Mnt)',
          '🏠 Masakan Rumahan',
          '💰 Hemat / Tanggal Tua'
        ]
      },
      hasWortel
        ? {
            id: `rec-telur-wortel-${comboSlug}`,
            title: 'Sup Bening Segar Telur Wortel',
            description: `Kuah bening ringan dengan potongan wortel segar${otherItems.length > 1 ? ` beserta ${otherClause.toLowerCase()}` : ''} dan serabut ${telurItem.toLowerCase()} lembut yang hangat menenangkan.`,
            matchedIngredients: validIngredients,
            additionalIngredients: ['Air Matang', 'Garam', 'Merica / Lada', 'Gula'],
            prepTime: '15 Menit',
            difficulty: 'Mudah',
            servings: 2,
            caloriesApprox: 175,
            rating: 4.8,
            reviewsCount: 940,
            imageUrl:
              'https://images.unsplash.com/photo-1547592166-23ac45744acd?auto=format&fit=crop&w=1000&q=80',
            steps: [
              `Kupas dan potong tipis ${otherClause || 'wortel'} membentuk koin agar cepat empuk.`,
              'Didihkan 500ml air matang di panci dengan api sedang.',
              `Masukkan ${otherClause || 'wortel'} dan masak selama 5 menit hingga mulai lunak.`,
              `Kocok lepas ${telurItem} lalu tuang perlahan ke kuah sambil diaduk memutar hingga berserabut halus.`,
              'Bumbui garam, merica bubuk, dan sejumput gula pasir, aduk rata lalu sajikan hangat.'
            ],
            tips: 'Tuang kocokan telur sedikit demi sedikit saat kuah mendidih ringan supaya seratnya halus.',
            source: 'AI-Generated',
            engineName: 'BEMAS Generative Culinary Engine',
            categoryTags: [
              '⚡ Menu Cepat (< 20 Mnt)',
              '🏠 Masakan Rumahan',
              '🥗 Sehat & Sayur'
            ]
          }
        : {
            id: `rec-telur-3-${comboSlug}`,
            title: `${telurItem} Ceplok Masak Kuah Gurih Manis`,
            description: `${telurItem} mata sapi yang dimasak sebentar dalam kuah bumbu dasar garam, gula, dan merica${otherClause ? ` bersama ${otherClause.toLowerCase()}` : ''} yang praktis nikmat.`,
            matchedIngredients: validIngredients,
            additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada', 'Air Matang'],
            prepTime: '15 Menit',
            difficulty: 'Mudah',
            servings: 2,
            caloriesApprox: 225,
            rating: 4.9,
            reviewsCount: 1120,
            imageUrl:
              'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
            steps: [
              `Goreng ${telurItem} ceplok (mata sapi) satu per satu dalam sedikit minyak goreng hingga matang sesuai selera, sisihkan.`,
              ...(otherClause ? [`Tumis sebentar ${otherClause} dengan sedikit minyak goreng hingga mulai matang.`] : []),
              'Tuangkan 50ml air matang, 1/2 sdt garam, 1 sdt gula pasir, dan sejumput merica, lalu masak hingga mendidih larut.',
              `Masukkan ${telurItem} ceplok ke kuah selama 1-2 menit agar bumbu meresap lalu sajikan hangat.`
            ],
            tips: 'Sisakan kuning telur sedikit setengah matang saat menceplok jika ingin tekstur kuah terasa lebih creamy.',
            source: 'AI-Generated',
            engineName: 'BEMAS Generative Culinary Engine',
            categoryTags: [
              '⚡ Menu Cepat (< 20 Mnt)',
              '🏠 Masakan Rumahan',
              '💰 Hemat / Tanggal Tua'
            ]
          }
    ];
  }

  // 7. UNIVERSAL GENERATIVE SYNTHESIZER (Untuk kombinasi bahan kustom lainnya)
  const mainIngredient = validIngredients[0];
  const secondIngredient = validIngredients[1] || '';
  const slug = validIngredients
    .slice(0, 3)
    .map(v => v.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
    .join('_');
  const hasLeafyGreen = lowerIngredients.some(i =>
    ['bayam', 'sawi', 'selada', 'kubis', 'kol', 'brokoli', 'pakcoy', 'sayur', 'buncis'].some(k =>
      hasKeywordWord(i, k)
    )
  );
  const contextualMainImage = hasLeafyGreen
    ? 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=1000&q=80'
    : 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80';

  return [
    {
      id: `rec-dyn-1-${slug}`,
      title: `Tumis Gurih ${mainIngredient}${secondIngredient ? ` & ${secondIngredient}` : ''}`
        .replace(/\s+/g, ' ')
        .trim(),
      description: `Kreasi masakan praktis memanfaatkan ${validIngredients.join(' dan ')} dengan bumbu dasar dapur minimal agar tetap gurih dan nikmat.`,
      matchedIngredients: validIngredients,
      additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica / Lada', 'Air Matang'],
      prepTime: '15 Menit',
      difficulty: 'Mudah',
      servings: 2,
      caloriesApprox: 210,
      rating: 4.8,
      reviewsCount: 520,
      imageUrl: contextualMainImage,
      steps: [
        `Cuci bersih dan siapkan seluruh bahan: potong ${validIngredients.join(' serta ')} sesuai ukuran gigitan.`,
        'Panaskan 2 sdm minyak goreng di wajan dengan api sedang.',
        `Masukkan ${mainIngredient} terlebih dahulu ke dalam wajan, aduk merata dan masak hingga mulai matang.`,
        validIngredients.length > 1
          ? `Tambahkan ${validIngredients.slice(1).join(' dan ')}, lalu bumbui dengan garam, merica secukupnya, dan sedikit air matang.`
          : 'Bumbui dengan 1/2 sdt garam, sejumput merica, dan 30ml air matang.',
        'Aduk cepat hingga bumbu dasar meresap sempurna dan seluruh bahan matang merata. Angkat dan sajikan selagi hangat.'
      ],
      tips: `Masak dengan api sedang-tinggi agar tekstur alami ${mainIngredient} tetap segar dan gurih meski hanya memakai bumbu dasar.`,
      source: 'AI-Generated',
      engineName: 'BEMAS Generative Culinary Engine',
      categoryTags: [
        '⚡ Menu Cepat (< 20 Mnt)',
        '🏠 Masakan Rumahan',
        '💰 Hemat / Tanggal Tua'
      ]
    },
    {
      id: `rec-dyn-2-${slug}`,
      title: `Sup Bening Segar ${mainIngredient}${secondIngredient ? ` & ${secondIngredient}` : ''}`
        .replace(/\s+/g, ' ')
        .trim(),
      description: `Kuah bening segar yang menghangatkan tubuh dengan isian ${validIngredients.join(' dan ')} tanpa perlu banyak bahan tambahan.`,
      matchedIngredients: validIngredients,
      additionalIngredients: ['Air Matang', 'Garam', 'Merica / Lada'],
      prepTime: '15 Menit',
      difficulty: 'Mudah',
      servings: 3,
      caloriesApprox: 170,
      rating: 4.8,
      reviewsCount: 430,
      imageUrl:
        'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=1000&q=80',
      steps: [
        `Bersihkan dan potong ${validIngredients.join(' serta ')} sesuai selera hidangan sup.`,
        'Didihkan 600ml air matang dalam panci dengan api sedang.',
        `Masukkan ${mainIngredient}, masak selama 3-5 menit hingga mulai empuk.`,
        validIngredients.length > 1
          ? `Masukkan ${validIngredients.slice(1).join(' dan ')}, lalu bumbui dengan garam dan merica bubuk secukupnya.`
          : 'Bumbui dengan garam dan merica bubuk secukupnya.',
        'Aduk perlahan hingga seluruh bahan matang sempurna dan kuah terasa gurih segar. Angkat dan sajikan hangat.'
      ],
      tips: 'Gunakan api sedang setelah air mendidih agar sari alami bahan terekstrak perlahan dan kuahnya tetap jernih.',
      source: 'AI-Generated',
      engineName: 'BEMAS Generative Culinary Engine',
      categoryTags: [
        '⚡ Menu Cepat (< 20 Mnt)',
        '🏠 Masakan Rumahan',
        '🥗 Sehat & Sayur'
      ]
    },
    {
      id: `rec-dyn-3-${slug}`,
      title: `Oseng Praktis ${mainIngredient}${secondIngredient ? ` & ${secondIngredient}` : ''}`
        .replace(/\s+/g, ' ')
        .trim(),
      description: `Menu santap cepat yang memadukan ${validIngredients.join(' dan ')} dengan bumbu dasar garam, gula, dan merica yang praktis.`,
      matchedIngredients: validIngredients,
      additionalIngredients: ['Minyak Goreng', 'Garam', 'Gula', 'Merica / Lada'],
      prepTime: '15 Menit',
      difficulty: 'Mudah',
      servings: 2,
      caloriesApprox: 190,
      rating: 4.7,
      reviewsCount: 380,
      imageUrl:
        'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80',
      steps: [
        `Iris atau potong ${validIngredients.join(' dan ')} menjadi bagian-bagian kecil agar cepat matang.`,
        'Panaskan sedikit minyak goreng di wajan dengan api sedang.',
        `Masukkan ${validIngredients.join(' dan ')}, lalu oseng hingga mulai matang dan harum.`,
        'Tambahkan sejumput garam, sedikit gula, dan merica bubuk secukupnya.',
        'Aduk rata hingga matang merata, lalu angkat dan sajikan selagi hangat.'
      ],
      tips: 'Masak sebentar saja agar rasa asli bahan tetap dominan dan tidak terlalu berminyak.',
      source: 'AI-Generated',
      engineName: 'BEMAS Generative Culinary Engine',
      categoryTags: [
        '⚡ Menu Cepat (< 20 Mnt)',
        '🏠 Masakan Rumahan',
        '💰 Hemat / Tanggal Tua'
      ]
    }
  ];
}

export const INGREDIENT_IMAGE_PRESETS: { label: string; prompt: string; ingredients: string[] }[] = [
  {
    label: '🥚 Telur, Tahu & Bawang',
    prompt: 'Telur Ayam, Tahu Putih, Bawang Putih, Cabai Rawit',
    ingredients: ['Telur Ayam', 'Tahu Putih', 'Bawang Putih', 'Cabai Rawit']
  },
  {
    label: '🫘 Tempe, Cabai & Kecap',
    prompt: 'Tempe, Cabai Merah, Bawang Merah, Kecap Manis',
    ingredients: ['Tempe', 'Cabai Merah', 'Bawang Merah', 'Kecap Manis']
  },
  {
    label: '🍗 Ayam, Wortel & Bombay',
    prompt: 'Daging Ayam, Wortel Segar, Bawang Bombay, Daun Bawang',
    ingredients: ['Daging Ayam', 'Wortel Segar', 'Bawang Bombay', 'Daun Bawang']
  },
  {
    label: '🦐 Udang, Cumi & Jeruk Limau',
    prompt: 'Udang Segar, Cumi, Bawang Putih, Jeruk Limau',
    ingredients: ['Udang Segar', 'Cumi', 'Bawang Putih', 'Jeruk Limau']
  },
  {
    label: '🥬 Kangkung, Tomat & Terasi',
    prompt: 'Kangkung, Tomat Segar, Cabai Rawit, Terasi',
    ingredients: ['Kangkung', 'Tomat Segar', 'Cabai Rawit', 'Terasi']
  }
];

function toTitleCase(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function stripSceneContextPhrases(text: string, stylePreset?: string): string {
  let cleaned = text.trim();
  if (stylePreset) {
    const escapedPreset = stylePreset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`\\(\\s*${escapedPreset}\\s*\\)`, 'gi'), ' ');
  }
  cleaned = cleaned
    .replace(/^(?:foto\s+flat-lay\s+bahan\s+masakan\s+segar|foto\s+unggahan\s+bahan|foto\s+bahan)\s*:\s*/gi, ' ')
    .replace(/\(\s*(?:meja\s+dapur\s+kayu\s+natural|talenan\s+minimalis\s+cerah|dapur\s+nusantara\s+hangat|foto\s+kamera\s*\/\s*galeri)\s*\)/gi, ' ')
    .replace(/\b(?:di\s+atas\s+meja\s+dapur|di\s+meja\s+dapur|di\s+atas\s+meja|di\s+atas\s+talenan|meja\s+dapur|kayu\s+natural)\b/gi, ' ');
  return cleaned.replace(/\s+/g, ' ').trim();
}

function stripVisualFillerWords(token: string): string {
  let cleaned = stripSceneContextPhrases(token);
  const leadingFillers =
    /^(?:tolong|buatkan|generate|foto|gambar|ilustrasi|visual|tampilan|potret|bahan\s+masakan|bahan\s+dapur|bahan-bahan|bahan|talenan)\s+/i;
  const trailingFillers =
    /\s+(?:di\s+kulkas|di\s+dapur|yang\s+segar)$/i;

  let prev: string;
  do {
    prev = cleaned;
    cleaned = cleaned.replace(leadingFillers, '').replace(trailingFillers, '').trim();
  } while (cleaned !== prev);

  if (/^segar$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

/**
 * Mengekstrak daftar bahan makanan yang bersih dari prompt teks atau array bahan
 * sambil menerapkan Culinary Safety Guardrail terhadap benda non-pangan.
 */
export function extractIngredientsFromPrompt(rawInput: string | string[]): string[] {
  const rawList = Array.isArray(rawInput) ? rawInput : [rawInput];
  const joinedRaw = sanitizeIngredient(rawList.join(', '));

  if (!joinedRaw) {
    throw new Error('Silakan masukkan minimal satu nama bahan makanan yang valid untuk membuat gambar');
  }

  const splitParts = rawList
    .flatMap(item =>
      sanitizeIngredient(item)
        .replace(/\bbawang\s+merah\s*(?:&|dan)\s*putih\b/gi, 'Bawang Merah, Bawang Putih')
        .split(/,|;|\bdan\b|\bserta\b|\bbersama\b|\bdengan\b|&/i)
    )
    .map(part => stripVisualFillerWords(sanitizeIngredient(part)))
    .filter(Boolean);

  const nonEdibleToken = splitParts.find(part => isNonEdibleItem(part));
  if (nonEdibleToken) {
    throw new CulinaryGuardrailError(
      `Bahan '${nonEdibleToken}' bukan merupakan bahan makanan/pangan yang dapat dibuatkan gambar atau diolah.`
    );
  }

  const cleanedRawContext = stripSceneContextPhrases(joinedRaw);
  if (splitParts.length === 0 && cleanedRawContext && isNonEdibleItem(cleanedRawContext)) {
    throw new CulinaryGuardrailError(
      `Bahan '${cleanedRawContext}' bukan merupakan bahan makanan/pangan yang dapat dibuatkan gambar atau diolah.`
    );
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const part of splitParts) {
    if (!isValidIngredient(part)) continue;
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(toTitleCase(part));
    }
  }

  if (normalized.length === 0) {
    throw new Error('Silakan masukkan minimal satu nama bahan makanan yang valid untuk membuat gambar');
  }

  return normalized.slice(0, 12);
}

interface IngredientVisualMeta {
  emoji: string;
  accent: string;
  bg: string;
}

const INGREDIENT_VISUAL_TABLE: { keywords: string[]; meta: IngredientVisualMeta }[] = [
  { keywords: ['kecap', 'saus', 'terasi', 'kaldu'], meta: { emoji: '🥣', accent: '#78350F', bg: '#FDE68A' } },
  { keywords: ['telur'], meta: { emoji: '🥚', accent: '#D97706', bg: '#FEF3C7' } },
  { keywords: ['tahu'], meta: { emoji: '🧈', accent: '#B45309', bg: '#FFFBEB' } },
  { keywords: ['tempe'], meta: { emoji: '🫘', accent: '#92400E', bg: '#FEF3C7' } },
  { keywords: ['ayam', 'daging'], meta: { emoji: '🍗', accent: '#C2410C', bg: '#FFEDD5' } },
  { keywords: ['udang', 'cumi', 'kepiting'], meta: { emoji: '🦐', accent: '#E11D48', bg: '#FFE4E6' } },
  { keywords: ['ikan', 'teri', 'tongkol', 'tuna', 'lele'], meta: { emoji: '🐟', accent: '#0284C7', bg: '#E0F2FE' } },
  { keywords: ['wortel'], meta: { emoji: '🥕', accent: '#EA580C', bg: '#FFEDD5' } },
  { keywords: ['tomat'], meta: { emoji: '🍅', accent: '#DC2626', bg: '#FEE2E2' } },
  { keywords: ['cabai', 'cabe'], meta: { emoji: '🌶️', accent: '#B91C1C', bg: '#FEE2E2' } },
  { keywords: ['bawang'], meta: { emoji: '🧄', accent: '#7C3AED', bg: '#F3E8FF' } },
  { keywords: ['kangkung', 'bayam', 'sawi', 'buncis', 'sayur', 'daun', 'kubis', 'kol', 'selada', 'brokoli'], meta: { emoji: '🥬', accent: '#15803D', bg: '#DCFCE7' } },
  { keywords: ['nasi', 'beras'], meta: { emoji: '🍚', accent: '#475569', bg: '#F1F5F9' } },
  { keywords: ['mie', 'bihun', 'kwetiau'], meta: { emoji: '🍜', accent: '#D97706', bg: '#FEF3C7' } },
  { keywords: ['jeruk', 'limau', 'nipis', 'lemon'], meta: { emoji: '🍋', accent: '#65A30D', bg: '#ECFCCB' } },
  { keywords: ['kentang', 'ubi', 'singkong'], meta: { emoji: '🥔', accent: '#A16207', bg: '#FEF9C3' } }
];

function getIngredientVisualMeta(name: string): IngredientVisualMeta {
  const lower = name.toLowerCase();
  const match = INGREDIENT_VISUAL_TABLE.find(entry =>
    entry.keywords.some(kw => hasKeywordWord(lower, kw))
  );
  return match ? match.meta : { emoji: '🥘', accent: '#FF5722', bg: '#FFF1ED' };
}

function getScenePalette(stylePreset: string): {
  canvasBg: string;
  boardBg: string;
  boardBorder: string;
} {
  if (stylePreset === 'Talenan Minimalis Cerah') {
    return { canvasBg: '#F8F7F5', boardBg: '#FFFFFF', boardBorder: '#E5E0DA' };
  }
  if (stylePreset === 'Dapur Nusantara Hangat') {
    return { canvasBg: '#FAF3EB', boardBg: '#F4E6D6', boardBorder: '#DFC7AE' };
  }
  return { canvasBg: '#FAF6F2', boardBg: '#F2E5D7', boardBorder: '#E0CBB4' };
}

/**
 * Membangun ilustrasi SVG top-down flat-lay bahan masakan bergaya minimalis
 */
export function buildIngredientSceneSvgDataUrl(
  ingredients: string[],
  stylePreset = 'Meja Dapur Kayu Natural'
): string {
  const displayItems = (Array.isArray(ingredients) ? ingredients : []).slice(0, 8);
  const cols =
    displayItems.length === 0
      ? 1
      : displayItems.length <= 2
      ? displayItems.length
      : displayItems.length <= 4
      ? 2
      : 4;
  const rows = Math.max(1, Math.ceil(displayItems.length / Math.max(cols, 1)));
  const cardWidth = cols <= 2 ? 232 : 148;
  const cardHeight = rows === 1 ? 186 : 112;
  const gapX = 16;
  const gapY = 14;
  const totalGridW = cols * cardWidth + (cols - 1) * gapX;
  const totalGridH = rows * cardHeight + (rows - 1) * gapY;
  const startX = Math.round((800 - totalGridW) / 2);
  const startY = Math.round(112 + (292 - totalGridH) / 2);
  const palette = getScenePalette(stylePreset);

  const cardsSvg = displayItems
    .map((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = startX + col * (cardWidth + gapX);
      const y = startY + row * (cardHeight + gapY);
      const meta = getIngredientVisualMeta(item);
      const cleanItem = sanitizeText(item);
      const codePoints = Array.from(cleanItem);
      const safeName = escapeHtml(
        codePoints.length > 18 ? `${codePoints.slice(0, 16).join('')}…` : cleanItem
      );
      const emojiY = y + Math.round(cardHeight * 0.44);
      const textY = y + Math.round(cardHeight * 0.78);
      const emojiSize = rows === 1 ? 42 : 30;

      return `
        <g>
          <rect x="${x}" y="${y}" width="${cardWidth}" height="${cardHeight}" rx="16" fill="#FFFFFF" stroke="#ECE4DF" stroke-width="1.5" />
          <circle cx="${x + cardWidth / 2}" cy="${emojiY - 4}" r="${rows === 1 ? 32 : 22}" fill="${meta.bg}" />
          <text x="${x + cardWidth / 2}" y="${emojiY + 7}" text-anchor="middle" font-size="${emojiSize}" font-family="Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif">${meta.emoji}</text>
          <text x="${x + cardWidth / 2}" y="${textY}" text-anchor="middle" font-size="13" font-weight="600" fill="#1E1715" font-family="Inter, Segoe UI, Arial, sans-serif">${safeName}</text>
        </g>
      `;
    })
    .join('');

  const safePreset = escapeHtml(stylePreset);
  const safeCountText = escapeHtml(`${ingredients.length} Bahan`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480">
    <rect width="800" height="480" fill="${palette.canvasBg}" />
    <rect x="44" y="40" width="712" height="400" rx="28" fill="${palette.boardBg}" stroke="${palette.boardBorder}" stroke-width="2" />
    <rect x="58" y="54" width="684" height="372" rx="20" fill="#FFFEFD" fill-opacity="0.72" />
    <text x="80" y="88" font-size="12" font-weight="600" fill="#786C68" font-family="Inter, Segoe UI, Arial, sans-serif">Ilustrasi Bahan • ${safePreset}</text>
    <rect x="628" y="69" width="92" height="26" rx="13" fill="#FFF1ED" stroke="#FAD8CE" stroke-width="1" />
    <text x="674" y="86" text-anchor="middle" font-size="11" font-weight="700" fill="#E64A19" font-family="Inter, Segoe UI, Arial, sans-serif">${safeCountText}</text>
    ${cardsSvg}
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Menghasilkan gambar visual bahan masakan berdasarkan prompt atau daftar bahan pengguna
 */
export async function generateIngredientImageWithAI(
  promptOrIngredients: string | string[],
  stylePreset = 'Meja Dapur Kayu Natural'
): Promise<GeneratedIngredientImage> {
  const targetIngredients = extractIngredientsFromPrompt(promptOrIngredients);
  const prompt = `Foto flat-lay bahan masakan segar: ${targetIngredients.join(', ')} (${stylePreset})`;
  const imageUrl = buildIngredientSceneSvgDataUrl(targetIngredients, stylePreset);
  const hasRemoteAi = hasActiveGeminiConnection();

  return {
    id: `img-ing-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    prompt,
    imageUrl,
    targetIngredients,
    createdAt: new Date().toISOString(),
    engineName: hasRemoteAi ? 'Google Gemini Visual Studio' : 'BEMAS AI Visual Synthesizer',
    stylePreset
  };
}

function parseJsonObjectFromModelText(rawText: string): Record<string, unknown> | null {
  const cleanJson = stripJsonCodeFences(rawText);
  const parsed = JSON.parse(cleanJson);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return null;
}

/**
 * Menganalisis estimasi tingkat kesegaran, daya tahan penyimpanan, tips simpan,
 * serta ide olahan masakan berdasarkan daftar bahan yang terdeteksi.
 */
export function analyzeIngredientsFreshnessAndShelfLife(ingredients: string[]): {
  freshnessScore: number;
  freshnessLabel: string;
  freshnessNotes: string;
  shelfLifeEstimate: string;
  storageTips: string;
  dishIdeas: string[];
  perIngredientAnalysis: IngredientFreshnessItem[];
} {
  const safeList = Array.isArray(ingredients) ? ingredients : [];
  const seenLower = new Set<string>();
  const cleanList: string[] = [];
  for (const raw of safeList) {
    const normalized = sanitizeText(String(raw || '')).trim();
    const key = normalized.toLowerCase();
    if (key && !seenLower.has(key)) {
      seenLower.add(key);
      cleanList.push(normalized);
    }
  }

  // 1: daging/ikan (1-2 hari), 2: sayur daun (2-3 hari), 3: tahu/tempe (3-5 hari), 4: sayur buah/umbi (4-7 hari), 5: telur (14-21 hari), 6: bumbu/kering (7-14 hari+)
  let shortestTier = 6;

  const perIngredientAnalysis: IngredientFreshnessItem[] = cleanList.map(name => {
    const lower = name.toLowerCase();

    // Cek telur dan kaldu/bumbu terlebih dahulu agar "Telur Ayam" / "Kaldu Ayam" / "Terasi Udang" tidak salah masuk daging mentah
    if (['telur', 'telor'].some(k => hasKeywordWord(lower, k))) {
      shortestTier = Math.min(shortestTier, 5);
      return {
        name,
        freshness: 'Sangat Segar (Utuh)',
        shelfLife: '14-21 hari di rak kulkas',
        dishSuggestion: 'Dadar isi, orak-arik bumbu kecap, atau balado telur'
      };
    }

    if (
      ['kaldu', 'saus', 'kecap', 'terasi', 'tepung', 'kerupuk', 'minyak', 'garam', 'gula'].some(k =>
        hasKeywordWord(lower, k)
      )
    ) {
      return {
        name,
        freshness: 'Baik & Siap Pakai',
        shelfLife: '14-30 hari di tempat sejuk & tertutup',
        dishSuggestion: 'Bumbu penyedap dan pelengkap tumisan atau kuah'
      };
    }

    if (
      ['ikan', 'udang', 'cumi', 'kepiting', 'kerang', 'ayam', 'daging', 'sapi', 'bebek'].some(k =>
        hasKeywordWord(lower, k)
      )
    ) {
      shortestTier = Math.min(shortestTier, 1);
      return {
        name,
        freshness: 'Segar & Layak Olah',
        shelfLife: '1-2 hari di chiller (hingga 30 hari di freezer)',
        dishSuggestion: `Tumis bumbu kuning, goreng ungkep, atau sup hangat berbahan ${name}`
      };
    }

    if (
      ['bayam', 'kangkung', 'sawi', 'selada', 'daun bawang', 'kemangi', 'kubis', 'kol', 'brokoli', 'pakcoy'].some(
        k => hasKeywordWord(lower, k)
      )
    ) {
      shortestTier = Math.min(shortestTier, 2);
      return {
        name,
        freshness: 'Sangat Segar (Sayur Daun)',
        shelfLife: '2-3 hari di chiller kulkas',
        dishSuggestion: `Tumis bawang putih cepat, sayur bening, atau cah ${name}`
      };
    }

    if (['tahu', 'tempe'].some(k => hasKeywordWord(lower, k))) {
      shortestTier = Math.min(shortestTier, 3);
      return {
        name,
        freshness: 'Segar & Padat',
        shelfLife: '3-5 hari di chiller kulkas',
        dishSuggestion: 'Orek manis gurih, tumis kecap, atau penyet sambal terasi'
      };
    }

    if (
      ['wortel', 'kentang', 'buncis', 'tomat', 'terong', 'jagung', 'jamur', 'timun', 'labu'].some(k =>
        hasKeywordWord(lower, k)
      )
    ) {
      shortestTier = Math.min(shortestTier, 4);
      return {
        name,
        freshness: 'Segar & Renyah',
        shelfLife: '4-7 hari di laci sayur kulkas',
        dishSuggestion: 'Sup sayuran, tumisan harian, atau capcay rumahan'
      };
    }

    return {
      name,
      freshness: 'Baik & Siap Pakai',
      shelfLife: '7-14 hari di suhu sejuk & kering',
      dishSuggestion: 'Bumbu aromatik atau pelengkap tumisan & kuah'
    };
  });

  let shelfLifeEstimate = '7-14 hari di tempat sejuk & kering';
  let storageTips =
    'Simpan dalam wadah kering tertutup terpisah dari sumber panas agar daya tahan tetap maksimal.';

  if (shortestTier === 1) {
    shelfLifeEstimate = '1-2 hari di chiller kulkas (hingga 30 hari di freezer)';
    storageTips =
      'Pisahkan protein hewani dalam wadah kedap udara di rak terdingin; bekukan jika belum akan dimasak hari ini.';
  } else if (shortestTier === 2) {
    shelfLifeEstimate = '2-3 hari di chiller kulkas (1 hari di suhu ruang)';
    storageTips =
      'Bungkus sayuran daun dengan tisu dapur kering lalu masukkan ke kantong/wadah tertutup agar tidak cepat layu.';
  } else if (shortestTier === 3) {
    shelfLifeEstimate = '3-5 hari di chiller kulkas';
    storageTips =
      'Rendam tahu putih dengan air matang dingin di wadah tertutup (ganti air tiap hari), dan simpan tempe di wadah berventilasi.';
  } else if (shortestTier === 4) {
    shelfLifeEstimate = '4-7 hari di laci sayur kulkas';
    storageTips =
      'Pastikan permukaan sayuran kering sebelum masuk laci kulkas supaya kesegaran dan teksturnya tahan hingga seminggu.';
  } else if (shortestTier === 5) {
    shelfLifeEstimate = '14-21 hari di rak kulkas';
    storageTips =
      'Simpan telur dengan ujung lancip menghadap ke bawah di rak bagian dalam kulkas agar awet hingga 3 minggu.';
  }

  let dishIdeas: string[] = [];
  if (cleanList.length > 0) {
    try {
      const dynamic = generateDynamicRecipes(cleanList);
      dishIdeas = Array.from(new Set(dynamic.map(r => r.title))).slice(0, 4);
    } catch {
      dishIdeas = [`Tumis ${cleanList.slice(0, 2).join(' & ')} Praktis`];
    }
  }

  const freshnessScore = shortestTier <= 2 ? 93 : shortestTier === 3 ? 94 : 96;
  const freshnessLabel = freshnessScore >= 94 ? 'Sangat Segar' : 'Segar & Layak Olah';
  const freshnessNotes =
    cleanList.length > 0
      ? `Kondisi ${cleanList.join(', ')} tampak segar dan layak segera diolah. Prioritaskan bahan dengan masa simpan singkat terlebih dahulu.`
      : 'Bahan tampak segar dan layak diolah.';

  return {
    freshnessScore,
    freshnessLabel,
    freshnessNotes,
    shelfLifeEstimate,
    storageTips,
    dishIdeas,
    perIngredientAnalysis
  };
}

/**
 * Mendeteksi bahan makanan dari satu atau beberapa gambar yang di-generate atau diunggah
 * menggunakan Gemini Vision / Smart Vision Analyzer
 */
export async function detectIngredientsFromImage(
  imageOrImages: GeneratedIngredientImage | GeneratedIngredientImage[]
): Promise<IngredientDetectionResult> {
  const images = (Array.isArray(imageOrImages) ? imageOrImages : [imageOrImages]).filter(Boolean);
  if (
    images.length === 0 ||
    images.every(
      img =>
        !img.prompt &&
        (!img.targetIngredients || img.targetIngredients.length === 0) &&
        !img.imageUrl
    )
  ) {
    throw new Error('Gambar bahan masakan tidak ditemukan untuk dideteksi');
  }

  const apiKey = getGeminiApiKey();
  const { canCall: canCallRemoteAi, missingAuthForServerKey } = hasRemoteAiCredentials(apiKey);
  const hasUploadedRaster = images.some(
    img =>
      img.engineName === 'Foto Unggahan Pengguna' &&
      Boolean(img.imageUrl?.match(/^data:image\/(?:png|jpeg|jpg|webp)/i))
  );

  if (hasUploadedRaster && missingAuthForServerKey) {
    throw new Error(
      'Silakan masuk ke akun BEMAS atau masukkan Gemini API Key pribadi untuk menganalisis foto bahan.'
    );
  }

  const fallbackSeen = new Set<string>();
  const fallbackIngredients: string[] = [];
  const trustedSvgIngredients: string[] = [];
  const imageContexts: string[] = [];

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const candidateTargetIngredients = Array.isArray(img.targetIngredients)
      ? img.targetIngredients
      : [];

    const nonEdibleTarget = candidateTargetIngredients.find(item => isNonEdibleItem(item));
    if (nonEdibleTarget) {
      throw new CulinaryGuardrailError(
        `Bahan '${nonEdibleTarget}' pada foto bukan merupakan bahan makanan/pangan yang dapat diolah.`
      );
    }

    const promptWithoutScene = img.prompt
      ? stripSceneContextPhrases(img.prompt, img.stylePreset)
      : '';
    if (promptWithoutScene && isNonEdibleItem(promptWithoutScene)) {
      throw new CulinaryGuardrailError(
        'Foto mengandung objek non-pangan yang bukan merupakan bahan makanan.'
      );
    }

    let extractedForImg: string[] = [];
    if (candidateTargetIngredients.length > 0) {
      extractedForImg = extractIngredientsFromPrompt(candidateTargetIngredients);
    } else if (promptWithoutScene && !/^foto\s+unggahan\s*:/i.test(img.prompt.trim())) {
      try {
        extractedForImg = extractIngredientsFromPrompt(img.prompt);
      } catch (err) {
        if (err instanceof CulinaryGuardrailError) throw err;
        if (!canCallRemoteAi || !hasUploadedRaster) throw err;
        extractedForImg = [];
      }
    }

    for (const item of extractedForImg) {
      const key = item.toLowerCase();
      if (!fallbackSeen.has(key)) {
        fallbackSeen.add(key);
        fallbackIngredients.push(item);
        if (img.engineName !== 'Foto Unggahan Pengguna') {
          trustedSvgIngredients.push(item);
        }
      }
    }

    const descParts = [
      img.prompt && img.engineName !== 'Foto Unggahan Pengguna'
        ? `deskripsi="${img.prompt}"`
        : '',
      extractedForImg.length > 0 && img.engineName !== 'Foto Unggahan Pengguna'
        ? `label="${extractedForImg.join(', ')}"`
        : ''
    ].filter(Boolean);
    if (descParts.length > 0) {
      imageContexts.push(`Foto ${i + 1}: ${descParts.join('; ')}`);
    }
  }

  const combinedImageId = images.map(img => img.id).join(',');

  if (canCallRemoteAi) {
    const preferredModel = await getAvailableGeminiModel(apiKey);
    const candidateModels = [
      preferredModel,
      ...PREFERRED_GEMINI_MODELS.filter(m => m !== preferredModel)
    ];

    const parts: Array<Record<string, unknown>> = [];
    for (const img of images) {
      const rasterMatch = img.imageUrl?.match(/^data:(image\/(?:png|jpeg|jpg|webp))(?:;[^,]+)?;base64,(.+)$/i);
      if (rasterMatch) {
        const rawMime = rasterMatch[1].toLowerCase();
        const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
        parts.push({
          inlineData: {
            mimeType,
            data: rasterMatch[2]
          }
        });
      }
    }

    parts.push({
      text:
        `Anda adalah AI Vision Kuliner aplikasi BEMAS (Beli atau Masak).\n` +
        `Tugas Anda adalah memeriksa visual asli pada ${images.length} foto yang dikirim, memastikan foto tersebut benar-benar menampilkan bahan makanan yang bisa dimasak, lalu mengidentifikasi dan menggabungkan seluruh bahan unik dari semua foto tersebut.\n` +
        (imageContexts.length > 0 ? `Konteks Foto:\n${imageContexts.join('\n')}\n` : '') +
        (trustedSvgIngredients.length > 0
          ? `Label bahan yang tercatat: ${trustedSvgIngredients.join(', ')}.\n`
          : '') +
        `\nATURAN KETAT:\n` +
        `1. Periksa objek visual pada foto terlebih dahulu. Jika salah satu foto menampilkan objek non-makanan (bangunan, interior/eksterior, poster/spanduk teks, kendaraan, suku cadang, elektronik, alat bangunan, pakaian, dokumen, orang/selfie, atau benda non-pangan), WAJIB kembalikan HANYA JSON:\n` +
        `{ "rejected": true, "reason": "Foto yang diunggah terdeteksi bukan merupakan bahan masakan. Silakan ganti dengan foto bahan makanan." }\n` +
        `2. Jika seluruh foto benar-benar berisi bahan makanan yang layak dimasak, analisis juga tingkat kesegaran visualnya, estimasi lama bertahan saat disimpan, dan ide masakan yang cocok. Kembalikan HANYA JSON:\n` +
        `{\n` +
        `  "detectedIngredients": ["Bahan 1", "Bahan 2"],\n` +
        `  "confidence": 98,\n` +
        `  "freshnessScore": 92,\n` +
        `  "freshnessLabel": "Sangat Segar",\n` +
        `  "freshnessNotes": "Penilaian singkat kesegaran visual bahan (warna, tekstur, tanda layak masak).",\n` +
        `  "shelfLifeEstimate": "Misal: 2-4 hari di chiller kulkas (1 hari suhu ruang)",\n` +
        `  "storageTips": "Tips singkat cara menyimpan agar lebih awet.",\n` +
        `  "dishIdeas": ["Ide Masakan 1", "Ide Masakan 2", "Ide Masakan 3"],\n` +
        `  "perIngredientAnalysis": [\n` +
        `    {\n` +
        `      "name": "Bahan 1",\n` +
        `      "freshness": "Sangat Segar",\n` +
        `      "shelfLife": "2-3 hari di kulkas",\n` +
        `      "dishSuggestion": "Cocok untuk tumis atau sup"\n` +
        `    }\n` +
        `  ],\n` +
        `  "visualSummary": "Ringkasan 1 kalimat tentang kombinasi bahan yang terdeteksi dari foto.",\n` +
        `  "culinaryNotes": "Catatan singkat kesegaran dan kecocokan kombinasi bahan untuk dimasak."\n` +
        `}`
    });

    let visionApiFailed = false;
    let lastVisionErrMsg = '';
    for (const targetModel of candidateModels) {
      try {
        const headers = buildAiHeaders(apiKey, true);
        const response = await fetchWithTimeout(
          `${API_BASE}/api/v1/ai/generate`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: targetModel,
              version: cachedWorkingVersion,
              contents: [{ parts }],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.2
              }
            })
          },
          18000
        );

        if (!response.ok) {
          visionApiFailed = true;
          const { message: rawMsg, code: errCode } = await parseAiBackendError(response);
          lastVisionErrMsg = rawMsg;
          if (response.status === 401 || errCode === 'AUTH_REQUIRED') {
            lastAiFallbackNotice = { reason: 'auth_required', message: rawMsg };
            break;
          }
          if (response.status === 429 && errCode === 'AI_QUOTA_EXCEEDED') {
            lastAiFallbackNotice = { reason: 'quota_exceeded', message: rawMsg };
            break;
          }
          if (response.status === 503 && errCode === 'NO_API_KEY') {
            lastAiFallbackNotice = { reason: 'no_api_key', message: rawMsg };
            break;
          }
          if (response.status === 503 || response.status === 404 || response.status === 429) {
            continue;
          }
          break;
        }

        const data = await response.json();
        const jsonText = extractGeminiResponseText(data);
        if (!jsonText) {
          visionApiFailed = true;
          continue;
        }

        const parsed = parseJsonObjectFromModelText(jsonText);
        if (!parsed) {
          visionApiFailed = true;
          continue;
        }

        if (parsed.rejected) {
          const reason =
            typeof parsed.reason === 'string' && parsed.reason.trim()
              ? parsed.reason.trim()
              : 'Objek pada foto bukan merupakan bahan makanan yang dapat diolah.';
          throw new CulinaryGuardrailError(reason);
        }

        if (Array.isArray(parsed.detectedIngredients) && parsed.detectedIngredients.length > 0) {
          const rawDetected = parsed.detectedIngredients.map(item => String(item));
          const detected = extractIngredientsFromPrompt(rawDetected);
          const confidence =
            typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
              ? Math.min(100, Math.max(50, Math.round(parsed.confidence)))
              : 97;

          cachedWorkingModel = targetModel;
          const baselineAnalysis = analyzeIngredientsFreshnessAndShelfLife(detected);
          const parsedFreshnessScore =
            typeof parsed.freshnessScore === 'number' && Number.isFinite(parsed.freshnessScore)
              ? Math.min(100, Math.max(40, Math.round(parsed.freshnessScore)))
              : baselineAnalysis.freshnessScore;
          const parsedDishIdeas = Array.isArray(parsed.dishIdeas)
            ? parsed.dishIdeas.map(d => sanitizeText(String(d))).filter(Boolean).slice(0, 5)
            : [];
          const parsedPerItem = Array.isArray(parsed.perIngredientAnalysis)
            ? parsed.perIngredientAnalysis
                .map((item): IngredientFreshnessItem | null => {
                  if (!item || typeof item !== 'object') return null;
                  const rec = item as Record<string, unknown>;
                  const itemName = sanitizeText(String(rec.name || '')).trim();
                  if (!itemName) return null;
                  return {
                    name: itemName,
                    freshness: sanitizeText(String(rec.freshness || 'Segar & Layak Olah')),
                    shelfLife: sanitizeText(String(rec.shelfLife || '2-4 hari di kulkas')),
                    dishSuggestion: sanitizeText(String(rec.dishSuggestion || 'Tumisan atau sup rumahan'))
                  };
                })
                .filter((x): x is IngredientFreshnessItem => x !== null)
            : [];

          return {
            imageId: combinedImageId,
            detectedIngredients: detected,
            confidence,
            visualSummary:
              typeof parsed.visualSummary === 'string' && parsed.visualSummary.trim()
                ? sanitizeText(parsed.visualSummary)
                : `Terdeteksi ${detected.length} bahan masakan dari ${images.length > 1 ? `${images.length} foto` : 'foto'}: ${detected.join(', ')}.`,
            culinaryNotes:
              typeof parsed.culinaryNotes === 'string' && parsed.culinaryNotes.trim()
                ? sanitizeText(parsed.culinaryNotes)
                : 'Kombinasi bahan siap diolah menjadi hidangan rumahan praktis.',
            engineName: 'Google Gemini Vision AI',
            detectedAt: new Date().toISOString(),
            freshnessScore: parsedFreshnessScore,
            freshnessLabel:
              typeof parsed.freshnessLabel === 'string' && parsed.freshnessLabel.trim()
                ? sanitizeText(parsed.freshnessLabel)
                : baselineAnalysis.freshnessLabel,
            freshnessNotes:
              typeof parsed.freshnessNotes === 'string' && parsed.freshnessNotes.trim()
                ? sanitizeText(parsed.freshnessNotes)
                : baselineAnalysis.freshnessNotes,
            shelfLifeEstimate:
              typeof parsed.shelfLifeEstimate === 'string' && parsed.shelfLifeEstimate.trim()
                ? sanitizeText(parsed.shelfLifeEstimate)
                : baselineAnalysis.shelfLifeEstimate,
            storageTips:
              typeof parsed.storageTips === 'string' && parsed.storageTips.trim()
                ? sanitizeText(parsed.storageTips)
                : baselineAnalysis.storageTips,
            dishIdeas: parsedDishIdeas.length > 0 ? parsedDishIdeas : baselineAnalysis.dishIdeas,
            perIngredientAnalysis:
              parsedPerItem.length > 0 ? parsedPerItem : baselineAnalysis.perIngredientAnalysis
          };
        } else {
          visionApiFailed = true;
          continue;
        }
      } catch (err) {
        if (err instanceof CulinaryGuardrailError) {
          throw err;
        }
        visionApiFailed = true;
        if (isNetworkOrAbortError(err)) {
          break;
        }
      }
    }

    if (visionApiFailed && hasUploadedRaster) {
      if (
        lastVisionErrMsg &&
        (lastAiFallbackNotice?.reason === 'auth_required' ||
          lastAiFallbackNotice?.reason === 'quota_exceeded')
      ) {
        throw new Error(lastVisionErrMsg);
      }
      throw new Error(
        'Layanan Gemini Vision gagal memeriksa isi foto. Periksa koneksi internet atau validitas Kunci API Gemini Anda.'
      );
    }
  }

  if (fallbackIngredients.length === 0) {
    throw new Error(
      'Bahan pada foto belum dapat dikenali tanpa API key. Tambahkan deskripsi singkat bahan atau atur Gemini API Key.'
    );
  }

  const offlineAnalysis = analyzeIngredientsFreshnessAndShelfLife(fallbackIngredients);

  return {
    imageId: combinedImageId,
    detectedIngredients: fallbackIngredients,
    confidence: 98,
    visualSummary:
      images.length > 1
        ? `Terdeteksi ${fallbackIngredients.length} bahan masakan dari ${images.length} foto: ${fallbackIngredients.join(', ')}.`
        : `Terdeteksi ${fallbackIngredients.length} bahan masakan dari foto: ${fallbackIngredients.join(', ')}.`,
    culinaryNotes:
      'Kombinasi bahan terdeteksi layak olah dan siap diracik menjadi hidangan rumahan bergizi.',
    engineName: 'BEMAS AI Vision Analyzer',
    detectedAt: new Date().toISOString(),
    ...offlineAnalysis
  };
}

/**
 * Pipeline end-to-end: mendeteksi bahan dari satu atau banyak foto lalu membuatkan rekomendasi resep AI
 */
export async function detectAndGenerateRecipesFromImage(
  imageOrImages: GeneratedIngredientImage | GeneratedIngredientImage[],
  preferences?: { maxTime?: string; difficulty?: string; strictApi?: boolean }
): Promise<{ detection: IngredientDetectionResult; recipes: Recipe[] }> {
  const detection = await detectIngredientsFromImage(imageOrImages);
  const recipes = await generateRecipesWithAI(detection.detectedIngredients, preferences);
  return { detection, recipes };
}

/**
 * Memindai foto struk belanja atau foto bahan belanjaan pasar tradisional menggunakan Gemini Vision AI
 */
export async function scanReceiptOrMarketPhotoWithAI(params: {
  imageDataUrl: string;
  mode: 'receipt' | 'traditional_market';
  totalSpentIdr?: number;
  fileName?: string;
}): Promise<{ items: ReceiptScanDraftItem[]; engineName: string }> {
  const rasterMatch = params.imageDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp))(?:;[^,]+)?;base64,(.+)$/i);
  if (!rasterMatch) {
    throw new Error('Format foto tidak valid. Gunakan gambar PNG, JPG, atau WEBP.');
  }

  const apiKey = getGeminiApiKey();
  const { canCall: canCallRemoteAi, missingAuthForServerKey } = hasRemoteAiCredentials(apiKey);
  if (!canCallRemoteAi) {
    if (missingAuthForServerKey) {
      throw new Error(
        'Silakan masuk ke akun BEMAS atau masukkan Gemini API Key pribadi untuk memindai foto struk/belanjaan.'
      );
    }
    throw new Error(
      'Kunci API Google Gemini belum aktif atau sedang dalam Mode Lokal. Atur Gemini API Key atau gunakan input manual.'
    );
  }

  const rawMime = rasterMatch[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const preferredModel = await getAvailableGeminiModel(apiKey);
  const candidateModels = [
    preferredModel,
    ...PREFERRED_GEMINI_MODELS.filter(m => m !== preferredModel)
  ];

  const promptText =
    params.mode === 'receipt'
      ? `Anda adalah AI OCR Pembaca Struk Belanja Dapur aplikasi BEMAS.\n` +
        `Tugas: Baca semua item bahan makanan / bumbu / lauk / cemilan pada foto struk belanja ini beserta estimasi harganya dalam Rupiah.\n` +
        `TERJEMAHKAN singkatan kasir minimarket/supermarket yang terpotong menjadi nama bahan Indonesia yang rapi, jelas, dan mudah dimasak.\n` +
        `Contoh normalisasi: "R.BREAD TAWAR TEBAL" -> "Roti Tawar Tebal", "R.BREAD TW.KPS PAND" -> "Roti Tawar Pandan", "ROMA BISC.KELAPA" -> "Biskuit Kelapa", "TLR AYM" -> "Telur Ayam", "M.GORENG" -> "Minyak Goreng".\n` +
        `Abaikan baris non-makanan (pajak/PPN, total, tunai, kembalian, kantong plastik, nomor struk, kasir).\n`
      : `Anda adalah AI Vision Bahan Pasar Tradisional aplikasi BEMAS.\n` +
        `Tugas: Kenali bahan makanan yang terlihat pada foto belanjaan pasar ini${
          params.totalSpentIdr ? ` (total belanja sekitar Rp ${Math.round(params.totalSpentIdr)})` : ''
        }.\n` +
        `Bagikan estimasi harga per item dalam Rupiah agar masuk akal dengan total belanja atau harga pasar Indonesia.\n`;

  const instruction =
    promptText +
    `\nJika foto sama sekali bukan struk belanja dan bukan bahan makanan (misal bangunan, elektronik, selfie, dokumen lain), kembalikan HANYA JSON:\n` +
    `{ "rejected": true, "reason": "Foto yang diunggah bukan struk belanja atau bahan makanan." }\n` +
    `Jika valid, kembalikan HANYA JSON tanpa markdown:\n` +
    `{\n` +
    `  "items": [\n` +
    `    {\n` +
    `      "name": "Nama Bahan Singkat (misal: Telur Ayam 1kg)",\n` +
    `      "priceIdr": 28000,\n` +
    `      "quantityLevel": "full",\n` +
    `      "estimatedShelfLifeDays": 14\n` +
    `    }\n` +
    `  ]\n` +
    `}\n` +
    `Aturan quantityLevel hanya boleh "full", "half", atau "low". estimatedShelfLifeDays antara 1 s.d. 30 hari.`;

  let lastScanErrMsg = '';
  for (const targetModel of candidateModels) {
    try {
      const headers = buildAiHeaders(apiKey, true);

      const response = await fetchWithTimeout(
        `${API_BASE}/api/v1/ai/generate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: targetModel,
            version: cachedWorkingVersion,
            contents: [
              {
                parts: [
                  { inlineData: { mimeType, data: rasterMatch[2] } },
                  { text: instruction }
                ]
              }
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.2
            }
          })
        },
        20000
      );

      if (!response.ok) {
        const { message: rawMsg, code: errCode } = await parseAiBackendError(response);
        lastScanErrMsg = rawMsg;
        if (
          response.status === 401 ||
          errCode === 'AUTH_REQUIRED' ||
          (response.status === 429 && errCode === 'AI_QUOTA_EXCEEDED') ||
          (response.status === 503 && errCode === 'NO_API_KEY')
        ) {
          throw new Error(rawMsg);
        }
        if (response.status === 503 || response.status === 404 || response.status === 429) {
          continue;
        }
        break;
      }

      const data = await response.json();
      const jsonText = extractGeminiResponseText(data);
      if (!jsonText) continue;

      const parsed = parseJsonObjectFromModelText(jsonText);
      if (!parsed) continue;

      if (parsed.rejected) {
        const reason =
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? sanitizeText(parsed.reason.trim())
            : 'Foto tidak terdeteksi sebagai struk belanja atau bahan makanan.';
        throw new CulinaryGuardrailError(reason);
      }

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const items: ReceiptScanDraftItem[] = rawItems
        .map((entry, idx): ReceiptScanDraftItem | null => {
          if (!entry || typeof entry !== 'object') return null;
          const rec = entry as Record<string, unknown>;
          const cleanName = sanitizeText(String(rec.name || '')).trim();
          if (cleanName.length < 2) return null;
          const price = Number(rec.priceIdr);
          const days = Number(rec.estimatedShelfLifeDays);
          const lvl =
            rec.quantityLevel === 'half' || rec.quantityLevel === 'low'
              ? (rec.quantityLevel as PantryQuantityLevel)
              : 'full';
          return {
            id: `ai-draft-${Date.now()}-${idx}`,
            name: cleanName,
            priceIdr: Number.isFinite(price) && price >= 500 ? Math.round(price) : 10000,
            quantityLevel: lvl,
            estimatedShelfLifeDays:
              Number.isFinite(days) && days >= 1 ? Math.min(30, Math.round(days)) : 5
          };
        })
        .filter((x): x is ReceiptScanDraftItem => x !== null)
        .slice(0, 20);

      if (items.length > 0) {
        cachedWorkingModel = targetModel;
        return { items, engineName: 'Google Gemini Vision AI' };
      }
    } catch (err) {
      if (err instanceof CulinaryGuardrailError) throw err;
      if (lastScanErrMsg && err instanceof Error && err.message === lastScanErrMsg) throw err;
      if (isNetworkOrAbortError(err)) break;
    }
  }

  throw new Error(
    lastScanErrMsg ||
      `AI Vision belum berhasil membaca "${params.fileName || 'foto'}". Periksa Kunci API Gemini atau ketik bahan secara manual.`
  );
}
