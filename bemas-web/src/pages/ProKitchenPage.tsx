import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  Crown,
  Flame,
  Lock,
  MapPin,
  Package,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Trash2,
  TrendingDown,
  UtensilsCrossed,
  Wallet,
  X,
  Zap
} from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { STORAGE_KEYS, STORAGE_SYNC_EVENT } from '../services/storage';
import {
  normalizePantryIngredientForRecipe,
  scanReceiptOrMarketPhotoWithAI
} from '../services/gemini';
import {
  DailyMealPlan,
  PantryQuantityLevel,
  ProOverviewResponse,
  ProReminderItem,
  ReceiptScanDraftItem,
  Recipe,
  User
} from '../types';

interface ProKitchenPageProps {
  currentUser: User | null;
  onOpenAuthModal: () => void;
  onNavigateToMap: () => void;
  onNavigateToSubscription?: () => void;
  onOpenChefRecipe?: (recipe: Recipe) => void;
  onOpenRecipeWithIngredients?: (ingredients: string[]) => void;
  onSyncNotifications?: (
    items: ProReminderItem[],
    options?: { unread?: boolean; prefixTimeLabel?: string }
  ) => void;
}

type ProSubTab = 'plan' | 'pantry' | 'billing';

const FALLBACK_FOOD_IMAGE =
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80';

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_IMAGE_EXT_REGEX = /\.(jpe?g|png|webp)$/i;
const MAX_IMAGE_FILE_SIZE_BYTES = 10 * 1024 * 1024;

function compressReceiptImageIfNeeded(
  dataUrl: string,
  maxDim = 1400,
  quality = 0.82
): Promise<string> {
  if (!dataUrl || dataUrl.length <= 350_000 || typeof document === 'undefined' || typeof Image === 'undefined') {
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
}

const formatIdr = (amount: number): string =>
  `Rp ${Math.max(0, Math.round(amount || 0)).toLocaleString('id-ID')}`;

const getDaysUntilExpiry = (expiresAt: number): number =>
  Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000));

const findPlansUsingIngredient = (
  itemName: string,
  mealPlans: DailyMealPlan[]
): DailyMealPlan[] => {
  const target = itemName.toLowerCase().trim();
  if (!target) return [];
  return mealPlans.filter(plan => {
    if (plan.status === 'dined_out' || plan.status === 'skipped') return false;
    const allIngs = [
      ...plan.urgentIngredientsUsed,
      ...plan.recipe.matchedIngredients,
      ...plan.recipe.additionalIngredients
    ];
    return allIngs.some(raw => {
      const ing = raw.toLowerCase().trim();
      return ing && (target.includes(ing) || ing.includes(target));
    });
  });
};

const getStatusBadgeMeta = (
  status: DailyMealPlan['status']
): { label: string; className: string } => {
  switch (status) {
    case 'cooked':
      return {
        label: 'Sudah Dimasak',
        className: 'bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6]'
      };
    case 'dined_out':
      return {
        label: 'Makan di Luar',
        className: 'bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]'
      };
    case 'skipped':
      return {
        label: 'Dilewati',
        className: 'bg-[#FAF6F0] text-[#63564F] border border-[#E8DDD2]'
      };
    case 'unconfirmed':
      return {
        label: 'Belum Terkonfirmasi',
        className: 'bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]'
      };
    case 'pending':
    default:
      return {
        label: 'Menunggu',
        className: 'bg-[#FAF6F0] text-[#1B1411] border border-[#E8DDD2]'
      };
  }
};

const COOKING_TOOL_OPTIONS = [
  'Satu Kompor',
  'Rice Cooker',
  'Wajan / Teflon',
  'Panci Kecil',
  'Air Fryer',
  'Blender'
];

const DIET_OPTIONS = [
  'Tanpa Babi/Alkohol',
  'Kurangi Pedas',
  'Tinggi Protein',
  'Vegetarian / Tanpa Daging'
];

export const ProKitchenPage: React.FC<ProKitchenPageProps> = ({
  currentUser,
  onOpenAuthModal,
  onNavigateToMap,
  onNavigateToSubscription,
  onOpenChefRecipe,
  onOpenRecipeWithIngredients,
  onSyncNotifications
}) => {
  const [subTab, setSubTab] = useState<ProSubTab>('plan');
  const [overview, setOverview] = useState<ProOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const isDispatchingSyncRef = useRef(false);
  const isMountedRef = useRef(true);
  const proReqIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      proReqIdRef.current += 1;
    };
  }, []);

  const dispatchProSync = useCallback(() => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
    isDispatchingSyncRef.current = true;
    try {
      if (typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT, { detail: { scope: 'pro' } }));
      } else {
        window.dispatchEvent(new Event(STORAGE_SYNC_EVENT));
      }
    } finally {
      isDispatchingSyncRef.current = false;
    }
  }, []);

  // Onboarding F1 state
  const [showOnboardingEditor, setShowOnboardingEditor] = useState(false);
  const [weeklyBudget, setWeeklyBudget] = useState(150000);
  const [dineOutBudget, setDineOutBudget] = useState(50000);
  const [servings, setServings] = useState(1);
  const [maxMinutes, setMaxMinutes] = useState(20);
  const [selectedTools, setSelectedTools] = useState<string[]>(['Satu Kompor', 'Wajan / Teflon']);
  const [selectedDiets, setSelectedDiets] = useState<string[]>([]);
  const [initialIngredientsText, setInitialIngredientsText] = useState(
    'Telur Ayam, Tempe, Bawang Putih, Kecap'
  );

  // F8 Mode Hari Capek
  const [tiredModeActive, setTiredModeActive] = useState(false);

  // F4 Manual Pantry Add
  const [manualIngredient, setManualIngredient] = useState('');
  const [manualLevel, setManualLevel] = useState<PantryQuantityLevel>('full');

  // F10 Weekly fridge sync
  const [weeklySyncInput, setWeeklySyncInput] = useState(
    'Telur Ayam, Tahu Putih, Kangkung, Bawang Merah'
  );

  // F9 Receipt & Traditional Market Scanner + Mandatory Confirm
  const [receiptMode, setReceiptMode] = useState<'receipt' | 'traditional_market'>('receipt');
  const [receiptRawText, setReceiptRawText] = useState('');
  const [marketTotalIdr, setMarketTotalIdr] = useState(45000);
  const [marketItemsText, setMarketItemsText] = useState('');
  const [receiptPhotoPreview, setReceiptPhotoPreview] = useState<string | null>(null);
  const [receiptPhotoName, setReceiptPhotoName] = useState<string | null>(null);
  const [receiptScanSource, setReceiptScanSource] = useState<'ai' | 'manual' | null>(null);
  const [receiptDrafts, setReceiptDrafts] = useState<ReceiptScanDraftItem[] | null>(null);

  // F6 Reminders optional Telegram chat id
  const [telegramChatId, setTelegramChatId] = useState('');

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const hydrateFormFromOverview = useCallback((data: ProOverviewResponse) => {
    const prefs = data.state.preferences;
    setWeeklyBudget(prefs.weeklyBudgetIdr);
    setDineOutBudget(prefs.dineOutBudgetIdr);
    setServings(prefs.defaultServings);
    setMaxMinutes(prefs.maxCookMinutes);
    setSelectedTools(prefs.cookingTools.length > 0 ? prefs.cookingTools : ['Satu Kompor']);
    setSelectedDiets(prefs.dietaryRestrictions);
    setTelegramChatId(prefs.reminderChannels.telegramChatId || '');
  }, []);

  const loadProState = useCallback(async () => {
    const reqId = ++proReqIdRef.current;
    if (!currentUser) {
      setIsLoading(false);
      setOverview(null);
      setReceiptDrafts(null);
      setReceiptPhotoPreview(null);
      setReceiptPhotoName(null);
      setReceiptScanSource(null);
      setReceiptRawText('');
      setMarketItemsText('');
      return;
    }
    setIsLoading(true);
    const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/state');
    if (!isMountedRef.current || reqId !== proReqIdRef.current) return;
    setIsLoading(false);
    if (res.ok && res.data?.success) {
      setOverview(res.data);
      hydrateFormFromOverview(res.data);
    } else if (res.error) {
      showToast('error', res.error);
    }
  }, [currentUser, hydrateFormFromOverview, showToast]);

  useEffect(() => {
    loadProState();
  }, [loadProState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSync = (event: Event) => {
      if (isDispatchingSyncRef.current) return;
      const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
      if (scope && scope !== 'pro' && scope !== 'auth' && scope !== 'all') return;
      void loadProState();
    };
    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === STORAGE_KEYS.CURRENT_USER ||
        e.key === STORAGE_KEYS.AUTH_TOKEN
      ) {
        void loadProState();
      }
    };
    window.addEventListener(STORAGE_SYNC_EVENT, handleSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(STORAGE_SYNC_EVENT, handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, [loadProState]);

  const handleSaveOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/onboarding', {
        method: 'POST',
        body: JSON.stringify({
          weeklyBudgetIdr: weeklyBudget,
          dineOutBudgetIdr: dineOutBudget,
          defaultServings: servings,
          maxCookMinutes: maxMinutes,
          cookingTools: selectedTools,
          dietaryRestrictions: selectedDiets,
          initialIngredientsText
        })
      });
      if (res.ok && res.data?.success) {
        proReqIdRef.current += 1;
        setOverview(res.data);
        hydrateFormFromOverview(res.data);
        setShowOnboardingEditor(false);
        dispatchProSync();
        showToast('success', 'Profil dapur & rencana makan berhasil diperbarui dalam sekejap!');
      } else {
        showToast('error', res.error || 'Gagal menyimpan preferensi dapur.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartTrial = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/trial/start', { method: 'POST' });
      if (res.ok && res.data?.success) {
        proReqIdRef.current += 1;
        setOverview(res.data);
        dispatchProSync();
        showToast('success', 'Trial 7 Hari BEMAS Pro aktif! Semua fitur Pro sekarang terbuka.');
      } else {
        showToast('error', res.error || 'Gagal mengaktifkan trial 7 hari.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMealPlanAction = async (
    dayId: string,
    action: 'cooked' | 'dined_out' | 'skipped',
    extra?: { placeId?: string; placeName?: string; dineOutCostIdr?: number },
    overrideRecipe?: Recipe
  ) => {
    if (isSubmitting) return;
    const targetPlan = overview?.state.mealPlans.find(p => p.id === dayId);
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse & { replanTriggered?: boolean }>(
        `/api/v1/pro/meal-plans/${encodeURIComponent(dayId)}/action`,
        {
          method: 'POST',
          body: JSON.stringify({ action, ...extra })
        }
      );
      if (res.ok && res.data?.success) {
        proReqIdRef.current += 1;
        setOverview(res.data);
        const recipeToOpen = overrideRecipe || targetPlan?.recipe;
        if (action === 'cooked' && recipeToOpen && onOpenChefRecipe) {
          onOpenChefRecipe(recipeToOpen);
          return;
        }
        if (action === 'dined_out') {
          onNavigateToMap();
          return;
        }
        if (res.data.replanTriggered) {
          showToast(
            'success',
            'Dicatat! Jadwal hari berikutnya otomatis disesuaikan agar bahan tetap aman.'
          );
        } else {
          showToast('success', 'Status makan malam hari ini diperbarui.');
        }
      } else {
        showToast('error', res.error || 'Gagal memperbarui status rencana makan.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSwapMealPlan = async (dayId: string, targetDate?: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>(
        `/api/v1/pro/meal-plans/${encodeURIComponent(dayId)}/swap`,
        { method: 'POST' }
      );
      if (res.ok && res.data?.success) {
        setOverview(res.data);
        const updatedPlan = targetDate
          ? res.data.state.mealPlans.find(p => p.date === targetDate)
          : res.data.state.mealPlans[0];
        const newTitle = updatedPlan?.recipe.title;
        showToast(
          'success',
          newTitle ? `Menu berhasil diganti ke "${newTitle}".` : 'Menu hari tersebut berhasil diganti.'
        );
      } else {
        showToast('error', res.error || 'Gagal mengganti menu harian.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleShopping = async (mode: 'toggle' | 'exclude' | 'buy_all', itemId?: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/shopping-list/toggle', {
        method: 'POST',
        body: JSON.stringify({ mode, itemId })
      });
      if (res.ok && res.data?.success) {
        setOverview(res.data);
        if (mode === 'buy_all') {
          showToast('success', 'Semua bahan di daftar belanja otomatis masuk ke stok kulkas!');
        }
      } else {
        showToast('error', res.error || 'Gagal memperbarui daftar belanja.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePantryAdjust = async (payload: {
    itemId?: string;
    addName?: string;
    quantityLevel: PantryQuantityLevel;
  }) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/pantry/adjust', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (res.ok && res.data?.success) {
        setOverview(res.data);
        if (payload.addName) {
          setManualIngredient('');
          showToast(
            'success',
            `${payload.addName} ditambahkan ke stok kulkas & rencana makan disesuaikan!`
          );
        }
      } else {
        showToast('error', res.error || 'Gagal memperbarui stok.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleWeeklySync = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const detected = weeklySyncInput
        .split(/[,;\n]/)
        .map(s => s.trim())
        .filter(Boolean);
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/pantry/weekly-sync', {
        method: 'POST',
        body: JSON.stringify({ detectedIngredients: detected })
      });
      if (res.ok && res.data?.success) {
        setOverview(res.data);
        showToast('success', 'Stok kulkas & jadwal 7 hari berhasil disinkronkan!');
      } else {
        showToast('error', res.error || 'Gagal sinkronisasi kulkas mingguan.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogDineOutPlace = async (
    placeId: string,
    placeName: string,
    menuName: string,
    estimatedCostIdr: number
  ) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/dine-out/log', {
        method: 'POST',
        body: JSON.stringify({ placeId, placeName, menuName, estimatedCostIdr })
      });
      if (res.ok && res.data?.success) {
        setOverview(res.data);
        showToast(
          'success',
          `Dicatat makan di ${placeName} (${formatIdr(estimatedCostIdr)}). Jatah makan luar terupdate!`
        );
      } else {
        showToast('error', res.error || 'Gagal mencatat makan di luar.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleParseReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const manualInput = receiptMode === 'receipt' ? receiptRawText.trim() : marketItemsText.trim();
    if (!receiptPhotoPreview && !manualInput) {
      showToast('error', 'Unggah foto struk/bahan atau ketik daftar belanja terlebih dahulu.');
      return;
    }

    setIsSubmitting(true);
    try {
      let aiItems: ReceiptScanDraftItem[] = [];
      let aiErrorMsg: string | null = null;

      if (receiptPhotoPreview) {
        try {
          const aiResult = await scanReceiptOrMarketPhotoWithAI({
            imageDataUrl: receiptPhotoPreview,
            mode: receiptMode,
            totalSpentIdr: marketTotalIdr,
            fileName: receiptPhotoName || undefined
          });
          aiItems = aiResult.items;
        } catch (err) {
          aiErrorMsg =
            err instanceof Error ? err.message : 'Gagal membaca foto dengan Gemini Vision AI.';
        }
      }

      if (aiItems.length > 0 && !manualInput) {
        setReceiptDrafts(aiItems);
        setReceiptScanSource('ai');
        showToast(
          'success',
          'Foto berhasil dibaca oleh Gemini Vision AI! Periksa & edit draft sebelum disimpan.'
        );
        return;
      }

      if (!manualInput) {
        showToast('error', aiErrorMsg || 'Gagal memproses struk/foto bahan.');
        return;
      }

      const res = await apiRequest<{
        success: boolean;
        requiresConfirmation: boolean;
        draftItems: ReceiptScanDraftItem[];
      }>('/api/v1/pro/receipts/parse', {
        method: 'POST',
        body: JSON.stringify({
          mode: receiptMode,
          rawText: receiptRawText,
          totalSpentIdr: marketTotalIdr,
          marketItemsText
        })
      });

      if (aiItems.length > 0) {
        const manualExtra = res.ok && res.data?.draftItems ? res.data.draftItems : [];
        const seen = new Set(aiItems.map(i => i.name.toLowerCase()));
        const merged = [...aiItems, ...manualExtra.filter(m => !seen.has(m.name.toLowerCase()))];
        setReceiptDrafts(merged);
        setReceiptScanSource('ai');
        showToast(
          'success',
          'Foto berhasil dibaca oleh Gemini Vision AI! Periksa & edit draft sebelum disimpan.'
        );
        return;
      }

      if (res.ok && res.data?.success) {
        setReceiptDrafts(res.data.draftItems);
        setReceiptScanSource('manual');
        showToast(
          'success',
          aiErrorMsg
            ? `AI foto belum aktif (${aiErrorMsg}), beralih ke daftar manual.`
            : 'Daftar belanjaan siap diperiksa. Silakan edit sebelum disimpan.'
        );
        return;
      }

      showToast('error', aiErrorMsg || res.error || 'Gagal memproses struk/foto bahan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReceiptDrafts = async () => {
    if (!receiptDrafts || receiptDrafts.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/receipts/confirm', {
        method: 'POST',
        body: JSON.stringify({ items: receiptDrafts })
      });
      if (res.ok && res.data?.success) {
        setOverview(res.data);
        setReceiptDrafts(null);
        setReceiptPhotoPreview(null);
        setReceiptPhotoName(null);
        setReceiptScanSource(null);
        setReceiptRawText('');
        setMarketItemsText('');
        showToast(
          'success',
          'Bahan terkonfirmasi masuk ke stok kulkas, daftar belanja & rencana makan disesuaikan!'
        );
      } else {
        showToast('error', res.error || 'Gagal menyimpan item struk.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReminderChannelChange = async (
    patch: Partial<{ webPush: boolean; email: boolean; telegram: boolean; telegramChatId: string }>
  ) => {
    if (!overview) return;
    const nextChannels = {
      ...overview.state.preferences.reminderChannels,
      ...patch
    };
    const res = await apiRequest<{
      success: boolean;
      reminderChannels: ProOverviewResponse['state']['preferences']['reminderChannels'];
      reminders: ProOverviewResponse['reminders'];
    }>('/api/v1/pro/reminders/preferences', {
      method: 'POST',
      body: JSON.stringify({ reminderChannels: nextChannels })
    });
    if (res.ok && res.data?.success) {
      setOverview(prev =>
        prev
          ? {
              ...prev,
              state: {
                ...prev.state,
                preferences: {
                  ...prev.state.preferences,
                  reminderChannels: res.data!.reminderChannels
                }
              },
              reminders: res.data!.reminders
            }
          : prev
      );
      showToast('success', 'Preferensi pengingat (maks. 2/hari) diperbarui.');
    } else {
      showToast('error', res.error || 'Gagal menyimpan preferensi pengingat.');
    }
  };

  const handleTestReminder = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<{
        success: boolean;
        reminders?: ProReminderItem[];
        dispatched?: { webPush: boolean; email: boolean; telegram: boolean };
      }>('/api/v1/pro/reminders/test', { method: 'POST' });
      if (res.ok && res.data?.success) {
        const fallbackReminders: ProReminderItem[] =
          res.data.reminders && res.data.reminders.length > 0
            ? res.data.reminders
            : [
                {
                  id: `rem-test-${Date.now()}`,
                  type: 'evening_dinner',
                  title: 'Pengingat Dapur BEMAS',
                  message: 'Cek rencana masak malam ini & bahan kulkas agar tetap hemat.'
                }
              ];

        onSyncNotifications?.(fallbackReminders, { unread: true, prefixTimeLabel: 'Baru saja' });

        if (
          res.data.dispatched?.webPush &&
          typeof window !== 'undefined' &&
          'Notification' in window
        ) {
          const first = fallbackReminders[0];
          if (window.Notification.permission === 'granted') {
            new window.Notification(first.title, { body: first.message });
          } else if (window.Notification.permission === 'default') {
            void window.Notification.requestPermission().then(perm => {
              if (perm === 'granted') {
                new window.Notification(first.title, { body: first.message });
              }
            });
          }
        }

        const first = fallbackReminders[0];
        showToast(
          'success',
          `Notifikasi "${first.title}" masuk ke ikon Lonceng di pojok kanan atas!${
            res.data.dispatched?.email ? ' Email juga dijadwalkan ke ' + currentUser?.email + '.' : ''
          }`
        );
      } else {
        showToast('error', res.error || 'Gagal mengirim tes pengingat.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickImageInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const mime = (file.type || '').toLowerCase().trim();
    const isSupported = mime
      ? ALLOWED_IMAGE_MIME_TYPES.has(mime)
      : ALLOWED_IMAGE_EXT_REGEX.test(file.name || '');
    if (!isSupported) {
      showToast('error', 'Format file tidak didukung. Pilih foto JPG, PNG, atau WEBP.');
      return;
    }
    if (file.size > MAX_IMAGE_FILE_SIZE_BYTES) {
      showToast('error', 'Ukuran file terlalu besar. Maksimal 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const compressedUrl = await compressReceiptImageIfNeeded(reader.result, 1400, 0.82);
      if (!isMountedRef.current) return;
      setReceiptPhotoPreview(compressedUrl);
      setReceiptPhotoName(file.name);
      showToast(
        'success',
        `Foto "${file.name}" dimuat! Klik Analisis untuk membaca isi foto dengan AI.`
      );
    };
    reader.onerror = () => {
      if (!isMountedRef.current) return;
      showToast('error', 'Gagal membaca file foto dari perangkat.');
    };
    reader.readAsDataURL(file);
  };

  // --- Guest / Belum Login View ---
  if (!currentUser) {
    return (
      <div className="space-y-6 animate-bemas-up">
        <section className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-8 lg:p-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F] text-xs font-bold mb-4">
            <Crown className="w-3.5 h-3.5 text-[#D64018]" />
            <span>Dapur Hemat &amp; Rencana Makan · BEMAS Pro</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-[#1B1411] leading-tight tracking-tight mb-3">
            Masak Hemat Tanpa Ribet Mikir{' '}
            <span className="italic text-[#1B5E43]">"Malam Ini Makan Apa?"</span>
          </h1>
          <p className="text-[#63564F] text-sm sm:text-base max-w-2xl leading-relaxed mb-6">
            Bagian gratis BEMAS (Masak vs Beli, Peta Warung, Filter &amp; Rute, 5 Resep AI/hari,
            serta lapor harga warung) tetap gratis selamanya. Masuk untuk mencoba rencana makan 7
            hari, stok kulkas otomatis, dan scan struk AI.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onNavigateToSubscription || onOpenAuthModal}
              className="px-6 py-3 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white font-bold text-xs sm:text-sm shadow-sm transition-colors cursor-pointer"
            >
              {onNavigateToSubscription
                ? 'Lihat Paket & Trial 7 Hari di Profil'
                : 'Masuk / Daftar untuk Trial 7 Hari Gratis'}
            </button>
            <button
              type="button"
              onClick={onNavigateToMap}
              className="px-6 py-3 rounded-full bg-white border border-[#E8DDD2] text-[#1B1411] hover:border-[#D64018] font-bold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              Lihat Peta Warung Hemat
            </button>
          </div>
        </section>

        {/* Pengenalan Rencana Makan */}
        <section className="bemas-card rounded-3xl p-6 sm:p-8 space-y-5">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#1B5E43]">
              Pengenalan Rencana Makan
            </span>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] mt-1">
              Semua Kebutuhan Dapur Mingguan dalam Satu Alur Rapi
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-[#CFE3D6] bg-[#EAF4EE]/60 p-5 space-y-2">
              <ChefHat className="w-5 h-5 text-[#1B5E43]" />
              <h3 className="font-display text-base font-bold text-[#1B1411]">
                Meal Plan 7 Hari Otomatis
              </h3>
              <p className="text-xs text-[#63564F] leading-relaxed">
                Jadwal masak malam 7 hari sesuai budget dan alat masak, lengkap dengan Mode Hari Capek.
              </p>
            </div>
            <div className="rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] p-5 space-y-2">
              <Package className="w-5 h-5 text-[#1B5E43]" />
              <h3 className="font-display text-base font-bold text-[#1B1411]">
                Stok Kulkas &amp; Kedaluwarsa
              </h3>
              <p className="text-xs text-[#63564F] leading-relaxed">
                Pantau masa simpan bahan di kulkas dan buat daftar belanja otomatis tanpa beli ganda.
              </p>
            </div>
            <div className="rounded-2xl border border-[#F2D2C7] bg-[#FDF0EB]/70 p-5 space-y-2">
              <Receipt className="w-5 h-5 text-[#D64018]" />
              <h3 className="font-display text-base font-bold text-[#1B1411]">
                Scan Struk Belanja AI
              </h3>
              <p className="text-xs text-[#63564F] leading-relaxed">
                Foto struk belanja atau belanjaan pasar, cek hasil baca AI, lalu simpan ke stok kulkas.
              </p>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const state = overview?.state;
  const limits = overview?.limits;
  const isProOrTrial = state ? state.planTier !== 'free' : false;
  const remainingTrialDays = state?.trialEndsAt
    ? Math.max(0, Math.ceil((state.trialEndsAt - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;

  const todayPlan = state?.mealPlans[0];
  const upcomingPlans = state ? state.mealPlans.slice(1) : [];

  return (
    <div className="space-y-6 animate-bemas-up">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-6 right-4 z-50 max-w-sm rounded-2xl px-4 py-3 shadow-lg border flex items-start gap-2.5 text-xs sm:text-sm font-semibold ${
            toast.type === 'success'
              ? 'bg-[#EAF4EE] border-[#CFE3D6] text-[#1B5E43]'
              : 'bg-[#FDF0EB] border-[#F2D2C7] text-[#D64018]'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Editorial Hero Header */}
      <section className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div>
            <div className="flex flex-wrap items-center gap-3 mb-3">
              <span
                className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-bold ${
                  state?.planTier === 'pro'
                    ? 'bg-[#1B5E43] text-white'
                    : state?.planTier === 'trial'
                    ? 'bg-[#1B1411] text-[#FAF6F0]'
                    : 'bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F]'
                }`}
              >
                {state?.planTier === 'pro' ? (
                  <>
                    <Crown className="w-3.5 h-3.5" /> BEMAS Pro Aktif
                  </>
                ) : state?.planTier === 'trial' ? (
                  <>
                    <Sparkles className="w-3.5 h-3.5" /> Trial Pro ({remainingTrialDays} hari
                    tersisa)
                  </>
                ) : (
                  <>Paket Gratis (Free)</>
                )}
              </span>
              {limits && state && (
                <span className="text-xs font-semibold text-[#63564F]">
                  Kuota Resep AI{' '}
                  <strong className="text-[#1B1411]">
                    {state.usage.dailyAiUsed}/{limits.dailyAiLimit}
                  </strong>{' '}
                  hari ini · Foto Struk{' '}
                  <strong className="text-[#1B1411]">
                    {state.usage.monthlyPhotosUsed}/{limits.monthlyPhotoLimit}
                  </strong>{' '}
                  bulan ini
                </span>
              )}
            </div>

            <h1 className="font-display text-2xl sm:text-4xl font-extrabold text-[#1B1411] leading-tight tracking-tight">
              Dapur Hemat &amp; Rencana Makan
            </h1>
            <p className="text-xs sm:text-sm text-[#63564F] mt-1.5 max-w-2xl leading-relaxed">
              Agenda masak malam 7 hari yang menyesuaikan stok kulkas, daftar belanja otomatis, dan
              opsi warung terdekat dalam satu alur rapi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isProOrTrial ? (
              <button
                type="button"
                onClick={() => {
                  if (onNavigateToSubscription) {
                    onNavigateToSubscription();
                  } else {
                    setSubTab('billing');
                  }
                }}
                className="px-5 py-2.5 rounded-full bg-white border border-[#E8DDD2] hover:border-[#1B1411] text-xs sm:text-sm font-bold text-[#1B1411] transition-colors cursor-pointer"
              >
                Kelola Langganan di Profil →
              </button>
            ) : onNavigateToSubscription ? (
              <button
                type="button"
                onClick={onNavigateToSubscription}
                className="px-5 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer"
              >
                Lihat Paket &amp; Trial 7 Hari di Profil
              </button>
            ) : (
              state &&
              !state.trialUsed && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleStartTrial}
                  className="px-5 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  Aktifkan Trial 7 Hari Gratis
                </button>
              )
            )}
            <button
              type="button"
              onClick={loadProState}
              disabled={isLoading}
              aria-label="Muat ulang status dapur"
              className="p-2.5 rounded-full bg-white border border-[#E8DDD2] text-[#63564F] hover:text-[#1B1411] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Navigation Sub-tab Pills (Pro / Trial Users) */}
        {isProOrTrial && (
          <div className="flex flex-wrap gap-2 mt-6 pt-5 border-t border-[#E8DDD2]">
            {[
              { id: 'plan' as const, label: 'Rencana & Hari Capek', icon: ChefHat },
              { id: 'pantry' as const, label: 'Belanja, Stok & Foto Struk', icon: ShoppingCart },
              { id: 'billing' as const, label: 'Laporan Hemat & Pengingat', icon: CreditCard }
            ].map(tab => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-bold border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
                      : 'bg-white text-[#63564F] border-[#E8DDD2] hover:border-[#1B1411]/40 hover:text-[#1B1411]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {isLoading && !overview ? (
        <div className="bemas-card rounded-3xl p-10 text-center text-sm text-[#63564F]">
          Memuat data dapur Pro Anda...
        </div>
      ) : null}

      {/* ===================== FREE USER VIEW: PENGENALAN RENCANA MAKAN ===================== */}
      {overview && state && !isProOrTrial && (
        <section className="bemas-card rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1B5E43]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Pengenalan Rencana Makan</span>
              </span>
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#1B1411]">
                Masak Terencana &amp; Hemat Tanpa Pusing Stok Kulkas
              </h2>
              <p className="text-xs sm:text-sm text-[#63564F] max-w-2xl leading-relaxed">
                Aktifkan Trial 7 Hari Gratis atau pilih paket BEMAS Pro di halaman Profil untuk
                membuka seluruh fitur Rencana Makan.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-[#CFE3D6] bg-[#EAF4EE]/65 p-5 space-y-2.5">
              <div className="w-9 h-9 rounded-xl bg-white border border-[#CFE3D6] text-[#1B5E43] flex items-center justify-center">
                <ChefHat className="w-4 h-4" />
              </div>
              <h3 className="font-display text-base font-bold text-[#1B1411]">
                Meal Plan 7 Hari Otomatis
              </h3>
              <p className="text-xs text-[#63564F] leading-relaxed">
                Rencana makan malam 7 hari sesuai budget, porsi, alat masak, serta Mode Hari Capek
                ≤10 menit.
              </p>
            </div>

            <div className="rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] p-5 space-y-2.5">
              <div className="w-9 h-9 rounded-xl bg-white border border-[#E8DDD2] text-[#1B5E43] flex items-center justify-center">
                <Package className="w-4 h-4" />
              </div>
              <h3 className="font-display text-base font-bold text-[#1B1411]">
                Stok Kulkas &amp; Kedaluwarsa
              </h3>
              <p className="text-xs text-[#63564F] leading-relaxed">
                Hitung mundur masa simpan bahan dan daftar belanja otomatis yang menyesuaikan isi
                kulkasmu.
              </p>
            </div>

            <div className="rounded-2xl border border-[#F2D2C7] bg-[#FDF0EB]/75 p-5 space-y-2.5">
              <div className="w-9 h-9 rounded-xl bg-white border border-[#F2D2C7] text-[#D64018] flex items-center justify-center">
                <Receipt className="w-4 h-4" />
              </div>
              <h3 className="font-display text-base font-bold text-[#1B1411]">
                Scan Struk Belanja AI
              </h3>
              <p className="text-xs text-[#63564F] leading-relaxed">
                Foto struk minimarket atau belanjaan pasar, periksa hasil baca AI, lalu simpan ke
                stok kulkas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {onNavigateToSubscription ? (
              <button
                type="button"
                onClick={onNavigateToSubscription}
                className="px-6 py-3 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer"
              >
                Lihat Paket &amp; Trial 7 Hari di Profil
              </button>
            ) : (
              !state.trialUsed && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleStartTrial}
                  className="px-6 py-3 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  Aktifkan Trial 7 Hari Gratis
                </button>
              )
            )}
            <button
              type="button"
              onClick={onNavigateToMap}
              className="px-5 py-3 rounded-full bg-white border border-[#E8DDD2] hover:border-[#D64018] text-xs sm:text-sm font-bold text-[#1B1411] transition-colors cursor-pointer"
            >
              Jelajahi Peta Warung Hemat
            </button>
          </div>
        </section>
      )}

      {/* ===================== SUB-TAB 1: RENCANA & HARI CAPEK ===================== */}
      {overview && state && isProOrTrial && subTab === 'plan' && (
        <div className="space-y-6">
          {/* F1 Onboarding (±1 menit) or Quick Edit */}
          {(!state.preferences.onboardingCompleted || showOnboardingEditor) && (
            <form
              onSubmit={handleSaveOnboarding}
              className="bemas-card rounded-3xl p-5 sm:p-7 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E8DDD2]">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#D64018]">
                    Pengaturan Cepat ±1 Menit
                  </span>
                  <h2 className="font-display text-xl font-bold text-[#1B1411]">
                    Sesuaikan Budget, Porsi &amp; Alat Masak Kamu
                  </h2>
                </div>
                {state.preferences.onboardingCompleted && (
                  <button
                    type="button"
                    onClick={() => setShowOnboardingEditor(false)}
                    className="text-xs font-bold text-[#63564F] hover:text-[#1B1411] cursor-pointer"
                  >
                    Tutup
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <label className="block text-xs font-bold text-[#63564F]">
                  Budget Makan / Minggu (Rp)
                  <input
                    type="number"
                    min={20000}
                    step={5000}
                    value={weeklyBudget}
                    onChange={e => setWeeklyBudget(Number(e.target.value))}
                    className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm font-bold text-[#1B1411]"
                  />
                </label>
                <label className="block text-xs font-bold text-[#63564F]">
                  Jatah Makan di Luar / Minggu (Rp)
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={dineOutBudget}
                    onChange={e => setDineOutBudget(Number(e.target.value))}
                    className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm font-bold text-[#1B1411]"
                  />
                </label>
                <label className="block text-xs font-bold text-[#63564F]">
                  Jumlah Porsi per Masak
                  <input
                    type="number"
                    min={1}
                    max={15}
                    value={servings}
                    onChange={e => setServings(Number(e.target.value))}
                    className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm font-bold text-[#1B1411]"
                  />
                </label>
                <label className="block text-xs font-bold text-[#63564F]">
                  Maksimal Waktu Masak (Menit)
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={maxMinutes}
                    onChange={e => setMaxMinutes(Number(e.target.value))}
                    className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm font-bold text-[#1B1411]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-bold text-[#63564F] mb-2">Alat Masak yang Tersedia</p>
                  <div className="flex flex-wrap gap-2">
                    {COOKING_TOOL_OPTIONS.map(tool => {
                      const active = selectedTools.includes(tool);
                      return (
                        <button
                          key={tool}
                          type="button"
                          onClick={() =>
                            setSelectedTools(prev =>
                              prev.includes(tool) ? prev.filter(t => t !== tool) : [...prev, tool]
                            )
                          }
                          className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#EAF4EE] border-[#1B5E43] text-[#1B5E43]'
                              : 'bg-[#FAF6F0] border-[#E8DDD2] text-[#63564F]'
                          }`}
                        >
                          {tool}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-bold text-[#63564F] mb-2">Pantangan / Preferensi</p>
                  <div className="flex flex-wrap gap-2">
                    {DIET_OPTIONS.map(diet => {
                      const active = selectedDiets.includes(diet);
                      return (
                        <button
                          key={diet}
                          type="button"
                          onClick={() =>
                            setSelectedDiets(prev =>
                              prev.includes(diet) ? prev.filter(d => d !== diet) : [...prev, diet]
                            )
                          }
                          className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1B1411] border-[#1B1411] text-[#FAF6F0]'
                              : 'bg-[#FAF6F0] border-[#E8DDD2] text-[#63564F]'
                          }`}
                        >
                          {diet}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <label className="block text-xs font-bold text-[#63564F]">
                Bahan Awal yang Ada di Kulkas / Dapur Sekarang (pisahkan dengan koma)
                <input
                  type="text"
                  value={initialIngredientsText}
                  onChange={e => setInitialIngredientsText(e.target.value)}
                  placeholder="Contoh: Telur Ayam, Tempe, Bawang Putih, Kecap"
                  className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm text-[#1B1411]"
                />
              </label>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-6 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs sm:text-sm font-bold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {isSubmitting ? 'Menyimpan...' : 'Simpan & Susun Rencana 7 Hari'}
                </button>
              </div>
            </form>
          )}

          {/* Compact Control Strip: Budget + Ubah Preferensi + Mode Hari Capek (F7 & F8) */}
          <div className="bemas-card rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#1B1411]">
                  <Wallet className="w-4 h-4 text-[#1B5E43]" />
                  <span>Budget: {formatIdr(state.preferences.weeklyBudgetIdr)}/mgg</span>
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-[#1B1411]">
                  <UtensilsCrossed className="w-4 h-4 text-[#D64018]" />
                  <span>
                    Sisa Makan Luar:{' '}
                    <strong className="text-[#D64018]">
                      {formatIdr(overview.weeklyReport.estimatedRemainingDineOutBudgetIdr)}
                    </strong>
                    <span className="text-[#63564F] font-normal">
                      {' '}
                      / {formatIdr(state.preferences.dineOutBudgetIdr)}
                    </span>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#63564F] font-medium">
                  <Clock className="w-4 h-4" />
                  <span>
                    Maks {state.preferences.maxCookMinutes} mnt · {state.preferences.defaultServings}{' '}
                    porsi
                  </span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {state.preferences.onboardingCompleted && !showOnboardingEditor && (
                  <button
                    type="button"
                    onClick={() => setShowOnboardingEditor(true)}
                    className="px-3.5 py-1.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] hover:border-[#1B1411] text-xs font-bold text-[#1B1411] cursor-pointer transition-colors"
                  >
                    Ubah Budget &amp; Preferensi
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!isProOrTrial) {
                      showToast(
                        'error',
                        'Aktifkan Trial 7 Hari atau BEMAS Pro untuk Mode Hari Capek.'
                      );
                      return;
                    }
                    setTiredModeActive(v => !v);
                  }}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                    tiredModeActive
                      ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411]'
                      : 'bg-[#FDF0EB] text-[#D64018] border-[#F2D2C7] hover:bg-[#FADFD4]'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{tiredModeActive ? 'Tutup Mode Capek' : 'Lagi Capek? Klik Sini'}</span>
                  {!isProOrTrial && <Lock className="w-3 h-3" />}
                </button>
              </div>
            </div>

            {/* Mode Hari Capek Mini Duel: Masak <=10m vs Warung Budget */}
            {tiredModeActive && isProOrTrial && (
              <div className="pt-4 border-t border-[#E8DDD2] grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl bg-[#EAF4EE] border border-[#CFE3D6] p-4 flex flex-col justify-between gap-3">
                  <div>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white bg-[#1B5E43] px-2.5 py-0.5 rounded-full mb-2">
                      <Flame className="w-3 h-3" /> Masak Super Cepat (≤ 10 Menit)
                    </span>
                    <h3 className="font-display font-bold text-[#1B1411] text-lg">
                      {overview.tiredMode.fastRecipe.title}
                    </h3>
                    <p className="text-xs text-[#63564F] mt-1">
                      {overview.tiredMode.fastRecipe.prepTime} ·{' '}
                      {overview.tiredMode.fastRecipe.servings} porsi (
                      {overview.tiredMode.fastRecipe.difficulty})
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {onOpenChefRecipe && (
                      <button
                        type="button"
                        onClick={() => onOpenChefRecipe(overview.tiredMode.fastRecipe)}
                        className="px-4 py-2 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer"
                      >
                        Lihat Langkah Masak
                      </button>
                    )}
                    {state.mealPlans[0] && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          handleMealPlanAction(
                            state.mealPlans[0].id,
                            'cooked',
                            undefined,
                            overview.tiredMode.fastRecipe
                          )
                        }
                        className="px-4 py-2 rounded-full bg-white border border-[#CFE3D6] text-xs font-bold text-[#1B1411] cursor-pointer"
                      >
                        Masak Menu Ini Hari Ini
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#D64018]">
                      Warung Masuk Budget (Sisa{' '}
                      {formatIdr(overview.tiredMode.remainingDineOutBudgetIdr)})
                    </span>
                    <button
                      type="button"
                      onClick={onNavigateToMap}
                      className="text-xs font-bold text-[#D64018] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" /> Buka Peta
                    </button>
                  </div>

                  {overview.tiredMode.affordablePlaces.length === 0 ? (
                    <p className="text-xs text-[#63564F]">
                      Belum ada warung dalam sisa budget Anda minggu ini. Cek kembali jatah makan
                      di luar atau pilih masak cepat di sebelah.
                    </p>
                  ) : (
                    <div className="bg-white rounded-xl border border-[#F2D2C7] divide-y divide-[#E8DDD2] overflow-hidden">
                      {overview.tiredMode.affordablePlaces.slice(0, 3).map(place => {
                        const cheapest =
                          place.menuList.length > 0
                            ? place.menuList.reduce(
                                (min, m) => (m.price < min.price ? m : min),
                                place.menuList[0]
                              )
                            : { name: 'Menu Hemat', price: 15000 };
                        return (
                          <div
                            key={place.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#1B1411] truncate">
                                {place.name}
                              </p>
                              <p className="text-[11px] text-[#63564F] truncate">
                                {cheapest.name} · Mulai {formatIdr(cheapest.price)} ·{' '}
                                {place.priceRange}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() =>
                                handleLogDineOutPlace(
                                  place.id,
                                  place.name,
                                  cheapest.name,
                                  cheapest.price
                                )
                              }
                              className="px-3 py-1.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                            >
                              Jadi makan di sini
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* F2 & F5 Editorial Agenda: Hari Ini (Featured Card) + Hari ke-2..7 (Agenda Rows) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411]">
                  Agenda Makan Malam Mingguan
                </h2>
                <p className="text-xs text-[#63564F]">
                  Fokus menu hari ini paling atas, diikuti rencana 6 hari ke depan tanpa tumpukan
                  kotak.
                </p>
              </div>
              {!isProOrTrial && (
                <span className="text-xs font-bold text-[#D64018]">
                  Paket Gratis: Pratinjau Hari ke-1 terbuka
                </span>
              )}
            </div>

            {/* Featured Card: Hari Ini */}
            {todayPlan && (
              <div className="bemas-card rounded-3xl p-5 sm:p-6">
                <div className="flex flex-col sm:flex-row gap-5 items-start sm:items-center justify-between">
                  <div className="flex gap-4 items-start min-w-0 flex-1">
                    <img
                      src={todayPlan.recipe.imageUrl || FALLBACK_FOOD_IMAGE}
                      alt={todayPlan.recipe.title}
                      onError={e => {
                        const img = e.currentTarget;
                        if (img.dataset.fallbackApplied === 'true') return;
                        img.dataset.fallbackApplied = 'true';
                        img.src = FALLBACK_FOOD_IMAGE;
                      }}
                      className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover shrink-0 border border-[#E8DDD2] bg-[#FAF6F0]"
                    />
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#D64018]">
                          {todayPlan.dayLabel} · {todayPlan.date}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                            getStatusBadgeMeta(todayPlan.status).className
                          }`}
                        >
                          {getStatusBadgeMeta(todayPlan.status).label}
                        </span>
                      </div>

                      <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] leading-snug">
                        {todayPlan.recipe.title}
                      </h3>

                      <p className="text-xs text-[#63564F] font-medium">
                        {todayPlan.recipe.prepTime} · Est. modal masak{' '}
                        <strong className="text-[#1B1411]">
                          {formatIdr(todayPlan.estimatedCookCostIdr)}
                        </strong>
                        {todayPlan.urgentIngredientsUsed.length > 0 && (
                          <>
                            {' '}
                            ·{' '}
                            <span className="text-[#1B5E43] font-bold">
                              Prioritaskan: {todayPlan.urgentIngredientsUsed.join(', ')}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleMealPlanAction(todayPlan.id, 'cooked')}
                      className="px-4 py-2 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer"
                    >
                      Masak
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() =>
                        handleMealPlanAction(todayPlan.id, 'dined_out', { dineOutCostIdr: 18000 })
                      }
                      className="px-4 py-2 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs font-bold cursor-pointer"
                    >
                      Makan Luar
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleSwapMealPlan(todayPlan.id, todayPlan.date)}
                      title="Tukar menu hari ini dengan resep lain"
                      className="px-3.5 py-2 rounded-full bg-white border border-[#E8DDD2] hover:border-[#1B1411] text-[#1B1411] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Ganti Menu</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleMealPlanAction(todayPlan.id, 'skipped')}
                      className="px-3 py-2 rounded-full bg-[#FAF6F0] hover:bg-[#EFE6DC] text-[#63564F] text-xs font-bold cursor-pointer"
                    >
                      Lewat
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Days 2–7: Single Clean Editorial Agenda List */}
            {upcomingPlans.length > 0 && (
              <div className="bemas-card rounded-3xl overflow-hidden divide-y divide-[#E8DDD2]">
                {upcomingPlans.map(plan => {
                  const locked = !isProOrTrial;
                  const meta = getStatusBadgeMeta(plan.status);
                  return (
                    <div
                      key={plan.id}
                      className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[#FAF6F0]/55 transition-colors"
                    >
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-[#D64018]">
                            {plan.dayLabel} · {plan.date}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <h3 className="font-display text-base sm:text-lg font-bold text-[#1B1411] truncate">
                          {plan.recipe.title}
                        </h3>
                        <p className="text-xs text-[#63564F]">
                          {plan.recipe.prepTime} · Est. {formatIdr(plan.estimatedCookCostIdr)}
                          {plan.urgentIngredientsUsed.length > 0 && (
                            <span className="text-[#1B5E43] font-semibold">
                              {' '}
                              · Pakai: {plan.urgentIngredientsUsed.join(', ')}
                            </span>
                          )}
                        </p>
                      </div>

                      {locked ? (
                        <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#63564F] shrink-0">
                          <span className="inline-flex items-center gap-1.5 bg-[#FAF6F0] border border-[#E8DDD2] px-3 py-1.5 rounded-full">
                            <Lock className="w-3.5 h-3.5 text-[#63564F]" />
                            <span>Terkunci (Pro / Trial)</span>
                          </span>
                          {!state.trialUsed && (
                            <button
                              type="button"
                              onClick={handleStartTrial}
                              className="text-xs font-bold text-[#1B5E43] hover:underline cursor-pointer"
                            >
                              Buka Trial 7 Hari Gratis
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleMealPlanAction(plan.id, 'cooked')}
                            className="px-3.5 py-1.5 rounded-full bg-[#EAF4EE] hover:bg-[#D7EBE0] text-[#1B5E43] text-xs font-bold cursor-pointer"
                          >
                            Masak
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() =>
                              handleMealPlanAction(plan.id, 'dined_out', { dineOutCostIdr: 18000 })
                            }
                            className="px-3.5 py-1.5 rounded-full bg-[#FDF0EB] hover:bg-[#FADFD4] text-[#D64018] text-xs font-bold cursor-pointer"
                          >
                            Makan Luar
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleSwapMealPlan(plan.id, plan.date)}
                            title="Tukar menu hari ini dengan resep lain"
                            className="px-3 py-1.5 rounded-full bg-white border border-[#E8DDD2] hover:border-[#1B1411] text-[#1B1411] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Ganti Menu</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleMealPlanAction(plan.id, 'skipped')}
                            className="px-3 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#EFE6DC] text-[#63564F] text-xs font-bold cursor-pointer"
                          >
                            Lewat
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================== SUB-TAB 2: BELANJA, STOK & FOTO STRUK ===================== */}
      {overview && state && isProOrTrial && subTab === 'pantry' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* F3 Shopping List */}
            <div className="bemas-card rounded-3xl overflow-hidden flex flex-col">
              <div className="p-4 sm:p-5 border-b border-[#E8DDD2] flex flex-wrap items-start sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-bold text-[#1B1411] flex flex-wrap items-center gap-2">
                    <ShoppingCart className="w-4 h-4 text-[#D64018] shrink-0" />
                    <span>Daftar Belanja Otomatis</span>
                  </h2>
                  <p className="text-xs text-[#63564F] mt-0.5">
                    Sudah dikurangi stok kulkas. Centang saat dibeli agar otomatis masuk ke stok.
                  </p>
                </div>
                {isProOrTrial && state.shoppingList.length > 0 && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleToggleShopping('buy_all')}
                    className="px-3.5 py-1.5 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-white text-xs font-bold shrink-0 cursor-pointer transition-colors"
                  >
                    Beli Semua → Stok
                  </button>
                )}
              </div>

              {!isProOrTrial ? (
                <div className="p-8 text-center space-y-2">
                  <Lock className="w-5 h-5 text-[#63564F] mx-auto" />
                  <p className="text-sm font-bold text-[#1B1411]">
                    Daftar Belanja Otomatis Khusus Pro / Trial
                  </p>
                  <p className="text-xs text-[#63564F]">
                    Otomatis hitung kekurangan bahan dari rencana 7 hari dan pindahkan ke stok
                    dalam 1 klik.
                  </p>
                </div>
              ) : state.shoppingList.length === 0 ? (
                <p className="text-sm text-[#63564F] p-6">
                  Semua bahan untuk rencana makan minggu ini sudah tersedia di kulkas Anda.
                </p>
              ) : (
                <div className="divide-y divide-[#E8DDD2] max-h-96 overflow-y-auto bemas-scroll">
                  {state.shoppingList.map(item => (
                    <div
                      key={item.id}
                      className={`px-5 py-3 flex items-center justify-between gap-2 transition-colors ${
                        item.isExcluded
                          ? 'bg-[#FAF6F0] opacity-55'
                          : item.isChecked
                          ? 'bg-[#EAF4EE]/60'
                          : 'bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => handleToggleShopping('toggle', item.id)}
                        className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            item.isChecked
                              ? 'bg-[#1B5E43] border-[#1B5E43] text-white'
                              : 'border-[#D7C8BA] bg-white'
                          }`}
                        >
                          {item.isChecked && <Check className="w-3.5 h-3.5" />}
                        </span>
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-bold truncate ${
                              item.isChecked || item.isExcluded
                                ? 'line-through text-[#63564F]'
                                : 'text-[#1B1411]'
                            }`}
                          >
                            {item.name}
                          </p>
                          <p className="text-[11px] text-[#63564F]">
                            {item.amount} · Est. {formatIdr(item.estimatedCostIdr)}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => handleToggleShopping('exclude', item.id)}
                        className="text-[11px] font-bold text-[#63564F] hover:text-[#1B1411] px-2.5 py-1 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] cursor-pointer"
                      >
                        {item.isExcluded ? 'Aktifkan' : 'Sudah Ada'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* F4 Stok Bahan + Hitung Mundur Kedaluwarsa */}
            <div className="bemas-card rounded-3xl overflow-hidden flex flex-col">
              <div className="p-4 sm:p-5 border-b border-[#E8DDD2] space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-[#1B1411] flex flex-wrap items-center gap-2">
                      <Package className="w-4 h-4 text-[#1B5E43] shrink-0" />
                      <span>Stok Kulkas &amp; Kedaluwarsa</span>
                    </h2>
                    <p className="text-xs text-[#63564F] mt-0.5">
                      Estimasi masa simpan, status pemakaian jadwal, &amp; racik ke Resep AI.
                    </p>
                  </div>
                  {onOpenRecipeWithIngredients &&
                    state.pantry.some(item => item.quantityLevel !== 'empty') && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRecipeWithIngredients(
                            Array.from(
                              new Set(
                                state.pantry
                                  .filter(item => item.quantityLevel !== 'empty')
                                  .slice(0, 8)
                                  .map(item => normalizePantryIngredientForRecipe(item.name))
                                  .filter(Boolean)
                              )
                            )
                          )
                        }
                        className="px-3.5 py-1.5 rounded-full bg-[#EAF4EE] hover:bg-[#D7EBE0] border border-[#CFE3D6] text-[#1B5E43] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Racik Semua ke Resep AI</span>
                      </button>
                    )}
                </div>

                <form
                  onSubmit={e => {
                    e.preventDefault();
                    if (isSubmitting || manualIngredient.trim().length < 2) return;
                    void handlePantryAdjust({
                      addName: manualIngredient.trim(),
                      quantityLevel: manualLevel
                    });
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="text"
                    value={manualIngredient}
                    onChange={e => setManualIngredient(e.target.value)}
                    placeholder="Tambah bahan manual (misal: Wortel)"
                    className="w-full sm:flex-1 min-w-0 px-3.5 py-2 rounded-full border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-xs sm:text-sm text-[#1B1411]"
                  />
                  <div className="flex items-center gap-2 sm:contents">
                    <select
                      value={manualLevel}
                      onChange={e => setManualLevel(e.target.value as PantryQuantityLevel)}
                      aria-label="Level stok bahan"
                      className="flex-1 sm:w-auto min-w-0 px-3 py-2 rounded-full border border-[#E8DDD2] text-xs font-bold text-[#1B1411] bg-white"
                    >
                      <option value="full">Penuh</option>
                      <option value="half">Setengah</option>
                      <option value="low">Menipis</option>
                    </select>
                    <button
                      type="submit"
                      disabled={isSubmitting || manualIngredient.trim().length < 2}
                      className="shrink-0 px-4 py-2 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      Tambah
                    </button>
                  </div>
                </form>
              </div>

              {state.pantry.filter(item => item.quantityLevel !== 'empty').length === 0 ? (
                <p className="text-sm text-[#63564F] p-6">Belum ada bahan tercatat di kulkas Anda.</p>
              ) : (
                <div className="divide-y divide-[#E8DDD2] max-h-80 overflow-y-auto bemas-scroll">
                  {[...state.pantry]
                    .filter(item => item.quantityLevel !== 'empty')
                    .sort((a, b) => a.estimatedExpiryAt - b.estimatedExpiryAt)
                    .map(item => {
                      const daysLeft = getDaysUntilExpiry(item.estimatedExpiryAt);
                      const usedInPlans = findPlansUsingIngredient(item.name, state.mealPlans);
                      return (
                        <div
                          key={item.id}
                          className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-bold text-[#1B1411]">{item.name}</p>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  daysLeft <= 2
                                    ? 'bg-[#FDF0EB] text-[#D64018]'
                                    : 'bg-[#EAF4EE] text-[#1B5E43]'
                                }`}
                              >
                                {daysLeft <= 0
                                  ? 'Segera olah hari ini'
                                  : `Est. ${daysLeft} hari lagi`}
                              </span>
                            </div>
                            <div>
                              {usedInPlans.length > 0 ? (
                                <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#EAF4EE] text-[#1B5E43]">
                                  Dipakai di:{' '}
                                  {usedInPlans
                                    .slice(0, 2)
                                    .map(p => p.dayLabel.split('(')[0].trim())
                                    .join(', ')}
                                  {usedInPlans.length > 2 ? ` (+${usedInPlans.length - 2})` : ''}
                                </span>
                              ) : (
                                <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#FAF6F0] text-[#63564F] border border-[#E8DDD2]">
                                  Belum terjadwal — coba Resep AI
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onOpenRecipeWithIngredients && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenRecipeWithIngredients([
                                    normalizePantryIngredientForRecipe(item.name)
                                  ])
                                }
                                title={`Buatkan ide resep AI dari ${item.name}`}
                                className="px-2.5 py-1 rounded-full bg-[#FDF0EB] hover:bg-[#FADFD4] border border-[#F2D2C7] text-[#D64018] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer mr-1"
                              >
                                <ChefHat className="w-3 h-3" />
                                <span>Resep AI</span>
                              </button>
                            )}
                            {(['full', 'half', 'low', 'empty'] as const).map(lvl => (
                              <button
                                key={lvl}
                                type="button"
                                disabled={isSubmitting}
                                onClick={() =>
                                  handlePantryAdjust({ itemId: item.id, quantityLevel: lvl })
                                }
                                className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  item.quantityLevel === lvl
                                    ? 'bg-[#1B1411] text-white'
                                    : 'bg-[#FAF6F0] text-[#63564F] hover:bg-[#EFE6DC]'
                                }`}
                              >
                                {lvl === 'full'
                                  ? 'Penuh'
                                  : lvl === 'half'
                                  ? '1/2'
                                  : lvl === 'low'
                                  ? 'Tipis'
                                  : 'Habis'}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}

              {/* F10 Sinkron Kulkas Mingguan */}
              {isProOrTrial && (
                <div className="p-4 border-t border-[#E8DDD2] bg-[#FAF6F0]/60 space-y-2 mt-auto">
                  <p className="text-xs font-bold text-[#1B1411] flex flex-wrap items-center gap-1.5">
                    <Camera className="w-4 h-4 text-[#1B5E43] shrink-0" />
                    <span>Sinkronisasi Kulkas Mingguan</span>
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={weeklySyncInput}
                      onChange={e => setWeeklySyncInput(e.target.value)}
                      placeholder="Bahan yang tersisa di kulkas minggu ini..."
                      className="w-full sm:flex-1 min-w-0 px-3 py-2 rounded-full border border-[#E8DDD2] bg-white text-xs text-[#1B1411]"
                    />
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleWeeklySync}
                      className="w-full sm:w-auto px-4 py-2 rounded-full bg-[#1B1411] hover:bg-[#1B5E43] text-white text-xs font-bold cursor-pointer shrink-0 transition-colors"
                    >
                      Sinkronkan (1 Foto)
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* F9 Foto Struk & Belanjaan Pasar + Layar Konfirmasi Edit Wajib */}
          <div className="bemas-card rounded-3xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1411] flex flex-wrap items-center gap-2">
                  <Receipt className="w-5 h-5 text-[#D64018] shrink-0" />
                  <span>Foto Struk / Belanjaan Pasar Jadi Stok</span>
                </h2>
                <p className="text-xs text-[#63564F] mt-0.5">
                  Foto struk dibaca otomatis oleh Gemini Vision AI (atau ketik manual), lalu wajib
                  diperiksa sebelum disimpan ke stok.
                </p>
              </div>
              {limits && (
                <span className="text-xs font-bold px-3.5 py-1 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411] shrink-0">
                  Kuota Foto: {state.usage.monthlyPhotosUsed} / {limits.monthlyPhotoLimit} bulan ini
                </span>
              )}
            </div>

            {!isProOrTrial ? (
              <div className="rounded-2xl bg-[#FAF6F0] border border-dashed border-[#D7C8BA] p-6 text-center space-y-2">
                <Lock className="w-5 h-5 text-[#63564F] mx-auto" />
                <p className="text-sm font-bold text-[#1B1411]">
                  Scan Struk &amp; Belanjaan Pasar (30 foto/bln) Khusus Pro / Trial
                </p>
              </div>
            ) : receiptDrafts ? (
              /* MANDATORY CONFIRMATION / EDIT SCREEN BEFORE SAVING TO PANTRY */
              <div className="rounded-2xl border-2 border-[#1B5E43] bg-[#EAF4EE]/45 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#1B5E43]">
                        Layar Konfirmasi Wajib
                      </span>
                      {receiptScanSource && (
                        <span
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                            receiptScanSource === 'ai'
                              ? 'bg-[#1B5E43] text-white'
                              : 'bg-white border border-[#E8DDD2] text-[#63564F]'
                          }`}
                        >
                          {receiptScanSource === 'ai' ? 'Dibaca Gemini Vision AI' : 'Input Manual'}
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-lg font-bold text-[#1B1411]">
                      Periksa &amp; Edit Hasil Baca Sebelum Masuk ke Stok Kulkas
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReceiptDrafts(null);
                      setReceiptScanSource(null);
                    }}
                    className="text-xs font-bold text-[#63564F] hover:text-[#1B1411] cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <div className="bg-white rounded-2xl border border-[#E8DDD2] divide-y divide-[#E8DDD2] overflow-hidden">
                  {receiptDrafts.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                    >
                      <input
                        type="text"
                        aria-label={`Nama bahan ${idx + 1}`}
                        value={item.name}
                        onChange={e =>
                          setReceiptDrafts(prev =>
                            prev
                              ? prev.map(d =>
                                  d.id === item.id ? { ...d, name: e.target.value } : d
                                )
                              : prev
                          )
                        }
                        className="sm:col-span-4 px-2.5 py-1.5 rounded-xl border border-[#E8DDD2] text-sm font-bold text-[#1B1411]"
                      />
                      <input
                        type="number"
                        aria-label={`Harga bahan ${idx + 1}`}
                        value={item.priceIdr}
                        onChange={e =>
                          setReceiptDrafts(prev =>
                            prev
                              ? prev.map(d =>
                                  d.id === item.id
                                    ? { ...d, priceIdr: Number(e.target.value) }
                                    : d
                                )
                              : prev
                          )
                        }
                        className="sm:col-span-3 px-2.5 py-1.5 rounded-xl border border-[#E8DDD2] text-xs font-semibold text-[#1B1411]"
                      />
                      <select
                        aria-label={`Jumlah bahan ${idx + 1}`}
                        value={item.quantityLevel}
                        onChange={e =>
                          setReceiptDrafts(prev =>
                            prev
                              ? prev.map(d =>
                                  d.id === item.id
                                    ? { ...d, quantityLevel: e.target.value as PantryQuantityLevel }
                                    : d
                                )
                              : prev
                          )
                        }
                        className="sm:col-span-2 px-2 py-1.5 rounded-xl border border-[#E8DDD2] text-xs font-bold bg-white"
                      >
                        <option value="full">Penuh</option>
                        <option value="half">Setengah</option>
                        <option value="low">Sedikit</option>
                      </select>
                      <div className="sm:col-span-2 flex items-center gap-1">
                        <input
                          type="number"
                          min={1}
                          aria-label={`Masa simpan hari ${idx + 1}`}
                          value={item.estimatedShelfLifeDays}
                          onChange={e =>
                            setReceiptDrafts(prev =>
                              prev
                                ? prev.map(d =>
                                    d.id === item.id
                                      ? {
                                          ...d,
                                          estimatedShelfLifeDays: Math.max(
                                            1,
                                            Number(e.target.value)
                                          )
                                        }
                                      : d
                                  )
                                : prev
                            )
                          }
                          className="w-16 px-2 py-1.5 rounded-xl border border-[#E8DDD2] text-xs font-bold"
                        />
                        <span className="text-[11px] text-[#63564F]">hr</span>
                      </div>
                      <button
                        type="button"
                        aria-label={`Hapus draft ${item.name}`}
                        onClick={() =>
                          setReceiptDrafts(prev => (prev ? prev.filter(d => d.id !== item.id) : prev))
                        }
                        className="sm:col-span-1 text-[#D64018] hover:bg-[#FDF0EB] p-1.5 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting || receiptDrafts.length === 0}
                    onClick={handleConfirmReceiptDrafts}
                    className="px-6 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? 'Menyimpan...' : 'Konfirmasi & Simpan ke Stok Kulkas'}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleParseReceipt} className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setReceiptMode('receipt')}
                    className={`px-4 py-2 rounded-full text-xs font-bold border cursor-pointer ${
                      receiptMode === 'receipt'
                        ? 'bg-[#1B1411] border-[#1B1411] text-[#FAF6F0]'
                        : 'bg-[#FAF6F0] border-[#E8DDD2] text-[#63564F]'
                    }`}
                  >
                    Struk Belanja Minimarket
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptMode('traditional_market')}
                    className={`px-4 py-2 rounded-full text-xs font-bold border cursor-pointer ${
                      receiptMode === 'traditional_market'
                        ? 'bg-[#1B1411] border-[#1B1411] text-[#FAF6F0]'
                        : 'bg-[#FAF6F0] border-[#E8DDD2] text-[#63564F]'
                    }`}
                  >
                    Belanjaan Pasar Tradisional (Tanpa Struk)
                  </button>
                  <label className="px-4 py-2 rounded-full text-xs font-bold border border-dashed border-[#D64018] text-[#D64018] bg-[#FDF0EB] cursor-pointer">
                    Pilih Foto Bahan / Struk
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleQuickImageInput}
                      className="hidden"
                    />
                  </label>
                </div>

                {receiptPhotoPreview && (
                  <div className="rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={receiptPhotoPreview}
                        alt={receiptPhotoName || 'Pratinjau foto struk/bahan'}
                        className="w-20 h-20 object-cover rounded-xl border border-[#E8DDD2] bg-white shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#1B1411] truncate">
                          {receiptPhotoName || 'Foto Struk / Bahan'}
                        </p>
                        <p className="text-[11px] text-[#63564F] mt-0.5">
                          Siap dibaca otomatis oleh Gemini Vision AI saat Anda menekan Analisis.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Hapus foto pratinjau"
                      onClick={() => {
                        setReceiptPhotoPreview(null);
                        setReceiptPhotoName(null);
                      }}
                      className="p-1.5 rounded-full text-[#63564F] hover:text-[#D64018] hover:bg-[#FDF0EB] cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {receiptMode === 'receipt' ? (
                  <label className="block text-xs font-bold text-[#63564F]">
                    Ketik Daftar Item &amp; Harga Manual (Opsional jika sudah unggah foto)
                    <textarea
                      rows={3}
                      value={receiptRawText}
                      onChange={e => setReceiptRawText(e.target.value)}
                      placeholder="Contoh:&#10;Telur Ayam 1kg Rp 28.000&#10;Tempe Papan Rp 6.000"
                      className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm text-[#1B1411]"
                    />
                  </label>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="sm:col-span-2 block text-xs font-bold text-[#63564F]">
                      Ketik Bahan Pasar Manual (Opsional jika sudah unggah foto)
                      <input
                        type="text"
                        value={marketItemsText}
                        onChange={e => setMarketItemsText(e.target.value)}
                        placeholder="Contoh: Ayam 1/2 kg, Cabai Rawit, Bawang Putih"
                        className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm text-[#1B1411]"
                      />
                    </label>
                    <label className="block text-xs font-bold text-[#63564F]">
                      Total Pengeluaran (Rp)
                      <input
                        type="number"
                        min={1000}
                        step={1000}
                        value={marketTotalIdr}
                        onChange={e => setMarketTotalIdr(Number(e.target.value))}
                        className="mt-1.5 w-full px-3.5 py-2.5 rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0] focus:bg-white text-sm font-bold text-[#1B1411]"
                      />
                    </label>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-6 py-2.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {isSubmitting ? 'Memproses...' : 'Analisis ke Draft Konfirmasi'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ===================== SUB-TAB 3: LAPORAN HEMAT & PENGINGAT ===================== */}
      {overview && state && isProOrTrial && subTab === 'billing' && (
        <div className="space-y-6">
          {/* F11 Laporan Penghematan Mingguan (Single Editorial Card + 4-col Hairline KPI Strip) */}
          <div className="bemas-card rounded-3xl overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-[#E8DDD2] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <TrendingDown className="w-5 h-5 text-[#1B5E43] shrink-0" />
                  <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1411]">
                    Laporan Penghematan Mingguan
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] text-xs font-bold shrink-0">
                    Estimasi
                  </span>
                </div>
                <p className="text-xs text-[#63564F] mt-0.5">
                  Seluruh angka merupakan estimasi berdasarkan biaya masak vs rata-rata makan di
                  luar &amp; bahan yang terselamatkan.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E8DDD2]">
              <div className="p-5 bg-[#EAF4EE]/55">
                <p className="text-xs font-bold text-[#1B5E43]">Estimasi Total Hemat</p>
                <p className="font-display text-2xl font-extrabold text-[#1B5E43] mt-1">
                  {formatIdr(overview.weeklyReport.estimatedTotalSavingsIdr)}
                </p>
                <p className="text-[11px] text-[#1B5E43]/85 mt-1">
                  {overview.weeklyReport.cookedCount}x masak sendiri minggu ini
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs font-bold text-[#63564F]">Estimasi Bahan Terselamatkan</p>
                <p className="font-display text-2xl font-extrabold text-[#1B1411] mt-1">
                  {formatIdr(overview.weeklyReport.estimatedSavedFoodValueIdr)}
                </p>
                <p className="text-[11px] text-[#63564F] mt-1">Dari bahan berisiko kedaluwarsa</p>
              </div>
              <div className="p-5">
                <p className="text-xs font-bold text-[#63564F]">Estimasi Pengeluaran Masak</p>
                <p className="font-display text-2xl font-extrabold text-[#1B1411] mt-1">
                  {formatIdr(overview.weeklyReport.estimatedCookSpendIdr)}
                </p>
                <p className="text-[11px] text-[#63564F] mt-1">
                  Sisa budget:{' '}
                  {formatIdr(overview.weeklyReport.estimatedRemainingWeeklyBudgetIdr)}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs font-bold text-[#63564F]">Estimasi Makan di Luar</p>
                <p className="font-display text-2xl font-extrabold text-[#1B1411] mt-1">
                  {formatIdr(overview.weeklyReport.estimatedDineOutSpendIdr)}
                </p>
                <p className="text-[11px] text-[#63564F] mt-1">
                  {overview.weeklyReport.dinedOutCount}x dicatat · sisa jatah{' '}
                  {formatIdr(overview.weeklyReport.estimatedRemainingDineOutBudgetIdr)}
                </p>
              </div>
            </div>
          </div>

          {/* F6 Pengaturan Pengingat Harian */}
          <div className="bemas-card rounded-3xl overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-[#E8DDD2] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Bell className="w-4 h-4 text-[#D64018] shrink-0" />
                  <h2 className="font-display text-lg font-bold text-[#1B1411]">
                    Pengingat Dapur Harian
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F] text-[11px] font-bold shrink-0">
                    Maks. 2×/hari
                  </span>
                </div>
                <p className="text-xs text-[#63564F] mt-0.5">
                  Pagi (bahan hampir kedaluwarsa) &amp; sore (rencana makan malam). Pilih kanal Web
                  Push, Email, atau Telegram opsional.
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleTestReminder}
                className="px-4 py-2 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-white text-xs font-bold cursor-pointer transition-colors shrink-0"
              >
                Tes Kirim Pengingat
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#E8DDD2]">
              <label className="flex items-center justify-between gap-3 p-4 cursor-pointer hover:bg-[#FAF6F0]/50">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#1B1411]">Banner / Web Push</p>
                  <p className="text-[11px] text-[#63564F]">Masuk ke Lonceng &amp; browser</p>
                </div>
                <input
                  type="checkbox"
                  checked={state.preferences.reminderChannels.webPush}
                  onChange={e => handleReminderChannelChange({ webPush: e.target.checked })}
                  className="w-4 h-4 accent-[#1B5E43] shrink-0"
                />
              </label>
              <label className="flex items-center justify-between gap-3 p-4 cursor-pointer hover:bg-[#FAF6F0]/50">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#1B1411]">Email Harian</p>
                  <p className="text-[11px] text-[#63564F] truncate">Dikirim ke {currentUser.email}</p>
                </div>
                <input
                  type="checkbox"
                  checked={state.preferences.reminderChannels.email}
                  onChange={e => handleReminderChannelChange({ email: e.target.checked })}
                  className="w-4 h-4 accent-[#1B5E43] shrink-0"
                />
              </label>
              <div className="p-4 space-y-2">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#1B1411]">Telegram (Opsional)</p>
                    <p className="text-[11px] text-[#63564F]">Jika Anda memakai Telegram</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={state.preferences.reminderChannels.telegram}
                    onChange={e =>
                      handleReminderChannelChange({ telegram: e.target.checked, telegramChatId })
                    }
                    className="w-4 h-4 accent-[#1B5E43] shrink-0"
                  />
                </label>
                {state.preferences.reminderChannels.telegram && (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={telegramChatId}
                      onChange={e => setTelegramChatId(e.target.value)}
                      placeholder="Username / Chat ID"
                      className="flex-1 min-w-0 px-3 py-1 rounded-full border border-[#E8DDD2] text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleReminderChannelChange({ telegram: true, telegramChatId })
                      }
                      className="px-3 py-1 rounded-full bg-[#FDF0EB] text-[#D64018] text-xs font-bold cursor-pointer shrink-0"
                    >
                      Simpan
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Compact Status Langganan Pro Strip (Checkout & Cancel berada di Profil) */}
          <div className="bemas-card rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#63564F]">
                  Status Langganan Pro
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-bold ${
                    state.planTier === 'pro'
                      ? 'bg-[#1B5E43] text-white'
                      : 'bg-[#1B1411] text-[#FAF6F0]'
                  }`}
                >
                  {state.planTier === 'pro' ? (
                    <>
                      <Crown className="w-3.5 h-3.5" /> BEMAS Pro Aktif
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" /> Trial Pro ({remainingTrialDays} hari
                      tersisa)
                    </>
                  )}
                </span>
              </div>
              <p className="text-xs text-[#63564F]">
                Ubah paket, perpanjang via QRIS Sandbox, atau berhenti berlangganan 1 klik melalui
                halaman Profil.
              </p>
            </div>

            {onNavigateToSubscription && (
              <button
                type="button"
                onClick={onNavigateToSubscription}
                className="px-5 py-2.5 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-[#FAF6F0] text-xs font-bold cursor-pointer transition-colors shrink-0"
              >
                Kelola Langganan di Profil →
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
