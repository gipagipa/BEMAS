import { Suspense, lazy, useEffect, useState } from 'react';
import { Sidebar, EssentialTab } from './components/Sidebar';
import { Header, HeaderNotificationItem } from './components/Header';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { ReportIssuePage } from './pages/ReportIssuePage';
import { ProfilePage } from './pages/ProfilePage';
import { RecipeSection } from './components/RecipeSection';
import { MapSection } from './components/MapSection';
import { ApiKeyModal } from './components/ApiKeyModal';
import { FloatingChatbot } from './components/FloatingChatbot';

const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then(m => ({ default: m.AdminDashboardPage }))
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then(m => ({ default: m.ResetPasswordPage }))
);
const ProKitchenPage = lazy(() =>
  import('./pages/ProKitchenPage').then(m => ({ default: m.ProKitchenPage }))
);
import { STORAGE_KEYS, STORAGE_SYNC_EVENT, safeGetItem, safeRemoveItem, safeSetItem } from './services/storage';
import { setServerGeminiConfigured } from './services/aiPreferences';
import { apiRequest, clearAuthSession, getAuthToken, getStoredSessionUser, updateStoredSessionUser } from './services/apiClient';
import { CulinaryPlace, ProReminderItem, Recipe, User } from './types';
import {
  ChefHat,
  MapPin,
  Home,
  Heart,
  Crown,
  CheckCircle2,
  X
} from 'lucide-react';

const TAB_TO_HASH: Record<EssentialTab, string> = {
  home: '#beranda',
  recipe: '#resep',
  pro: '#pro',
  map: '#kuliner',
  favorites: '#favorit',
  report: '#bantuan',
  profile: '#profil',
  admin: '#admin'
};

const RESET_TOKEN_SESSION_KEY = 'bemas_pending_reset_token';

function parseResetTokenFromHash(hash: string): string | null {
  const lower = hash.toLowerCase();
  if (!lower.startsWith('#reset-password')) return null;
  const queryIdx = hash.indexOf('?');
  if (queryIdx === -1) return '';
  const params = new URLSearchParams(hash.slice(queryIdx + 1));
  return params.get('token')?.trim() || '';
}

function parseTabFromHash(hash: string): EssentialTab | null {
  switch (hash.toLowerCase()) {
    case '':
    case '#':
    case '#beranda':
      return 'home';
    case '#resep':
      return 'recipe';
    case '#pro':
      return 'pro';
    case '#kuliner':
      return 'map';
    case '#favorit':
      return 'favorites';
    case '#bantuan':
      return 'report';
    case '#profil':
      return 'profile';
    case '#admin':
      return 'admin';
    default:
      return null;
  }
}

function syncUrlHash(tab: EssentialTab) {
  if (typeof window === 'undefined' || !window.history?.pushState) return;
  const targetHash = TAB_TO_HASH[tab];
  if (window.location.hash !== targetHash) {
    window.history.pushState(null, '', targetHash);
  }
}

export function App() {
  const initialResetToken =
    typeof window !== 'undefined' ? parseResetTokenFromHash(window.location.hash) : null;
  const restoredResetToken =
    initialResetToken !== null
      ? initialResetToken || safeGetItem(RESET_TOKEN_SESSION_KEY, true) || ''
      : '';

  // Page Routing: 'app' | 'login' | 'register' | 'reset-password'
  const [currentView, setCurrentView] = useState<'app' | 'login' | 'register' | 'reset-password'>(
    initialResetToken !== null ? 'reset-password' : 'app'
  );
  const [resetToken, setResetToken] = useState<string>(restoredResetToken);

  // Essential Tabs inside 'app': 'home' | 'recipe' | 'map' | 'favorites'
  const [activeTab, setActiveTab] = useState<EssentialTab>(() => {
    if (typeof window !== 'undefined' && initialResetToken === null) {
      return parseTabFromHash(window.location.hash) ?? 'home';
    }
    return 'home';
  });
  const [currentUser, setCurrentUser] = useState<User | null>(() => getStoredSessionUser());

  // Post-registration & auth notices
  const [registeredEmail, setRegisteredEmail] = useState<string>('');
  const [registrationSuccessNotice, setRegistrationSuccessNotice] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Gemini API Key Modal & Deep-link targets
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const [selectedFavoriteRecipe, setSelectedFavoriteRecipe] = useState<Recipe | null>(null);
  const [selectedPantryIngredients, setSelectedPantryIngredients] = useState<string[] | null>(null);
  const [selectedMapPlace, setSelectedMapPlace] = useState<CulinaryPlace | null>(null);
  const [, setStorageSyncTick] = useState(0);
  const [proSyncTick, setProSyncTick] = useState(0);
  const [notifications, setNotifications] = useState<HeaderNotificationItem[]>([]);
  const [proActiveToast, setProActiveToast] = useState<string | null>(null);

  const syncReminderNotifications = (
    items: ProReminderItem[],
    options?: { unread?: boolean; prefixTimeLabel?: string }
  ) => {
    if (!Array.isArray(items) || items.length === 0) return;
    const isUnread = options?.unread ?? true;
    const timeLabel = options?.prefixTimeLabel || 'Baru saja';
    setNotifications(prev => {
      const prevMap = new Map(prev.map(item => [item.id, item]));
      const nextMap = new Map<string, HeaderNotificationItem>();
      items.slice(0, 2).forEach(rem => {
        const oldItem = prevMap.get(rem.id);
        nextMap.set(rem.id, {
          id: rem.id,
          title: rem.title,
          message: rem.message,
          timeLabel,
          read: oldItem ? oldItem.read : !isUnread
        });
      });
      prev.forEach(oldItem => {
        if (!nextMap.has(oldItem.id)) {
          nextMap.set(oldItem.id, oldItem);
        }
      });
      return Array.from(nextMap.values()).slice(0, 8);
    });
  };

  useEffect(() => {
    if (
      initialResetToken &&
      typeof window !== 'undefined' &&
      window.location.hash.includes('token=') &&
      window.history?.replaceState
    ) {
      safeSetItem(RESET_TOKEN_SESSION_KEY, initialResetToken, true);
      window.history.replaceState(null, '', '#reset-password');
    }
  }, [initialResetToken]);

  useEffect(() => {
    const syncFromUrl = () => {
      const nextResetToken = parseResetTokenFromHash(window.location.hash);
      if (nextResetToken !== null) {
        if (nextResetToken) {
          safeSetItem(RESET_TOKEN_SESSION_KEY, nextResetToken, true);
          setResetToken(nextResetToken);
          if (window.location.hash.includes('token=') && window.history?.replaceState) {
            window.history.replaceState(null, '', '#reset-password');
          }
        }
        setCurrentView('reset-password');
        setAuthNotice(null);
        setRegistrationSuccessNotice(false);
        return;
      }

      const nextTab = parseTabFromHash(window.location.hash);
      if (nextTab) {
        setCurrentView('app');
        setActiveTab(nextTab);
        setSelectedFavoriteRecipe(null);
        setSelectedMapPlace(null);
        setAuthNotice(null);
        setRegistrationSuccessNotice(false);
      }
    };

    const syncSessionAndKey = () => {
      const activeUser = getStoredSessionUser();
      setCurrentUser(prev => {
        if (!prev && !activeUser) return prev;
        if (
          prev &&
          activeUser &&
          prev.id === activeUser.id &&
          prev.role === activeUser.role &&
          prev.name === activeUser.name &&
          prev.email === activeUser.email &&
          prev.avatar === activeUser.avatar
        ) {
          return prev;
        }
        return activeUser;
      });
      setStorageSyncTick(t => t + 1);
    };

    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === STORAGE_KEYS.CURRENT_USER ||
        e.key === STORAGE_KEYS.AUTH_TOKEN ||
        e.key === STORAGE_KEYS.GEMINI_API_KEY ||
        e.key === STORAGE_KEYS.GEMINI_LOCAL_MODE
      ) {
        syncSessionAndKey();
      }
      if (!e.key || e.key === STORAGE_KEYS.CURRENT_USER || e.key === STORAGE_KEYS.AUTH_TOKEN) {
        setProSyncTick(t => t + 1);
      }
    };

    const handleStorageSync = (event: Event) => {
      const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
      if (!scope || scope === 'auth' || scope === 'apikey' || scope === 'all') {
        syncSessionAndKey();
      }
      if (scope === 'pro' || scope === 'all') {
        setProSyncTick(t => t + 1);
      }
    };

    window.addEventListener('hashchange', syncFromUrl);
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('storage', handleStorage);
    window.addEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
    return () => {
      window.removeEventListener('hashchange', syncFromUrl);
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(STORAGE_SYNC_EVENT, handleStorageSync);
    };
  }, []);

  const scrollToTop = () => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ success: boolean; serverKeyConfigured?: boolean }>('/api/v1/ai/status').then(res => {
      if (!cancelled && res.ok) {
        setServerGeminiConfigured(Boolean(res.data?.serverKeyConfigured));
      }
    });

    const token = getAuthToken();
    if (!token) {
      return () => {
        cancelled = true;
      };
    }

    const requestToken = token;
    apiRequest<{ success: boolean; user?: User }>('/api/v1/auth/me').then(res => {
      if (cancelled || getAuthToken() !== requestToken) return;
      if (res.ok && res.data?.user) {
        setCurrentUser(res.data.user);
        updateStoredSessionUser(res.data.user);
      } else if (res.status === 401 || res.status === 404) {
        clearAuthSession();
        setCurrentUser(null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let toastTimer: number | undefined;
    const handleProActivated = (event: Event) => {
      const packageLabel = (event as CustomEvent<{ packageLabel?: string }>).detail?.packageLabel;
      const newNotif: HeaderNotificationItem = {
        id: 'notif-pro-active-' + Date.now(),
        title: 'BEMAS Pro Resmi Aktif!',
        message:
          'Selamat! Anda kini berstatus Pro dan dapat menikmati Meal Plan 7 Hari, Stok Kulkas, serta Scan Struk AI.',
        timeLabel: 'Baru saja',
        read: false
      };
      setNotifications(prev => [newNotif, ...prev].slice(0, 8));
      setProActiveToast(
        packageLabel
          ? `BEMAS Pro Resmi Aktif (${packageLabel})! Semua fitur Pro sekarang siap digunakan.`
          : 'BEMAS Pro Resmi Aktif! Semua fitur Meal Plan 7 Hari, Stok Kulkas, & Scan Struk AI siap digunakan.'
      );
      if (toastTimer) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        setProActiveToast(null);
      }, 5500);
    };
    window.addEventListener('bemas-pro-activated', handleProActivated);
    return () => {
      window.removeEventListener('bemas-pro-activated', handleProActivated);
      if (toastTimer) window.clearTimeout(toastTimer);
    };
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setNotifications([]);
      return;
    }
    let cancelled = false;
    apiRequest<{ success: boolean; reminders?: ProReminderItem[] }>('/api/v1/pro/state').then(res => {
      if (!cancelled && res.ok && Array.isArray(res.data?.reminders) && res.data.reminders.length > 0) {
        syncReminderNotifications(res.data.reminders, { unread: true, prefixTimeLabel: 'Hari ini' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser, proSyncTick]);

  const handleSelectTab = (tab: EssentialTab) => {
    setSelectedFavoriteRecipe(null);
    setSelectedPantryIngredients(null);
    setSelectedMapPlace(null);
    setActiveTab(tab);
    syncUrlHash(tab);
    scrollToTop();
  };

  const handleOpenFavoriteRecipe = (recipe?: Recipe) => {
    setSelectedFavoriteRecipe(recipe ?? null);
    setSelectedPantryIngredients(null);
    setSelectedMapPlace(null);
    setActiveTab('recipe');
    syncUrlHash('recipe');
    scrollToTop();
  };

  const handleOpenRecipeWithIngredients = (ingredients: string[]) => {
    const cleaned = ingredients.map(s => s.trim()).filter(Boolean);
    setSelectedFavoriteRecipe(null);
    setSelectedPantryIngredients(cleaned.length > 0 ? cleaned : null);
    setSelectedMapPlace(null);
    setActiveTab('recipe');
    syncUrlHash('recipe');
    scrollToTop();
  };

  const handleOpenMapPlace = (place?: CulinaryPlace) => {
    setSelectedMapPlace(place ?? null);
    setSelectedFavoriteRecipe(null);
    setActiveTab('map');
    syncUrlHash('map');
    scrollToTop();
  };

  const navigateToAuthView = (view: 'app' | 'login' | 'register' | 'reset-password') => {
    setCurrentView(view);
    scrollToTop();
  };

  const openLoginPage = (reason?: string) => {
    setRegistrationSuccessNotice(false);
    setAuthNotice(reason ?? null);
    navigateToAuthView('login');
  };

  const handleLoginSuccess = (user: User) => {
    setCurrentUser(user);
    setRegisteredEmail('');
    setRegistrationSuccessNotice(false);
    setAuthNotice(null);
    navigateToAuthView('app');
    handleSelectTab(user.role === 'admin' ? 'admin' : 'home');
  };

  const handleRegisterSuccess = (email: string) => {
    setRegisteredEmail(email);
    setRegistrationSuccessNotice(true);
    setAuthNotice(null);
    navigateToAuthView('login');
  };

  const handleRequireLogin = (reason = 'Silakan login terlebih dahulu untuk menyimpan ke favorit') => {
    openLoginPage(reason);
  };

  const handleLogout = () => {
    clearAuthSession();
    safeRemoveItem('bemas_recipe_studio_session_v1', true);
    setCurrentUser(null);
    setNotifications([]);
    setProActiveToast(null);
    setRegisteredEmail('');
    setAuthNotice(null);
    setRegistrationSuccessNotice(false);
    handleSelectTab('home');
  };

  // 1. DEDICATED LOGIN PAGE
  if (currentView === 'login') {
    return (
      <LoginPage
        onLoginSuccess={handleLoginSuccess}
        onNavigateToRegister={() => {
          setRegistrationSuccessNotice(false);
          setAuthNotice(null);
          navigateToAuthView('register');
        }}
        onNavigateToHome={() => {
          setAuthNotice(null);
          setRegistrationSuccessNotice(false);
          navigateToAuthView('app');
          handleSelectTab('home');
        }}
        initialEmail={registeredEmail}
        registrationSuccessNotice={registrationSuccessNotice}
        authNotice={authNotice || undefined}
      />
    );
  }

  // 2. DEDICATED REGISTER PAGE
  if (currentView === 'register') {
    return (
      <RegisterPage
        onRegisterSuccess={handleRegisterSuccess}
        onNavigateToLogin={() => openLoginPage()}
        onNavigateToHome={() => {
          setAuthNotice(null);
          setRegistrationSuccessNotice(false);
          navigateToAuthView('app');
          handleSelectTab('home');
        }}
      />
    );
  }

  // 2b. DEDICATED RESET PASSWORD PAGE (UC-02 Langkah 2a)
  if (currentView === 'reset-password') {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#FAF6F0] flex items-center justify-center text-xs font-semibold text-[#6B5E57]">Memuat halaman pemulihan...</div>}>
        <ResetPasswordPage
          token={resetToken}
          onResetSuccess={notice => {
            safeRemoveItem(RESET_TOKEN_SESSION_KEY, true);
            setResetToken('');
            if (typeof window !== 'undefined' && window.history?.replaceState) {
              window.history.replaceState(null, '', '#beranda');
            }
            openLoginPage(notice);
          }}
          onNavigateToLogin={() => {
            safeRemoveItem(RESET_TOKEN_SESSION_KEY, true);
            setResetToken('');
            if (typeof window !== 'undefined' && window.history?.replaceState) {
              window.history.replaceState(null, '', '#beranda');
            }
            openLoginPage();
          }}
          onNavigateToHome={() => {
            safeRemoveItem(RESET_TOKEN_SESSION_KEY, true);
            setResetToken('');
            setAuthNotice(null);
            setRegistrationSuccessNotice(false);
            navigateToAuthView('app');
            handleSelectTab('home');
          }}
        />
      </Suspense>
    );
  }

  // 3. MAIN DASHBOARD VIEW
  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#1C1613] flex flex-col antialiased selection:bg-[#D9461E] selection:text-white">
      <Header
        currentUser={currentUser}
        onNavigateToLogin={() => openLoginPage()}
        onNavigateToRegister={() => {
          setRegistrationSuccessNotice(false);
          setAuthNotice(null);
          navigateToAuthView('register');
        }}
        onLogout={handleLogout}
        onLogoClick={() => handleSelectTab('home')}
        onLocationClick={() => handleOpenMapPlace()}
        onProfileClick={() => handleSelectTab('profile')}
        notifications={notifications}
        onMarkNotificationsRead={() =>
          setNotifications(prev => prev.map(item => ({ ...item, read: true })))
        }
        onOpenProNotifications={() => handleSelectTab('pro')}
      />

      {proActiveToast && (
        <div
          role="status"
          className="fixed top-16 right-4 z-50 max-w-sm rounded-2xl bg-[#1B5E43] text-white px-4 py-3 shadow-xl border border-[#CFE3D6]/30 flex items-start gap-2.5 text-xs sm:text-sm font-semibold animate-bemas-up"
        >
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="flex-1">{proActiveToast}</span>
          <button
            type="button"
            onClick={() => setProActiveToast(null)}
            aria-label="Tutup notifikasi Pro"
            className="p-0.5 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex-1 flex w-full max-w-[1440px] mx-auto px-4 sm:px-8">
        <Sidebar
          activeTab={activeTab}
          setActiveTab={handleSelectTab}
          currentUser={currentUser}
          onNavigateToLogin={() => openLoginPage()}
          onLogout={handleLogout}
        />

        <div className="flex-1 flex flex-col min-w-0">
          <main className="py-6 sm:py-8 space-y-6 w-full flex-1">
            {activeTab === 'home' && (
              <HomePage
                onNavigateToRecipe={handleOpenFavoriteRecipe}
                onNavigateToMap={handleOpenMapPlace}
              />
            )}

            {activeTab === 'recipe' && (
              <RecipeSection
                onGoHome={() => handleSelectTab('home')}
                onGoToMap={() => handleOpenMapPlace()}
                onSelectMapPlace={handleOpenMapPlace}
                onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
                currentUser={currentUser}
                initialRecipe={selectedFavoriteRecipe}
                initialIngredients={selectedPantryIngredients}
                onRequireLogin={() =>
                  handleRequireLogin(
                    'Silakan login terlebih dahulu untuk menyimpan resep olahan favorit Anda.'
                  )
                }
              />
            )}

            {activeTab === 'pro' && (
              <Suspense
                fallback={
                  <div className="py-12 text-center text-xs font-semibold text-[#6B5E57]">
                    Memuat Rencana Makan &amp; BEMAS Pro...
                  </div>
                }
              >
                <ProKitchenPage
                  currentUser={currentUser}
                  onOpenAuthModal={() => openLoginPage('Silakan masuk atau daftar untuk mulai Trial 7 Hari Gratis BEMAS Pro.')}
                  onNavigateToMap={() => handleOpenMapPlace()}
                  onOpenChefRecipe={handleOpenFavoriteRecipe}
                  onOpenRecipeWithIngredients={handleOpenRecipeWithIngredients}
                  onSyncNotifications={syncReminderNotifications}
                  onNavigateToSubscription={() => handleSelectTab('profile')}
                />
              </Suspense>
            )}

            {activeTab === 'map' && (
              <MapSection
                onGoHome={() => handleSelectTab('home')}
                onGoToRecipe={() => handleSelectTab('recipe')}
                initialSelectedPlace={selectedMapPlace}
                currentUser={currentUser}
                onRequireLogin={() =>
                  handleRequireLogin(
                    'Silakan login terlebih dahulu untuk menyimpan tempat kuliner favorit Anda.'
                  )
                }
              />
            )}

            {activeTab === 'favorites' && (
              <FavoritesPage
                currentUser={currentUser}
                onNavigateToLogin={() => openLoginPage()}
                onNavigateToRecipe={handleOpenFavoriteRecipe}
                onNavigateToMap={handleOpenMapPlace}
              />
            )}

            {activeTab === 'report' && (
              <ReportIssuePage
                currentUser={currentUser}
                onGoHome={() => handleSelectTab('home')}
              />
            )}

            {activeTab === 'profile' && (
              <ProfilePage
                currentUser={currentUser}
                onUserUpdated={updatedUser => {
                  updateStoredSessionUser(updatedUser);
                  setCurrentUser(updatedUser);
                }}
                onNavigateToLogin={() => openLoginPage()}
                onNavigateToRegister={() => {
                  setRegistrationSuccessNotice(false);
                  setAuthNotice(null);
                  navigateToAuthView('register');
                }}
                onGoHome={() => handleSelectTab('home')}
                onNavigateToReport={() => handleSelectTab('report')}
                onNavigateToPro={() => handleSelectTab('pro')}
                onLogout={handleLogout}
              />
            )}

            {activeTab === 'admin' && (
              <Suspense fallback={<div className="py-12 text-center text-xs font-semibold text-[#6B5E57]">Memuat Panel Admin...</div>}>
                <AdminDashboardPage
                  currentUser={currentUser}
                  onNavigateToLogin={() => openLoginPage('Silakan masuk menggunakan akun Admin untuk mengakses Panel Kontrol Admin.')}
                  onNavigateToMap={() => handleOpenMapPlace()}
                  onGoHome={() => handleSelectTab('home')}
                  onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
                />
              </Suspense>
            )}
          </main>

          {/* Footer */}
          <footer className="px-4 sm:px-8 pt-6 pb-28 md:pb-8 pr-20 md:pr-52 border-t border-[#E8DDD2] bg-[#FAF6F0]/80 text-xs text-[#63564F] flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
            <div>
              <span className="font-display font-extrabold text-[#1B1411]">BEMAS — Beli atau Masak</span>
              <span className="hidden sm:inline"> • </span>
              <span className="block sm:inline">Asisten Dapur AI &amp; Peta Kuliner Balikpapan</span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4">
              <button
                type="button"
                onClick={() => handleSelectTab('report')}
                className="hover:text-[#D9461E] font-semibold cursor-pointer"
              >
                Lapor Kendala
              </button>
              <span aria-hidden="true">•</span>
              {!currentUser && (
                <>
                  <button
                    type="button"
                    onClick={() => openLoginPage()}
                    className="hover:text-[#D9461E] font-semibold cursor-pointer"
                  >
                    Masuk Akun
                  </button>
                  <span aria-hidden="true">•</span>
                  <button
                    type="button"
                    onClick={() => {
                      setRegistrationSuccessNotice(false);
                      setAuthNotice(null);
                      navigateToAuthView('register');
                    }}
                    className="hover:text-[#D9461E] font-semibold cursor-pointer"
                  >
                    Buat Akun Baru
                  </button>
                  <span aria-hidden="true">•</span>
                </>
              )}
              <span className="font-semibold text-[#D9461E]">
                Oleh Giva Asilah Hasna’a Putri
              </span>
            </div>
          </footer>
        </div>
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#EAE0D5] flex items-center justify-around py-2.5 px-3 md:hidden shadow-lg">
        <button
          type="button"
          onClick={() => handleSelectTab('home')}
          className={`flex flex-col items-center gap-1 text-[10px] font-bold ${
            activeTab === 'home' ? 'text-[#D9461E]' : 'text-[#6B5E57]'
          }`}
        >
          <Home className="w-5 h-5" />
          <span>Beranda</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab('recipe')}
          className={`flex flex-col items-center gap-1 text-[10px] font-bold ${
            activeTab === 'recipe' ? 'text-[#D9461E]' : 'text-[#6B5E57]'
          }`}
        >
          <ChefHat className="w-5 h-5" />
          <span>Resep AI</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab('pro')}
          className={`flex flex-col items-center gap-1 text-[10px] font-bold ${
            activeTab === 'pro' ? 'text-[#D9461E]' : 'text-[#6B5E57]'
          }`}
        >
          <Crown className="w-5 h-5" />
          <span>Rencana</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab('map')}
          className={`flex flex-col items-center gap-1 text-[10px] font-bold ${
            activeTab === 'map' ? 'text-[#D9461E]' : 'text-[#6B5E57]'
          }`}
        >
          <MapPin className="w-5 h-5" />
          <span>Kuliner</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTab('favorites')}
          className={`flex flex-col items-center gap-1 text-[10px] font-bold ${
            activeTab === 'favorites' ? 'text-[#D9461E]' : 'text-[#6B5E57]'
          }`}
        >
          <Heart className="w-5 h-5" />
          <span>Favorit</span>
        </button>
      </nav>

      {/* FLOATING ACTION BUTTON (FAB) & DEDICATED AGENT CHAT OVERLAY */}
      <FloatingChatbot
        currentUser={currentUser}
        onNavigateToRecipe={() => handleSelectTab('recipe')}
        onNavigateToMap={() => handleOpenMapPlace()}
      />

      {/* GEMINI API KEY MODAL */}
      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
      />
    </div>
  );
}

export default App;
