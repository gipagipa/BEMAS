import React, { useState, useEffect, useRef } from 'react';
import {
  ChefHat,
  MapPin,
  Heart,
  ArrowRight,
  Search,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Clock,
  Star
} from 'lucide-react';
import { User, Recipe, CulinaryPlace } from '../types';
import { getStartingMealPrice, sanitizeText } from '../services/storage';
import { apiRequest } from '../services/apiClient';

interface FavoritesPageProps {
  currentUser: User | null;
  onNavigateToLogin: () => void;
  onNavigateToRecipe: (recipe?: Recipe) => void;
  onNavigateToMap: (place?: CulinaryPlace) => void;
}

type RemovedFavorite =
  | { kind: 'recipe'; item: Recipe }
  | { kind: 'place'; item: CulinaryPlace }
  | null;

const FALLBACK_FOOD_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
      '<rect width="400" height="300" fill="#FAF6F0"/>' +
      '<circle cx="200" cy="130" r="44" fill="#E8DDD2"/>' +
      '<text x="200" y="210" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="bold" fill="#63564F">Dapur BEMAS</text>' +
      '</svg>'
  );

function formatRupiah(amount: number): string {
  return `Rp ${new Intl.NumberFormat('id-ID').format(Number(amount) || 0)}`;
}

function getStartingPrice(place: CulinaryPlace): number | null {
  return getStartingMealPrice(place);
}

function handleImageFallback(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_FOOD_SVG;
}

export const FavoritesPage: React.FC<FavoritesPageProps> = ({
  currentUser,
  onNavigateToLogin,
  onNavigateToRecipe,
  onNavigateToMap
}) => {
  const [activeTab, setActiveTab] = useState<'recipes' | 'places'>('recipes');
  const [favoriteRecipes, setFavoriteRecipes] = useState<Recipe[]>([]);
  const [favoritePlaces, setFavoritePlaces] = useState<CulinaryPlace[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'success' | 'error'>('success');
  const [lastRemoved, setLastRemoved] = useState<RemovedFavorite>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

const loadFavorites = async () => {
  if (!currentUser) {
    setFavoriteRecipes([]);
    setFavoritePlaces([]);
    return;
  }
  const [recRes, placeRes] = await Promise.all([
    apiRequest<{ success: boolean; recipes?: Recipe[] }>('/api/v1/favorites/recipes'),
    apiRequest<{ success: boolean; places?: CulinaryPlace[] }>('/api/v1/favorites/places')
  ]);
  if (recRes.ok && Array.isArray(recRes.data?.recipes)) {
    setFavoriteRecipes(recRes.data.recipes);
  }
  if (placeRes.ok && Array.isArray(placeRes.data?.places)) {
    setFavoritePlaces(placeRes.data.places);
  }
};

useEffect(() => {
  void loadFavorites();
}, [currentUser]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (
    msg: string,
    durationMs = 4000,
    keepUndo = false,
    tone: 'success' | 'error' = 'success'
  ) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (!keepUndo) {
      setLastRemoved(null);
    }
    setToastTone(tone);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      setLastRemoved(null);
    }, durationMs);
  };

const handleRemoveRecipe = async (recipe: Recipe) => {
  if (!currentUser) return;
  const res = await apiRequest<{ success: boolean; removed?: boolean }>(
    `/api/v1/favorites/recipes/${encodeURIComponent(recipe.id)}`,
    { method: 'DELETE' }
  );
  await loadFavorites();
  if (res.ok && res.data?.removed) {
    setLastRemoved({ kind: 'recipe', item: recipe });
    showToast(`"${recipe.title}" dihapus dari favorit`, 5000, true, 'success');
  } else {
    showToast(res.error || `Gagal menghapus "${recipe.title}" dari daftar favorit`, 3500, false, 'error');
  }
};

const handleRemovePlace = async (place: CulinaryPlace) => {
  if (!currentUser) return;
  const res = await apiRequest<{ success: boolean; removed?: boolean }>(
    `/api/v1/favorites/places/${encodeURIComponent(place.id)}`,
    { method: 'DELETE' }
  );
  await loadFavorites();
  if (res.ok && res.data?.removed) {
    setLastRemoved({ kind: 'place', item: place });
    showToast(`"${place.name}" dihapus dari favorit`, 5000, true, 'success');
  } else {
    showToast(res.error || `Gagal menghapus "${place.name}" dari daftar favorit`, 3500, false, 'error');
  }
};

const handleUndoRemove = async () => {
  if (!currentUser || !lastRemoved) return;
  const target = lastRemoved;
  setLastRemoved(null);
  if (target.kind === 'recipe') {
    const res = await apiRequest('/api/v1/favorites/recipes/toggle', {
      method: 'POST',
      body: JSON.stringify({ recipe: target.item })
    });
    await loadFavorites();
    showToast(
      res.ok ? `"${target.item.title}" dikembalikan ke favorit` : (res.error || 'Gagal mengembalikan resep'),
      3000,
      false,
      res.ok ? 'success' : 'error'
    );
  } else {
    const res = await apiRequest('/api/v1/favorites/places/toggle', {
      method: 'POST',
      body: JSON.stringify({ placeId: target.item.id })
    });
    await loadFavorites();
    showToast(
      res.ok ? `"${target.item.name}" dikembalikan ke favorit` : (res.error || 'Gagal mengembalikan tempat'),
      3000,
      false,
      res.ok ? 'success' : 'error'
    );
  }
};

  if (!currentUser) {
    return (
      <div className="py-10 max-w-xl mx-auto animate-bemas-up">
        <div className="bemas-card bemas-editorial-grid rounded-3xl px-6 py-12 sm:py-16 text-center flex flex-col items-center justify-center">
          {/* Custom BEMAS Warm Editorial Bookmark + Heart & Lock SVG */}
          <svg
            aria-hidden="true"
            viewBox="0 0 200 150"
            className="w-40 h-32 mb-4 select-none"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <ellipse cx="100" cy="126" rx="68" ry="10" fill="#E8DDD2" opacity="0.55" />
            <circle cx="100" cy="74" r="52" fill="#FAF6F0" stroke="#E8DDD2" strokeWidth="1.5" strokeDasharray="4 4" />

            {/* Minimalist recipe / bookmark card */}
            <rect
              x="54"
              y="32"
              width="78"
              height="90"
              rx="14"
              fill="#FFFFFF"
              stroke="#1B1411"
              strokeWidth="2.2"
            />
            {/* Bookmark ribbon */}
            <path
              d="M72 32H92V66L82 59L72 66V32Z"
              fill="#FDF0EB"
              stroke="#D64018"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {/* Recipe lines */}
            <path d="M68 80H118" stroke="#1B1411" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M68 92H112" stroke="#E8DDD2" strokeWidth="2" strokeLinecap="round" />
            <path d="M68 103H98" stroke="#E8DDD2" strokeWidth="2" strokeLinecap="round" />

            {/* Heart & Lock badge */}
            <circle cx="132" cy="96" r="21" fill="#FDF0EB" stroke="#1B1411" strokeWidth="2" />
            <path
              d="M132 106C132 106 122 99.6 122 92.8C122 89.6 124.5 87.2 127.5 87.2C129.4 87.2 131.1 88.2 132 89.7C132.9 88.2 134.6 87.2 136.5 87.2C139.5 87.2 142 89.6 142 92.8C142 99.6 132 106 132 106Z"
              fill="#D64018"
            />
            {/* Subtle lock accent */}
            <rect x="122" y="54" width="20" height="16" rx="4" fill="#FAF6F0" stroke="#1B1411" strokeWidth="1.8" />
            <path
              d="M126 54V50C126 46.7 128.7 44 132 44C135.3 44 138 46.7 138 50V54"
              stroke="#1B1411"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="132" cy="62" r="2" fill="#D64018" />

            {/* Warm editorial sparkles */}
            <path
              d="M39 50L40.8 55L45.8 56.8L40.8 58.6L39 63.6L37.2 58.6L32.2 56.8L37.2 55L39 50Z"
              fill="#D64018"
            />
            <circle cx="158" cy="44" r="3" fill="#E8DDD2" />
          </svg>

          <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight">
            Daftar Favorit Terkunci
          </h2>
          <p className="text-xs sm:text-sm text-[#63564F] max-w-md mx-auto leading-relaxed mt-2">
            Anda perlu masuk ke akun Dapur BEMAS untuk menyimpan dan melihat koleksi resep pilihan serta tempat kuliner favorit Anda.
          </p>
          <button
            type="button"
            onClick={onNavigateToLogin}
            className="mt-6 px-6 py-3 bg-[#D64018] hover:bg-[#B83210] text-white rounded-full text-xs sm:text-sm font-bold transition shadow-xs inline-flex items-center gap-2 cursor-pointer active:scale-95"
          >
            <span>Masuk ke Akun Sekarang</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const cleanQuery = sanitizeText(searchQuery).toLowerCase();

  const filteredRecipes = favoriteRecipes.filter(r => {
    if (!cleanQuery) return true;
    const title = (r.title || '').toLowerCase();
    const desc = (r.description || '').toLowerCase();
    const ingredients = Array.isArray(r.matchedIngredients) ? r.matchedIngredients : [];
    const additional = Array.isArray(r.additionalIngredients) ? r.additionalIngredients : [];
    return (
      title.includes(cleanQuery) ||
      desc.includes(cleanQuery) ||
      ingredients.some(i => (i || '').toLowerCase().includes(cleanQuery)) ||
      additional.some(i => (i || '').toLowerCase().includes(cleanQuery))
    );
  });

  const filteredPlaces = favoritePlaces.filter(p => {
    if (!cleanQuery) return true;
    const name = (p.name || '').toLowerCase();
    const address = (p.address || '').toLowerCase();
    const category = (p.category || '').toLowerCase();
    const featured = (p.featuredMenu || '').toLowerCase();
    return (
      name.includes(cleanQuery) ||
      address.includes(cleanQuery) ||
      category.includes(cleanQuery) ||
      featured.includes(cleanQuery)
    );
  });

  return (
    <div className="space-y-8 pb-16 animate-bemas-up">
      {/* Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-28 sm:top-20 right-4 sm:right-6 z-[70] max-w-[calc(100vw-2rem)] sm:max-w-md bg-[#1B1411] text-[#FAF6F0] text-xs px-4 py-3 rounded-2xl shadow-xl border border-white/10 flex items-center justify-between gap-3 animate-bemas-pop"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {toastTone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#FDBA74] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#6EE7B7] shrink-0" />
            )}
            <span className="font-medium truncate">{toastMessage}</span>
          </div>
          {lastRemoved && (
            <button
              type="button"
              onClick={handleUndoRemove}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-[#FDBA74] font-bold shrink-0 transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Urungkan</span>
            </button>
          )}
        </div>
      )}

      {/* Header Banner */}
      <div className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-9">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 mb-6">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FDF0EB] text-[#D64018] text-xs font-bold w-fit mb-3 border border-[#F2D2C7]">
              <Heart className="w-3.5 h-3.5 fill-[#D64018]" />
              <span>Koleksi Favorit Pribadi</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight">
              Favorit Pilihan {currentUser.name}
            </h2>
            <p className="text-xs sm:text-sm text-[#63564F] mt-1.5 max-w-xl leading-relaxed">
              Akses cepat ke resep masakan dan tempat kuliner yang telah Anda tandai.
            </p>
          </div>

          {/* Search in favorites */}
          <div className="relative w-full sm:w-72 shrink-0">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#63564F] pointer-events-none" />
            <input
              type="text"
              aria-label="Cari dalam koleksi favorit"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cari dalam koleksi favorit..."
              className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-full pl-10 pr-9 py-2.5 text-xs text-[#1B1411] placeholder:text-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Hapus pencarian favorit"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center text-[#63564F] hover:text-[#D64018] hover:bg-white text-xs font-bold transition cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Tab Selection */}
        <div className="flex flex-wrap items-center gap-2.5 border-t border-[#E8DDD2] pt-5">
          <button
            type="button"
            onClick={() => setActiveTab('recipes')}
            className={`px-4 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer border ${
              activeTab === 'recipes'
                ? 'bg-[#1B5E43] text-white border-[#1B5E43] shadow-xs'
                : 'bg-white hover:bg-[#EAF4EE]/60 text-[#63564F] hover:text-[#1B1411] border-[#E8DDD2]'
            }`}
          >
            <ChefHat className="w-4 h-4 shrink-0" />
            <span>Resep Favorit</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                activeTab === 'recipes'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411]'
              }`}
            >
              {favoriteRecipes.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('places')}
            className={`px-4 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer border ${
              activeTab === 'places'
                ? 'bg-[#D64018] text-white border-[#D64018] shadow-xs'
                : 'bg-white hover:bg-[#FDF0EB]/70 text-[#63564F] hover:text-[#1B1411] border-[#E8DDD2]'
            }`}
          >
            <MapPin className="w-4 h-4 shrink-0" />
            <span>Kuliner Favorit</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                activeTab === 'places'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411]'
              }`}
            >
              {favoritePlaces.length}
            </span>
          </button>
        </div>
      </div>

      {/* RECIPES TAB CONTENT */}
      {activeTab === 'recipes' && (
        <div>
          {filteredRecipes.length === 0 ? (
            cleanQuery ? (
              <div className="bemas-card bemas-editorial-grid rounded-3xl px-6 py-12 sm:py-16 text-center flex flex-col items-center justify-center">
                <div className="w-12 h-12 rounded-2xl bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] flex items-center justify-center mb-4">
                  <Search className="w-5 h-5" aria-hidden="true" />
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411]">
                  Tidak ada resep yang cocok
                </h3>
                <p className="text-xs sm:text-sm text-[#63564F] max-w-md leading-relaxed mt-2">
                  Tidak ditemukan resep favorit untuk kata kunci "{sanitizeText(searchQuery)}". Coba kata kunci lain atau hapus pencarian.
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="mt-6 px-5 py-2.5 bg-[#1B1411] hover:bg-[#1B5E43] text-[#FAF6F0] rounded-full text-xs font-bold transition inline-flex items-center gap-2 shadow-xs cursor-pointer active:scale-95"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Hapus Pencarian</span>
                </button>
              </div>
            ) : (
              <div className="bemas-card bemas-editorial-grid rounded-3xl px-6 py-12 sm:py-16 text-center flex flex-col items-center justify-center">
                {/* Custom BEMAS Masak Editorial Bowl & Recipe Book + Heart SVG */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 200 150"
                  className="w-40 h-32 mb-4 select-none"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <ellipse cx="100" cy="126" rx="68" ry="10" fill="#E8DDD2" opacity="0.55" />
                  <circle cx="100" cy="74" r="52" fill="#FAF6F0" stroke="#E8DDD2" strokeWidth="1.5" strokeDasharray="4 4" />

                  {/* Gentle steam lines */}
                  <path d="M84 42C82 36 86 30 84 24" stroke="#1B5E43" strokeOpacity="0.35" strokeWidth="2.2" strokeLinecap="round" />
                  <path d="M100 37C98 30 102 24 100 17" stroke="#1B5E43" strokeOpacity="0.5" strokeWidth="2.2" strokeLinecap="round" />
                  <path d="M116 42C114 36 118 30 116 24" stroke="#1B5E43" strokeOpacity="0.35" strokeWidth="2.2" strokeLinecap="round" />

                  {/* Herb leaf accent */}
                  <path
                    d="M62 72C62 56 78 49 88 55C86 68 76 77 62 72Z"
                    fill="#EAF4EE"
                    stroke="#1B5E43"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                  <path d="M64 70C71 65 78 60 84 56" stroke="#1B5E43" strokeWidth="1.5" strokeLinecap="round" />

                  {/* Minimalist ceramic bowl */}
                  <path
                    d="M46 76H154C152 103 130 120 100 120C70 120 48 103 46 76Z"
                    fill="#FFFFFF"
                    stroke="#1B1411"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                  />
                  <path d="M42 76H158" stroke="#1B1411" strokeWidth="2.2" strokeLinecap="round" />
                  <path d="M64 90H136" stroke="#E8DDD2" strokeWidth="2" strokeLinecap="round" />
                  <path d="M84 120H116" stroke="#1B5E43" strokeWidth="2.4" strokeLinecap="round" />

                  {/* Heart emblem badge */}
                  <circle cx="134" cy="60" r="18" fill="#EAF4EE" stroke="#1B1411" strokeWidth="2" />
                  <path
                    d="M134 69C134 69 125 63.2 125 57.4C125 54.6 127.2 52.5 130 52.5C131.7 52.5 133.2 53.4 134 54.7C134.8 53.4 136.3 52.5 138 52.5C140.8 52.5 143 54.6 143 57.4C143 63.2 134 69 134 69Z"
                    fill="#1B5E43"
                  />

                  {/* Subtle sparkle */}
                  <path
                    d="M42 50L43.6 54.4L48 56L43.6 57.6L42 62L40.4 57.6L36 56L40.4 54.4L42 50Z"
                    fill="#1B5E43"
                  />
                </svg>

                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411]">
                  Belum ada resep favorit tersimpan
                </h3>
                <p className="text-xs sm:text-sm text-[#63564F] max-w-md leading-relaxed mt-2">
                  Simpan resep masakan pilihanmu saat meracik di Resep AI agar mudah dimasak ulang kapan saja.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateToRecipe()}
                  className="mt-6 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold px-5 py-2.5 inline-flex items-center gap-2 transition shadow-xs cursor-pointer active:scale-95"
                >
                  <span>Cari Resep AI</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredRecipes.map(rec => (
                <div
                  key={rec.id}
                  className="bemas-card bemas-card-hover rounded-2xl p-4 flex flex-col justify-between group"
                >
                  <div>
                    <div className="relative h-44 w-full rounded-xl overflow-hidden mb-3.5 bg-[#FAF6F0]">
                      <img
                        src={rec.imageUrl || FALLBACK_FOOD_SVG}
                        alt={rec.title}
                        onError={handleImageFallback}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <button
                        type="button"
                        title="Hapus dari Favorit"
                        aria-label="Hapus dari Favorit"
                        onClick={() => handleRemoveRecipe(rec)}
                        className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-white/95 text-[#D64018] hover:bg-[#FDF0EB] border border-[#E8DDD2] flex items-center justify-center shadow-xs transition cursor-pointer"
                      >
                        <Heart className="w-4 h-4 fill-[#D64018] text-[#D64018]" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6]">
                        <Clock className="w-3 h-3" />
                        <span>{rec.prepTime}</span>
                      </span>
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#FAF6F0] text-[#1B1411] border border-[#E8DDD2]">
                        {rec.difficulty}
                      </span>
                    </div>

                    <h3 className="font-display font-bold text-base text-[#1B1411] group-hover:text-[#1B5E43] transition-colors mb-1 line-clamp-1 leading-snug">
                      {rec.title}
                    </h3>
                    <p className="text-xs text-[#63564F] line-clamp-2 mb-3 leading-relaxed">
                      {rec.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-[#EFE7DF] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#63564F] truncate max-w-[150px] capitalize">
                      {Array.isArray(rec.matchedIngredients)
                        ? rec.matchedIngredients.join(', ')
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateToRecipe(rec)}
                      className="text-xs font-bold text-[#1B5E43] hover:text-[#144733] hover:underline flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <span>Masak Resep Ini</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PLACES TAB CONTENT */}
      {activeTab === 'places' && (
        <div>
          {filteredPlaces.length === 0 ? (
            cleanQuery ? (
              <div className="bemas-card bemas-editorial-grid rounded-3xl px-6 py-12 sm:py-16 text-center flex flex-col items-center justify-center">
                <div className="w-12 h-12 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] flex items-center justify-center mb-4">
                  <Search className="w-5 h-5" aria-hidden="true" />
                </div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411]">
                  Tidak ada lokasi kuliner yang cocok
                </h3>
                <p className="text-xs sm:text-sm text-[#63564F] max-w-md leading-relaxed mt-2">
                  Tidak ditemukan tempat kuliner favorit untuk kata kunci "{sanitizeText(searchQuery)}". Coba kata kunci lain atau hapus pencarian.
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="mt-6 px-5 py-2.5 bg-[#1B1411] hover:bg-[#D64018] text-[#FAF6F0] rounded-full text-xs font-bold transition inline-flex items-center gap-2 shadow-xs cursor-pointer active:scale-95"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Hapus Pencarian</span>
                </button>
              </div>
            ) : (
              <div className="bemas-card bemas-editorial-grid rounded-3xl px-6 py-12 sm:py-16 text-center flex flex-col items-center justify-center">
                {/* Custom BEMAS Beli Editorial Storefront Awning & Map Pin + Heart SVG */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 200 150"
                  className="w-40 h-32 mb-4 select-none"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <ellipse cx="100" cy="126" rx="68" ry="10" fill="#E8DDD2" opacity="0.55" />
                  <circle cx="100" cy="74" r="52" fill="#FAF6F0" stroke="#E8DDD2" strokeWidth="1.5" strokeDasharray="4 4" />

                  {/* Minimalist storefront / warung facade */}
                  <rect
                    x="56"
                    y="62"
                    width="76"
                    height="56"
                    rx="8"
                    fill="#FFFFFF"
                    stroke="#1B1411"
                    strokeWidth="2.2"
                  />
                  {/* Striped awning */}
                  <path
                    d="M50 62L58 44H130L138 62H50Z"
                    fill="#FDF0EB"
                    stroke="#1B1411"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                  />
                  <path d="M74 44L70 62" stroke="#D64018" strokeWidth="2.2" />
                  <path d="M94 44V62" stroke="#D64018" strokeWidth="2.2" />
                  <path d="M114 44L118 62" stroke="#D64018" strokeWidth="2.2" />

                  {/* Storefront window & door */}
                  <rect x="66" y="74" width="28" height="22" rx="4" fill="#FAF6F0" stroke="#1B1411" strokeWidth="1.8" />
                  <rect x="102" y="74" width="20" height="44" rx="3" fill="#FDF0EB" stroke="#1B1411" strokeWidth="1.8" />
                  <line x1="48" y1="118" x2="140" y2="118" stroke="#1B1411" strokeWidth="2.2" strokeLinecap="round" />

                  {/* Map pin with heart emblem */}
                  <path
                    d="M140 42C129.5 42 121 50.3 121 60.5C121 73.2 140 90 140 90C140 90 159 73.2 159 60.5C159 50.3 150.5 42 140 42Z"
                    fill="#FDF0EB"
                    stroke="#1B1411"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M140 68C140 68 132.5 63.2 132.5 58.3C132.5 56 134.3 54.2 136.6 54.2C138 54.2 139.3 55 140 56.1C140.7 55 142 54.2 143.4 54.2C145.7 54.2 147.5 56 147.5 58.3C147.5 63.2 140 68 140 68Z"
                    fill="#D64018"
                  />

                  {/* Subtle sparkle */}
                  <path
                    d="M40 46L41.6 50.4L46 52L41.6 53.6L40 58L38.4 53.6L34 52L38.4 50.4L40 46Z"
                    fill="#D64018"
                  />
                </svg>

                <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411]">
                  Belum ada lokasi kuliner favorit
                </h3>
                <p className="text-xs sm:text-sm text-[#63564F] max-w-md leading-relaxed mt-2">
                  Tandai warung makan, kafe, atau restoran favoritmu dari Peta Kuliner GIS untuk akses cepat.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateToMap()}
                  className="mt-6 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs font-bold px-5 py-2.5 inline-flex items-center gap-2 transition shadow-xs cursor-pointer active:scale-95"
                >
                  <span>Jelajah Kuliner</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredPlaces.map(place => {
                const startingPrice = getStartingPrice(place);

                return (
                  <div
                    key={place.id}
                    className="bemas-card bemas-card-hover rounded-2xl p-4 flex flex-col justify-between group"
                  >
                    <div>
                      <div className="relative h-44 w-full rounded-xl overflow-hidden mb-3.5 bg-[#FAF6F0]">
                        <img
                          src={place.imageUrl || FALLBACK_FOOD_SVG}
                          alt={place.name}
                          onError={handleImageFallback}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                        <button
                          type="button"
                          title="Hapus dari Favorit"
                          aria-label="Hapus dari Favorit"
                          onClick={() => handleRemovePlace(place)}
                          className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-white/95 text-[#D64018] hover:bg-[#FDF0EB] border border-[#E8DDD2] flex items-center justify-center shadow-xs transition cursor-pointer"
                        >
                          <Heart className="w-4 h-4 fill-[#D64018] text-[#D64018]" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]">
                          {place.category}
                        </span>
                        <div className="flex items-center gap-2">
                          {startingPrice !== null && (
                            <span className="text-[11px] font-bold text-[#1B1411]">
                              Mulai {formatRupiah(startingPrice)}
                            </span>
                          )}
                          <span className="text-xs font-bold text-[#1B1411] inline-flex items-center gap-1">
                            <Star className="w-3.5 h-3.5 fill-[#C47D1A] text-[#C47D1A]" />
                            <span>{place.rating}</span>
                          </span>
                        </div>
                      </div>

                      <h3 className="font-display font-bold text-base text-[#1B1411] group-hover:text-[#D64018] transition-colors mb-1 leading-snug">
                        {place.name}
                      </h3>
                      <p className="text-xs text-[#63564F] line-clamp-1 mb-2">{place.address}</p>
                      <p className="text-[11px] text-[#D64018] font-semibold line-clamp-1">
                        Menu Unggulan: {place.featuredMenu}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[#EFE7DF] flex items-center justify-between mt-3 gap-2">
                      <span className="text-[11px] text-[#63564F] font-medium truncate inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span className="truncate">{place.operatingHours}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigateToMap(place)}
                        className="text-xs font-bold text-[#D64018] hover:text-[#B83210] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>Lihat di Peta</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
