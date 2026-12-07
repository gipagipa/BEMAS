export type UserRole = 'user' | 'mitra' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar?: string;
  tokenVersion?: number;
  createdAt: string;
}

export interface StoredUser extends User {
  passwordHash: string;
}

export interface AuthResult {
  success: boolean;
  user?: User;
  token?: string;
  error?: string;
  remainingAttempts?: number;
  lockedUntil?: number;
}

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  description?: string;
  isPopular?: boolean;
}

export type CulinaryCategory =
  | 'Warung Makan'
  | 'Cafe'
  | 'Restoran'
  | 'Street Food'
  | 'Bakso & Mie';

export type PriceRange = 'Murah' | 'Sedang' | 'Mahal';

export interface CulinaryPlace {
  id: string;
  name: string;
  category: CulinaryCategory;
  address: string;
  lat: number;
  lng: number;
  operatingHours: string;
  phone?: string;
  rating: number;
  reviewsCount: number;
  imageUrl: string;
  featuredMenu: string;
  menuList: MenuItem[];
  priceRange: PriceRange;
  isVerified?: boolean;
  deletedAt?: string | null;
  distanceKm?: number;
}

export type RecipeCategoryTag =
  | 'Semua Resep'
  | '⚡ Menu Cepat (< 20 Mnt)'
  | '🏠 Masakan Rumahan'
  | '💰 Hemat / Tanggal Tua'
  | '🥗 Sehat & Sayur';

export interface DetailedIngredient {
  name: string;
  amount: string;
  notes?: string;
  isMain?: boolean;
}

export interface NutritionFacts {
  calories: number;
  protein: string;
  carbs: string;
  fat: string;
  fiber?: string;
}

export interface Recipe {
  id: string;
  title: string;
  description: string;
  matchedIngredients: string[];
  additionalIngredients: string[];
  detailedIngredients?: DetailedIngredient[];
  nutritionFacts?: NutritionFacts;
  prepTime: string;
  difficulty: 'Mudah' | 'Sedang' | 'Sulit';
  servings: number;
  caloriesApprox?: number;
  steps: string[];
  tips?: string;
  source: 'AI-Generated' | 'Curated';
  rating?: number;
  reviewsCount?: number;
  categoryTags?: RecipeCategoryTag[];
  imageUrl?: string;
  engineName?: string;
}

export type IssueReportCategory =
  | 'Bug / Error Aplikasi'
  | 'Data Kuliner Tidak Akurat'
  | 'Kendala Resep AI'
  | 'Kendala Peta / GPS'
  | 'Saran & Lainnya';

export type IssueReportStatus = 'Baru' | 'Diproses' | 'Selesai';

export interface IssueReport {
  id: string;
  userId?: string | null;
  name: string;
  email: string;
  category: IssueReportCategory;
  subject: string;
  description: string;
  status: IssueReportStatus;
  adminReply?: string;
  repliedBy?: string | null;
  repliedAt?: string | null;
  emailSentAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PasswordResetTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: number;
  usedAt: number | null;
  createdAt: string;
}

export interface LoginAttemptRecord {
  email: string;
  attemptCount: number;
  lastAttemptAt: number;
  lockedUntil: number | null;
}

export interface AiCacheEntry {
  cacheKey: string;
  ingredientsKey: string;
  recipes: Recipe[];
  modelUsed: string;
  createdAt: string;
  expiresAt?: number | null;
}

export type PlanTier = 'free' | 'trial' | 'pro';
export type SubscriptionPackageId = 'trial_7d' | 'monthly_15k' | 'semester_59k';
export type SubscriptionStatus = 'free' | 'trialing' | 'active' | 'cancelled' | 'expired';
export type PantryQuantityLevel = 'full' | 'half' | 'low' | 'empty';
export type MealPlanStatus = 'pending' | 'unconfirmed' | 'cooked' | 'dined_out' | 'skipped';

export interface PantryItem {
  id: string;
  name: string;
  quantityLevel: PantryQuantityLevel;
  estimatedExpiryAt: number;
  categoryHint?: string;
  source: 'photo' | 'shopping' | 'receipt' | 'manual';
  updatedAt: string;
}

export interface DailyMealPlan {
  id: string;
  date: string;
  dayLabel: string;
  recipe: Recipe;
  estimatedCookCostIdr: number;
  urgentIngredientsUsed: string[];
  status: MealPlanStatus;
  pantryConsumed?: boolean;
  dineOutPlaceId?: string;
  dineOutPlaceName?: string;
  dineOutCostIdr?: number;
}

export interface ShoppingListItem {
  id: string;
  name: string;
  amount: string;
  estimatedCostIdr: number;
  isChecked: boolean;
  isExcluded: boolean;
  fromMealPlanIds: string[];
}

export interface DineOutLog {
  id: string;
  mealPlanId?: string;
  placeId: string;
  placeName: string;
  menuName: string;
  estimatedCostIdr: number;
  loggedAt: string;
}

export interface ReceiptScanDraftItem {
  id: string;
  name: string;
  priceIdr: number;
  quantityLevel: PantryQuantityLevel;
  estimatedShelfLifeDays: number;
}

export interface UserProPreferences {
  onboardingCompleted: boolean;
  weeklyBudgetIdr: number;
  dineOutBudgetIdr: number;
  defaultServings: number;
  dietaryRestrictions: string[];
  cookingTools: string[];
  maxCookMinutes: number;
  reminderChannels: {
    webPush: boolean;
    email: boolean;
    telegram: boolean;
    telegramChatId?: string;
  };
  lastActiveDate: string;
  lastWeeklySyncAt?: string;
}

export interface UserProUsage {
  dailyAiDate: string;
  dailyAiUsed: number;
  monthlyPhotoMonth: string;
  monthlyPhotosUsed: number;
}

export interface UserProState {
  userId: string;
  planTier: PlanTier;
  subscriptionStatus: SubscriptionStatus;
  activePackage: SubscriptionPackageId | null;
  trialUsed: boolean;
  trialEndsAt: number | null;
  subscriptionEndsAt: number | null;
  cancelledAt: string | null;
  preferences: UserProPreferences;
  usage: UserProUsage;
  pantry: PantryItem[];
  mealPlans: DailyMealPlan[];
  shoppingList: ShoppingListItem[];
  dineOutLogs: DineOutLog[];
  updatedAt: string;
}

export interface PaymentTransaction {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  packageId: 'monthly_15k' | 'semester_59k';
  amountIdr: number;
  method: 'QRIS' | 'QRIS_SANDBOX';
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';
  qrisCode: string;
  createdAt: string;
  paidAt: string | null;
}

export interface ProReminderItem {
  id: string;
  type: 'morning_expiry' | 'evening_dinner';
  title: string;
  message: string;
}

export interface ProWeeklyReport {
  isEstimate: true;
  weeklyBudgetIdr: number;
  dineOutBudgetIdr: number;
  estimatedCookSpendIdr: number;
  estimatedDineOutSpendIdr: number;
  estimatedRemainingWeeklyBudgetIdr: number;
  estimatedRemainingDineOutBudgetIdr: number;
  cookedCount: number;
  dinedOutCount: number;
  skippedCount: number;
  cookSavingsVsWarungIdr: number;
  avgWarungPricePerServingIdr: number;
  urgentSavedCount: number;
  savedFoodUnitValueIdr: number;
  estimatedSavedFoodValueIdr: number;
  estimatedTotalSavingsIdr: number;
}
