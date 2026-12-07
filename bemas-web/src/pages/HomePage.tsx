import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowRight,
  BadgeCheck,
  ChefHat,
  Clock,
  Compass,
  Flame,
  MapPin,
  Scale,
  Sparkles,
  Star,
  Store,
  Timer,
  Wallet
} from 'lucide-react';
import { CulinaryPlace, Recipe } from '../types';
import { INITIAL_PLACES } from '../data/initialPlaces';
import {
  calculateDistance,
  escapeHtml,
  getStartingMealPrice as getSharedStartingMealPrice,
  isValidCoordinate,
  safeGetItem,
  STORAGE_SYNC_EVENT
} from '../services/storage';
import { CURATED_RECIPES } from '../services/gemini';
import { apiRequest } from '../services/apiClient';

interface HomePageProps {
  onNavigateToRecipe: (recipe?: Recipe) => void;
  onNavigateToMap: (place?: CulinaryPlace) => void;
}

const REFERENCE_COORDS = {
  lat: -1.1519,
  lng: 116.8617
};

const FALLBACK_FOOD_IMAGE =
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80';

const CURATED_RECIPE_FALLBACKS: Record<string, string> = {
  'rec-curated-1':
    'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80',
  'rec-curated-2':
    'https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=80',
  'rec-curated-3':
    'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80'
};

type ComparePriority = 'nearest' | 'cheapest';
type DecisionScenario = 'hemat' | 'cepat' | 'santai' | 'praktis';

function getIndonesianGreeting(hour = new Date().getHours()): {
  greeting: string;
  subtitle: string;
} {
  if (hour >= 4 && hour < 11) {
    return {
      greeting: 'Selamat Pagi',
      subtitle: 'Tentukan sarapan atau bekal terbaik hari ini'
    };
  }
  if (hour >= 11 && hour < 15) {
    return {
      greeting: 'Selamat Siang',
      subtitle: 'Saatnya memilih makan siang yang paling pas'
    };
  }
  if (hour >= 15 && hour < 18) {
    return {
      greeting: 'Selamat Sore',
      subtitle: 'Pilihan makan sore yang hemat waktu & biaya'
    };
  }
  return {
    greeting: 'Selamat Malam',
    subtitle: 'Cari santapan hangat di rumah atau sekitar kota'
  };
}

function getStartingMealPrice(place: CulinaryPlace): number {
  return getSharedStartingMealPrice(place) ?? 15000;
}

const MEAL_BUDGET_KEY = 'bemas_meal_budget_idr';

function readStoredMealBudget(): number | null {
  const raw = safeGetItem(MEAL_BUDGET_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 8000 || parsed > 250000) return null;
  return Math.round(parsed);
}

function formatRupiah(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

function handleFoodImageError(e: React.SyntheticEvent<HTMLImageElement>): void {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === 'true') return;
  img.dataset.fallbackApplied = 'true';
  img.src = FALLBACK_FOOD_IMAGE;
}

function getCategoryPinStyle(category: CulinaryPlace['category']): {
  bg: string;
  svg: string;
} {
  switch (category) {
    case 'Cafe':
      return {
        bg: '#7C4A2D',
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" x2="6" y1="2" y2="4"/><line x1="10" x2="10" y1="2" y2="4"/><line x1="14" x2="14" y1="2" y2="4"/></svg>'
      };
    case 'Restoran':
      return {
        bg: '#1B5E43',
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a7 7 0 0 0-7 7v1h14v-1a7 7 0 0 0-7-7Z"/><path d="M4 15h16"/><path d="M6 19h12"/></svg>'
      };
    case 'Bakso & Mie':
      return {
        bg: '#C47D1A',
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21a9 9 0 0 0 9-9H3a9 9 0 0 0 9 9Z"/><path d="M7 21h10"/><path d="M8 7c0-1.5 1-2.5 1-4"/><path d="M12 7c0-1.5 1-2.5 1-4"/><path d="M16 7c0-1.5 1-2.5 1-4"/></svg>'
      };
    case 'Street Food':
      return {
        bg: '#B91C1C',
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>'
      };
    case 'Warung Makan':
    default:
      return {
        bg: '#D64018',
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>'
      };
  }
}

const SCENARIOS: Array<{
  id: DecisionScenario;
  label: string;
  priority: ComparePriority;
  recipeIndex: number;
}> = [
  { id: 'hemat', label: 'Hemat Biaya', priority: 'cheapest', recipeIndex: 0 },
  { id: 'cepat', label: 'Cepat & Praktis', priority: 'nearest', recipeIndex: 0 },
  { id: 'santai', label: 'Masak di Rumah', priority: 'cheapest', recipeIndex: 1 },
  { id: 'praktis', label: 'Makan di Luar', priority: 'nearest', recipeIndex: 2 }
];

export const HomePage: React.FC<HomePageProps> = ({
  onNavigateToRecipe,
  onNavigateToMap
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const [comparePriority, setComparePriority] = useState<ComparePriority>('cheapest');
  const [activeScenario, setActiveScenario] = useState<DecisionScenario>('hemat');

  const greetingInfo = useMemo(() => getIndonesianGreeting(), []);
  const [allPlaces, setAllPlaces] = useState<CulinaryPlace[]>(() => INITIAL_PLACES);
  const [userMealBudgetIdr, setUserMealBudgetIdr] = useState<number | null>(() =>
    readStoredMealBudget()
  );

  useEffect(() => {
    let cancelled = false;
    const loadPlaces = async () => {
      const res = await apiRequest<{ success: boolean; places?: CulinaryPlace[] }>('/api/v1/places');
      if (!cancelled && res.ok && Array.isArray(res.data?.places)) {
        setAllPlaces(res.data.places);
      }
    };
    void loadPlaces();
    const handleSync = (event: Event) => {
      const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
      if (!scope || scope === 'places' || scope === 'all') {
        void loadPlaces();
      }
      if (!scope || scope === 'budget' || scope === 'all') {
        setUserMealBudgetIdr(readStoredMealBudget());
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === MEAL_BUDGET_KEY) {
        setUserMealBudgetIdr(readStoredMealBudget());
      }
    };
    window.addEventListener(STORAGE_SYNC_EVENT, handleSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(STORAGE_SYNC_EVENT, handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const placesWithMetrics = useMemo(() => {
    return allPlaces
      .map(place => {
        const hasValidCoords = isValidCoordinate(place.lat, place.lng);
        return {
          place,
          hasValidCoords,
          distanceKm: hasValidCoords
            ? calculateDistance(REFERENCE_COORDS.lat, REFERENCE_COORDS.lng, place.lat, place.lng)
            : Number.POSITIVE_INFINITY,
          startingPrice: getStartingMealPrice(place)
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [allPlaces]);

  const nearbySpots = useMemo(() => placesWithMetrics.slice(0, 4), [placesWithMetrics]);

  const scenarioConfig = useMemo(
    () => SCENARIOS.find(s => s.id === activeScenario) ?? SCENARIOS[0],
    [activeScenario]
  );

  const featuredHomeRecipe =
    CURATED_RECIPES[scenarioConfig.recipeIndex] ?? CURATED_RECIPES[0];
  const estimatedHomeCost = 8000;

  const comparisonSpotEntry = useMemo(() => {
    const budgetMatched =
      userMealBudgetIdr !== null
        ? placesWithMetrics.filter(item => item.startingPrice <= userMealBudgetIdr)
        : [];
    const affordableNearby = placesWithMetrics.filter(
      item => item.place.priceRange === 'Murah'
    );
    const pool =
      budgetMatched.length > 0
        ? budgetMatched
        : affordableNearby.length > 0
        ? affordableNearby
        : placesWithMetrics;

    if (comparePriority === 'cheapest') {
      return [...pool].sort(
        (a, b) => a.startingPrice - b.startingPrice || a.distanceKm - b.distanceKm
      )[0];
    }

    return pool[0];
  }, [placesWithMetrics, comparePriority, userMealBudgetIdr]);

  const curatedRecipeCards = useMemo(() => {
    const seenUrls = new Set<string>();
    return CURATED_RECIPES.map(recipe => {
      const candidate = recipe.imageUrl?.trim();
      let resolvedImage =
        candidate && !seenUrls.has(candidate)
          ? candidate
          : CURATED_RECIPE_FALLBACKS[recipe.id] || FALLBACK_FOOD_IMAGE;

      if (seenUrls.has(resolvedImage)) {
        resolvedImage = CURATED_RECIPE_FALLBACKS[recipe.id] || FALLBACK_FOOD_IMAGE;
      }
      seenUrls.add(resolvedImage);

      return {
        recipe,
        resolvedImage,
        calories: recipe.nutritionFacts?.calories ?? recipe.caloriesApprox ?? 220
      };
    });
  }, []);

  // Initialize Leaflet mini-map preview with category-specific pins and zoom controls
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    let resizeObserver: ResizeObserver | null = null;
    try {
      if (!mapInstanceRef.current) {
        const map = L.map(container, {
          zoomControl: false,
          attributionControl: false
        }).setView([-1.1532, 116.8635], 15);
        mapInstanceRef.current = map;

        L.control.zoom({ position: 'bottomright' }).addTo(map);

        L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 18 }
        ).addTo(map);

        L.tileLayer(
          'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 18 }
        ).addTo(map);

        const originIcon = L.divIcon({
          className: 'bemas-origin-icon',
          html: `
            <div style="width:18px;height:18px;border-radius:9999px;background:#1B5E43;border:3px solid #FAF6F0;box-shadow:0 2px 8px rgba(27,20,17,0.4);"></div>
          `,
          iconSize: [18, 18],
          iconAnchor: [9, 9]
        });

        L.marker([REFERENCE_COORDS.lat, REFERENCE_COORDS.lng], { icon: originIcon })
          .addTo(map)
          .bindPopup(
            '<div style="font-family:inherit;font-size:12px;"><strong>Titik Acuan Area</strong><br/><span>Balikpapan Utara</span></div>'
          );

        nearbySpots.forEach(({ place, distanceKm, startingPrice }) => {
          if (!isValidCoordinate(place.lat, place.lng)) return;
          const pin = getCategoryPinStyle(place.category);
          const customIcon = L.divIcon({
            className: 'bemas-place-pin',
            html: `
              <div style="background:${pin.bg};width:32px;height:32px;border-radius:9999px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(27,20,17,0.35);border:2px solid #FAF6F0;">
                ${pin.svg}
              </div>
            `,
            iconSize: [32, 32],
            iconAnchor: [16, 16]
          });

          const marker = L.marker([place.lat, place.lng], { icon: customIcon }).addTo(map);
          marker.bindPopup(`
            <div style="font-family: inherit; font-size: 12px; padding: 2px; color: #1B1411;">
              <strong style="color: #D64018; font-size: 13px;">${escapeHtml(place.name)}</strong><br/>
              <span>★ ${Number(place.rating) || 0} • ${escapeHtml(place.category)} • ${Number.isFinite(distanceKm) ? distanceKm.toFixed(1) : '-'} km</span><br/>
              <span style="color: #1B5E43; font-weight: 600;">Mulai ${escapeHtml(formatRupiah(startingPrice))}</span>
            </div>
          `);
        });

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            mapInstanceRef.current?.invalidateSize();
          });
          resizeObserver.observe(container);
        }
      }
    } catch {
      // Safe fallback on headless DOM test environment
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [nearbySpots]);

  const featuredCalories =
    featuredHomeRecipe.nutritionFacts?.calories ?? featuredHomeRecipe.caloriesApprox ?? 240;

  const savingsAmount =
    comparisonSpotEntry && comparisonSpotEntry.startingPrice > estimatedHomeCost
      ? comparisonSpotEntry.startingPrice - estimatedHomeCost
      : 0;

  const verdictWinner: 'MASAK' | 'BELI' =
    activeScenario === 'praktis' || activeScenario === 'cepat' ? 'BELI' : 'MASAK';

  const handleSelectScenario = (scenario: (typeof SCENARIOS)[number]) => {
    setActiveScenario(scenario.id);
    setComparePriority(scenario.priority);
  };

  return (
    <div className="space-y-10 pb-12 animate-bemas-up">
      {/* 1. EDITORIAL HERO: MASAK VS BELI DECISION STAGE */}
      <section
        aria-label="Ringkasan utama BEMAS"
        className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-9 lg:p-11 relative overflow-hidden"
      >
        {/* Top Greeting & Scenario Selector */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 lg:gap-10 mb-8">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F] text-xs font-bold mb-4">
              <span className="w-2 h-2 rounded-full bg-[#D64018]" aria-hidden="true" />
              <span>
                {greetingInfo.greeting} • {greetingInfo.subtitle}
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl lg:text-[3.1rem] font-extrabold text-[#1B1411] leading-[1.08] tracking-tight mb-3.5">
              <span className="text-[#1B5E43]">Masak Sendiri</span>{' '}
              <span className="italic font-semibold text-[#63564F]">atau</span>{' '}
              <span className="text-[#D64018]">Beli di Luar?</span>
            </h1>

            <p className="text-[#63564F] text-sm sm:text-base leading-relaxed max-w-xl">
              Bandingkan langsung biaya bahan dapur dengan harga kuliner lokal terdekat di Balikpapan—biar setiap keputusan makan lebih hemat, cepat, dan pas.
            </p>
          </div>

          {/* Editorial Visual Anchor & Primary Action Buttons */}
          <div className="flex flex-col lg:items-end gap-4 shrink-0">
            <div className="flex items-center gap-3.5 lg:justify-end">
              <div className="flex -space-x-2.5 shrink-0">
                {curatedRecipeCards.slice(0, 3).map(item => (
                  <img
                    key={item.recipe.id}
                    src={item.resolvedImage}
                    alt={item.recipe.title}
                    onError={handleFoodImageError}
                    className="w-9 h-9 rounded-full object-cover ring-2 ring-white shadow-xs bg-[#FAF6F0]"
                  />
                ))}
              </div>
              <div className="text-left">
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#63564F]">
                  Balikpapan Utara
                </span>
                <span className="block text-xs sm:text-[13px] font-semibold text-[#1B1411] leading-snug">
                  {nearbySpots.length} Spot Kuliner &amp; Resep Cepat
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-3.5 border-t border-[#E8DDD2]/80 lg:justify-end">
              <button
                type="button"
                onClick={() => onNavigateToRecipe()}
                className="inline-flex items-center gap-2 bg-[#1B5E43] hover:bg-[#144733] text-white font-bold text-xs sm:text-sm px-5 py-3 rounded-full shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                <ChefHat className="w-4 h-4" />
                <span>Racik Bahan Dapur</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigateToMap()}
                className="inline-flex items-center gap-2 bg-[#D64018] hover:bg-[#B83210] text-white font-bold text-xs sm:text-sm px-5 py-3 rounded-full shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                <MapPin className="w-4 h-4" />
                <span>Jelajah Kuliner</span>
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Situation Filter */}
        <div className="flex flex-wrap items-center gap-2 mb-6">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#63564F] mr-1">
            Prioritas Anda:
          </span>
          {SCENARIOS.map(scenario => {
            const isSelected = activeScenario === scenario.id;
            return (
              <button
                key={scenario.id}
                type="button"
                onClick={() => handleSelectScenario(scenario)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer border ${
                  isSelected
                    ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
                    : 'bg-white text-[#63564F] border-[#E8DDD2] hover:border-[#1B1411]/40 hover:text-[#1B1411]'
                }`}
              >
                {scenario.label}
              </button>
            );
          })}
        </div>

        {/* THE DUEL STAGE: MASAK VS BELI */}
        <div className="relative grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6 items-stretch">
          {/* Center VS Medallion on Desktop */}
          <div
            aria-hidden="true"
            className="hidden lg:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-12 h-12 rounded-full bg-[#1B1411] text-[#FAF6F0] border-4 border-white shadow-lg items-center justify-center font-display font-extrabold text-sm tracking-wider"
          >
            VS
          </div>

          {/* KUBU MASAK */}
          <button
            type="button"
            onClick={() => onNavigateToRecipe(featuredHomeRecipe)}
            className={`group text-left rounded-3xl p-5 sm:p-6 border-2 transition-all cursor-pointer flex flex-col justify-between ${
              verdictWinner === 'MASAK'
                ? 'bg-[#EAF4EE] border-[#1B5E43] shadow-md'
                : 'bg-[#F5FAF7] border-[#CFE3D6] hover:border-[#1B5E43]'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1B5E43] text-white text-[11px] font-bold tracking-wide uppercase">
                  <Flame className="w-3.5 h-3.5" />
                  <span>Opsi Masak Sendiri</span>
                </span>
                <span className="text-xs font-extrabold text-[#1B5E43] bg-white px-3 py-1 rounded-full border border-[#CFE3D6]">
                  ~{formatRupiah(estimatedHomeCost)}/porsi
                </span>
              </div>

              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] group-hover:text-[#1B5E43] transition-colors leading-snug mb-2">
                {featuredHomeRecipe.title}
              </h2>

              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-[#63564F] mb-4">
                <span className="inline-flex items-center gap-1">
                  <Timer className="w-3.5 h-3.5 text-[#1B5E43]" />
                  {featuredHomeRecipe.prepTime}
                </span>
                <span>•</span>
                <span>{featuredCalories} kkal</span>
                <span>•</span>
                <span>{featuredHomeRecipe.difficulty}</span>
              </div>

              <div className="flex flex-wrap gap-1.5 mb-5">
                {featuredHomeRecipe.matchedIngredients.slice(0, 4).map(item => (
                  <span
                    key={item}
                    className="px-2.5 py-1 rounded-lg bg-white/90 border border-[#CFE3D6] text-[11px] font-semibold text-[#1B1411] capitalize"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>

            <div className="pt-3.5 border-t border-[#CFE3D6] flex items-center justify-between text-xs font-bold text-[#1B5E43]">
              <span>Lihat Resep, Takaran &amp; Langkah</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </div>
          </button>

          {/* KUBU BELI */}
          {comparisonSpotEntry && (
            <button
              type="button"
              onClick={() => onNavigateToMap(comparisonSpotEntry.place)}
              className={`group text-left rounded-3xl p-5 sm:p-6 border-2 transition-all cursor-pointer flex flex-col justify-between ${
                verdictWinner === 'BELI'
                  ? 'bg-[#FDF0EB] border-[#D64018] shadow-md'
                  : 'bg-[#FFF8F5] border-[#F5D3C8] hover:border-[#D64018]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D64018] text-white text-[11px] font-bold tracking-wide uppercase">
                    <Store className="w-3.5 h-3.5" />
                    <span>Opsi Beli di Luar</span>
                  </span>
                  <span className="text-xs font-extrabold text-[#D64018] bg-white px-3 py-1 rounded-full border border-[#F5D3C8]">
                    Mulai {formatRupiah(comparisonSpotEntry.startingPrice)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 mb-2">
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] group-hover:text-[#D64018] transition-colors leading-snug truncate">
                    {comparisonSpotEntry.place.name}
                  </h2>
                  {comparisonSpotEntry.place.isVerified === true && (
                    <BadgeCheck className="w-5 h-5 text-[#1B5E43] shrink-0" />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-[#63564F] mb-4">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#D64018]" />
                    {comparisonSpotEntry.distanceKm.toFixed(1)} km
                  </span>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 text-[#1B1411]">
                    <Star className="w-3.5 h-3.5 fill-[#C47D1A] text-[#C47D1A]" />
                    {comparisonSpotEntry.place.rating}
                  </span>
                  <span>•</span>
                  <span className="truncate">{comparisonSpotEntry.place.operatingHours}</span>
                </div>

                <div className="bg-white/90 border border-[#F5D3C8] rounded-xl px-3.5 py-2.5 text-xs text-[#63564F] mb-5 truncate">
                  Menu Andalan:{' '}
                  <span className="font-bold text-[#1B1411]">
                    {comparisonSpotEntry.place.featuredMenu}
                  </span>
                </div>
              </div>

              <div className="pt-3.5 border-t border-[#F5D3C8] flex items-center justify-between text-xs font-bold text-[#D64018]">
                <span>Buka Peta &amp; Daftar Menu</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </button>
          )}
        </div>

        {/* LIVE VERDICT BAR */}
        <div
          className={`mt-5 rounded-2xl border px-5 py-3.5 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
            verdictWinner === 'MASAK'
              ? 'bg-gradient-to-r from-[#F4FAF6] via-[#FAF6F0] to-white border-[#CFE3D6]'
              : 'bg-gradient-to-r from-[#FFF7F4] via-[#FAF6F0] to-white border-[#F2D2C7]'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3.5">
            <span
              className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${
                verdictWinner === 'MASAK'
                  ? 'bg-[#EAF4EE] border-[#CFE3D6] text-[#1B5E43]'
                  : 'bg-[#FDF0EB] border-[#F2D2C7] text-[#D64018]'
              }`}
            >
              <Scale className="w-4 h-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-[10px] font-bold uppercase tracking-[0.14em] ${
                    verdictWinner === 'MASAK' ? 'text-[#1B5E43]' : 'text-[#D64018]'
                  }`}
                >
                  Rekomendasi BEMAS
                </span>
                {userMealBudgetIdr !== null && (
                  <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#E8DDD2] text-[10px] font-bold text-[#1B1411]">
                    Target Budget: {formatRupiah(userMealBudgetIdr)}/porsi
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[#4A3F3A] leading-relaxed mt-0.5">
                {verdictWinner === 'MASAK' ? (
                  <span>
                    {savingsAmount > 0 ? (
                      <>
                        Masak sendiri lebih hemat sekitar{' '}
                        <strong className="font-display font-bold text-[#1B5E43]">
                          {formatRupiah(savingsAmount)}/porsi
                        </strong>{' '}
                        dengan estimasi siap dalam {featuredHomeRecipe.prepTime}
                      </>
                    ) : (
                      <>
                        Masak sendiri (~{formatRupiah(estimatedHomeCost)}/porsi) siap dalam{' '}
                        {featuredHomeRecipe.prepTime}
                      </>
                    )}
                    {userMealBudgetIdr !== null &&
                      ` (sisa ${formatRupiah(Math.max(0, userMealBudgetIdr - estimatedHomeCost))} dari budget)`}
                    .
                  </span>
                ) : (
                  <span>
                    Beli di luar lebih praktis—kuliner terdekat berjarak{' '}
                    <strong className="font-display font-bold text-[#D64018]">
                      {comparisonSpotEntry
                        ? `${comparisonSpotEntry.distanceKm.toFixed(1)} km`
                        : 'dekat lokasi'}
                    </strong>{' '}
                    {userMealBudgetIdr !== null && comparisonSpotEntry
                      ? comparisonSpotEntry.startingPrice <= userMealBudgetIdr
                        ? `dan masih masuk target budget ${formatRupiah(userMealBudgetIdr)}/porsi.`
                        : `mulai ${formatRupiah(comparisonSpotEntry.startingPrice)} (di atas target ${formatRupiah(userMealBudgetIdr)}/porsi).`
                      : 'tanpa perlu persiapan bahan.'}
                  </span>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              verdictWinner === 'MASAK'
                ? onNavigateToRecipe(featuredHomeRecipe)
                : onNavigateToMap(comparisonSpotEntry?.place)
            }
            className={`group inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer shadow-xs active:scale-95 ${
              verdictWinner === 'MASAK'
                ? 'bg-[#1B5E43] hover:bg-[#144733] text-white'
                : 'bg-[#D64018] hover:bg-[#B83210] text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{verdictWinner === 'MASAK' ? 'Mulai Masak' : 'Lihat Lokasi'}</span>
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </button>
        </div>
      </section>

      {/* 2. INTERACTIVE COMPARISON MATRIX: BANDINGKAN CEPAT MASAK VS BELI */}
      <section
        aria-label="Bandingkan Cepat Masak atau Beli"
        className="bemas-card rounded-3xl p-5 sm:p-7"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#D64018]">
              Bandingkan Cepat
            </span>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] tracking-tight mt-0.5">
              Masak vs Beli
            </h2>
          </div>

          <div
            role="group"
            aria-label="Prioritas perbandingan kuliner"
            className="inline-flex items-center p-1 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => setComparePriority('nearest')}
              aria-pressed={comparePriority === 'nearest'}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                comparePriority === 'nearest'
                  ? 'bg-[#1B1411] text-[#FAF6F0] shadow-xs'
                  : 'text-[#63564F] hover:text-[#1B1411]'
              }`}
            >
              Paling Dekat
            </button>
            <button
              type="button"
              onClick={() => setComparePriority('cheapest')}
              aria-pressed={comparePriority === 'cheapest'}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                comparePriority === 'cheapest'
                  ? 'bg-[#1B1411] text-[#FAF6F0] shadow-xs'
                  : 'text-[#63564F] hover:text-[#1B1411]'
              }`}
            >
              Paling Hemat
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#EAF4EE] text-[#1B5E43] flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#63564F]">
                Selisih Biaya
              </p>
              <p className="text-base font-extrabold text-[#1B1411]">
                Hemat ~{formatRupiah(savingsAmount)}
              </p>
              <p className="text-[11px] text-[#1B5E43] font-semibold">
                {userMealBudgetIdr !== null
                  ? `vs target ${formatRupiah(userMealBudgetIdr)}/porsi`
                  : 'jika masak sendiri'}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#FDF0EB] text-[#D64018] flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#63564F]">
                Waktu Siap Saji
              </p>
              <p className="text-base font-extrabold text-[#1B1411]">
                {featuredHomeRecipe.prepTime}
              </p>
              <p className="text-[11px] text-[#63564F] font-semibold">estimasi masak di dapur</p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#1B1411] text-white flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#63564F]">
                Pilihan Terdekat
              </p>
              <p className="text-base font-extrabold text-[#1B1411] truncate max-w-[180px]">
                {comparisonSpotEntry ? `${comparisonSpotEntry.distanceKm.toFixed(1)} km` : '0.5 km'}
              </p>
              <p className="text-[11px] text-[#D64018] font-semibold truncate max-w-[180px]">
                {comparisonSpotEntry?.place.name ?? 'Kuliner Balikpapan'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. SECTION: RESEP PILIHAN UNTUKMU */}
      <section aria-label="Resep Pilihan Untukmu">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#1B5E43]">
              Inspirasi Dapur
            </span>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] tracking-tight mt-0.5">
              Resep Pilihan Untukmu
            </h2>
            <p className="text-xs text-[#63564F] mt-0.5">
              Klik kartu untuk membuka takaran bahan, estimasi biaya, gizi, dan langkah memasak
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToRecipe()}
            className="text-[#1B5E43] hover:text-[#144733] font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 transition shrink-0 cursor-pointer"
          >
            <span>Lihat Semua</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {curatedRecipeCards.map(({ recipe, resolvedImage, calories }) => (
            <button
              key={recipe.id}
              type="button"
              onClick={() => onNavigateToRecipe(recipe)}
              className="bemas-card bemas-card-hover rounded-2xl p-4 cursor-pointer group flex flex-col justify-between text-left"
            >
              <div className="w-full">
                <div className="w-full h-44 sm:h-48 rounded-xl overflow-hidden mb-3.5 bg-[#FAF6F0] relative">
                  <img
                    src={resolvedImage}
                    alt={recipe.title}
                    onError={handleFoodImageError}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <span className="absolute top-2.5 left-2.5 bg-[#1B1411]/85 backdrop-blur-xs text-[#FAF6F0] text-[11px] font-semibold px-2.5 py-1 rounded-full">
                    {recipe.difficulty}
                  </span>
                  <span className="absolute top-2.5 right-2.5 bg-white/95 text-[#1B1411] text-[11px] font-bold px-2.5 py-1 rounded-full shadow-xs">
                    {calories} kkal
                  </span>
                </div>

                <h3 className="font-display font-bold text-lg text-[#1B1411] mb-1.5 group-hover:text-[#1B5E43] transition-colors leading-snug">
                  {recipe.title}
                </h3>
                <p className="text-xs text-[#63564F] mb-4 capitalize line-clamp-1">
                  {recipe.matchedIngredients.join(' • ')}
                </p>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[#EFE7DF] w-full">
                <span className="bg-[#EAF4EE] text-[#1B5E43] text-xs font-bold px-3 py-1 rounded-full inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{recipe.prepTime}</span>
                </span>
                <div className="flex items-center gap-1 text-xs font-bold text-[#1B1411]">
                  <Star className="w-3.5 h-3.5 fill-[#C47D1A] text-[#C47D1A]" />
                  <span>{recipe.rating || 4.8}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 4. SECTION: KULINER TERDEKAT BALIKPAPAN */}
      <section aria-label="Kuliner Terdekat Balikpapan">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#D64018]">
              Peta GIS Lokal
            </span>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1411] flex items-center gap-2 tracking-tight mt-0.5">
              <span>Kuliner Terdekat Balikpapan</span>
            </h2>
            <p className="text-xs text-[#63564F] mt-0.5">
              Jelajahi warung makan, kafe, dan restoran terdekat lengkap dengan estimasi harga dan jarak
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToMap()}
            className="text-[#D64018] hover:text-[#B83210] font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 transition shrink-0 cursor-pointer"
          >
            <span>Buka Peta Lengkap</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-7 rounded-2xl border border-[#E8DDD2] overflow-hidden relative shadow-xs bg-[#1B1411] min-h-[320px] h-[360px] flex flex-col">
            <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 bg-[#1B1411]/85 backdrop-blur-xs text-[#FAF6F0] px-3.5 py-2 rounded-xl text-xs shadow-md border border-white/10 pointer-events-none">
              <span className="truncate text-[11px] font-medium text-[#E8DDD2]">
                Balikpapan Utara &amp; Sekitarnya, Kalimantan Timur
              </span>
              <span className="bg-[#1B5E43] text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full shrink-0 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#6EE7B7]" />
                <span>Peta Aktif</span>
              </span>
            </div>

            <div
              ref={mapContainerRef}
              className="w-full h-full z-10"
              aria-label="Peta interaktif lokasi kuliner terdekat"
            />

            <div className="absolute bottom-3 left-3 z-20">
              <button
                type="button"
                onClick={() => onNavigateToMap()}
                className="bg-white/95 hover:bg-white text-[#1B1411] text-xs font-bold px-3.5 py-2 rounded-xl shadow-md border border-[#E8DDD2] transition flex items-center gap-1.5 cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5 text-[#D64018]" />
                <span>Telusuri Area Ini</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {nearbySpots.map(({ place, distanceKm, startingPrice }) => (
              <button
                key={place.id}
                type="button"
                onClick={() => onNavigateToMap(place)}
                className="bemas-card bemas-card-hover rounded-2xl p-3.5 flex flex-col justify-between group text-left cursor-pointer"
              >
                <div className="w-full">
                  <div className="w-full h-24 rounded-xl overflow-hidden mb-2.5 bg-[#FAF6F0] relative">
                    <img
                      src={place.imageUrl}
                      alt={place.name}
                      onError={handleFoodImageError}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <span className="absolute top-2 right-2 bg-white/95 text-[#1B1411] text-[10px] font-bold px-2 py-0.5 rounded-full shadow-xs">
                      {distanceKm.toFixed(1)} km
                    </span>
                    <span className="absolute bottom-2 left-2 bg-[#1B1411]/85 text-[#FAF6F0] text-[10px] font-semibold px-2 py-0.5 rounded-full">
                      {place.category}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 mb-1">
                    <h3 className="font-bold text-xs sm:text-sm text-[#1B1411] truncate group-hover:text-[#D64018] transition-colors">
                      {place.name}
                    </h3>
                    {place.isVerified === true && (
                      <BadgeCheck
                        className="w-3.5 h-3.5 text-[#1B5E43] shrink-0"
                        aria-label="Terverifikasi"
                      />
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5">
                    <span className="font-bold text-[#D64018]">
                      Mulai {formatRupiah(startingPrice)}
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-bold text-[#1B1411]">
                      <Star className="w-3 h-3 fill-[#C47D1A] text-[#C47D1A]" />
                      <span>{place.rating}</span>
                    </span>
                  </div>

                  <p className="text-[11px] text-[#63564F] flex items-center gap-1 mb-2.5">
                    <Clock className="w-3 h-3 text-[#8A7970] shrink-0" />
                    <span className="truncate">{place.operatingHours}</span>
                  </p>
                </div>

                <span className="text-xs font-bold text-[#D64018] group-hover:underline flex items-center gap-1 pt-2 border-t border-[#EFE7DF] w-full">
                  <span>Lihat di Peta</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
