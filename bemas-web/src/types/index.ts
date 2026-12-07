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

export interface CulinaryPlace {
  id: string;
  name: string;
  category: 'Warung Makan' | 'Cafe' | 'Restoran' | 'Street Food' | 'Bakso & Mie';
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
  priceRange: 'Murah' | 'Sedang' | 'Mahal';
  isVerified?: boolean;
  deletedAt?: string | null;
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

export interface FavoriteRecipe {
  id: string;
  userId: string;
  recipeId: string;
  recipe: Recipe;
  savedAt: number;
}

export interface FavoritePlace {
  id: string;
  userId: string;
  placeId: string;
  place: CulinaryPlace;
  savedAt: number;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  timestamp: string;
  suggestions?: string[];
  relatedRecipe?: Recipe;
}

export interface GeneratedIngredientImage {
  id: string;
  prompt: string;
  imageUrl: string;
  targetIngredients: string[];
  createdAt: string;
  engineName: string;
  stylePreset?: string;
}

export interface IngredientFreshnessItem {
  name: string;
  freshness: string;
  shelfLife: string;
  dishSuggestion: string;
}

export interface IngredientDetectionResult {
  imageId: string;
  detectedIngredients: string[];
  confidence: number;
  visualSummary: string;
  culinaryNotes: string;
  engineName: string;
  detectedAt: string;
  freshnessScore?: number;
  freshnessLabel?: string;
  freshnessNotes?: string;
  shelfLifeEstimate?: string;
  storageTips?: string;
  dishIdeas?: string[];
  perIngredientAnalysis?: IngredientFreshnessItem[];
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
  estimatedSavedFoodValueIdr: number;
  estimatedTotalSavingsIdr: number;
  cookSavingsVsWarungIdr?: number;
  avgWarungPricePerServingIdr?: number;
  urgentSavedCount?: number;
  savedFoodUnitValueIdr?: number;
}

export interface ProLimitsInfo {
  dailyAiLimit: number;
  monthlyPhotoLimit: number;
  mealPlanVisibleDays: number;
}

export interface ProOverviewResponse {
  success: boolean;
  state: UserProState;
  limits: ProLimitsInfo;
  reminders: ProReminderItem[];
  weeklyReport: ProWeeklyReport;
  tiredMode: {
    fastRecipe: Recipe;
    affordablePlaces: CulinaryPlace[];
    remainingDineOutBudgetIdr: number;
  };
  affordablePlaces: CulinaryPlace[];
  weeklySyncDue: boolean;
  transactions: PaymentTransaction[];
}


