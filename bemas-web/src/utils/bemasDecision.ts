import { CulinaryPlace, DetailedIngredient, Recipe } from '../types';
import { calculateDistance, getStartingMealPrice, isValidCoordinate } from '../services/storage';

export interface MissingIngredientItem {
  name: string;
  amount: string;
  estimatedPriceIdr: number;
}

export interface BuyVsCookEvaluation {
  verdict: 'MASAK' | 'BELI';
  headline: string;
  reasons: string[];
  estimatedCookCostIdr: number;
  estimatedBuyCostIdr: number;
  savingsIdr: number;
  prepMinutes: number;
  isUrgentFoodWaste: boolean;
  missingItems: MissingIngredientItem[];
  shoppingListText: string;
  bestPlace: {
    place: CulinaryPlace;
    distanceKm: number;
    unitPriceIdr: number;
    totalPriceIdr: number;
  } | null;
}

// Kamus estimasi harga bahan dapur lokal (dalam Rupiah untuk takaran standar 2 porsi)
// Urutan menempatkan bumbu/telur sebelum daging/ikan agar "Telur Ayam", "Kaldu Ayam", "Saus Ikan", dll. tidak salah harga.
const INGREDIENT_PRICE_TABLE: Array<{ keywords: string[]; basePrice: number }> = [
  { keywords: ['kecap', 'saus', 'minyak', 'mentega', 'margarin', 'santan', 'kaldu', 'terasi', 'garam', 'gula', 'merica', 'lada', 'tepung'], basePrice: 2000 },
  { keywords: ['telur', 'telor'], basePrice: 6000 },
  { keywords: ['bawang', 'cabai', 'cabe', 'jahe', 'kunyit', 'lengkuas', 'serai', 'daun'], basePrice: 3000 },
  { keywords: ['tahu', 'tempe'], basePrice: 5000 },
  { keywords: ['bayam', 'kangkung', 'sawi', 'buncis', 'wortel', 'brokoli', 'kubis', 'kol', 'tomat'], basePrice: 4000 },
  { keywords: ['nasi', 'beras', 'mie', 'bihun', 'kwetiau', 'kentang', 'roti'], basePrice: 5000 },
  { keywords: ['daging sapi', 'iga', 'kepiting', 'udang', 'salmon'], basePrice: 22000 },
  { keywords: ['ayam', 'ikan', 'cumi', 'bakso', 'sosis', 'kornet'], basePrice: 14000 }
];

function hasWordMatch(text: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(text);
}

/**
 * Mengestimasi biaya membeli 1 item bahan yang belum dimiliki user sesuai rasio porsi.
 */
export function estimateIngredientPriceIdr(ingredientName: string, portionRatio: number): number {
  const lower = ingredientName.toLowerCase();
  const matched = INGREDIENT_PRICE_TABLE.find(row =>
    row.keywords.some(kw => hasWordMatch(lower, kw))
  );
  const basePrice = matched ? matched.basePrice : 4000;
  // Bumbu dasar tidak naik linear drastis, bahan utama ikut rasio porsi
  const isCondiment = basePrice <= 3000;
  const scale = isCondiment ? Math.min(3, Math.max(1, Math.ceil(portionRatio / 2))) : Math.max(1, portionRatio);
  return Math.round((basePrice * scale) / 500) * 500;
}

export interface StepDurationEstimate {
  minutes: number;
  isEstimated: boolean;
}

/**
 * Mengekstrak estimasi menit dari teks langkah memasak (untuk Timer Memasak Interaktif).
 * Contoh: "masak hingga empuk (sekitar 5 menit)" -> 5, "3-4 menit" -> 4.
 */
export function extractStepMinutes(stepText: string): number | null {
  if (!stepText) return null;
  const rangeMatch = stepText.match(/(\d+)\s*[-–]\s*(\d+)\s*(?:menit|mnt)/i);
  if (rangeMatch) {
    const high = Number(rangeMatch[2]);
    return Number.isFinite(high) && high > 0 && high <= 180 ? high : null;
  }
  const singleMatch = stepText.match(/(\d+)\s*(?:menit|mnt)/i);
  if (singleMatch) {
    const mins = Number(singleMatch[1]);
    return Number.isFinite(mins) && mins > 0 && mins <= 180 ? mins : null;
  }
  return null;
}

/**
 * Menentukan durasi tiap langkah memasak: memakai angka menit eksplisit bila ada,
 * atau memperkirakan durasi berdasarkan teknik memasak agar tiap sesi punya panduan waktu.
 */
export function estimateStepDuration(stepText: string): StepDurationEstimate {
  const explicit = extractStepMinutes(stepText);
  if (explicit !== null) {
    return { minutes: explicit, isEstimated: false };
  }

  const lower = (stepText || '').toLowerCase();
  if (/(panggang|kukus|rebus|didihkan|ungkep|marinasi|diamkan)/.test(lower)) {
    return { minutes: 5, isEstimated: true };
  }
  if (/(goreng)/.test(lower)) {
    return { minutes: 4, isEstimated: true };
  }
  if (/(tumis|orak-arik|masak|bakar|panggang)/.test(lower)) {
    return { minutes: 3, isEstimated: true };
  }
  if (/(potong|iris|cincang|kupas|kocok|cuci|siapkan)/.test(lower)) {
    return { minutes: 2, isEstimated: true };
  }
  if (/(bumbui|aduk|matikan|taburi|angkat|sajikan|tuang)/.test(lower)) {
    return { minutes: 1, isEstimated: true };
  }
  return { minutes: 2, isEstimated: true };
}

function parsePrepMinutesSimple(prepTime: string): number {
  const hr = prepTime.match(/(\d+)\s*jam/i);
  const min = prepTime.match(/(\d+)\s*(?:menit|mnt)/i);
  const total = (hr ? Number(hr[1]) * 60 : 0) + (min ? Number(min[1]) : 0);
  return total > 0 ? total : 20;
}

/**
 * Otak DSS BEMAS: membandingkan biaya & waktu MASAK SENDIRI vs BELI DI WARUNG TERDEKAT.
 */
export function evaluateBuyVsCook(params: {
  recipe: Recipe;
  detailedIngredients: Array<DetailedIngredient & { scaledAmount: string; isChecked: boolean; inPantry: boolean }>;
  portionCount: number;
  baseServings: number;
  shelfLifeEstimate?: string;
  places: CulinaryPlace[];
  userCoords: { lat: number; lng: number };
}): BuyVsCookEvaluation {
  const {
    recipe,
    detailedIngredients,
    portionCount,
    baseServings,
    shelfLifeEstimate,
    places,
    userCoords
  } = params;

  const portionRatio = Math.max(0.5, portionCount / Math.max(1, baseServings));
  const prepMinutes = parsePrepMinutesSimple(recipe.prepTime);

  // 1. Hitung daftar bahan yang BELUM siap (belum dicentang & tidak ada di daftar bahan kulkas user)
  const missingItems: MissingIngredientItem[] = detailedIngredients
    .filter(item => !item.isChecked && !item.inPantry)
    .map(item => ({
      name: item.name,
      amount: item.scaledAmount,
      estimatedPriceIdr: estimateIngredientPriceIdr(item.name, portionRatio)
    }));

  const estimatedCookCostIdr = missingItems.reduce((sum, item) => sum + item.estimatedPriceIdr, 0);

  // 2. Cari warung terdekat & terjangkau dari data MySQL
  const candidates = places
    .map(place => {
      const unitPriceIdr = getStartingMealPrice(place) ?? 18000;
      const distanceKm = isValidCoordinate(place.lat, place.lng)
        ? calculateDistance(userCoords.lat, userCoords.lng, place.lat, place.lng)
        : Number.POSITIVE_INFINITY;
      return {
        place,
        distanceKm,
        unitPriceIdr,
        totalPriceIdr: unitPriceIdr * portionCount
      };
    })
    .filter(c => Number.isFinite(c.distanceKm));

  // Urutkan berdasarkan skor gabungan harga + kedekatan jarak
  candidates.sort((a, b) => {
    const scoreA = a.unitPriceIdr + a.distanceKm * 2500;
    const scoreB = b.unitPriceIdr + b.distanceKm * 2500;
    return scoreA - scoreB;
  });

  const bestPlace = candidates[0] ?? null;
  const estimatedBuyCostIdr = bestPlace ? bestPlace.totalPriceIdr : 18000 * portionCount;

  // 3. Cek apakah bahan kulkas berisiko cepat layu / busuk (anti-food waste)
  const shelfLower = (shelfLifeEstimate || '').toLowerCase();
  const isUrgentFoodWaste =
    shelfLower.includes('1-2 hari') ||
    shelfLower.includes('1–2 hari') ||
    shelfLower.includes('2-3 hari') ||
    shelfLower.includes('2–3 hari') ||
    shelfLower.includes('segera');

  // 4. Aturan Keputusan BEMAS (MASAK vs BELI)
  const cookIsCheaper = estimatedCookCostIdr <= estimatedBuyCostIdr;
  const verdict: 'MASAK' | 'BELI' = cookIsCheaper || isUrgentFoodWaste ? 'MASAK' : 'BELI';
  const savingsIdr = cookIsCheaper ? estimatedBuyCostIdr - estimatedCookCostIdr : 0;

  const reasons: string[] = [];
  if (verdict === 'MASAK') {
    if (estimatedCookCostIdr === 0) {
      reasons.push('Semua bahan sudah tersedia di dapur (Rp 0 belanja tambahan).');
    } else if (cookIsCheaper) {
      reasons.push(
        `Lebih hemat sekitar Rp ${new Intl.NumberFormat('id-ID').format(savingsIdr)} untuk ${portionCount} porsi dibanding beli jadi.`
      );
    }
    if (isUrgentFoodWaste) {
      reasons.push(
        `Bahan kulkasmu punya daya tahan pendek (${shelfLifeEstimate}) — segera dimasak agar tidak jadi food waste.`
      );
    }
    reasons.push(`Estimasi waktu masak hanya ${recipe.prepTime}.`);
  } else {
    reasons.push(
      `Biaya beli bahan yang kurang (~Rp ${new Intl.NumberFormat('id-ID').format(estimatedCookCostIdr)}) lebih mahal daripada beli jadi.`
    );
    if (bestPlace) {
      reasons.push(
        `${bestPlace.place.name} hanya ${bestPlace.distanceKm.toFixed(1)} km darimu dengan harga mulai Rp ${new Intl.NumberFormat('id-ID').format(bestPlace.unitPriceIdr)}/porsi.`
      );
    }
  }

  const headline =
    verdict === 'MASAK'
      ? `Rekomendasi BEMAS: MASAK SENDIRI`
      : `Rekomendasi BEMAS: BELI DI SEKITAR`;

  const shoppingListText =
    missingItems.length === 0
      ? `Semua bahan untuk "${recipe.title}" (${portionCount} porsi) sudah siap di dapur!`
      : [
          `Daftar Belanja BEMAS — ${recipe.title} (${portionCount} porsi)`,
          ...missingItems.map(
            (item, idx) =>
              `${idx + 1}. ${item.name} (${item.amount}) — est. Rp ${new Intl.NumberFormat('id-ID').format(item.estimatedPriceIdr)}`
          ),
          `Total estimasi: Rp ${new Intl.NumberFormat('id-ID').format(estimatedCookCostIdr)}`
        ].join('\n');

  return {
    verdict,
    headline,
    reasons,
    estimatedCookCostIdr,
    estimatedBuyCostIdr,
    savingsIdr,
    prepMinutes,
    isUrgentFoodWaste,
    missingItems,
    shoppingListText,
    bestPlace
  };
}