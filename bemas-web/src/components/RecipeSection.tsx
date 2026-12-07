import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Lightbulb,
  Sparkles,
  Heart,
  Plus,
  Minus,
  MapPin,
  Clock,
  CheckSquare,
  Square,
  RotateCcw,
  ScanSearch,
  Upload,
  X,
  ChevronRight,
  Copy,
  Check,
  Utensils,
  Users,
  Star,
  Flame,
  ArrowRight,
  UtensilsCrossed,
  ShieldCheck,
  CalendarClock,
  Key,
  Timer,
  Play,
  Pause,
  ShoppingBag
} from 'lucide-react';
import {
  Recipe,
  RecipeCategoryTag,
  User,
  CulinaryPlace,
  GeneratedIngredientImage,
  IngredientDetectionResult
} from '../types';
import { apiRequest } from '../services/apiClient';
import { INITIAL_PLACES } from '../data/initialPlaces';
import { hasActiveGeminiConnection } from '../services/aiPreferences';
import { evaluateBuyVsCook, estimateStepDuration } from '../utils/bemasDecision';
import {
  calculateDistance,
  getStartingMealPrice,
  isValidCoordinate,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
  STORAGE_KEYS,
  STORAGE_SYNC_EVENT
} from '../services/storage';
import {
  generateRecipesWithAI,
  addIngredientsToList,
  filterRecipesByCategory,
  ensureRecipeDetails,
  detectIngredientsFromImage,
  detectAndGenerateRecipesFromImage,
  extractIngredientsFromPrompt,
  isGenericCameraFileName,
  getLastAiFallbackNotice,
  AiFallbackNotice,
  CulinaryGuardrailError
} from '../services/gemini';

const MAX_INGREDIENT_IMAGES = 6;
const MAX_PORTION_COUNT = 500;
export const RECIPE_STUDIO_SESSION_KEY = 'bemas_recipe_studio_session_v1';
const DEFAULT_USER_COORDS = { lat: -1.1519, lng: 116.8617 };
const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_IMAGE_EXT_REGEX = /\.(jpe?g|png|webp)$/i;
const CONTAINER_FILENAME_WORDS = new Set([
  'foto',
  'gambar',
  'kulkas',
  'dapur',
  'meja',
  'isi',
  'keranjang',
  'piring',
  'kamera',
  'stok',
  'bahan'
]);
const FALLBACK_RECIPE_IMAGE =
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=1000&q=80';
const FALLBACK_UPLOAD_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
      '<rect width="400" height="300" fill="#FAF6F0"/>' +
      '<text x="200" y="155" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="bold" fill="#63564F">Pratinjau Foto Tidak Tersedia</text>' +
      '</svg>'
  );

/**
 * Memformat angka hasil penskalaan porsi agar ringkas dan rapi.
 */
function formatScaledNumber(num: number): string {
  const safeNum = num > 0 && num < 0.1 ? 0.1 : num;
  const rounded = Math.round(safeNum * 10) / 10;
  if (Number.isInteger(rounded)) return String(rounded);
  return String(rounded).replace(/\.0$/, '');
}

/**
 * Menskalakan takaran angka di string bahan sesuai rasio jumlah porsi
 * (mendukung pecahan campuran "1 1/2", rentang pecahan "1/2 - 1", koma Indonesia "1,5", dan unit sekunder "1 papan / 200 g").
 */
function scaleIngredientAmount(amount: unknown, ratio: number): string {
  const raw = String(amount ?? '');
  if (!raw || Math.abs(ratio - 1) < 0.01) return raw;
  const normalized = raw.trim().replace(/(\d),(\d)/g, '$1.$2');

  const parseTokenValue = (token: string): number | null => {
    const t = token.trim();
    const mixed = t.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
    if (mixed) {
      const denom = parseFloat(mixed[3]);
      return denom > 0 ? parseFloat(mixed[1]) + parseFloat(mixed[2]) / denom : null;
    }
    const frac = t.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (frac) {
      const denom = parseFloat(frac[2]);
      return denom > 0 ? parseFloat(frac[1]) / denom : null;
    }
    const dec = parseFloat(t);
    return Number.isFinite(dec) ? dec : null;
  };

  let scaledPrefix = '';
  let restTail = normalized;

  const mixedFracMatch = normalized.match(/^(\d+\s+\d+\s*\/\s*\d+)(.*)$/);
  const rangeMatch = normalized.match(
    /^(\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*-\s*(\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)(.*)$/
  );
  const fracMatch = normalized.match(/^(\d+\s*\/\s*\d+)(.*)$/);
  const numMatch = normalized.match(/^(\d+(?:\.\d+)?)(.*)$/);

  if (mixedFracMatch) {
    const val = parseTokenValue(mixedFracMatch[1]);
    if (val !== null) {
      scaledPrefix = formatScaledNumber(val * ratio);
      restTail = mixedFracMatch[2];
    }
  } else if (rangeMatch) {
    const minVal = parseTokenValue(rangeMatch[1]);
    const maxVal = parseTokenValue(rangeMatch[2]);
    if (minVal !== null && maxVal !== null) {
      scaledPrefix = `${formatScaledNumber(minVal * ratio)}-${formatScaledNumber(maxVal * ratio)}`;
      restTail = rangeMatch[3];
    }
  } else if (fracMatch) {
    const val = parseTokenValue(fracMatch[1]);
    if (val !== null) {
      scaledPrefix = formatScaledNumber(val * ratio);
      restTail = fracMatch[2];
    }
  } else if (numMatch) {
    const val = parseTokenValue(numMatch[1]);
    if (val !== null) {
      scaledPrefix = formatScaledNumber(val * ratio);
      restTail = numMatch[2];
    }
  } else {
    return raw;
  }

  // Skala juga satuan sekunder setelah garis miring, misal " / 200 g" atau " / 1 blok"
  const scaledTail = restTail.replace(
    /(\/\s*)(\d+(?:\.\d+)?)\s+(g|gr|gram|ml|l|liter|blok|papan|butir|btr|buah|bh|siung|batang|sdm|sdt|ikat|piring|bungkus)\b/gi,
    (_m, sep: string, qty: string, unit: string) => {
      const parsed = parseFloat(qty);
      if (!Number.isFinite(parsed)) return `${sep}${qty} ${unit}`;
      return `${sep}${formatScaledNumber(parsed * ratio)} ${unit}`;
    }
  );

  return `${scaledPrefix}${scaledTail}`;
}

/**
 * Mengekstrak nilai numerik gram dari string informasi gizi (mendukung koma & satuan mg).
 */
function parseGramValue(raw?: unknown): number {
  if (raw === undefined || raw === null) return 0;
  const normalized = String(raw).replace(/,/g, '.');
  const match = normalized.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) return 0;
  return /\bmg\b/i.test(normalized) ? value / 1000 : value;
}

function formatScaledGram(raw: unknown, factor: number, defaultGram: number): string {
  const perServing = parseGramValue(raw) || defaultGram;
  return `${formatScaledNumber(perServing * factor)} g`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mengecek apakah nama bahan resep cocok dengan daftar bahan yang dimiliki di dapur.
 */
function isIngredientInPantry(itemName: string, pantry: string[]): boolean {
  const normItem = itemName.toLowerCase().trim();
  if (!normItem || pantry.length === 0) return false;

  return pantry.some(entry => {
    const normEntry = entry.toLowerCase().trim();
    if (!normEntry) return false;
    if (normItem === normEntry) return true;
    const entryInItem = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(normEntry)}(?:$|[^a-z0-9])`, 'i');
    if (entryInItem.test(normItem)) return true;
    if (normItem.length >= 3) {
      const itemInEntry = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(normItem)}(?:$|[^a-z0-9])`, 'i');
      if (itemInEntry.test(normEntry)) return true;
    }
    return false;
  });
}

function getPlaceStartingPrice(place: CulinaryPlace): number | null {
  return getStartingMealPrice(place);
}

function formatRupiah(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

interface RecipeSectionProps {
  onGoToMap: () => void;
  onGoHome?: () => void;
  onSelectMapPlace?: (place: CulinaryPlace) => void;
  onOpenApiKeyModal?: () => void;
  currentUser?: User | null;
  onRequireLogin?: () => void;
  initialRecipe?: Recipe | null;
  initialIngredients?: string[] | null;
}

const CATEGORY_OPTIONS: Array<{ label: string; value: RecipeCategoryTag }> = [
  { label: 'Semua Resep', value: 'Semua Resep' },
  { label: 'Menu Cepat (< 20 Mnt)', value: '⚡ Menu Cepat (< 20 Mnt)' },
  { label: 'Masakan Rumahan', value: '🏠 Masakan Rumahan' },
  { label: 'Hemat / Tanggal Tua', value: '💰 Hemat / Tanggal Tua' },
  { label: 'Sehat & Sayur', value: '🥗 Sehat & Sayur' }
];

const VALID_CATEGORY_VALUES = new Set<RecipeCategoryTag>(CATEGORY_OPTIONS.map(opt => opt.value));

interface RecipeStudioSession {
  activeIngredients: string[];
  recipes: Recipe[];
  selectedRecipeId: string;
  activeCategory: RecipeCategoryTag;
  detectionResult: IngredientDetectionResult | null;
  ingredientImages: GeneratedIngredientImage[];
  activeImageId: string | null;
}

function readRecipeStudioSession(): RecipeStudioSession | null {
  const raw = safeGetItem(RECIPE_STUDIO_SESSION_KEY, true);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RecipeStudioSession> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const activeIngredients = Array.isArray(parsed.activeIngredients)
      ? parsed.activeIngredients.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    const recipes = Array.isArray(parsed.recipes)
      ? parsed.recipes
          .filter(
            (r): r is Recipe =>
              Boolean(r && typeof r === 'object' && typeof r.id === 'string' && typeof r.title === 'string')
          )
          .map(ensureRecipeDetails)
      : [];
    const selectedRecipeId =
      typeof parsed.selectedRecipeId === 'string' ? parsed.selectedRecipeId : '';
    const activeCategory =
      typeof parsed.activeCategory === 'string' &&
      VALID_CATEGORY_VALUES.has(parsed.activeCategory as RecipeCategoryTag)
        ? (parsed.activeCategory as RecipeCategoryTag)
        : 'Semua Resep';
    const detectionResult =
      parsed.detectionResult && typeof parsed.detectionResult === 'object'
        ? (parsed.detectionResult as IngredientDetectionResult)
        : null;
    const ingredientImages = Array.isArray(parsed.ingredientImages)
      ? parsed.ingredientImages
          .filter(
            (img): img is GeneratedIngredientImage =>
              Boolean(img && typeof img === 'object' && typeof img.id === 'string')
          )
          .map(img => ({
            ...img,
            imageUrl:
              typeof img.imageUrl === 'string' && img.imageUrl.trim()
                ? img.imageUrl
                : FALLBACK_UPLOAD_SVG
          }))
      : [];
    const activeImageId = typeof parsed.activeImageId === 'string' ? parsed.activeImageId : null;

    return {
      activeIngredients,
      recipes,
      selectedRecipeId,
      activeCategory,
      detectionResult,
      ingredientImages,
      activeImageId
    };
  } catch {
    return null;
  }
}

export const RecipeSection: React.FC<RecipeSectionProps> = ({
  onGoToMap,
  onGoHome,
  onSelectMapPlace,
  onOpenApiKeyModal,
  currentUser,
  onRequireLogin,
  initialRecipe,
  initialIngredients
}) => {
  const hasExplicitInitialProp =
    Boolean(initialRecipe) || Boolean(initialIngredients && initialIngredients.length > 0);
  const [initialSession] = useState<RecipeStudioSession | null>(() =>
    hasExplicitInitialProp ? null : readRecipeStudioSession()
  );

  // Daftar Bahan Makanan di Dapur
  const [activeIngredients, setActiveIngredients] = useState<string[]>(() =>
    initialIngredients && initialIngredients.length > 0
      ? initialIngredients
      : initialSession?.activeIngredients ?? []
  );
  const [inputVal, setInputVal] = useState('');
  const [activeCategory, setActiveCategory] = useState<RecipeCategoryTag>(
    () => initialSession?.activeCategory ?? 'Semua Resep'
  );

  // State Hasil Resep & Pesan Umpan Balik
  const [loading, setLoading] = useState(false);
  const [recipes, setRecipes] = useState<Recipe[]>(() =>
    initialRecipe
      ? [ensureRecipeDetails(initialRecipe)]
      : initialSession?.recipes ?? []
  );
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>(() =>
    initialRecipe
      ? initialRecipe.id
      : initialSession?.selectedRecipeId ?? ''
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiStatusNotice, setAiStatusNotice] = useState<AiFallbackNotice | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // State Unggah Foto Bahan & Deteksi Kesegaran + Resep
  const [ingredientImages, setIngredientImages] = useState<GeneratedIngredientImage[]>(
    () => initialSession?.ingredientImages ?? []
  );
  const [activeImageId, setActiveImageId] = useState<string | null>(
    () => initialSession?.activeImageId ?? null
  );
  const [readingImages, setReadingImages] = useState(false);
  const [detectingImage, setDetectingImage] = useState(false);
  const [detectionResult, setDetectionResult] = useState<IngredientDetectionResult | null>(
    () => initialSession?.detectionResult ?? null
  );
  const [photoReminder, setPhotoReminder] = useState<{
    title: string;
    message: string;
    tone: 'warning' | 'error';
    targetImageId?: string;
  } | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ingredientInputRef = useRef<HTMLInputElement | null>(null);
  const recipeDetailRef = useRef<HTMLDivElement>(null);

  const isMountedRef = useRef(true);
  const recipeReqIdRef = useRef(0);
  const visionReqIdRef = useRef(0);
  const prevUserRef = useRef<User | null | undefined>(currentUser);
  const [storageSyncTick, setStorageSyncTick] = useState(0);

  // Bersihkan sesi studio resep saat pengguna logout (transisi non-null -> null)
  useEffect(() => {
    const prevUser = prevUserRef.current;
    prevUserRef.current = currentUser;
    if (prevUser && !currentUser) {
      safeRemoveItem(RECIPE_STUDIO_SESSION_KEY, true);
      setActiveIngredients([]);
      setRecipes([]);
      setSelectedRecipeId('');
      setActiveCategory('Semua Resep');
      setDetectionResult(null);
      setIngredientImages([]);
      setActiveImageId(null);
    }
  }, [currentUser]);

  // Persist state studio resep ke sessionStorage agar tetap terjaga saat pindah halaman
  useEffect(() => {
    const hasState =
      activeIngredients.length > 0 ||
      recipes.length > 0 ||
      Boolean(selectedRecipeId) ||
      activeCategory !== 'Semua Resep' ||
      Boolean(detectionResult) ||
      ingredientImages.length > 0;

    if (!hasState) {
      safeRemoveItem(RECIPE_STUDIO_SESSION_KEY, true);
      return;
    }

    const fullPayload: RecipeStudioSession = {
      activeIngredients,
      recipes,
      selectedRecipeId,
      activeCategory,
      detectionResult,
      ingredientImages,
      activeImageId
    };

    const savedFull = safeSetItem(RECIPE_STUDIO_SESSION_KEY, JSON.stringify(fullPayload), true);
    if (!savedFull) {
      // Guard QuotaExceededError: hapus pratinjau base64 besar terlebih dahulu
      const lightImages = ingredientImages.map(img => ({
        ...img,
        imageUrl: img.imageUrl.startsWith('data:') && img.imageUrl.length > 2048 ? '' : img.imageUrl
      }));
      const savedLight = safeSetItem(
        RECIPE_STUDIO_SESSION_KEY,
        JSON.stringify({ ...fullPayload, ingredientImages: lightImages }),
        true
      );
      if (!savedLight) {
        safeSetItem(
          RECIPE_STUDIO_SESSION_KEY,
          JSON.stringify({
            activeIngredients,
            recipes,
            selectedRecipeId,
            activeCategory,
            detectionResult: null,
            ingredientImages: [],
            activeImageId: null
          } satisfies RecipeStudioSession),
          true
        );
      }
    }
  }, [
    activeIngredients,
    recipes,
    selectedRecipeId,
    activeCategory,
    detectionResult,
    ingredientImages,
    activeImageId
  ]);

// State Favorit (FR-05 / UC-05)
const [favoriteIds, setFavoriteIds] = useState<string[]>([]);

  useEffect(() => {
    isMountedRef.current = true;
    const syncListener = (event?: Event) => {
      if (!isMountedRef.current) return;
      const scope = (event as CustomEvent<{ scope?: string }> | undefined)?.detail?.scope;
      if (
        !scope ||
        scope === 'places' ||
        scope === 'apikey' ||
        scope === 'favorites' ||
        scope === 'all'
      ) {
        setStorageSyncTick(t => t + 1);
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === STORAGE_KEYS.PLACES ||
        e.key === STORAGE_KEYS.GEMINI_API_KEY ||
        e.key === STORAGE_KEYS.GEMINI_LOCAL_MODE ||
        e.key === STORAGE_KEYS.FAVORITE_RECIPES
      ) {
        syncListener();
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(STORAGE_SYNC_EVENT, syncListener);
    return () => {
      isMountedRef.current = false;
      recipeReqIdRef.current += 1;
      visionReqIdRef.current += 1;
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(STORAGE_SYNC_EVENT, syncListener);
    };
  }, []);

  const isStudioBusy = readingImages || detectingImage || loading;

  const openFilePicker = (targetIdToReplace?: string | null) => {
    if (isStudioBusy) return;
    setReplaceTargetId(targetIdToReplace ?? null);
    fileInputRef.current?.click();
  };

  const activeImage =
    ingredientImages.find(img => img.id === activeImageId) ?? ingredientImages[0] ?? null;
  const activeImageIndex = activeImage
    ? ingredientImages.findIndex(img => img.id === activeImage.id)
    : -1;

  const combinedTargetIngredients = (() => {
    const seen = new Set<string>();
    const combined: string[] = [];
    for (const img of ingredientImages) {
      for (const item of img.targetIngredients) {
        const key = item.trim().toLowerCase();
        if (key && !seen.has(key)) {
          seen.add(key);
          combined.push(item);
        }
      }
    }
    return combined;
  })();

  // State Checklist Bahan & Langkah Interaktif (scoped by recipe id)
  const [checkedIngredients, setCheckedIngredients] = useState<Record<string, boolean>>({});
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});
  const [copiedIngredients, setCopiedIngredients] = useState(false);

  const filteredRecipes = useMemo(
    () => filterRecipesByCategory(recipes, activeCategory),
    [recipes, activeCategory]
  );
  const rawFeaturedRecipe = useMemo<Recipe | undefined>(
    () => filteredRecipes.find(r => r.id === selectedRecipeId) || filteredRecipes[0],
    [filteredRecipes, selectedRecipeId]
  );
  const featuredRecipe = useMemo<Recipe | undefined>(
    () => (rawFeaturedRecipe ? ensureRecipeDetails(rawFeaturedRecipe) : undefined),
    [rawFeaturedRecipe]
  );

  const clampServings = (raw?: number): number => {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) return 2;
    return Math.min(MAX_PORTION_COUNT, Math.max(1, Math.round(raw)));
  };

  const baseServings = clampServings(featuredRecipe?.servings);
  const [portionCount, setPortionCount] = useState<number>(baseServings);
  const [portionInput, setPortionInput] = useState<string>(String(baseServings));

  useEffect(() => {
    const initialServings = clampServings(featuredRecipe?.servings);
    setPortionCount(initialServings);
    setPortionInput(String(initialServings));
  }, [featuredRecipe?.id, featuredRecipe?.servings]);

  const scrollToRecipeDetail = () => {
    if (typeof recipeDetailRef.current?.scrollIntoView === 'function') {
      recipeDetailRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const selectRecipeAndResetPortions = (targetRecipe: Recipe, resetFilter = false) => {
    if (resetFilter) {
      setActiveCategory('Semua Resep');
    }
    setSelectedRecipeId(targetRecipe.id);
    const nextServings = clampServings(targetRecipe.servings);
    setPortionCount(nextServings);
    setPortionInput(String(nextServings));
    scrollToRecipeDetail();
  };

  useEffect(() => {
    if (initialRecipe) {
      const detailed = ensureRecipeDetails(initialRecipe);
      setRecipes(prev =>
        prev.some(r => r.id === detailed.id)
          ? prev.map(r => (r.id === detailed.id ? detailed : r))
          : [detailed, ...prev]
      );
      selectRecipeAndResetPortions(detailed, true);
    }
  }, [initialRecipe]);

  useEffect(() => {
    if (initialIngredients && initialIngredients.length > 0) {
      setActiveIngredients(initialIngredients);
      showToast(
        `${initialIngredients.length} bahan dari Stok Kulkas siap diracik! Klik "Racik Resep AI".`
      );
    }
  }, [initialIngredients]);

  const handlePortionStep = (nextCount: number) => {
    const clamped = Math.min(MAX_PORTION_COUNT, Math.max(1, Math.round(nextCount)));
    setPortionCount(clamped);
    setPortionInput(String(clamped));
  };

  const handlePortionInputChange = (rawValue: string) => {
    const trimmed = rawValue.trim();
    if (!/^\d*$/.test(trimmed)) return;
    setPortionInput(trimmed);
    if (!trimmed) return;
    const parsed = parseInt(trimmed, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      const clamped = Math.min(MAX_PORTION_COUNT, parsed);
      setPortionCount(clamped);
      if (clamped !== parsed) {
        setPortionInput(String(clamped));
      }
    }
  };

  const handlePortionInputBlur = () => {
    const parsed = parseInt(portionInput, 10);
    const validCount =
      Number.isFinite(parsed) && parsed >= 1
        ? Math.min(MAX_PORTION_COUNT, parsed)
        : portionCount;
    setPortionCount(validCount);
    setPortionInput(String(validCount));
  };

useEffect(() => {
  if (!currentUser) {
    setFavoriteIds([]);
    return;
  }
  let cancelled = false;
  apiRequest<{ success: boolean; recipes?: Recipe[] }>('/api/v1/favorites/recipes').then(res => {
    if (!cancelled && res.ok && Array.isArray(res.data?.recipes)) {
      setFavoriteIds(res.data.recipes.map(r => r.id));
    }
  });
  return () => {
    cancelled = true;
  };
}, [currentUser]);

const isFavorited = (id: string) => favoriteIds.includes(id);

const togglingFavIdsRef = useRef<Set<string>>(new Set());

const handleToggleFavorite = async (recipe: Recipe) => {
  if (!currentUser) {
    setErrorMessage('Silakan login terlebih dahulu untuk menyimpan resep favorit');
    if (onRequireLogin) onRequireLogin();
    return;
  }
  if (togglingFavIdsRef.current.has(recipe.id)) return;
  togglingFavIdsRef.current.add(recipe.id);
  try {
    const res = await apiRequest<{ success: boolean; favorited?: boolean }>('/api/v1/favorites/recipes/toggle', {
      method: 'POST',
      body: JSON.stringify({ recipe })
    });
    if (!res.ok) {
      setErrorMessage(res.error || 'Gagal menyimpan resep ke favorit');
      return;
    }
    const isNowFav = Boolean(res.data?.favorited);
    setFavoriteIds(prev =>
      isNowFav ? Array.from(new Set([...prev, recipe.id])) : prev.filter(id => id !== recipe.id)
    );
    showToast(isNowFav ? 'Resep berhasil disimpan ke favorit!' : 'Resep dihapus dari favorit');
  } finally {
    togglingFavIdsRef.current.delete(recipe.id);
  }
};

  const quickSuggestions = ['Tempe', 'Daun Bawang', 'Cabai Rawit', 'Kecap Manis', 'Buncis'];

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    if (!isMountedRef.current) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setToastMessage(null);
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const [livePlaces, setLivePlaces] = useState<CulinaryPlace[]>(() => INITIAL_PLACES);

useEffect(() => {
  let cancelled = false;
  apiRequest<{ success: boolean; places?: CulinaryPlace[] }>('/api/v1/places').then(res => {
    if (!cancelled && res.ok && Array.isArray(res.data?.places)) {
      setLivePlaces(res.data.places);
    }
  });
  return () => {
    cancelled = true;
  };
}, [storageSyncTick]);

  const nearbyAffordablePlaces = useMemo(() => {
    const allPlaces = livePlaces;
    const affordable = allPlaces.filter(p => p.priceRange !== 'Mahal');
    const candidates = affordable.length >= 2 ? affordable : allPlaces;
    return candidates
      .map(place => ({
        place,
        distanceKm: isValidCoordinate(place.lat, place.lng)
          ? calculateDistance(DEFAULT_USER_COORDS.lat, DEFAULT_USER_COORDS.lng, place.lat, place.lng)
          : Number.POSITIVE_INFINITY,
        startingPrice: getPlaceStartingPrice(place)
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 2);
  }, [livePlaces]);

  const handleAddIngredient = (rawItem: string) => {
    setErrorMessage(null);
    const result = addIngredientsToList(activeIngredients, rawItem);
    if (result.error) {
      setErrorMessage(result.error);
      if (result.duplicate && result.added.length === 0) {
        setInputVal('');
      }
      return;
    }
    setActiveIngredients(result.updated);
    setInputVal('');
  };

  const handleRemoveIngredient = (itemToRemove: string) => {
    setErrorMessage(null);
    const next = activeIngredients.filter(i => i !== itemToRemove);
    setActiveIngredients(next);
    if (next.length === 0) {
      setRecipes([]);
      setSelectedRecipeId('');
      setActiveCategory('Semua Resep');
      setDetectionResult(null);
      setIngredientImages([]);
      setActiveImageId(null);
      safeRemoveItem(RECIPE_STUDIO_SESSION_KEY, true);
    }
  };

  const handleClearIngredients = () => {
    setErrorMessage(null);
    setAiStatusNotice(null);
    setActiveIngredients([]);
    setRecipes([]);
    setSelectedRecipeId('');
    setActiveCategory('Semua Resep');
    setDetectionResult(null);
    setIngredientImages([]);
    setActiveImageId(null);
    safeRemoveItem(RECIPE_STUDIO_SESSION_KEY, true);
  };

  const handleGenerate = async () => {
    if (isStudioBusy) return;
    setErrorMessage(null);

    let ingredientsToUse = activeIngredients;

    if (inputVal.trim()) {
      const res = addIngredientsToList(activeIngredients, inputVal);
      if (res.error && res.added.length === 0) {
        setErrorMessage(res.error);
        if (res.duplicate) {
          setInputVal('');
        }
        return;
      }
      ingredientsToUse = res.updated;
      setActiveIngredients(res.updated);
      setInputVal('');
    }

    if (ingredientsToUse.length === 0) {
      setErrorMessage('Silakan masukkan minimal satu bahan makanan');
      return;
    }

    const reqId = ++recipeReqIdRef.current;
    visionReqIdRef.current += 1;
    setLoading(true);
    try {
      const rawResults = await generateRecipesWithAI(ingredientsToUse);
      if (!isMountedRef.current || recipeReqIdRef.current !== reqId) return;
      const results = rawResults.map(ensureRecipeDetails);
      setRecipes(results);
      setAiStatusNotice(getLastAiFallbackNotice());
      if (results.length > 0) {
        selectRecipeAndResetPortions(results[0], true);
      } else {
        setActiveCategory('Semua Resep');
      }
      showToast('Rekomendasi resep berhasil disusun berdasarkan bahan Anda!');
    } catch (err) {
      if (!isMountedRef.current || recipeReqIdRef.current !== reqId) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke layanan rekomendasi, silakan coba beberapa saat lagi';
      setErrorMessage(msg);
    } finally {
      if (isMountedRef.current && recipeReqIdRef.current === reqId) {
        setLoading(false);
      }
    }
  };

  const handleDetectAndCook = async (
    imagesToDetect?: GeneratedIngredientImage | GeneratedIngredientImage[]
  ) => {
    if (isStudioBusy) return;
    const targetImages = imagesToDetect
      ? Array.isArray(imagesToDetect)
        ? imagesToDetect
        : [imagesToDetect]
      : ingredientImages;

    if (targetImages.length === 0) {
      setErrorMessage('Silakan unggah foto bahan masakan terlebih dahulu');
      return;
    }

    const reqId = ++visionReqIdRef.current;
    const recipeReqId = ++recipeReqIdRef.current;
    setErrorMessage(null);
    setPhotoReminder(null);
    setDetectingImage(true);
    try {
      const { detection, recipes: detectedRecipes } =
        await detectAndGenerateRecipesFromImage(targetImages);
      if (
        !isMountedRef.current ||
        visionReqIdRef.current !== reqId ||
        recipeReqIdRef.current !== recipeReqId
      ) {
        return;
      }
      const detailed = detectedRecipes.map(ensureRecipeDetails);
      setDetectionResult(detection);
      setAiStatusNotice(getLastAiFallbackNotice());
      setActiveIngredients(detection.detectedIngredients);
      setRecipes(detailed);
      if (detailed.length > 0) {
        selectRecipeAndResetPortions(detailed[0], true);
      } else {
        setActiveCategory('Semua Resep');
      }
      showToast(
        targetImages.length > 1
          ? `Berhasil menganalisis ${targetImages.length} foto bahan & menyusun resep!`
          : 'Berhasil menganalisis kesegaran bahan & menyusun resep!'
      );
    } catch (err) {
      if (!isMountedRef.current || visionReqIdRef.current !== reqId) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mendeteksi foto bahan masakan, silakan coba beberapa saat lagi';
      const isGuardrail = err instanceof CulinaryGuardrailError;
      setPhotoReminder({
        tone: 'error',
        title: isGuardrail
          ? 'Foto bukan bahan masakan'
          : !hasActiveGeminiConnection()
          ? 'Deteksi Foto Memerlukan Kunci API atau Deskripsi'
          : 'Deteksi Foto Gagal',
        message: isGuardrail
          ? /ganti/i.test(msg)
            ? msg
            : `${msg} Silakan ganti atau hapus foto yang bukan bahan masakan.`
          : msg,
        targetImageId: targetImages.length === 1 ? targetImages[0].id : activeImage?.id
      });
    } finally {
      if (isMountedRef.current && visionReqIdRef.current === reqId) {
        setDetectingImage(false);
      }
    }
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error(`Gagal membaca file ${file.name}`));
      reader.readAsDataURL(file);
    });

  const compressImageDataUrlIfNeeded = (
    dataUrl: string,
    maxDim = 1024,
    quality = 0.82
  ): Promise<string> => {
    if (!dataUrl || dataUrl.length <= 350_000 || typeof document === 'undefined') {
      return Promise.resolve(dataUrl);
    }
    return new Promise(resolve => {
      const img = new Image();
      const fallbackTimer = window.setTimeout(() => resolve(dataUrl), 1500);
      img.onload = () => {
        window.clearTimeout(fallbackTimer);
        try {
          const width = img.naturalWidth || img.width;
          const height = img.naturalHeight || img.height;
          if (!width || !height) {
            resolve(dataUrl);
            return;
          }
          const scale = Math.min(1, maxDim / Math.max(width, height));
          const targetW = Math.max(1, Math.round(width * scale));
          const targetH = Math.max(1, Math.round(height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed && compressed.length < dataUrl.length ? compressed : dataUrl);
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => {
        window.clearTimeout(fallbackTimer);
        resolve(dataUrl);
      };
      img.src = dataUrl;
    });
  };

  const isSupportedImageFile = (file: File): boolean => {
    const type = (file.type || '').toLowerCase().trim();
    if (type) {
      return ALLOWED_IMAGE_MIME_TYPES.has(type);
    }
    return ALLOWED_IMAGE_EXT_REGEX.test(file.name || '');
  };

  const handleUploadCustomImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    e.target.value = '';
    const targetReplaceId = replaceTargetId;
    setReplaceTargetId(null);

    if (selectedFiles.length === 0 || isStudioBusy) return;
    setErrorMessage(null);
    setPhotoReminder(null);

    const remainingSlots = targetReplaceId
      ? 1
      : Math.max(0, MAX_INGREDIENT_IMAGES - ingredientImages.length);

    if (!targetReplaceId && remainingSlots === 0) {
      setPhotoReminder({
        tone: 'warning',
        title: 'Batas maksimal foto tercapai',
        message: `Maksimal ${MAX_INGREDIENT_IMAGES} foto bahan. Hapus salah satu foto terlebih dahulu sebelum menambah foto baru.`
      });
      return;
    }

    const filesToProcess = targetReplaceId
      ? selectedFiles.slice(0, 1)
      : selectedFiles.slice(0, remainingSlots);
    const wasTruncatedByLimit = !targetReplaceId && selectedFiles.length > remainingSlots;

    const maxFileSizeBytes = 10 * 1024 * 1024;
    const preparedMeta: Array<{
      file: File;
      prompt: string;
      inferredIngredients: string[];
    }> = [];

    for (const file of filesToProcess) {
      if (!isSupportedImageFile(file)) {
        const msg = `File '${file.name}' bukan file gambar yang didukung.`;
        setPhotoReminder({
          tone: 'error',
          title: 'Format Foto Tidak Didukung',
          message: `${msg} Silakan unggah foto bahan masakan (JPG, PNG, atau WebP).`
        });
        return;
      }

      if (file.size > maxFileSizeBytes) {
        const msg = `Ukuran file '${file.name}' melebihi batas 10 MB.`;
        setPhotoReminder({
          tone: 'error',
          title: 'Ukuran Foto Melebihi Batas',
          message: `${msg} Silakan pilih foto dengan ukuran lebih kecil.`
        });
        return;
      }

      const rawBaseName = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim();
      const isGenericFileName = isGenericCameraFileName(file.name);
      const nonContainerTokens = rawBaseName
        .split(/\s+/)
        .filter(tok => tok && !CONTAINER_FILENAME_WORDS.has(tok.toLowerCase()));
      const isOnlyContainerWords =
        rawBaseName.length > 0 && nonContainerTokens.length === 0;

      let inferredIngredients: string[] = [];
      if (rawBaseName && !isGenericFileName && !isOnlyContainerWords) {
        try {
          inferredIngredients = extractIngredientsFromPrompt(rawBaseName);
        } catch (err) {
          if (err instanceof CulinaryGuardrailError) {
            setPhotoReminder({
              tone: 'error',
              title: 'Foto bukan bahan masakan',
              message: `${err.message} Silakan ganti dengan foto bahan masakan.`
            });
            return;
          }
          inferredIngredients = [];
        }
      }

      preparedMeta.push({
        file,
        prompt:
          inferredIngredients.length > 0
            ? `Foto bahan: ${inferredIngredients.join(', ')}`
            : `Foto unggahan: ${file.name}`,
        inferredIngredients
      });
    }

    const reqId = ++visionReqIdRef.current;
    setReadingImages(true);
    try {
      const rawUrls = await Promise.all(preparedMeta.map(item => readFileAsDataUrl(item.file)));
      const dataUrls = await Promise.all(
        rawUrls.map(url => (url ? compressImageDataUrlIfNeeded(url) : ''))
      );
      if (!isMountedRef.current || visionReqIdRef.current !== reqId) return;

      const now = Date.now();
      const uploadedItems: GeneratedIngredientImage[] = [];

      dataUrls.forEach((dataUrl, idx) => {
        if (!dataUrl) return;
        const meta = preparedMeta[idx];
        uploadedItems.push({
          id: `img-upload-${now}-${idx}`,
          prompt: meta.prompt,
          imageUrl: dataUrl,
          targetIngredients: meta.inferredIngredients,
          createdAt: new Date().toISOString(),
          engineName: 'Foto Unggahan Pengguna',
          stylePreset: 'Foto Kamera / Galeri'
        });
      });

      if (uploadedItems.length === 0) return;

      const hasUnidentifiedUpload = uploadedItems.some(item => item.targetIngredients.length === 0);
      const hasVisionApiKey = hasActiveGeminiConnection();

      let committedItems = uploadedItems;
      if (hasUnidentifiedUpload && hasVisionApiKey) {
        setReadingImages(false);
        setDetectingImage(true);
        try {
          const check = await detectIngredientsFromImage(uploadedItems);
          if (!isMountedRef.current || visionReqIdRef.current !== reqId) return;
          committedItems = uploadedItems.map(item =>
            item.targetIngredients.length === 0
              ? {
                  ...item,
                  targetIngredients: check.detectedIngredients,
                  prompt: `Foto bahan: ${check.detectedIngredients.join(', ')}`
                }
              : item
          );
        } catch (err) {
          if (!isMountedRef.current || visionReqIdRef.current !== reqId) return;
          const msg =
            err instanceof Error
              ? err.message
              : 'Foto yang diunggah bukan merupakan bahan masakan.';
          const isGuardrail = err instanceof CulinaryGuardrailError;
          setPhotoReminder({
            tone: 'error',
            title: isGuardrail ? 'Foto bukan bahan masakan' : 'Verifikasi Foto Gagal',
            message: isGuardrail
              ? /ganti/i.test(msg)
                ? msg
                : `${msg} Silakan ganti dengan foto bahan masakan.`
              : msg,
            targetImageId: targetReplaceId || undefined
          });
          return;
        } finally {
          if (isMountedRef.current && visionReqIdRef.current === reqId) {
            setDetectingImage(false);
          }
        }
      }

      setDetectionResult(null);
      setIngredientImages(prev =>
        targetReplaceId
          ? prev
              .flatMap(item => (item.id === targetReplaceId ? committedItems : [item]))
              .slice(0, MAX_INGREDIENT_IMAGES)
          : [...prev, ...committedItems].slice(0, MAX_INGREDIENT_IMAGES)
      );
      const lastUploadedId = committedItems[committedItems.length - 1].id;
      setActiveImageId(lastUploadedId);

      if (hasUnidentifiedUpload && !hasVisionApiKey) {
        setPhotoReminder({
          tone: 'warning',
          title: 'Periksa kembali foto yang diunggah',
          message:
            'Isi foto belum dapat dipastikan sebagai bahan masakan (API Vision belum aktif & nama file tidak mencantumkan bahan). Jika foto ini bukan bahan masakan, silakan ganti fotonya atau aktifkan Kunci API.',
          targetImageId: committedItems.length === 1 ? lastUploadedId : undefined
        });
      } else {
        setPhotoReminder(null);
        const truncateNote = wasTruncatedByLimit
          ? ` (dibatasi maksimal ${MAX_INGREDIENT_IMAGES} foto)`
          : '';
        showToast(
          committedItems.length > 1
            ? `${committedItems.length} foto berhasil dimuat${truncateNote}! Klik Deteksi Foto untuk analisis & resep.`
            : `Foto bahan berhasil dimuat${truncateNote}! Klik Deteksi Foto untuk analisis kesegaran & resep.`
        );
      }
    } catch (err) {
      if (!isMountedRef.current || visionReqIdRef.current !== reqId) return;
      setPhotoReminder({
        tone: 'error',
        title: 'Gagal Memuat Foto',
        message: err instanceof Error ? err.message : 'Gagal memuat foto bahan masakan.'
      });
    } finally {
      if (isMountedRef.current && visionReqIdRef.current === reqId) {
        setReadingImages(false);
      }
    }
  };

  const handleRemoveImage = (idToRemove: string) => {
    if (isStudioBusy) return;
    visionReqIdRef.current += 1;
    setErrorMessage(null);
    setPhotoReminder(null);
    setDetectionResult(null);
    const updated = ingredientImages.filter(img => img.id !== idToRemove);
    setIngredientImages(updated);
    if (activeImageId === idToRemove) {
      setActiveImageId(updated[0]?.id ?? null);
    }
  };

  const handleClearAllImages = () => {
    if (isStudioBusy) return;
    visionReqIdRef.current += 1;
    setErrorMessage(null);
    setPhotoReminder(null);
    setDetectionResult(null);
    setIngredientImages([]);
    setActiveImageId(null);
  };

  const toggleIngredientCheck = (recipeId: string, idx: number) => {
    const key = `${recipeId}:${idx}`;
    setCheckedIngredients(prev => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  const toggleStepCheck = (recipeId: string, stepIndex: number) => {
    const key = `${recipeId}:${stepIndex}`;
    setCheckedSteps(prev => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  const portionRatio = portionCount / baseServings;

  const handleCopyIngredients = async () => {
    if (!featuredRecipe?.detailedIngredients?.length) return;
    const effectiveCount = portionCount;
    setPortionInput(String(effectiveCount));
    const ratioForCopy = effectiveCount / baseServings;
    const text = [
      `Bahan ${featuredRecipe.title} (${effectiveCount} porsi):`,
      ...featuredRecipe.detailedIngredients.map(
        item => `- ${item.name}: ${scaleIngredientAmount(item.amount, ratioForCopy)}`
      )
    ].join('\n');

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedIngredients(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedIngredients(false), 2000);
        showToast('Daftar bahan berhasil disalin!');
      } else {
        showToast('Fitur salin otomatis tidak didukung pada browser ini.');
      }
    } catch {
      showToast('Gagal menyalin daftar bahan ke clipboard.');
    }
  };

  const secondaryRecipes: Recipe[] = featuredRecipe
    ? filteredRecipes.filter(r => r.id !== featuredRecipe.id).map(ensureRecipeDetails)
    : [];

  // Kalkulasi progres & nutrisi untuk resep aktif
  const detailedIngredientsList = useMemo(
    () => featuredRecipe?.detailedIngredients || [],
    [featuredRecipe]
  );
  const totalIngredientsCount = detailedIngredientsList.length;
  const checkedIngredientsCount = featuredRecipe
    ? detailedIngredientsList.filter(
        (_item, idx) => Boolean(checkedIngredients[`${featuredRecipe.id}:${idx}`])
      ).length
    : 0;
  const matchedInPantryCount = detailedIngredientsList.filter(item =>
    isIngredientInPantry(item.name, activeIngredients)
  ).length;

  const totalStepsCount = featuredRecipe?.steps.length || 0;
  const completedStepsCount = featuredRecipe
    ? featuredRecipe.steps.filter((_, idx) =>
        Boolean(checkedSteps[`${featuredRecipe.id}:${idx}`])
      ).length
    : 0;

  const caloriesPerServing =
    featuredRecipe?.nutritionFacts?.calories ?? featuredRecipe?.caloriesApprox ?? 240;
  const totalScaledCalories = Math.round(caloriesPerServing * portionCount);

  const proteinGrams = parseGramValue(featuredRecipe?.nutritionFacts?.protein || '14 g');
  const carbsGrams = parseGramValue(featuredRecipe?.nutritionFacts?.carbs || '12 g');
  const fatGrams = parseGramValue(featuredRecipe?.nutritionFacts?.fat || '16 g');
  const macroTotal = proteinGrams + carbsGrams + fatGrams;
  const proteinPct = macroTotal > 0 ? Math.round((proteinGrams / macroTotal) * 100) : 34;
  const carbsPct =
    macroTotal > 0 ? Math.min(100 - proteinPct, Math.round((carbsGrams / macroTotal) * 100)) : 33;
  const fatPct = macroTotal > 0 ? Math.max(0, 100 - proteinPct - carbsPct) : 33;

  const activeCategoryLabel =
    CATEGORY_OPTIONS.find(c => c.value === activeCategory)?.label || 'Semua Resep';
  
  // Mode Panduan Memasak Berkelanjutan (1 Tombol Mulai + Auto-Lanjut + Selesai Lebih Cepat)
  const [activeTimer, setActiveTimer] = useState<{
    recipeId: string;
    stepIndex: number;
    stepKey: string;
    totalSeconds: number;
    remainingSeconds: number;
    running: boolean;
  } | null>(null);
  const handledTimerCompletionRef = useRef<string | null>(null);

  const playKitchenChime = () => {
    try {
      const win = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const AudioCtx = win.AudioContext || win.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [880, 1174.66];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = ctx.currentTime + idx * 0.16;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        if (idx === notes.length - 1) {
          osc.onended = () => {
            void ctx.close().catch(() => {});
          };
        }
        osc.start(start);
        osc.stop(start + 0.26);
      });
    } catch {
      // Aman di browser/jsdom tanpa Web Audio
    }
  };

  const startGuidedStep = (recipe: Recipe, stepIdx: number) => {
    if (stepIdx < 0 || stepIdx >= recipe.steps.length) {
      setActiveTimer(null);
      return;
    }
    const dur = estimateStepDuration(recipe.steps[stepIdx]);
    const stepKey = `${recipe.id}:${stepIdx}`;
    handledTimerCompletionRef.current = null;
    setActiveTimer({
      recipeId: recipe.id,
      stepIndex: stepIdx,
      stepKey,
      totalSeconds: dur.minutes * 60,
      remainingSeconds: dur.minutes * 60,
      running: true
    });
  };

  const completeAndAdvanceStep = (recipe: Recipe, doneIdx: number, playAudio: boolean) => {
    if (playAudio) {
      playKitchenChime();
    }
    setCheckedSteps(prev => ({
      ...prev,
      [`${recipe.id}:${doneIdx}`]: true
    }));

    const nextIdx = doneIdx + 1;
    if (nextIdx < recipe.steps.length) {
      startGuidedStep(recipe, nextIdx);
      showToast(`Langkah ${doneIdx + 1} selesai! Lanjut ke Langkah ${nextIdx + 1}.`);
    } else {
      setActiveTimer(null);
      showToast('Semua langkah selesai! Masakan siap disajikan.');
    }
  };

  useEffect(() => {
    setActiveTimer(null);
    handledTimerCompletionRef.current = null;
  }, [featuredRecipe?.id]);

  useEffect(() => {
    if (!activeTimer || !activeTimer.running) return;
    handledTimerCompletionRef.current = null;
    const interval = setInterval(() => {
      setActiveTimer(prev => {
        if (!prev || !prev.running) return prev;
        if (prev.remainingSeconds <= 1) {
          return { ...prev, remainingSeconds: 0, running: false };
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [activeTimer?.running, activeTimer?.stepKey]);

  useEffect(() => {
    if (!activeTimer || activeTimer.running || activeTimer.remainingSeconds !== 0) return;
    if (handledTimerCompletionRef.current === activeTimer.stepKey) return;
    handledTimerCompletionRef.current = activeTimer.stepKey;

    if (featuredRecipe && featuredRecipe.id === activeTimer.recipeId) {
      completeAndAdvanceStep(featuredRecipe, activeTimer.stepIndex, true);
    } else {
      setActiveTimer(null);
    }
  }, [activeTimer, featuredRecipe]);

  const formatTimerSeconds = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Kalkulasi Keputusan Cerdas BEMAS: Masak Sendiri vs Beli di Sekitar
  const buyVsCook = useMemo(() => {
    if (!featuredRecipe) return null;
    const enrichedIngredients = detailedIngredientsList.map((item, idx) => ({
      ...item,
      scaledAmount: scaleIngredientAmount(item.amount, portionRatio),
      isChecked: Boolean(checkedIngredients[`${featuredRecipe.id}:${idx}`]),
      inPantry: isIngredientInPantry(item.name, activeIngredients)
    }));
    return evaluateBuyVsCook({
      recipe: featuredRecipe,
      detailedIngredients: enrichedIngredients,
      portionCount,
      baseServings,
      shelfLifeEstimate: detectionResult?.shelfLifeEstimate,
      places: livePlaces,
      userCoords: DEFAULT_USER_COORDS
    });
  }, [
    featuredRecipe,
    detailedIngredientsList,
    portionRatio,
    checkedIngredients,
    activeIngredients,
    portionCount,
    baseServings,
    detectionResult?.shelfLifeEstimate,
    livePlaces
  ]);

  const handleCopyShoppingList = async () => {
    if (!buyVsCook) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(buyVsCook.shoppingListText);
        showToast('Daftar belanja bahan kurang disalin! Siap ditempel ke WhatsApp.');
      } else {
        showToast('Fitur salin otomatis tidak didukung browser ini.');
      }
    } catch {
      showToast('Gagal menyalin daftar belanja.');
    }
  };

  return (
    <div className="space-y-6 pb-28 max-w-6xl mx-auto animate-bemas-up">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-28 sm:top-20 right-4 sm:right-6 z-[70] max-w-[calc(100vw-2rem)] sm:max-w-md bg-[#1B1411] text-[#FAF6F0] text-xs px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2.5 animate-bounce-subtle"
        >
          <CheckCircle2 className="w-4 h-4 text-[#6EE7B7] shrink-0" aria-hidden="true" />
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}

      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 px-6 sm:px-8 text-xs text-[#63564F] font-medium">
        <button
          type="button"
          onClick={onGoHome}
          className="hover:text-[#1B5E43] transition-colors cursor-pointer font-medium"
        >
          Beranda
        </button>
        <ChevronRight className="w-3.5 h-3.5 text-[#63564F]/70" aria-hidden="true" />
        <span aria-current="page" className="text-[#1B5E43] font-bold">
          Resep AI • Masak Sendiri
        </span>
      </nav>

      {/* Editorial Masak Header */}
      <section
        aria-label="Studio resep Masak Sendiri"
        className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-5 relative overflow-hidden"
      >
        <div className="space-y-2 min-w-0">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] text-xs font-bold">
            <span className="w-2 h-2 rounded-full bg-[#1B5E43]" aria-hidden="true" />
            <span>Studio Dapur BEMAS</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#1B1411] tracking-tight leading-tight">
            Mau masak apa hari ini?
          </h1>
          <p className="text-xs sm:text-sm text-[#63564F] max-w-2xl leading-relaxed">
            Masukkan bahan yang tersedia di dapur atau unggah fotonya untuk cek kesegaran, estimasi biaya, dan rekomendasi resep siap masak.
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToMap}
          className="self-start md:self-auto px-5 py-2.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs sm:text-sm font-bold transition shadow-xs flex items-center gap-2 cursor-pointer shrink-0"
        >
          <MapPin className="w-4 h-4" aria-hidden="true" />
          <span>Mau Beli Jadi?</span>
        </button>
      </section>

      {/* CLEAN INPUT & PHOTO BAR */}
      <div className="bemas-card rounded-3xl p-4 sm:p-6 space-y-4">
        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#9A280A] text-xs font-semibold flex items-center gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-[#D64018]" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {aiStatusNotice &&
          (aiStatusNotice.reason === 'auth_required' ||
            aiStatusNotice.reason === 'quota_exceeded' ||
            aiStatusNotice.reason === 'unavailable') && (
            <div
              role="status"
              className="p-3 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] text-[#4A3F3A] text-xs flex flex-wrap items-center justify-between gap-2.5"
            >
              <span className="font-medium leading-relaxed">{aiStatusNotice.message}</span>
              <div className="flex items-center gap-2 shrink-0">
                {aiStatusNotice.reason === 'auth_required' && !currentUser && onRequireLogin && (
                  <button
                    type="button"
                    onClick={onRequireLogin}
                    className="px-3 py-1 rounded-full bg-[#D64018] text-white text-[11px] font-semibold cursor-pointer hover:bg-[#B83210]"
                  >
                    Masuk Akun
                  </button>
                )}
                {onOpenApiKeyModal && (
                  <button
                    type="button"
                    onClick={onOpenApiKeyModal}
                    className="px-3 py-1 rounded-full bg-white border border-[#E8DDD2] text-[#1B1411] text-[11px] font-semibold cursor-pointer hover:border-[#D64018]"
                  >
                    Atur API Key
                  </button>
                )}
              </div>
            </div>
          )}

        {/* Hidden Multi-Photo Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple={!replaceTargetId}
          aria-label="Unggah foto bahan masakan"
          onChange={handleUploadCustomImage}
          className="hidden"
        />

        {/* Main Input Row */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <input
              ref={ingredientInputRef}
              type="text"
              aria-label="Input bahan makanan"
              aria-invalid={Boolean(errorMessage)}
              value={inputVal}
              onChange={e => setInputVal(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddIngredient(inputVal);
                }
              }}
              placeholder="Ketik bahan di kulkas (contoh: telur, tahu, wortel)..."
              className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-3 text-sm text-[#1B1411] placeholder-[#63564F]/75 focus:outline-hidden focus:border-[#1B5E43] focus:bg-white font-medium transition-all"
            />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <button
              type="button"
              aria-label="+ Tambah"
              onClick={() => handleAddIngredient(inputVal)}
              className="px-4 py-3 bg-white hover:bg-[#FAF6F0] text-[#1B1411] hover:text-[#1B5E43] border border-[#E8DDD2] hover:border-[#CFE3D6] rounded-full text-xs font-bold transition-colors shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Tambah</span>
            </button>

            <button
              type="button"
              disabled={isStudioBusy}
              onClick={() => openFilePicker()}
              className="px-4 py-3 bg-[#EAF4EE] hover:bg-[#DCEFE4] text-[#1B5E43] border border-[#CFE3D6] rounded-full text-xs font-bold transition-colors shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>Unggah Foto</span>
              {ingredientImages.length > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-white border border-[#CFE3D6] text-[10px] font-extrabold text-[#1B5E43]">
                  {ingredientImages.length}/{MAX_INGREDIENT_IMAGES}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleGenerate}
              disabled={loading}
              aria-label="Cari Resep / Racik Resep AI"
              title="Cari Resep / Racik Resep AI"
              className="flex-1 sm:flex-none px-5 py-3 bg-[#1B5E43] hover:bg-[#144733] text-white rounded-full text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Meracik...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>Racik Resep AI</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Active Ingredient Tags + Clean Filter Row */}
        <div className="flex flex-col gap-3 pt-3 border-t border-[#E8DDD2]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {activeIngredients.length === 0 ? (
                <span className="text-xs text-[#63564F] italic">
                  Belum ada bahan dipilih. Ketik bahan atau unggah foto kulkas Anda.
                </span>
              ) : (
                activeIngredients.map(item => (
                  <span
                    key={item}
                    className="inline-flex items-center gap-1 bg-[#EAF4EE] border border-[#CFE3D6] pl-3 pr-1.5 py-1 rounded-full text-xs font-semibold text-[#1B1411] max-w-full"
                  >
                    <span className="break-words">{item}</span>
                    <button
                      type="button"
                      aria-label={`Hapus ${item}`}
                      onClick={() => handleRemoveIngredient(item)}
                      className="text-[#63564F] hover:text-[#D64018] cursor-pointer text-xs font-bold leading-none px-1.5 py-0.5 rounded-full"
                    >
                      ✕
                    </button>
                  </span>
                ))
              )}

              {activeIngredients.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearIngredients}
                  className="text-xs text-[#63564F] hover:text-[#D64018] font-semibold px-2 py-1 cursor-pointer inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Hapus Semua</span>
                </button>
              )}
            </div>

            {/* Saran Cepat Minimal */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[#63564F]">Tambah cepat:</span>
              {quickSuggestions.map(sug => (
                <button
                  key={sug}
                  type="button"
                  onClick={() => handleAddIngredient(sug)}
                  className="px-2.5 py-0.5 bg-white hover:bg-[#EAF4EE] border border-[#E8DDD2] hover:border-[#CFE3D6] rounded-full text-[#1B1411] font-medium cursor-pointer transition-colors"
                >
                  + {sug}
                </button>
              ))}
            </div>
          </div>

          {/* Emoji-free Category Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORY_OPTIONS.map(cat => {
              const isSelected = activeCategory === cat.value;
              return (
                <button
                  key={cat.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActiveCategory(cat.value)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
                    isSelected
                      ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
                      : 'bg-white text-[#63564F] border-[#E8DDD2] hover:border-[#1B1411]/40 hover:text-[#1B1411]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Guardrail / Upload Reminder */}
        {photoReminder && (
          <div
            data-testid="photo-guardrail-reminder"
            role="alert"
            className={`rounded-2xl px-4 py-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              photoReminder.tone === 'error'
                ? 'bg-[#FDF0EB] border-[#F2D2C7] text-[#1B1411]'
                : 'bg-[#FAF6F0] border-[#E8DDD2] text-[#1B1411]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle
                aria-hidden="true"
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  photoReminder.tone === 'error' ? 'text-[#D64018]' : 'text-[#C47D1A]'
                }`}
              />
              <div className="text-xs leading-relaxed min-w-0">
                <p className="font-bold">{photoReminder.title}</p>
                <p className="mt-0.5 text-[#63564F] break-words">{photoReminder.message}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!hasActiveGeminiConnection() && onOpenApiKeyModal && (
                <button
                  type="button"
                  onClick={onOpenApiKeyModal}
                  className="px-3.5 py-1.5 rounded-full bg-white hover:bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Key className="w-3 h-3" aria-hidden="true" />
                  <span>Atur Kunci API</span>
                </button>
              )}
              <button
                type="button"
                disabled={isStudioBusy}
                onClick={() => openFilePicker(photoReminder.targetImageId ?? null)}
                className="px-3.5 py-1.5 rounded-full bg-white hover:bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411] text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                Ganti Foto
              </button>
              {photoReminder.targetImageId ? (
                <button
                  type="button"
                  disabled={isStudioBusy}
                  onClick={() => handleRemoveImage(photoReminder.targetImageId!)}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold text-[#63564F] hover:text-[#1B1411] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  Hapus Foto
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPhotoReminder(null)}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold text-[#63564F] hover:text-[#1B1411] cursor-pointer transition-colors"
                >
                  Tutup
                </button>
              )}
            </div>
          </div>
        )}

        {/* Foto Bahan & Panel Analisis Kesegaran (Tampil Fokus Saat Ada Foto) */}
        {activeImage && (
          <div className="pt-4 border-t border-[#E8DDD2] grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Pratinjau Foto & Strip Multi-Foto */}
            <div className="lg:col-span-5 min-w-0 space-y-3 bg-[#FAF6F0] rounded-2xl p-4 border border-[#E8DDD2]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1B1411]">
                  Foto Bahan ({ingredientImages.length}/{MAX_INGREDIENT_IMAGES} foto)
                </span>
                <button
                  type="button"
                  disabled={isStudioBusy}
                  onClick={handleClearAllImages}
                  className="text-xs font-semibold text-[#63564F] hover:text-[#D64018] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Bersihkan Foto
                </button>
              </div>

              <div className="relative rounded-2xl overflow-hidden border border-[#E8DDD2] bg-white">
                <img
                  key={activeImage.id}
                  src={activeImage.imageUrl}
                  alt={activeImage.prompt}
                  data-testid="generated-ingredient-image"
                  onError={e => {
                    const target = e.currentTarget;
                    if (target.dataset.fallbackApplied) return;
                    target.dataset.fallbackApplied = '1';
                    target.src = FALLBACK_UPLOAD_SVG;
                  }}
                  className="w-full h-44 object-cover"
                />
                <button
                  type="button"
                  aria-label="Hapus foto aktif"
                  disabled={isStudioBusy}
                  onClick={() => handleRemoveImage(activeImage.id)}
                  className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-[#1B1411]/75 hover:bg-[#1B1411] text-white flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <div className="px-3 py-1.5 bg-white/95 border-t border-[#E8DDD2] flex items-center justify-between gap-2 text-[11px] text-[#63564F]">
                  <span className="truncate font-medium min-w-0">{activeImage.prompt}</span>
                  <span className="shrink-0 font-semibold text-[#1B1411]">
                    {activeImageIndex + 1}/{ingredientImages.length}
                  </span>
                </div>
              </div>

              {/* Thumbnail Strip */}
              <div
                data-testid="ingredient-image-gallery"
                className="flex flex-wrap items-center gap-2.5"
              >
                {ingredientImages.map((img, idx) => {
                  const isActive = img.id === activeImage.id;
                  return (
                    <div key={img.id} className="relative group">
                      <button
                        type="button"
                        aria-label={`Pilih foto ${idx + 1}`}
                        onClick={() => setActiveImageId(img.id)}
                        className={`w-12 h-12 rounded-xl overflow-hidden border-2 transition-all cursor-pointer block ${
                          isActive
                            ? 'border-[#1B5E43] ring-2 ring-[#1B5E43]/20'
                            : 'border-[#E8DDD2] hover:border-[#63564F]'
                        }`}
                      >
                        <img
                          src={img.imageUrl}
                          alt={`Foto bahan ${idx + 1}`}
                          onError={e => {
                            const target = e.currentTarget;
                            if (target.dataset.fallbackApplied) return;
                            target.dataset.fallbackApplied = '1';
                            target.src = FALLBACK_UPLOAD_SVG;
                          }}
                          className="w-full h-full object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus foto ${idx + 1}`}
                        disabled={isStudioBusy}
                        onClick={() => handleRemoveImage(img.id)}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-white flex items-center justify-center text-[10px] opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}

                {ingredientImages.length < MAX_INGREDIENT_IMAGES && (
                  <button
                    type="button"
                    aria-label="Tambah foto bahan lagi"
                    disabled={isStudioBusy}
                    onClick={() => openFilePicker()}
                    className="w-12 h-12 rounded-xl border border-dashed border-[#E8DDD2] hover:border-[#1B5E43] bg-white hover:bg-[#EAF4EE] text-[#63564F] hover:text-[#1B5E43] flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Foto</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                aria-label="Deteksi Foto dan Buatkan Resep AI"
                disabled={isStudioBusy}
                onClick={() => void handleDetectAndCook()}
                className="w-full py-2.5 px-4 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {detectingImage ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Menganalisis Kesegaran &amp; Resep...</span>
                  </>
                ) : (
                  <>
                    <ScanSearch className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {ingredientImages.length > 1
                        ? `Deteksi ${ingredientImages.length} Foto, Kesegaran & Resep`
                        : 'Deteksi Foto, Kesegaran & Resep'}
                    </span>
                  </>
                )}
              </button>
            </div>

            {/* Panel Hasil Analisis Kesegaran, Daya Tahan & Ide Olahan */}
            <div className="lg:col-span-7 min-w-0 bg-[#FAF6F0] rounded-2xl p-4 sm:p-5 border border-[#E8DDD2] space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-display text-base font-bold text-[#1B1411]">
                  Analisis Kesegaran &amp; Daya Tahan Bahan
                </h2>
                {detectionResult ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] text-[11px] font-bold">
                      {detectionResult.freshnessLabel || 'Segar'} ({detectionResult.freshnessScore ?? 94}%)
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#E8DDD2] text-[#63564F] text-[10px] font-semibold">
                      Akurasi {detectionResult.confidence}%
                    </span>
                  </div>
                ) : (
                  <span className="text-[11px] font-medium text-[#63564F]">
                    {ingredientImages.length} foto siap dianalisis
                  </span>
                )}
              </div>

              {!detectionResult ? (
                <div className="space-y-2.5">
                  {combinedTargetIngredients.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {combinedTargetIngredients.map(ing => (
                        <span
                          key={ing}
                          className="px-2.5 py-0.5 rounded-full bg-white border border-[#E8DDD2] text-[#1B1411] text-xs font-medium"
                        >
                          {ing}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-[#63564F] leading-relaxed">
                    Klik tombol <strong className="text-[#1B1411]">Deteksi Foto, Kesegaran &amp; Resep</strong> di sebelah kiri agar AI memeriksa seberapa segar bahan pada foto, estimasi berapa hari bahan dapat bertahan, serta menu masakan yang paling cocok diolah.
                  </p>
                </div>
              ) : (
                <div data-testid="ai-vision-detection-result" className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-[#1B5E43] inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Deteksi Selesai</span>
                    </span>
                    <span className="text-[11px] text-[#63564F]">{detectionResult.engineName}</span>
                  </div>

                  {/* Bahan Terdeteksi */}
                  <div className="flex flex-wrap gap-1.5">
                    {detectionResult.detectedIngredients.map(det => (
                      <span
                        key={det}
                        className="px-2.5 py-0.5 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] text-xs font-semibold"
                      >
                        {det}
                      </span>
                    ))}
                  </div>

                  {/* 2 Sorotan Editorial: Kesegaran & Daya Tahan */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 rounded-2xl bg-white border border-[#E8DDD2] divide-y sm:divide-y-0 sm:divide-x divide-[#E8DDD2] overflow-hidden">
                    <div className="min-w-0 p-3.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#1B1411]">
                        <ShieldCheck className="w-4 h-4 text-[#1B5E43] shrink-0" aria-hidden="true" />
                        <span>Tingkat Kesegaran</span>
                      </div>
                      <p className="text-xs text-[#63564F] leading-relaxed break-words">
                        {detectionResult.freshnessNotes || detectionResult.visualSummary}
                      </p>
                    </div>

                    <div className="min-w-0 p-3.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#1B1411]">
                        <CalendarClock className="w-4 h-4 text-[#D64018] shrink-0" aria-hidden="true" />
                        <span>Estimasi Daya Tahan</span>
                      </div>
                      <p className="text-xs font-semibold text-[#D64018] break-words">
                        {detectionResult.shelfLifeEstimate || '2-4 hari di chiller kulkas'}
                      </p>
                      {detectionResult.storageTips && (
                        <p className="text-[11px] text-[#63564F] leading-relaxed break-words">
                          {detectionResult.storageTips}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Bisa Diolah Menjadi Apa Saja */}
                  {detectionResult.dishIdeas && detectionResult.dishIdeas.length > 0 && (
                    <div className="pt-3 border-t border-[#E8DDD2] space-y-2">
                      <p className="text-xs font-bold text-[#1B1411]">Dapat Diolah Menjadi:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {detectionResult.dishIdeas.map((idea, ideaIdx) => {
                          const matchedRecipe = recipes.find(
                            r => r.title.toLowerCase() === idea.toLowerCase()
                          );
                          return matchedRecipe ? (
                            <button
                              key={`${idea}-${ideaIdx}`}
                              type="button"
                              onClick={() => selectRecipeAndResetPortions(matchedRecipe, true)}
                              className="px-3 py-1 rounded-full text-[11px] font-semibold border bg-[#EAF4EE] border-[#CFE3D6] text-[#1B5E43] hover:bg-[#DCEFE4] cursor-pointer transition-colors"
                            >
                              {idea}
                            </button>
                          ) : (
                            <span
                              key={`${idea}-${ideaIdx}`}
                              className="px-3 py-1 rounded-full text-[11px] font-semibold border bg-white border-[#E8DDD2] text-[#1B1411]"
                            >
                              {idea}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Rincian per Bahan */}
                  {detectionResult.perIngredientAnalysis &&
                    detectionResult.perIngredientAnalysis.length > 0 && (
                      <div className="pt-3 border-t border-[#E8DDD2] space-y-2">
                        <p className="text-[11px] font-bold text-[#63564F]">
                          Rincian Bahan Terdeteksi:
                        </p>
                        <div className="bg-white rounded-2xl border border-[#E8DDD2] divide-y divide-[#E8DDD2] overflow-hidden">
                          {detectionResult.perIngredientAnalysis.map((item, itemIdx) => (
                            <div
                              key={`${item.name}-${itemIdx}`}
                              className="min-w-0 px-3.5 py-2.5 text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2 font-bold text-[#1B1411]">
                                  <span className="truncate min-w-0">{item.name}</span>
                                  <span className="text-[#1B5E43] font-semibold shrink-0">
                                    • {item.freshness}
                                  </span>
                                </div>
                                <p className="text-[#63564F] mt-0.5 truncate">
                                  Olahan: {item.dishSuggestion}
                                </p>
                              </div>
                              <span className="text-[#D64018] font-semibold shrink-0">
                                Tahan: {item.shelfLife}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MAIN 2-COLUMN RECIPE WORKSPACE (REFERENCE 1 & 2 HYBRID) */}
      {!featuredRecipe ? (
        recipes.length === 0 ? (
          <div
            ref={recipeDetailRef}
            className="bemas-card bemas-editorial-grid rounded-3xl px-6 py-12 sm:py-16 text-center flex flex-col items-center justify-center"
          >
            {/* Custom BEMAS Editorial Bowl & Ingredients SVG */}
            <svg
              aria-hidden="true"
              viewBox="0 0 220 160"
              className="w-44 h-36 mb-5 select-none"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Soft warm halo */}
              <ellipse cx="110" cy="128" rx="76" ry="12" fill="#E8DDD2" opacity="0.55" />
              <circle cx="110" cy="82" r="56" fill="#FAF6F0" stroke="#E8DDD2" strokeWidth="1.5" strokeDasharray="4 4" />

              {/* Gentle steam / aroma lines */}
              <path
                d="M84 44C81 36 87 30 84 22"
                stroke="#CFE3D6"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <path
                d="M110 38C107 29 113 23 110 15"
                stroke="#F2D2C7"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <path
                d="M136 44C133 36 139 30 136 22"
                stroke="#CFE3D6"
                strokeWidth="2.5"
                strokeLinecap="round"
              />

              {/* Wooden spoon resting inside bowl */}
              <g transform="rotate(28 148 56)">
                <rect x="143" y="34" width="9" height="62" rx="4.5" fill="#E8DDD2" stroke="#1B1411" strokeWidth="1.8" />
                <ellipse cx="147.5" cy="30" rx="11" ry="14" fill="#FAF6F0" stroke="#1B1411" strokeWidth="1.8" />
              </g>

              {/* Fresh herb leaf (Masak accent) */}
              <path
                d="M66 74C66 56 84 48 96 54C94 70 82 80 66 74Z"
                fill="#EAF4EE"
                stroke="#1B5E43"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M68 73C76 67 84 61 92 56"
                stroke="#1B5E43"
                strokeWidth="1.6"
                strokeLinecap="round"
              />

              {/* Tomato / ingredient slice (Beli / warm accent) */}
              <circle cx="116" cy="70" r="14" fill="#FDF0EB" stroke="#D64018" strokeWidth="2" />
              <circle cx="116" cy="70" r="6" fill="#D64018" opacity="0.22" />
              <circle cx="112" cy="66" r="1.5" fill="#D64018" />
              <circle cx="120" cy="66" r="1.5" fill="#D64018" />
              <circle cx="116" cy="74" r="1.5" fill="#D64018" />

              {/* Egg / garlic accent */}
              <ellipse cx="89" cy="74" rx="11" ry="9" fill="#FFFFFF" stroke="#1B1411" strokeWidth="1.8" />
              <circle cx="90" cy="74" r="4" fill="#E69A2D" opacity="0.85" />

              {/* Main minimalist ceramic bowl */}
              <path
                d="M48 80H172C170 110 144 128 110 128C76 128 50 110 48 80Z"
                fill="#FFFFFF"
                stroke="#1B1411"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <path
                d="M44 80H176"
                stroke="#1B1411"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M68 96H152"
                stroke="#E8DDD2"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M92 128H128"
                stroke="#1B5E43"
                strokeWidth="2.4"
                strokeLinecap="round"
              />

              {/* Subtle culinary sparkle */}
              <path
                d="M42 52L44 58L50 60L44 62L42 68L40 62L34 60L40 58L42 52Z"
                fill="#1B5E43"
              />
              <path
                d="M174 48L175.5 52L179.5 53.5L175.5 55L174 59L172.5 55L168.5 53.5L172.5 52L174 48Z"
                fill="#D64018"
              />
            </svg>

            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] tracking-tight">
              {activeIngredients.length === 0
                ? 'Tambahkan bahan makanan untuk membuat resep'
                : `${activeIngredients.length} bahan siap diracik menjadi resep`}
            </h2>

            <p className="text-xs sm:text-sm text-[#63564F] max-w-md leading-relaxed mt-2">
              {activeIngredients.length === 0
                ? 'Ketik bahan yang ada di kulkas, pilih tambah cepat, atau unggah foto bahan—lalu tekan Racik Resep AI untuk melihat resep dan estimasi biayanya.'
                : 'Tekan tombol Racik Resep AI untuk menyusun rekomendasi resep, estimasi biaya masak, dan perbandingan Masak vs Beli.'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2.5 mt-6">
              {activeIngredients.length === 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => ingredientInputRef.current?.focus()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold shadow-xs transition-all active:scale-95 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Ketik Bahan</span>
                  </button>
                  <button
                    type="button"
                    disabled={isStudioBusy}
                    onClick={() => openFilePicker()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#EAF4EE] hover:bg-[#DCEFE4] text-[#1B5E43] border border-[#CFE3D6] text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Unggah Foto Bahan</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isStudioBusy}
                    onClick={handleGenerate}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold shadow-xs transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mulai Racik Resep</span>
                  </button>
                  <button
                    type="button"
                    disabled={isStudioBusy}
                    onClick={() => openFilePicker()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#EAF4EE] hover:bg-[#DCEFE4] text-[#1B5E43] border border-[#CFE3D6] text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Unggah Foto Bahan</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div
            ref={recipeDetailRef}
            className="bemas-card rounded-3xl p-8 text-center space-y-3"
          >
            <p className="text-sm font-bold text-[#1B1411]">
              {`Tidak ada resep yang cocok pada kategori "${activeCategoryLabel}".`}
            </p>
            {activeCategory !== 'Semua Resep' && (
              <button
                type="button"
                onClick={() => setActiveCategory('Semua Resep')}
                className="px-4 py-2 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer transition-colors"
              >
                Tampilkan Semua Resep
              </button>
            )}
          </div>
        )
      ) : (
        <div ref={recipeDetailRef} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* KOLOM KIRI (lg:col-span-8): DETAIL RESEP CLEAN (GAYA REFERENSI 2) */}
          <div className="lg:col-span-8 min-w-0 bemas-card rounded-3xl p-5 sm:p-7 space-y-6">
            {/* Judul & Bar Metadata 1 Baris */}
            <div className="space-y-3 pb-4 border-b border-[#E8DDD2]">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#1B1411] tracking-tight leading-snug min-w-0 break-words">
                  {featuredRecipe.title}
                </h2>

                {/* Favorite Heart Button (MUST stay first favorite button in DOM!) */}
                <button
                  type="button"
                  title={isFavorited(featuredRecipe.id) ? 'Hapus dari Favorit' : 'Simpan Resep Favorit'}
                  aria-label={
                    isFavorited(featuredRecipe.id) ? 'Hapus dari Favorit' : 'Simpan Resep Favorit'
                  }
                  onClick={e => {
                    e.stopPropagation();
                    handleToggleFavorite(featuredRecipe);
                  }}
                  className="w-10 h-10 rounded-full bg-[#FAF6F0] hover:bg-[#FDF0EB] border border-[#E8DDD2] text-[#D64018] flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer"
                >
                  <Heart
                    aria-hidden="true"
                    className={`w-5 h-5 ${
                      isFavorited(featuredRecipe.id) ? 'fill-[#D64018] text-[#D64018]' : 'text-[#63564F]'
                    }`}
                  />
                </button>
              </div>

              {/* Single-Line Metadata + Interactive Custom Portion Scaler */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#63564F]">
                <span className="inline-flex items-center gap-1 font-bold text-[#1B1411]">
                  <Star className="w-3.5 h-3.5 fill-[#C47D1A] text-[#C47D1A]" aria-hidden="true" />
                  <span>{featuredRecipe.rating || 4.9}</span>
                </span>
                <span className="opacity-50" aria-hidden="true">|</span>
                <span className="font-medium">{featuredRecipe.difficulty}</span>
                <span className="opacity-50" aria-hidden="true">•</span>
                <span className="inline-flex items-center gap-1 font-medium">
                  <Clock className="w-3.5 h-3.5 text-[#1B5E43]" aria-hidden="true" />
                  <span>{featuredRecipe.prepTime}</span>
                </span>
                <span className="opacity-50" aria-hidden="true">•</span>

                {/* Interactive Unlimited Custom Portion Control */}
                <div className="inline-flex items-center gap-1.5 bg-[#FAF6F0] border border-[#E8DDD2] rounded-full px-2.5 py-1">
                  <Users className="w-3.5 h-3.5 text-[#1B5E43] shrink-0" aria-hidden="true" />
                  <button
                    type="button"
                    aria-label="Kurangi jumlah porsi"
                    disabled={portionCount <= 1}
                    onClick={() => handlePortionStep(portionCount - 1)}
                    className="w-6 h-6 rounded-full bg-white border border-[#E8DDD2] hover:border-[#1B5E43] text-[#1B1411] flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <Minus className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Input jumlah porsi"
                    value={portionInput}
                    onChange={e => handlePortionInputChange(e.target.value)}
                    onBlur={handlePortionInputBlur}
                    className="w-12 text-center bg-white border border-[#E8DDD2] focus:border-[#1B5E43] rounded-full py-0.5 text-xs font-extrabold text-[#1B1411] focus:outline-hidden"
                  />
                  <span className="text-xs font-bold text-[#1B1411] pr-0.5">Porsi</span>
                  <button
                    type="button"
                    aria-label="Tambah jumlah porsi"
                    disabled={portionCount >= MAX_PORTION_COUNT}
                    onClick={() => handlePortionStep(portionCount + 1)}
                    className="w-6 h-6 rounded-full bg-white border border-[#E8DDD2] hover:border-[#1B5E43] text-[#1B1411] flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                  </button>
                  {portionCount !== baseServings && (
                    <span className="text-[10px] font-semibold text-[#1B5E43] pl-1">
                      ({formatScaledNumber(portionRatio)}x)
                    </span>
                  )}
                </div>
              </div>

              <p className="text-xs sm:text-sm text-[#63564F] leading-relaxed">
                {featuredRecipe.description}
              </p>
            </div>

            {/* KARTU KEPUTUSAN CERDAS BEMAS: MASAK SENDIRI VS BELI TERDEKAT */}
            {buyVsCook && (
              <div className="rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] overflow-hidden">
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[11px] font-extrabold px-3 py-1 rounded-full ${
                        buyVsCook.verdict === 'MASAK'
                          ? 'bg-[#1B5E43] text-white'
                          : 'bg-[#D64018] text-white'
                      }`}
                    >
                      {buyVsCook.headline}
                    </span>
                    {buyVsCook.isUrgentFoodWaste && (
                      <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]">
                        Prioritas Anti-Food Waste
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-semibold text-[#63564F]">
                    Perbandingan untuk {portionCount} porsi
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 bg-white border-y border-[#E8DDD2] divide-y sm:divide-y-0 sm:divide-x divide-[#E8DDD2]">
                  {/* Opsi MASAK */}
                  <div
                    className={`p-3.5 space-y-1 ${
                      buyVsCook.verdict === 'MASAK' ? 'bg-[#EAF4EE]/60' : ''
                    }`}
                  >
                    <p className="text-[11px] font-bold text-[#1B5E43]">Opsi Masak Sendiri</p>
                    <p className="text-base font-extrabold text-[#1B1411]">
                      {buyVsCook.estimatedCookCostIdr === 0
                        ? 'Rp 0 (Semua bahan siap)'
                        : `~Rp ${new Intl.NumberFormat('id-ID').format(buyVsCook.estimatedCookCostIdr)}`}
                    </p>
                    <p className="text-[11px] text-[#63564F]">
                      {buyVsCook.missingItems.length} bahan perlu dibeli • Waktu {featuredRecipe.prepTime}
                    </p>
                  </div>

                  {/* Opsi BELI */}
                  <div
                    className={`p-3.5 space-y-1 ${
                      buyVsCook.verdict === 'BELI' ? 'bg-[#FDF0EB]/60' : ''
                    }`}
                  >
                    <p className="text-[11px] font-bold text-[#D64018]">Opsi Beli Terdekat</p>
                    <p className="text-base font-extrabold text-[#1B1411]">
                      ~Rp {new Intl.NumberFormat('id-ID').format(buyVsCook.estimatedBuyCostIdr)}
                    </p>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#63564F]">
                      <span className="truncate">
                        {buyVsCook.bestPlace
                          ? `${buyVsCook.bestPlace.place.name} (${buyVsCook.bestPlace.distanceKm.toFixed(1)} km)`
                          : 'Warung lokal Balikpapan'}
                      </span>
                      {buyVsCook.bestPlace && (
                        <button
                          type="button"
                          onClick={() =>
                            onSelectMapPlace
                              ? onSelectMapPlace(buyVsCook.bestPlace!.place)
                              : onGoToMap()
                          }
                          className="text-[#D64018] font-bold hover:underline shrink-0 cursor-pointer"
                        >
                          Lihat Peta →
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <ul className="px-4 py-3 space-y-1 text-[11px] text-[#63564F] list-disc pl-8">
                  {buyVsCook.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* FOTO HIDANGAN & GRID BAHAN 2-KOLOM BERDAMPINGAN (GAYA REFERENSI 2) */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Foto Masakan */}
              <div className="md:col-span-5 min-w-0 space-y-2">
                <div className="relative rounded-2xl overflow-hidden border border-[#E8DDD2] bg-[#FAF6F0]">
                  <img
                    key={`${featuredRecipe.id}-${featuredRecipe.imageUrl || 'default'}`}
                    src={featuredRecipe.imageUrl || FALLBACK_RECIPE_IMAGE}
                    alt={featuredRecipe.title}
                    onError={e => {
                      const target = e.currentTarget;
                      if (target.dataset.fallbackApplied) return;
                      target.dataset.fallbackApplied = 'true';
                      target.src = FALLBACK_RECIPE_IMAGE;
                    }}
                    className="w-full h-56 sm:h-64 object-cover"
                  />
                </div>
                <p className="text-[11px] text-[#63564F] flex items-center justify-between gap-2 px-1">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 border ${
                        featuredRecipe.engineName?.includes('Gemini')
                          ? 'bg-[#EAF4EE] text-[#1B5E43] border-[#CFE3D6]'
                          : 'bg-[#FAF6F0] text-[#63564F] border-[#E8DDD2]'
                      }`}
                    >
                      {featuredRecipe.engineName?.includes('Gemini') ? 'Live AI' : 'Lokal'}
                    </span>
                    <span className="truncate">{featuredRecipe.engineName || 'Resep Pilihan BEMAS'}</span>
                  </span>
                  {matchedInPantryCount > 0 && (
                    <span className="font-semibold text-[#1B5E43] shrink-0">
                      {matchedInPantryCount} bahan siap di dapur
                    </span>
                  )}
                </p>
              </div>

              {/* Daftar Bahan Interaktif Hairline */}
              <div className="md:col-span-7 min-w-0 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <h3 className="font-display font-bold text-base sm:text-lg text-[#1B1411] flex items-center gap-1.5">
                      <Utensils className="w-4 h-4 text-[#1B5E43] shrink-0" aria-hidden="true" />
                      <span>Detail Bahan Masakan &amp; Takaran Pasti</span>
                    </h3>
                    <p className="text-[11px] text-[#63564F]">
                      Klik bahan untuk menandai siap • Takaran otomatis untuk {portionCount} porsi
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411]">
                      {checkedIngredientsCount}/{totalIngredientsCount} siap
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyIngredients()}
                      className="px-3 py-1 rounded-full bg-white hover:bg-[#EAF4EE] border border-[#E8DDD2] hover:border-[#CFE3D6] text-[#1B1411] hover:text-[#1B5E43] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      {copiedIngredients ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#1B5E43]" aria-hidden="true" />
                          <span>Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Salin</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Hairline Interactive Ingredient List */}
                <div className="divide-y divide-[#E8DDD2] border-y border-[#E8DDD2]">
                  {detailedIngredientsList.map((item, idx) => {
                    const isChecked = Boolean(
                      checkedIngredients[`${featuredRecipe.id}:${idx}`]
                    );
                    const inPantry = isIngredientInPantry(item.name, activeIngredients);
                    const scaledAmount = scaleIngredientAmount(item.amount, portionRatio);

                    return (
                      <button
                        key={`${featuredRecipe.id}-${item.name}-${idx}`}
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        onClick={() => toggleIngredientCheck(featuredRecipe.id, idx)}
                        className={`w-full min-w-0 text-left flex items-center justify-between gap-3 py-2.5 px-2 transition-colors cursor-pointer select-none ${
                          isChecked
                            ? 'bg-[#EAF4EE]/60 text-[#1B5E43]'
                            : 'hover:bg-[#FAF6F0]/80 text-[#1B1411]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="shrink-0">
                            {isChecked ? (
                              <CheckSquare className="w-4 h-4 text-[#1B5E43]" aria-hidden="true" />
                            ) : (
                              <Square className="w-4 h-4 text-[#63564F]" aria-hidden="true" />
                            )}
                          </span>
                          <span
                            className={`text-xs font-bold truncate ${
                              isChecked ? 'line-through text-[#1B5E43]' : 'text-[#1B1411]'
                            }`}
                          >
                            {item.name}
                          </span>
                          {inPantry ? (
                            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] shrink-0">
                              Ada
                            </span>
                          ) : item.isMain === false ? (
                            <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F] shrink-0">
                              Bumbu Dasar
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 text-right ${
                            isChecked ? 'text-[#1B5E43]' : 'text-[#63564F]'
                          }`}
                        >
                          {scaledAmount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* RINGKASAN DAFTAR BELANJA BAHAN YANG BELUM DIMILIKI */}
            {buyVsCook && buyVsCook.missingItems.length > 0 && (
              <div className="p-4 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <ShoppingBag className="w-4 h-4 text-[#D64018] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-xs min-w-0">
                    <p className="font-bold text-[#1B1411]">
                      Bahan yang Perlu Dibeli ({buyVsCook.missingItems.length} item — est. Rp{' '}
                      {new Intl.NumberFormat('id-ID').format(buyVsCook.estimatedCookCostIdr)})
                    </p>
                    <p className="text-[11px] text-[#63564F] truncate">
                      {buyVsCook.missingItems.map(i => i.name).join(', ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyShoppingList()}
                  className="px-4 py-2 rounded-full bg-white hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#F2D2C7] text-[#1B1411] hover:text-[#D64018] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Salin Daftar Belanja</span>
                </button>
              </div>
            )}

            {/* LANGKAH MEMASAK BERNOMOR LANGSUNG DI BAWAH FOTO & BAHAN (GAYA REFERENSI 2) */}
            <div className="pt-2 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold text-base sm:text-lg text-[#1B1411]">
                    Urutan Langkah Memasak
                  </h3>
                  <p className="text-[11px] text-[#63564F]">
                    Tekan Mulai Memasak untuk panduan sesi otomatis, atau klik langkah secara manual
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {(() => {
                    const isGuidedMode = activeTimer?.recipeId === featuredRecipe.id;
                    const handleStartCooking = () => {
                      const firstPendingIdx = featuredRecipe.steps.findIndex(
                        (_s, idx) => !checkedSteps[`${featuredRecipe.id}:${idx}`]
                      );
                      if (firstPendingIdx === -1) {
                        setCheckedSteps(prev => {
                          const next = { ...prev };
                          featuredRecipe.steps.forEach((_s, idx) => {
                            delete next[`${featuredRecipe.id}:${idx}`];
                          });
                          return next;
                        });
                        startGuidedStep(featuredRecipe, 0);
                      } else {
                        startGuidedStep(featuredRecipe, firstPendingIdx);
                      }
                    };

                    return isGuidedMode && activeTimer ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setActiveTimer(prev => (prev ? { ...prev, running: !prev.running } : null))
                          }
                          className={`text-xs font-bold px-3.5 py-1.5 rounded-full border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                            activeTimer.running
                              ? 'bg-[#1B1411] hover:bg-[#3A2E28] text-[#FAF6F0] border-[#1B1411]'
                              : 'bg-[#1B5E43] hover:bg-[#144733] text-white border-[#1B5E43]'
                          }`}
                        >
                          {activeTimer.running ? (
                            <>
                              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Jeda</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Lanjut</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label="Hentikan panduan memasak"
                          onClick={() => setActiveTimer(null)}
                          className="p-1.5 rounded-full border border-[#E8DDD2] bg-white text-[#63564F] hover:text-[#1B1411] cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStartCooking}
                        className="text-xs font-bold px-4 py-1.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mulai Memasak</span>
                      </button>
                    );
                  })()}
                  <span className="text-xs bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411] font-bold px-3 py-1 rounded-full shrink-0">
                    {completedStepsCount}/{totalStepsCount} selesai
                  </span>
                </div>
              </div>

              <ol className="divide-y divide-[#E8DDD2] border-y border-[#E8DDD2]">
                {featuredRecipe.steps.map((st, i) => {
                  const stepKey = `${featuredRecipe.id}:${i}`;
                  const isDone = Boolean(checkedSteps[stepKey]);
                  const durationInfo = estimateStepDuration(st);
                  const stepMinutes = durationInfo.minutes;
                  const durationLabel = `${durationInfo.isEstimated ? '~' : ''}${stepMinutes} mnt`;
                  const isGuidedActive =
                    activeTimer?.recipeId === featuredRecipe.id && activeTimer?.stepIndex === i;

                  return (
                    <li key={stepKey}>
                      {isGuidedActive && activeTimer ? (
                        <div className="p-3.5 bg-[#EAF4EE]/70 border-l-4 border-l-[#1B5E43] space-y-2.5 transition-all">
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={isDone}
                              onClick={() => completeAndAdvanceStep(featuredRecipe, i, false)}
                              className="w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 bg-[#1B5E43] text-white cursor-pointer"
                            >
                              {i + 1}
                            </button>
                            <div className="flex-1 min-w-0">
                              <span className="text-xs sm:text-sm font-bold leading-relaxed text-[#1B1411] break-words block">
                                {st}
                              </span>
                            </div>
                          </div>

                          <div className="pl-9 flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1B5E43] bg-white border border-[#CFE3D6] px-3 py-1 rounded-full">
                              <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{formatTimerSeconds(activeTimer.remainingSeconds)}</span>
                              <span className="text-[10px] font-semibold text-[#63564F]">
                                • Sesi Aktif
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => completeAndAdvanceStep(featuredRecipe, i, false)}
                              className="px-3.5 py-1.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {i + 1 < featuredRecipe.steps.length
                                  ? 'Selesai lebih cepat →'
                                  : 'Selesai Masak'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isDone}
                          onClick={() => toggleStepCheck(featuredRecipe.id, i)}
                          className={`w-full text-left flex items-start gap-3 py-3 px-2 transition-colors cursor-pointer ${
                            isDone
                              ? 'bg-[#EAF4EE]/45'
                              : 'hover:bg-[#FAF6F0]/75'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-full font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                              isDone
                                ? 'bg-[#1B5E43] text-white'
                                : 'bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6]'
                            }`}
                          >
                            {isDone ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : i + 1}
                          </span>
                          <span
                            className={`text-xs sm:text-sm leading-relaxed flex-1 min-w-0 break-words ${
                              isDone ? 'line-through text-[#63564F]' : 'text-[#1B1411]'
                            }`}
                          >
                            {st}
                          </span>
                          <span className="text-[10px] font-semibold text-[#63564F] shrink-0 mt-0.5">
                            {durationLabel}
                          </span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>

              {featuredRecipe.tips && (
                <div className="p-4 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] text-xs text-[#63564F] flex items-start gap-2.5">
                  <Lightbulb className="w-4 h-4 text-[#C47D1A] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="leading-relaxed min-w-0 break-words">
                    <strong className="text-[#1B1411]">Tips Koki:</strong>{' '}
                    <span>{featuredRecipe.tips}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* KOLOM KANAN (lg:col-span-4): KARTU PENDAMPING (HIDANGAN LAIN, GIZI, BELI JADI) */}
          <div className="lg:col-span-4 min-w-0 space-y-5">
            {/* Kartu 1: Rekomendasi Resep Lainnya */}
            <div className="bemas-card rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-base text-[#1B1411] flex items-center gap-2 min-w-0">
                  <UtensilsCrossed className="w-4 h-4 text-[#1B5E43] shrink-0" aria-hidden="true" />
                  <span>Rekomendasi Resep Lainnya dari Bahan Ini</span>
                </h3>
                <span className="text-[11px] font-bold text-[#63564F] shrink-0">
                  {secondaryRecipes.length}
                </span>
              </div>

              {secondaryRecipes.length === 0 ? (
                <p className="text-xs text-[#63564F] italic">
                  Belum ada resep alternatif lain pada kategori ini.
                </p>
              ) : (
                <div className="divide-y divide-[#E8DDD2]">
                  {secondaryRecipes.map(sec => (
                    <div
                      key={sec.id}
                      className="py-3 first:pt-0 last:pb-0 flex items-center gap-3"
                    >
                      <img
                        src={sec.imageUrl || FALLBACK_RECIPE_IMAGE}
                        alt={sec.title}
                        onError={e => {
                          const target = e.currentTarget;
                          if (target.dataset.fallbackApplied) return;
                          target.dataset.fallbackApplied = 'true';
                          target.src = FALLBACK_RECIPE_IMAGE;
                        }}
                        className="w-12 h-12 rounded-full object-cover border border-[#E8DDD2] shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-1">
                          <h4 className="font-bold text-xs text-[#1B1411] truncate">{sec.title}</h4>
                          <button
                            type="button"
                            title={isFavorited(sec.id) ? 'Hapus dari Favorit' : 'Simpan Resep Favorit'}
                            aria-label={
                              isFavorited(sec.id) ? 'Hapus dari Favorit' : 'Simpan Resep Favorit'
                            }
                            onClick={e => {
                              e.stopPropagation();
                              handleToggleFavorite(sec);
                            }}
                            className="p-0.5 rounded-full text-[#D64018] hover:bg-[#FDF0EB] transition cursor-pointer shrink-0"
                          >
                            <Heart
                              aria-hidden="true"
                              className={`w-3.5 h-3.5 ${
                                isFavorited(sec.id) ? 'fill-[#D64018] text-[#D64018]' : 'text-[#63564F]'
                              }`}
                            />
                          </button>
                        </div>
                        <p className="text-[11px] text-[#63564F] mt-0.5">
                          {sec.prepTime} • {sec.nutritionFacts?.calories || sec.caloriesApprox || 200} kkal
                        </p>
                        <button
                          type="button"
                          aria-label={`Lihat Resep Ini: ${sec.title}`}
                          onClick={() => selectRecipeAndResetPortions(sec)}
                          className="mt-1 text-[11px] font-bold text-[#1B5E43] hover:underline cursor-pointer inline-flex items-center gap-1"
                        >
                          <span>Lihat Resep Ini</span>
                          <ArrowRight className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Kartu 2: Informasi Nilai Gizi Ringkas (Skala Sesuai Jumlah Porsi) */}
            <div className="bemas-card rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-display font-bold text-base text-[#1B1411] flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#1B5E43]" aria-hidden="true" />
                  <span>Informasi Nilai Gizi</span>
                </h3>
                <span className="text-[11px] font-semibold text-[#63564F]">
                  {totalScaledCalories} kkal ({portionCount} porsi)
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="h-2 w-full rounded-full overflow-hidden flex bg-[#E8DDD2]">
                  <div
                    style={{ width: `${proteinPct}%` }}
                    className="bg-[#1B5E43] h-full transition-all duration-300"
                    title={`Protein ${proteinPct}%`}
                  />
                  <div
                    style={{ width: `${carbsPct}%` }}
                    className="bg-[#C47D1A] h-full transition-all duration-300"
                    title={`Karbohidrat ${carbsPct}%`}
                  />
                  <div
                    style={{ width: `${fatPct}%` }}
                    className="bg-[#63564F] h-full transition-all duration-300"
                    title={`Lemak ${fatPct}%`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[10px] text-[#63564F] font-medium">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#1B5E43]" />
                    <span>Protein {proteinPct}%</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#C47D1A]" />
                    <span>Karbo {carbsPct}%</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#63564F]" />
                    <span>Lemak {fatPct}%</span>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 text-center rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] divide-x divide-y divide-[#E8DDD2] overflow-hidden">
                <div className="p-2.5">
                  <div className="text-[10px] font-bold text-[#63564F]">Energi / Porsi</div>
                  <div className="text-sm font-black text-[#1B5E43]">{caloriesPerServing} kkal</div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-bold text-[#63564F]">
                    Protein ({portionCount} porsi)
                  </div>
                  <div className="text-sm font-black text-[#1B1411]">
                    {formatScaledGram(featuredRecipe.nutritionFacts?.protein, portionCount, 14)}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-bold text-[#63564F]">
                    Karbohidrat ({portionCount} porsi)
                  </div>
                  <div className="text-sm font-black text-[#1B1411]">
                    {formatScaledGram(featuredRecipe.nutritionFacts?.carbs, portionCount, 12)}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-bold text-[#63564F]">
                    Lemak &amp; Serat ({portionCount} porsi)
                  </div>
                  <div className="text-sm font-black text-[#1B1411]">
                    {formatScaledGram(featuredRecipe.nutritionFacts?.fat, portionCount, 16)} •{' '}
                    <span className="text-[#1B5E43]">
                      {formatScaledGram(featuredRecipe.nutritionFacts?.fiber, portionCount, 2.5)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Kartu 3: Opsi Beli di Sekitar (Ringkas di Kolom Kanan) */}
            <div className="bemas-card rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-base text-[#1B1411] flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#D64018]" aria-hidden="true" />
                  <span>Malas Masak? Beli di Sekitar</span>
                </h3>
                <button
                  type="button"
                  onClick={onGoToMap}
                  className="text-[11px] font-bold text-[#D64018] hover:underline cursor-pointer"
                >
                  Buka Peta
                </button>
              </div>

              <div className="divide-y divide-[#E8DDD2]">
                {nearbyAffordablePlaces.map(spot => (
                  <button
                    key={spot.place.id}
                    type="button"
                    onClick={() =>
                      onSelectMapPlace ? onSelectMapPlace(spot.place) : onGoToMap()
                    }
                    className="w-full text-left py-3 first:pt-0 last:pb-0 hover:bg-[#FAF6F0]/70 transition-colors cursor-pointer group flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#1B1411] truncate group-hover:text-[#D64018]">
                        {spot.place.name}
                      </p>
                      <p className="text-[11px] text-[#63564F] truncate">
                        {Number.isFinite(spot.distanceKm) ? `${spot.distanceKm} km` : 'Balikpapan'}{' '}
                        {spot.startingPrice
                          ? `• mulai ${formatRupiah(spot.startingPrice)}`
                          : `• ${spot.place.priceRange}`}
                      </p>
                    </div>
                    <ArrowRight
                      className="w-3.5 h-3.5 text-[#63564F] group-hover:text-[#D64018] shrink-0"
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
