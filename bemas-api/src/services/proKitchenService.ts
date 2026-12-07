import {
  CulinaryPlace,
  DailyMealPlan,
  DineOutLog,
  PantryItem,
  PantryQuantityLevel,
  PlanTier,
  ProReminderItem,
  ProWeeklyReport,
  ReceiptScanDraftItem,
  Recipe,
  ShoppingListItem,
  UserProState
} from '../types';
import { sanitizeText } from '../utils/security';

export const PACKAGE_PRICING = {
  monthly_15k: {
    id: 'monthly_15k' as const,
    name: 'BEMAS Pro Bulanan',
    priceIdr: 15000,
    durationDays: 30
  },
  semester_59k: {
    id: 'semester_59k' as const,
    name: 'BEMAS Pro Semester (6 Bulan)',
    priceIdr: 59000,
    durationDays: 180
  }
};

export interface ProLimits {
  dailyAiLimit: number;
  monthlyPhotoLimit: number;
  mealPlanVisibleDays: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
const TRIAL_DURATION_MS = 7 * DAY_MS;

const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

interface CatalogRecipeSeed {
  id: string;
  title: string;
  description: string;
  prepMinutes: number;
  difficulty: Recipe['difficulty'];
  tools: string[];
  mainIngredients: string[];
  additionalIngredients: string[];
  estimatedCostIdr: number;
  calories: number;
  steps: string[];
  tips: string;
  imageUrl: string;
}

const RECIPE_CATALOG: CatalogRecipeSeed[] = [
  {
    id: 'pro-cat-tahu-telur',
    title: 'Tumis Tahu Telur Kecap Cepat',
    description: 'Lauk rumahan hemat berprotein tinggi, matang dalam satu teflon.',
    prepMinutes: 10,
    difficulty: 'Mudah',
    tools: ['Satu Kompor', 'Wajan / Teflon', 'Rice Cooker'],
    mainIngredients: ['telur', 'tahu', 'bawang putih'],
    additionalIngredients: ['kecap manis', 'daun bawang', 'garam'],
    estimatedCostIdr: 9000,
    calories: 245,
    steps: [
      'Potong dadu tahu lalu tumis sebentar bersama bawang putih cincang.',
      'Tuang kocokan telur, aduk orak-arik lalu beri kecap manis dan garam.'
    ],
    tips: 'Menu andalan < 10 menit saat capek sepulang kuliah/kerja.',
    imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-bayam-telur',
    title: 'Sayur Bening Bayam & Telur Dadar',
    description: 'Menu segar rendah minyak untuk menyelamatkan sayur daun yang cepat layu.',
    prepMinutes: 12,
    difficulty: 'Mudah',
    tools: ['Satu Kompor', 'Panci Rebus', 'Rice Cooker'],
    mainIngredients: ['bayam', 'telur', 'bawang merah'],
    additionalIngredients: ['wortel', 'garam', 'gula'],
    estimatedCostIdr: 8500,
    calories: 210,
    steps: [
      'Didihkan air bersama irisan bawang merah dan wortel hingga empuk.',
      'Masukkan bayam selama 2 menit, sajikan bersama telur dadar hangat.'
    ],
    tips: 'Bayam sebaiknya diolah dalam 2-3 hari agar nutrisinya terjaga.',
    imageUrl: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-orek-tempe',
    title: 'Orek Tempe Pedas Manis',
    description: 'Tahan hingga besok, ramah anak kos dengan biaya super hemat.',
    prepMinutes: 15,
    difficulty: 'Mudah',
    tools: ['Satu Kompor', 'Wajan / Teflon'],
    mainIngredients: ['tempe', 'bawang putih', 'cabai'],
    additionalIngredients: ['kecap manis', 'bawang merah', 'minyak'],
    estimatedCostIdr: 8000,
    calories: 270,
    steps: [
      'Potong tempe kecil-kecil dan goreng hingga setengah kering.',
      'Tumis bawang serta cabai, masukkan tempe dan kecap manis lalu aduk rata.'
    ],
    tips: 'Bisa dimasak sekaligus untuk 2 porsi makan malam dan bekal.',
    imageUrl: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-nasgor-ricecooker',
    title: 'Nasi Goreng Telur Sosis Express',
    description: 'Cukup 1 alat masak (Rice Cooker atau teflon) dan selesai 8 menit.',
    prepMinutes: 8,
    difficulty: 'Mudah',
    tools: ['Rice Cooker', 'Satu Kompor', 'Wajan / Teflon'],
    mainIngredients: ['nasi', 'telur', 'bawang putih'],
    additionalIngredients: ['sosis', 'kecap manis', 'sawi'],
    estimatedCostIdr: 10000,
    calories: 360,
    steps: [
      'Tumis bawang putih dan telur orak-arik.',
      'Masukkan nasi putih, sosis, dan kecap manis lalu aduk hingga harum.'
    ],
    tips: 'Cocok untuk Mode Hari Capek maupun menghabiskan nasi sisa kemarin.',
    imageUrl: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-ayam-kecap',
    title: 'Ayam Tumis Bawang Kecap',
    description: 'Olahan cepat fillet ayam agar stok protein hewani tidak kedaluwarsa.',
    prepMinutes: 18,
    difficulty: 'Sedang',
    tools: ['Satu Kompor', 'Wajan / Teflon'],
    mainIngredients: ['ayam', 'bawang putih', 'kecap manis'],
    additionalIngredients: ['bawang bombay', 'saus tiram', 'lada'],
    estimatedCostIdr: 16000,
    calories: 340,
    steps: [
      'Potong dadu daging ayam dan marinasi sebentar dengan lada.',
      'Tumis bawang putih, masukkan ayam hingga berubah warna lalu tuang kecap.'
    ],
    tips: 'Protein hewani di kulkas chiller prioritas diolah dalam 1-2 hari.',
    imageUrl: 'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-sup-wortel',
    title: 'Sup Telur Wortel Hangat',
    description: 'Berkuah ringan dan menenangkan perut, selesai kurang dari 10 menit.',
    prepMinutes: 10,
    difficulty: 'Mudah',
    tools: ['Satu Kompor', 'Panci Rebus', 'Rice Cooker'],
    mainIngredients: ['wortel', 'telur', 'bawang putih'],
    additionalIngredients: ['daun bawang', 'kaldu bubuk', 'lada'],
    estimatedCostIdr: 7500,
    calories: 185,
    steps: [
      'Rebus irisan wortel dengan bawang putih geprek selama 5 menit.',
      'Tuang kocokan telur memutar saat air mendidih lalu bumbui.'
    ],
    tips: 'Sangat pas dibuat di rice cooker mode cook.',
    imageUrl: 'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-cah-kangkung',
    title: 'Cah Kangkung Bawang Putih & Tahu',
    description: 'Tumisan sayur hijau super cepat untuk menyelamatkan stok kangkung.',
    prepMinutes: 9,
    difficulty: 'Mudah',
    tools: ['Satu Kompor', 'Wajan / Teflon'],
    mainIngredients: ['kangkung', 'bawang putih', 'tahu'],
    additionalIngredients: ['saus tiram', 'cabai', 'minyak'],
    estimatedCostIdr: 8000,
    calories: 195,
    steps: [
      'Tumis bawang putih dan cabai hingga wangi.',
      'Masukkan kangkung dan tahu goreng, beri sedikit saus tiram dan aduk cepat.'
    ],
    tips: 'Masak dengan api besar 2 menit saja agar kangkung tetap renyah.',
    imageUrl: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'pro-cat-mie-orak',
    title: 'Mie Tumis Sawi Telur Kilat',
    description: 'Solusi lapar tengah malam dalam 10 menit dari bahan sederhana.',
    prepMinutes: 10,
    difficulty: 'Mudah',
    tools: ['Rice Cooker', 'Satu Kompor', 'Panci Rebus'],
    mainIngredients: ['mie', 'telur', 'sawi'],
    additionalIngredients: ['bawang putih', 'kecap manis', 'cabai'],
    estimatedCostIdr: 8500,
    calories: 380,
    steps: [
      'Rebus mie setengah matang lalu tiriskan.',
      'Tumis sawi, telur orak-arik, dan mie bersama kecap manis.'
    ],
    tips: 'Tambahkan sayuran kulkas yang tersisa agar gizinya seimbang.',
    imageUrl: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=800&q=80'
  }
];

export function getTodayIsoDate(nowMs = Date.now()): string {
  return new Date(nowMs + WITA_OFFSET_MS).toISOString().slice(0, 10);
}

export function getMonthKey(nowMs = Date.now()): string {
  return new Date(nowMs + WITA_OFFSET_MS).toISOString().slice(0, 7);
}

export function addDaysIsoDate(baseIso: string, addDays: number): string {
  const baseMs = Date.parse(`${baseIso}T00:00:00.000Z`);
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(safeMs + addDays * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetweenIsoDates(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00.000Z`);
  const b = Date.parse(`${toIso}T00:00:00.000Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / DAY_MS);
}

function getIndonesianDayLabel(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  const dayName = DAY_NAMES_ID[d.getUTCDay()] || 'Hari Ini';
  const [, m, day] = isoDate.split('-');
  return `${dayName}, ${day}/${m}`;
}

export function estimateShelfLifeDays(ingredientName: string): number {
  const lower = ingredientName.toLowerCase();
  if (/ikan|udang|cumi|ayam|daging|sapi|bebek/.test(lower)) return 2;
  if (/bayam|kangkung|sawi|selada|kemangi|daun bawang|pakcoy|brokoli|kubis|kol/.test(lower)) return 3;
  if (/tahu|tempe/.test(lower)) return 4;
  if (/wortel|kentang|buncis|tomat|terong|jamur|timun/.test(lower)) return 6;
  if (/telur|telor/.test(lower)) return 14;
  return 21;
}

export function estimateIngredientCostIdr(name: string): number {
  const lower = name.toLowerCase();
  if (/ayam|daging|ikan|udang/.test(lower)) return 14000;
  if (/telur|telor/.test(lower)) return 6000;
  if (/tahu|tempe/.test(lower)) return 4000;
  if (/bayam|kangkung|sawi|wortel|buncis/.test(lower)) return 4000;
  if (/mie|nasi|sosis/.test(lower)) return 5000;
  return 2500;
}

export function getTierLimits(planTier: PlanTier): ProLimits {
  if (planTier === 'pro' || planTier === 'trial') {
    return {
      dailyAiLimit: 20,
      monthlyPhotoLimit: 30,
      mealPlanVisibleDays: 7
    };
  }
  return {
    dailyAiLimit: 5,
    monthlyPhotoLimit: 0,
    mealPlanVisibleDays: 1
  };
}

export function createInitialProState(userId: string, nowMs = Date.now()): UserProState {
  const today = getTodayIsoDate(nowMs);
  const month = getMonthKey(nowMs);

  const initial: UserProState = {
    userId,
    planTier: 'free',
    subscriptionStatus: 'free',
    activePackage: null,
    trialUsed: false,
    trialEndsAt: null,
    subscriptionEndsAt: null,
    cancelledAt: null,
    preferences: {
      onboardingCompleted: false,
      weeklyBudgetIdr: 150000,
      dineOutBudgetIdr: 60000,
      defaultServings: 1,
      dietaryRestrictions: [],
      cookingTools: ['Satu Kompor', 'Wajan / Teflon'],
      maxCookMinutes: 25,
      reminderChannels: {
        webPush: true,
        email: false,
        telegram: false
      },
      lastActiveDate: today
    },
    usage: {
      dailyAiDate: today,
      dailyAiUsed: 0,
      monthlyPhotoMonth: month,
      monthlyPhotosUsed: 0
    },
    pantry: [],
    mealPlans: [],
    shoppingList: [],
    dineOutLogs: [],
    updatedAt: new Date(nowMs).toISOString()
  };

  initial.mealPlans = generateSevenDayMealPlans(initial, today, 0, nowMs);
  initial.shoppingList = recomputeShoppingList(initial.mealPlans, initial.pantry, []);
  return initial;
}

export function createInitialProStateForUser(userId: string, nowMs = Date.now()): UserProState {
  const baseState = createInitialProState(userId, nowMs);
  if (userId === 'usr-pro-1' || userId === 'usr-pro-2') {
    const isSemester = userId === 'usr-pro-2';
    return {
      ...baseState,
      planTier: 'pro',
      subscriptionStatus: 'active',
      activePackage: isSemester ? 'semester_59k' : 'monthly_15k',
      subscriptionEndsAt: nowMs + (isSemester ? 180 : 30) * DAY_MS,
      preferences: {
        ...baseState.preferences,
        onboardingCompleted: true
      }
    };
  }
  return baseState;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function ingredientsMatch(a: string, b: string): boolean {
  const normA = a.toLowerCase().trim();
  const normB = b.toLowerCase().trim();
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const patternA = new RegExp(`(?:^|\\b)${escapeRegExp(normB)}(?:\\b|$)`, 'i');
  const patternB = new RegExp(`(?:^|\\b)${escapeRegExp(normA)}(?:\\b|$)`, 'i');
  return patternA.test(normA) || patternB.test(normB);
}

function toFullRecipe(seed: CatalogRecipeSeed, servings: number, pantry: PantryItem[]): Recipe {
  const pantryNames = pantry
    .filter(p => p.quantityLevel !== 'empty')
    .map(p => p.name);
  const allNames = [...seed.mainIngredients, ...seed.additionalIngredients];
  const matched: string[] = [];
  const additional: string[] = [];
  for (const ing of allNames) {
    const hasMatch = pantryNames.some(p => ingredientsMatch(p, ing));
    if (hasMatch) matched.push(ing);
    else additional.push(ing);
  }
  return {
    id: `${seed.id}-${servings}`,
    title: seed.title,
    description: seed.description,
    matchedIngredients: matched.length > 0 ? matched : seed.mainIngredients,
    additionalIngredients: additional,
    prepTime: `${seed.prepMinutes} Menit`,
    difficulty: seed.difficulty,
    servings,
    caloriesApprox: seed.calories,
    steps: seed.steps,
    tips: seed.tips,
    source: 'AI-Generated',
    engineName: 'BEMAS Meal Planner AI',
    imageUrl: seed.imageUrl,
    categoryTags: seed.prepMinutes <= 15 ? ['⚡ Menu Cepat (< 20 Mnt)', '🏠 Masakan Rumahan'] : ['🏠 Masakan Rumahan']
  };
}

function pickRecipeSeedForDay(
  state: UserProState,
  usedSeedIds: Set<string>,
  nowMs: number,
  maxMinutesOverride?: number,
  excludeSeedIds?: Set<string>
): { seed: CatalogRecipeSeed; urgentUsed: string[] } {
  const maxMins = maxMinutesOverride ?? (state.preferences.maxCookMinutes || 25);
  const restrictions = state.preferences.dietaryRestrictions.map(r => r.toLowerCase().trim()).filter(Boolean);
  const toolsLower = state.preferences.cookingTools.map(t => t.toLowerCase().trim());

  const activePantry = state.pantry
    .filter(p => p.quantityLevel !== 'empty')
    .sort((a, b) => a.estimatedExpiryAt - b.estimatedExpiryAt);

  const nonExcluded = RECIPE_CATALOG.filter(seed => !excludeSeedIds?.has(seed.id));
  const pool = nonExcluded.length > 0 ? nonExcluded : RECIPE_CATALOG;

  let bestSeed = pool[0];
  let bestScore = -99999;
  let bestUrgent: string[] = [];
  let matchedAny = false;
  let fallbackSeed = pool[0];
  let fallbackPenalty = Number.POSITIVE_INFINITY;

  const extractedAllergens = restrictions
    .filter(
      r =>
        !r.includes('vegetarian') &&
        !r.includes('tanpa babi') &&
        !r.includes('kurangi pedas') &&
        !r.includes('tinggi protein')
    )
    .map(r =>
      r
        .replace(/^(?:alergi|tanpa|bebas|hindari|tidak\s+makan|anti|no)\s+/i, '')
        .trim()
    )
    .filter(k => k.length >= 2);

  for (const seed of pool) {
    const allText = `${seed.title} ${seed.mainIngredients.join(' ')} ${seed.additionalIngredients.join(' ')}`.toLowerCase();
    const isVegetarianRestricted = restrictions.some(r => r.includes('vegetarian') || r.includes('tanpa daging'));
    const hasMeat = isVegetarianRestricted && /\b(ayam|ikan|daging|sapi|udang|kornet|sosis|tongkol|lele)\b/.test(allText);
    const allergenHits = extractedAllergens.filter(allergen =>
      new RegExp(`(?:^|\\b)${escapeRegExp(allergen)}(?:\\b|$)`, 'i').test(allText)
    ).length;
    const penalty = (hasMeat ? 100 : 0) + allergenHits;
    if (penalty < fallbackPenalty) {
      fallbackPenalty = penalty;
      fallbackSeed = seed;
    }
    if (hasMeat || allergenHits > 0) {
      continue;
    }

    let score = 0;
    if (restrictions.some(r => r.includes('kurangi pedas')) && /\b(pedas|cabai|sambal|geprek|balado)\b/.test(allText)) {
      score -= 40;
    }
    if (restrictions.some(r => r.includes('tinggi protein')) && /\b(telur|tempe|tahu|ayam|ikan)\b/.test(allText)) {
      score += 20;
    }
    if (seed.prepMinutes <= maxMins) score += 25;
    else score -= 30;

    if (
      toolsLower.length === 0 ||
      seed.tools.some(t => toolsLower.includes(t.toLowerCase()))
    ) {
      score += 15;
    }

    if (!usedSeedIds.has(seed.id)) score += 120;
    else score -= 120;

    // Utamakan resep yang sesuai target budget masak harian agar rencana makan tetap realistis
    const dailyCookBudget = Math.round(
      Math.max(0, state.preferences.weeklyBudgetIdr - state.preferences.dineOutBudgetIdr) / 7
    );
    const estimatedSeedCost = Math.round(
      seed.estimatedCostIdr * Math.max(1, (state.preferences.defaultServings || 1) * 0.85)
    );
    if (dailyCookBudget > 0) {
      if (estimatedSeedCost <= dailyCookBudget) {
        score += 20;
        if (estimatedSeedCost <= dailyCookBudget * 0.85) {
          score += 10;
        }
      } else {
        const overRatio = (estimatedSeedCost - dailyCookBudget) / dailyCookBudget;
        score -= Math.min(60, Math.round(overRatio * 45) + 15);
      }
    }

    const urgentMatched: string[] = [];
    for (const pItem of activePantry) {
      const usesItem =
        seed.mainIngredients.some(m => ingredientsMatch(pItem.name, m)) ||
        seed.additionalIngredients.some(a => ingredientsMatch(pItem.name, a));
      if (usesItem) {
        const daysLeft = (pItem.estimatedExpiryAt - nowMs) / DAY_MS;
        if (daysLeft <= 2.5) {
          score += 35;
          urgentMatched.push(pItem.name);
        } else {
          score += 12;
        }
      }
    }

    if (!matchedAny || score > bestScore) {
      matchedAny = true;
      bestScore = score;
      bestSeed = seed;
      bestUrgent = urgentMatched;
    }
  }

  return { seed: matchedAny ? bestSeed : fallbackSeed, urgentUsed: matchedAny ? bestUrgent : [] };
}

export function generateSevenDayMealPlans(
  state: UserProState,
  startIsoDate: string,
  daysCountOffset = 0,
  nowMs = Date.now(),
  totalDays = 7
): DailyMealPlan[] {
  const plans: DailyMealPlan[] = [];
  const usedSeedIds = new Set<string>();

  for (let i = 0; i < totalDays; i++) {
    const date = addDaysIsoDate(startIsoDate, daysCountOffset + i);
    const { seed, urgentUsed } = pickRecipeSeedForDay(state, usedSeedIds, nowMs);
    usedSeedIds.add(seed.id);
    const recipe = toFullRecipe(seed, Math.max(1, state.preferences.defaultServings), state.pantry);
    const scaledCost = Math.round(seed.estimatedCostIdr * Math.max(1, state.preferences.defaultServings * 0.85));

    plans.push({
      id: `plan-${date}-${seed.id}`,
      date,
      dayLabel: i === 0 && daysCountOffset === 0 ? `Hari Ini (${getIndonesianDayLabel(date)})` : getIndonesianDayLabel(date),
      recipe,
      estimatedCookCostIdr: scaledCost,
      urgentIngredientsUsed: urgentUsed,
      status: 'pending'
    });
  }

  return plans;
}

/**
 * Replan Otomatis (F5): menyusun ulang hari pending setelah hari tertentu dengan prioritas bahan paling mendesak.
 */
export function replanUpcomingDays(state: UserProState, fromDateIso: string, nowMs = Date.now()): DailyMealPlan[] {
  const today = getTodayIsoDate(nowMs);
  const kept = state.mealPlans.filter(
    p => p.date >= today && (p.date <= fromDateIso || p.status !== 'pending')
  );
  const usedSeedIds = new Set<string>(
    state.mealPlans.filter(p => p.status === 'cooked').map(p => p.recipe.id.replace(/-\d+$/, ''))
  );

  const upcomingTargetDates: string[] = [];
  for (let i = 1; i <= 7; i++) {
    const candidateDate = addDaysIsoDate(fromDateIso, i);
    if (candidateDate >= today && !kept.some(k => k.date === candidateDate)) {
      upcomingTargetDates.push(candidateDate);
    }
  }

  const rebuilt: DailyMealPlan[] = [];
  for (const date of upcomingTargetDates.slice(0, Math.max(0, 7 - kept.length))) {
    const { seed, urgentUsed } = pickRecipeSeedForDay(state, usedSeedIds, nowMs);
    usedSeedIds.add(seed.id);
    const recipe = toFullRecipe(seed, Math.max(1, state.preferences.defaultServings), state.pantry);
    rebuilt.push({
      id: `plan-${date}-${seed.id}`,
      date,
      dayLabel: getIndonesianDayLabel(date),
      recipe,
      estimatedCookCostIdr: Math.round(seed.estimatedCostIdr * Math.max(1, state.preferences.defaultServings * 0.85)),
      urgentIngredientsUsed: urgentUsed,
      status: 'pending'
    });
  }

  return [...kept, ...rebuilt].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 7);
}

/**
 * Menukar menu 1 hari terpilih ke resep lain yang sesuai stok dan belum dipakai hari lain.
 */
export function swapMealPlanRecipe(
  state: UserProState,
  dayId: string,
  nowMs = Date.now()
): DailyMealPlan[] {
  const targetIdx = state.mealPlans.findIndex(p => p.id === dayId);
  if (targetIdx === -1) return state.mealPlans;

  const targetPlan = state.mealPlans[targetIdx];
  const currentSeedId = targetPlan.recipe.id.replace(/-\d+$/, '');
  const usedOtherSeedIds = new Set<string>(
    state.mealPlans
      .filter((_, i) => i !== targetIdx)
      .map(p => p.recipe.id.replace(/-\d+$/, ''))
  );
  usedOtherSeedIds.add(currentSeedId);

  const excludeSet = new Set<string>([currentSeedId]);
  const { seed, urgentUsed } = pickRecipeSeedForDay(
    state,
    usedOtherSeedIds,
    nowMs,
    undefined,
    excludeSet
  );
  const recipe = toFullRecipe(seed, Math.max(1, state.preferences.defaultServings), state.pantry);
  const scaledCost = Math.round(
    seed.estimatedCostIdr * Math.max(1, state.preferences.defaultServings * 0.85)
  );

  const nextPlans = [...state.mealPlans];
  nextPlans[targetIdx] = {
    ...targetPlan,
    id: `plan-${targetPlan.date}-${seed.id}`,
    recipe,
    estimatedCookCostIdr: scaledCost,
    urgentIngredientsUsed: urgentUsed,
    status: 'pending'
  };
  return nextPlans;
}

/**
 * Menyusun ulang hari berstatus pending saat pengguna menambah/memperbarui stok kulkas atau struk.
 */
export function replanPendingDaysForPantry(
  state: UserProState,
  nowMs = Date.now()
): DailyMealPlan[] {
  const usedSeedIds = new Set<string>(
    state.mealPlans
      .filter(p => p.status !== 'pending')
      .map(p => p.recipe.id.replace(/-\d+$/, ''))
  );

  return state.mealPlans.map(plan => {
    if (plan.status !== 'pending') return plan;
    const { seed, urgentUsed } = pickRecipeSeedForDay(state, usedSeedIds, nowMs);
    usedSeedIds.add(seed.id);
    const recipe = toFullRecipe(seed, Math.max(1, state.preferences.defaultServings), state.pantry);
    const scaledCost = Math.round(
      seed.estimatedCostIdr * Math.max(1, state.preferences.defaultServings * 0.85)
    );
    return {
      ...plan,
      id: `plan-${plan.date}-${seed.id}`,
      recipe,
      estimatedCookCostIdr: scaledCost,
      urgentIngredientsUsed: urgentUsed
    };
  });
}

export function recomputeShoppingList(
  mealPlans: DailyMealPlan[],
  pantry: PantryItem[],
  previousList: ShoppingListItem[]
): ShoppingListItem[] {
  const activePantryNames = pantry
    .filter(p => p.quantityLevel !== 'empty')
    .map(p => p.name.toLowerCase());

  const prevByKey = new Map<string, ShoppingListItem>();
  for (const item of previousList) {
    prevByKey.set(item.name.toLowerCase(), item);
  }

  const neededMap = new Map<string, ShoppingListItem>();
  for (const plan of mealPlans) {
    if (plan.status === 'cooked' || plan.status === 'skipped' || plan.status === 'dined_out') {
      continue;
    }
    const allIng = [...plan.recipe.matchedIngredients, ...plan.recipe.additionalIngredients];
    for (const rawName of allIng) {
      const cleanName = sanitizeText(rawName);
      const key = cleanName.toLowerCase();
      if (!key) continue;

      const inPantry = activePantryNames.some(p => ingredientsMatch(p, key));
      if (inPantry) continue;

      const existing = neededMap.get(key);
      if (existing) {
        if (!existing.fromMealPlanIds.includes(plan.id)) {
          existing.fromMealPlanIds.push(plan.id);
        }
      } else {
        const prev = prevByKey.get(key);
        neededMap.set(key, {
          id: prev?.id || `shop-${key.replace(/[^a-z0-9]+/g, '-')}`,
          name: cleanName.replace(/\b\w/g, c => c.toUpperCase()),
          amount: '1 porsi / secukupnya',
          estimatedCostIdr: estimateIngredientCostIdr(cleanName),
          isChecked: prev?.isChecked ?? false,
          isExcluded: prev?.isExcluded ?? false,
          fromMealPlanIds: [plan.id]
        });
      }
    }
  }

  return Array.from(neededMap.values());
}

export function consumeIngredientsFromPantry(
  pantry: PantryItem[],
  ingredientNames: string[],
  nowMs = Date.now()
): PantryItem[] {
  const lowerTargets = ingredientNames.map(n => n.toLowerCase().trim()).filter(Boolean);
  const degrade = (lvl: PantryQuantityLevel): PantryQuantityLevel => {
    if (lvl === 'full') return 'half';
    if (lvl === 'half') return 'low';
    return 'empty';
  };

  return pantry.map(item => {
    if (item.quantityLevel === 'empty') return item;
    const matched = lowerTargets.some(t => ingredientsMatch(item.name, t));
    if (!matched) return item;
    return {
      ...item,
      quantityLevel: degrade(item.quantityLevel),
      updatedAt: new Date(nowMs).toISOString()
    };
  });
}

export function upsertIngredientsIntoPantry(
  pantry: PantryItem[],
  items: Array<{ name: string; quantityLevel?: PantryQuantityLevel; shelfLifeDays?: number; source: PantryItem['source'] }>,
  nowMs = Date.now()
): PantryItem[] {
  const next = [...pantry];
  for (const incoming of items) {
    const cleanName = sanitizeText(incoming.name);
    if (cleanName.length < 2) continue;
    const key = cleanName.toLowerCase();
    const shelfDays = incoming.shelfLifeDays ?? estimateShelfLifeDays(cleanName);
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
        id: `pan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName.replace(/\b\w/g, c => c.toUpperCase()),
        quantityLevel: incoming.quantityLevel ?? 'full',
        estimatedExpiryAt: expiryAt,
        source: incoming.source,
        updatedAt: new Date(nowMs).toISOString()
      });
    }
  }
  return next.filter(item => item.quantityLevel !== 'empty');
}

export function reconcileProStateOnLoad(state: UserProState, nowMs = Date.now()): UserProState {
  const today = getTodayIsoDate(nowMs);
  const month = getMonthKey(nowMs);
  const beforeFingerprint = JSON.stringify({ ...state, updatedAt: '' });
  const next: UserProState = structuredClone(state);

  // Reset kuota harian/bulanan bila berganti hari/bulan
  if (next.usage.dailyAiDate !== today) {
    next.usage.dailyAiDate = today;
    next.usage.dailyAiUsed = 0;
  }
  if (next.usage.monthlyPhotoMonth !== month) {
    next.usage.monthlyPhotoMonth = month;
    next.usage.monthlyPhotosUsed = 0;
  }

  // Evaluasi status Trial / Pro kedaluwarsa
  if (next.planTier === 'trial' && next.trialEndsAt && next.trialEndsAt <= nowMs) {
    next.planTier = 'free';
    next.subscriptionStatus = 'expired';
  }
  if (next.planTier === 'pro' && next.subscriptionEndsAt && next.subscriptionEndsAt <= nowMs) {
    next.planTier = 'free';
    next.subscriptionStatus = 'expired';
  }

  // F5: Jika absen >= 3 hari atau rencana seluruhnya sudah kedaluwarsa, reset rencana diam-diam
  const gapDays = daysBetweenIsoDates(next.preferences.lastActiveDate || today, today);
  const hasUpcomingPlan = next.mealPlans.some(plan => plan.date >= today);
  if (gapDays >= 3 || next.mealPlans.length === 0 || !hasUpcomingPlan) {
    next.mealPlans = generateSevenDayMealPlans(next, today, 0, nowMs);
  } else {
    // F2: Rencana hari kemarin yang tidak direspons ditandai 'unconfirmed' tanpa kurangi stok
    next.mealPlans = next.mealPlans.map(plan =>
      plan.date < today && plan.status === 'pending'
        ? { ...plan, status: 'unconfirmed' }
        : plan
    );
  }

  next.preferences.lastActiveDate = today;
  next.shoppingList = recomputeShoppingList(next.mealPlans, next.pantry, next.shoppingList);
  const afterFingerprint = JSON.stringify({ ...next, updatedAt: '' });
  next.updatedAt = beforeFingerprint === afterFingerprint ? state.updatedAt : new Date(nowMs).toISOString();
  return next;
}

export function buildReminders(state: UserProState, nowMs = Date.now()): ProReminderItem[] {
  if (state.planTier === 'free') return [];

  const reminders: ProReminderItem[] = [];
  const urgentItems = state.pantry
    .filter(p => p.quantityLevel !== 'empty' && p.estimatedExpiryAt - nowMs <= 2 * DAY_MS)
    .sort((a, b) => a.estimatedExpiryAt - b.estimatedExpiryAt);

  if (urgentItems.length > 0) {
    reminders.push({
      id: 'rem-morning-expiry',
      type: 'morning_expiry',
      title: 'Pengingat Pagi: Bahan Segera Kedaluwarsa',
      message: `${urgentItems.slice(0, 3).map(u => u.name).join(', ')} sebaiknya diolah dalam 1-2 hari agar tidak terbuang.`
    });
  }

  const today = getTodayIsoDate(nowMs);
  const todayPlan = state.mealPlans.find(p => p.date === today) ?? state.mealPlans[0];
  if (todayPlan && todayPlan.status === 'pending') {
    reminders.push({
      id: 'rem-evening-dinner',
      type: 'evening_dinner',
      title: 'Pengingat Sore: Malam Ini Masak Apa?',
      message: `Menu malam ini: ${todayPlan.recipe.title} (${todayPlan.recipe.prepTime}). Pilih Masak, Makan di luar, atau Lewat.`
    });
  }

  // Aturan F6: Maksimal 2 pengingat per hari
  return reminders.slice(0, 2);
}

export function computeWeeklyReport(state: UserProState, nowMs = Date.now()): ProWeeklyReport {
  const today = getTodayIsoDate(nowMs);
  const windowStart = addDaysIsoDate(today, -6);
  const windowEnd = addDaysIsoDate(today, 6);
  const recentDineOutLogs = state.dineOutLogs.filter(log => {
    const logMs = Date.parse(log.loggedAt);
    if (!Number.isFinite(logMs)) return false;
    const logDate = getTodayIsoDate(logMs);
    return logDate >= windowStart && logDate <= today;
  });

  const activePlans = state.mealPlans.filter(p => p.date >= windowStart && p.date <= windowEnd);
  const cookedPlans = activePlans.filter(p => p.status === 'cooked');
  const dinedOutPlans = activePlans.filter(p => p.status === 'dined_out');
  const skippedPlans = activePlans.filter(p => p.status === 'skipped');

  const estimatedCookSpendIdr = cookedPlans.reduce((sum, p) => sum + p.estimatedCookCostIdr, 0);
  const logsSpend = recentDineOutLogs.reduce((sum, l) => sum + l.estimatedCostIdr, 0);
  const planDineSpend = dinedOutPlans.reduce((sum, p) => sum + (p.dineOutCostIdr ?? 18000), 0);
  const estimatedDineOutSpendIdr = logsSpend > 0 ? logsSpend : planDineSpend;

  const totalSpend = estimatedCookSpendIdr + estimatedDineOutSpendIdr;
  const estimatedRemainingWeeklyBudgetIdr = Math.max(0, state.preferences.weeklyBudgetIdr - totalSpend);
  const estimatedRemainingDineOutBudgetIdr = Math.max(0, state.preferences.dineOutBudgetIdr - estimatedDineOutSpendIdr);

  const avgWarungPricePerServingIdr = 19000;
  const savedFoodUnitValueIdr = 7500;
  const urgentSavedCount = cookedPlans.reduce((sum, p) => sum + p.urgentIngredientsUsed.length, 0);
  const estimatedSavedFoodValueIdr = urgentSavedCount * savedFoodUnitValueIdr;
  const cookSavingsVsWarungIdr = cookedPlans.reduce(
    (sum, p) =>
      sum + Math.max(0, avgWarungPricePerServingIdr * state.preferences.defaultServings - p.estimatedCookCostIdr),
    0
  );

  return {
    isEstimate: true,
    weeklyBudgetIdr: state.preferences.weeklyBudgetIdr,
    dineOutBudgetIdr: state.preferences.dineOutBudgetIdr,
    estimatedCookSpendIdr,
    estimatedDineOutSpendIdr,
    estimatedRemainingWeeklyBudgetIdr,
    estimatedRemainingDineOutBudgetIdr,
    cookedCount: cookedPlans.length,
    dinedOutCount: Math.max(dinedOutPlans.length, recentDineOutLogs.length),
    skippedCount: skippedPlans.length,
    cookSavingsVsWarungIdr,
    avgWarungPricePerServingIdr,
    urgentSavedCount,
    savedFoodUnitValueIdr,
    estimatedSavedFoodValueIdr,
    estimatedTotalSavingsIdr: cookSavingsVsWarungIdr + estimatedSavedFoodValueIdr
  };
}

export function getPlaceMinMenuPrice(place: CulinaryPlace): number {
  if (Array.isArray(place.menuList) && place.menuList.length > 0) {
    const prices = place.menuList.map(m => Number(m.price)).filter(p => Number.isFinite(p) && p > 0);
    if (prices.length > 0) return Math.min(...prices);
  }
  return place.priceRange === 'Murah' ? 15000 : place.priceRange === 'Sedang' ? 25000 : 50000;
}

export function getAffordablePlacesForBudget(places: CulinaryPlace[], remainingDineOutBudgetIdr: number): CulinaryPlace[] {
  return places
    .filter(p => !p.deletedAt)
    .filter(p => getPlaceMinMenuPrice(p) <= remainingDineOutBudgetIdr)
    .sort((a, b) => getPlaceMinMenuPrice(a) - getPlaceMinMenuPrice(b));
}

export function buildTiredModeRecommendation(
  state: UserProState,
  places: CulinaryPlace[],
  nowMs = Date.now(),
  weeklyReport?: ProWeeklyReport
): { fastRecipe: Recipe; affordablePlaces: CulinaryPlace[]; remainingDineOutBudgetIdr: number } {
  const { seed } = pickRecipeSeedForDay(state, new Set(), nowMs, 10);
  const fastRecipe = toFullRecipe(seed, Math.max(1, state.preferences.defaultServings), state.pantry);
  const report = weeklyReport ?? computeWeeklyReport(state, nowMs);
  const affordablePlaces = getAffordablePlacesForBudget(places, report.estimatedRemainingDineOutBudgetIdr).slice(0, 3);
  return {
    fastRecipe,
    affordablePlaces,
    remainingDineOutBudgetIdr: report.estimatedRemainingDineOutBudgetIdr
  };
}

export function activateSevenDayTrial(state: UserProState, nowMs = Date.now()): UserProState {
  const trialEndsAt = nowMs + TRIAL_DURATION_MS;
  return {
    ...state,
    planTier: 'trial',
    subscriptionStatus: 'trialing',
    activePackage: 'trial_7d',
    trialUsed: true,
    trialEndsAt,
    cancelledAt: null,
    updatedAt: new Date(nowMs).toISOString()
  };
}

export function parseReceiptTextOrMarketPhoto(params: {
  mode: 'receipt' | 'traditional_market';
  rawText?: string;
  totalSpentIdr?: number;
  marketItemsText?: string;
}): ReceiptScanDraftItem[] {
  if (params.mode === 'traditional_market') {
    const rawItems = (params.marketItemsText || 'Sayuran Segar, Lauk Harian')
      .split(/[,;\n]/)
      .map(s => sanitizeText(s))
      .filter(Boolean);
    const items = (rawItems.length > 0 ? rawItems : ['Sayuran Pasar', 'Bumbu Dapur']).slice(0, 12);
    const rawTotal = Number(params.totalSpentIdr);
    const total = Math.max(
      items.length * 500,
      Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : 25000
    );
    const perItem = Math.floor(total / items.length);
    return items.map((name, idx) => ({
      id: `draft-${Date.now()}-${idx}`,
      name: name.replace(/\b\w/g, c => c.toUpperCase()),
      priceIdr: idx === 0 ? total - perItem * (items.length - 1) : perItem,
      quantityLevel: 'full',
      estimatedShelfLifeDays: estimateShelfLifeDays(name)
    }));
  }

  const lines = (params.rawText || '')
    .split(/\r?\n|;/)
    .map(l => sanitizeText(l))
    .filter(l => l.length >= 3);

  const parsed: ReceiptScanDraftItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const priceMatch = line.match(/(.+?)\s+(?:rp\.?\s*)?(\d[\d.,]*)$/i);
    if (priceMatch) {
      const itemName = sanitizeText(priceMatch[1]).replace(/\b\w/g, c => c.toUpperCase());
      const numStr = priceMatch[2].replace(/[.,]/g, '');
      const priceVal = Math.max(500, Math.min(5_000_000, parseInt(numStr, 10) || 10000));
      if (itemName.length >= 2) {
        parsed.push({
          id: `draft-${Date.now()}-${i}`,
          name: itemName,
          priceIdr: priceVal,
          quantityLevel: 'full',
          estimatedShelfLifeDays: estimateShelfLifeDays(itemName)
        });
      }
    } else {
      parsed.push({
        id: `draft-${Date.now()}-${i}`,
        name: line.replace(/\b\w/g, c => c.toUpperCase()),
        priceIdr: estimateIngredientCostIdr(line),
        quantityLevel: 'full',
        estimatedShelfLifeDays: estimateShelfLifeDays(line)
      });
    }
  }

  if (parsed.length === 0) {
    return [
      {
        id: `draft-${Date.now()}-0`,
        name: 'Telur Ayam (10 Butir)',
        priceIdr: 18000,
        quantityLevel: 'full',
        estimatedShelfLifeDays: 14
      },
      {
        id: `draft-${Date.now()}-1`,
        name: 'Tahu Putih',
        priceIdr: 6000,
        quantityLevel: 'full',
        estimatedShelfLifeDays: 4
      }
    ];
  }

  return parsed.slice(0, 15);
}

export function checkWeeklySyncDue(state: UserProState, nowMs = Date.now()): boolean {
  if (state.planTier === 'free') return false;
  if (!state.preferences.lastWeeklySyncAt) return true;
  const lastMs = Date.parse(state.preferences.lastWeeklySyncAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= 7 * DAY_MS;
}

export function summarizeUserProOverview(
  state: UserProState,
  places: CulinaryPlace[],
  transactions: import('../types').PaymentTransaction[],
  nowMs = Date.now()
) {
  const weeklyReport = computeWeeklyReport(state, nowMs);
  return {
    success: true,
    state,
    limits: getTierLimits(state.planTier),
    reminders: buildReminders(state, nowMs),
    weeklyReport,
    tiredMode: buildTiredModeRecommendation(state, places, nowMs, weeklyReport),
    affordablePlaces: getAffordablePlacesForBudget(
      places,
      weeklyReport.estimatedRemainingDineOutBudgetIdr
    ),
    weeklySyncDue: checkWeeklySyncDue(state, nowMs),
    transactions
  };
}

export type { DineOutLog };
