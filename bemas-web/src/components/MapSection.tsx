import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  MapPin,
  Navigation,
  Search,
  Star,
  Clock,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Utensils,
  Heart,
  BadgeCheck,
  Phone,
  ChevronRight
} from 'lucide-react';
import { CulinaryPlace, User } from '../types';
import { INITIAL_PLACES } from '../data/initialPlaces';
import {
  calculateDistance,
  filterPlaces,
  isValidCoordinate,
  escapeHtml,
  getStartingMealPrice,
  STORAGE_SYNC_EVENT
} from '../services/storage';

import { apiRequest } from '../services/apiClient';

interface MapSectionProps {
  onGoToRecipe: () => void;
  externalSearchQuery?: string;
  currentUser?: User | null;
  onRequireLogin?: () => void;
  initialSelectedPlace?: CulinaryPlace | null;
  onGoHome?: () => void;
  onClearExternalSearch?: () => void;
}

type PriceFilterOption = 'Semua Harga' | 'Murah' | 'Sedang' | 'Mahal';
type SortOption = 'default' | 'nearest' | 'rating';

const CATEGORIES = [
  'Semua',
  'Warung Makan',
  'Cafe',
  'Restoran',
  'Bakso & Mie',
  'Street Food'
] as const;

const PRICE_FILTERS: PriceFilterOption[] = ['Semua Harga', 'Murah', 'Sedang', 'Mahal'];

const FALLBACK_PLACE_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
      '<rect width="400" height="300" fill="#FAF6F0"/>' +
      '<circle cx="200" cy="130" r="44" fill="#E8DDD2"/>' +
      '<text x="200" y="210" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="bold" fill="#63564F">Kuliner BEMAS</text>' +
      '</svg>'
  );

function formatRupiah(amount: number): string {
  return `Rp ${new Intl.NumberFormat('id-ID').format(Number(amount) || 0)}`;
}

function getStartingPrice(place: CulinaryPlace): number | null {
  return getStartingMealPrice(place);
}

function handlePlaceImageError(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_PLACE_SVG;
}

export const DEFAULT_BALIKPAPAN_COORDS = {
  lat: -1.1519,
  lng: 116.8617
};

export const MapSection: React.FC<MapSectionProps> = ({
  onGoToRecipe,
  externalSearchQuery = '',
  currentUser,
  onRequireLogin,
  initialSelectedPlace = null,
  onGoHome,
  onClearExternalSearch
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const placeMarkersRef = useRef<Map<string, { marker: L.Marker; place: CulinaryPlace }>>(new Map());
  const detailCardRef = useRef<HTMLDivElement>(null);

  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number }>(
    DEFAULT_BALIKPAPAN_COORDS
  );
  const [hasLiveGps, setHasLiveGps] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [places, setPlaces] = useState<CulinaryPlace[]>(() => INITIAL_PLACES);
  const [hasLoadedLivePlaces, setHasLoadedLivePlaces] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<CulinaryPlace | null>(null);
  const [searchQuery, setSearchQuery] = useState(externalSearchQuery);
  const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
  const [priceFilter, setPriceFilter] = useState<PriceFilterOption>('Semua Harga');
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'success' | 'warning'>('success');

  const isMountedRef = useRef(true);
  const gpsReqIdRef = useRef(0);
  const hasLiveGpsRef = useRef(false);
  hasLiveGpsRef.current = hasLiveGps;

  useEffect(() => {
  isMountedRef.current = true;
  const loadPlacesFromApi = async () => {
    try {
      const res = await apiRequest<{ success: boolean; places?: CulinaryPlace[] }>('/api/v1/places');
      if (!isMountedRef.current) return;
      if (res.ok && Array.isArray(res.data?.places)) {
        const latest = res.data.places;
        setPlaces(latest);
        setSelectedPlace(prev => {
          if (!prev) return null;
          return latest.find(p => p.id === prev.id) ?? null;
        });
      }
    } finally {
      if (isMountedRef.current) {
        setHasLoadedLivePlaces(true);
      }
    }
  };

  void loadPlacesFromApi();

  const handleSync = (event: Event) => {
    const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
    if (!scope || scope === 'places' || scope === 'all') {
      void loadPlacesFromApi();
    }
  };
  window.addEventListener(STORAGE_SYNC_EVENT, handleSync);
  return () => {
    isMountedRef.current = false;
    gpsReqIdRef.current += 1;
    window.removeEventListener(STORAGE_SYNC_EVENT, handleSync);
  };
}, []);

const [favoritePlaceIds, setFavoritePlaceIds] = useState<string[]>([]);

useEffect(() => {
  if (!currentUser) {
    setFavoritePlaceIds([]);
    return;
  }
  let cancelled = false;
  apiRequest<{ success: boolean; places?: CulinaryPlace[] }>('/api/v1/favorites/places').then(res => {
    if (!cancelled && res.ok && Array.isArray(res.data?.places)) {
      setFavoritePlaceIds(res.data.places.map(p => p.id));
    }
  });
  return () => {
    cancelled = true;
  };
}, [currentUser]);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (msg: string, durationMs = 3500, tone: 'success' | 'warning' = 'success') => {
    if (!isMountedRef.current) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastTone(tone);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setToastMessage(null);
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const isPlaceFavorited = (id: string) => favoritePlaceIds.includes(id);

  const togglingFavIdsRef = useRef<Set<string>>(new Set());

  const handleToggleFavoritePlace = async (place: CulinaryPlace) => {
  if (!currentUser) {
    showToast('Silakan login terlebih dahulu untuk menyimpan lokasi favorit', 3500);
    if (onRequireLogin) onRequireLogin();
    return;
  }
  if (togglingFavIdsRef.current.has(place.id)) return;
  togglingFavIdsRef.current.add(place.id);
  try {
    const res = await apiRequest<{ success: boolean; favorited?: boolean }>('/api/v1/favorites/places/toggle', {
      method: 'POST',
      body: JSON.stringify({ placeId: place.id })
    });
    if (!res.ok) {
      showToast(res.error || 'Gagal menyimpan tempat ke favorit', 3000, 'warning');
      return;
    }
    const isNowFav = Boolean(res.data?.favorited);
    setFavoritePlaceIds(prev =>
      isNowFav ? Array.from(new Set([...prev, place.id])) : prev.filter(id => id !== place.id)
    );
    showToast(
      isNowFav
        ? `"${place.name}" berhasil disimpan ke favorit!`
        : `"${place.name}" dihapus dari favorit`,
      3000
    );
  } finally {
    togglingFavIdsRef.current.delete(place.id);
  }
};

  const handleToggleFavoritePlaceRef = useRef(handleToggleFavoritePlace);
  handleToggleFavoritePlaceRef.current = handleToggleFavoritePlace;

  // F12: Tandai Harga Berbeda (Gratis + Pro, 1 klik -> Lapor Kendala)
  const [isSendingPriceFlag, setIsSendingPriceFlag] = useState(false);
  const handleQuickPriceFlag = async (place: CulinaryPlace) => {
    if (isSendingPriceFlag) return;
    setIsSendingPriceFlag(true);
    try {
      const startPrice = getStartingMealPrice(place);
      const res = await apiRequest<{ success: boolean }>('/api/v1/reports', {
        method: 'POST',
        body: JSON.stringify({
          name: currentUser?.name || 'Pengunjung Peta BEMAS',
          email: currentUser?.email || 'warga.bemas@example.com',
          category: 'Data Kuliner Tidak Akurat',
          subject: `Harga berbeda: ${place.name}`,
          description: `Harga berbeda? Pelapor menandai ketidaksesuaian harga di "${place.name}" (${place.address}, estimasi awal ${
            startPrice !== null ? `Rp ${startPrice.toLocaleString('id-ID')}` : place.priceRange
          }).`
        })
      });
      if (res.ok && res.data?.success) {
        showToast(`Terima kasih! Laporan "Harga berbeda?" untuk "${place.name}" telah dikirim ke Admin.`, 3500);
      } else {
        showToast(res.error || 'Gagal mengirim tanda harga berbeda.', 3000, 'warning');
      }
    } finally {
      setIsSendingPriceFlag(false);
    }
  };

  // F7: Jadi Makan di Sini -> Log jatah makan luar Pro
  const [isLoggingDineOut, setIsLoggingDineOut] = useState(false);
  const handleLogDineOutHere = async (place: CulinaryPlace) => {
    if (!currentUser) {
      showToast('Masuk akun dulu untuk mencatat ke Jatah Makan di Luar Pro.', 3500);
      if (onRequireLogin) onRequireLogin();
      return;
    }
    if (isLoggingDineOut) return;
    setIsLoggingDineOut(true);
    try {
      const menuList = Array.isArray(place.menuList) ? place.menuList : [];
      const cheapestMenu =
        menuList.length > 0
          ? menuList.reduce((min, m) => (m.price < min.price ? m : min), menuList[0])
          : null;
      const estimatedCostIdr = cheapestMenu?.price ?? getStartingMealPrice(place) ?? 15000;
      const res = await apiRequest<{ success: boolean; error?: string }>('/api/v1/pro/dine-out/log', {
        method: 'POST',
        body: JSON.stringify({
          placeId: place.id,
          placeName: place.name,
          menuName: cheapestMenu?.name || 'Menu Hemat',
          estimatedCostIdr
        })
      });
      if (res.ok && res.data?.success) {
        showToast(
          `Dicatat makan di "${place.name}" (Rp ${estimatedCostIdr.toLocaleString('id-ID')}). Jatah makan luar terupdate!`,
          3500
        );
      } else {
        showToast(res.error || 'Fitur pencatatan jatah makan di luar tersedia di BEMAS Pro / Trial 7 Hari.', 3500, 'warning');
      }
    } finally {
      setIsLoggingDineOut(false);
    }
  };

  const favoritePlaceIdsRef = useRef(favoritePlaceIds);
  favoritePlaceIdsRef.current = favoritePlaceIds;

  // Sinkronisasi pencarian dari Header global jika berubah
  useEffect(() => {
    if (externalSearchQuery !== undefined) {
      setSearchQuery(externalSearchQuery);
      if (externalSearchQuery.trim()) {
        setSelectedCategory('Semua');
        setPriceFilter('Semua Harga');
      }
    }
  }, [externalSearchQuery]);

  const filteredPlaces = useMemo(() => {
    const base = filterPlaces(places, searchQuery, selectedCategory);
    const byPrice =
      priceFilter === 'Semua Harga'
        ? base
        : base.filter(place => place.priceRange === priceFilter);

    if (sortBy === 'default') {
      return byPrice;
    }

    const sorted = [...byPrice];
    if (sortBy === 'nearest') {
      sorted.sort((a, b) => {
        const distA = isValidCoordinate(a.lat, a.lng)
          ? calculateDistance(userLocation.lat, userLocation.lng, a.lat, a.lng)
          : Number.POSITIVE_INFINITY;
        const distB = isValidCoordinate(b.lat, b.lng)
          ? calculateDistance(userLocation.lat, userLocation.lng, b.lat, b.lng)
          : Number.POSITIVE_INFINITY;
        return distA - distB;
      });
    } else if (sortBy === 'rating') {
      sorted.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    }
    return sorted;
  }, [places, searchQuery, selectedCategory, priceFilter, sortBy, userLocation]);

  // Pastikan selectedPlace tidak bocor (stale) jika tidak lagi cocok dengan hasil filter
  useEffect(() => {
    if (initialSelectedPlace && !hasLoadedLivePlaces) return;
    if (selectedPlace && !filteredPlaces.some(p => p.id === selectedPlace.id)) {
      setSelectedPlace(null);
    }
  }, [filteredPlaces, selectedPlace, initialSelectedPlace, hasLoadedLivePlaces]);

  // Gulir lembut ke kartu detail saat selectedPlace aktif
  useEffect(() => {
    if (selectedPlace && detailCardRef.current) {
      detailCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedPlace]);

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    let resizeObserver: ResizeObserver | null = null;
    try {
      if (!mapInstanceRef.current) {
        const hasInitial =
          initialSelectedPlace &&
          isValidCoordinate(initialSelectedPlace.lat, initialSelectedPlace.lng);
        const initialCoords: [number, number] = hasInitial
          ? [initialSelectedPlace.lat, initialSelectedPlace.lng]
          : [userLocation.lat, userLocation.lng];

        const map = L.map(container).setView(initialCoords, hasInitial ? 15 : 13);
        mapInstanceRef.current = map;

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        }).addTo(map);

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            mapInstanceRef.current?.invalidateSize();
          });
          resizeObserver.observe(container);
        }
      }
    } catch {
      // Aman pada lingkungan pengujian DOM tanpa canvas penuh
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      userMarkerRef.current = null;
      placeMarkersRef.current.clear();
    };
  }, []);

  // Buka tempat kuliner terpilih saat navigasi masuk dari halaman lain (mis. Favorit)
  useEffect(() => {
    if (!initialSelectedPlace) return;
    setSelectedCategory('Semua');
    setPriceFilter('Semua Harga');
    setSearchQuery('');
    setSelectedPlace(initialSelectedPlace);

    if (
      mapInstanceRef.current &&
      isValidCoordinate(initialSelectedPlace.lat, initialSelectedPlace.lng)
    ) {
      try {
        mapInstanceRef.current.flyTo([initialSelectedPlace.lat, initialSelectedPlace.lng], 15, {
          duration: 1.2
        });
      } catch {
        // Aman pada lingkungan pengujian headless
      }
    }

    const rafId = requestAnimationFrame(() => {
      detailCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    return () => cancelAnimationFrame(rafId);
  }, [initialSelectedPlace]);

  const buildPlacePopupHtml = (place: CulinaryPlace, dist: number, isFav: boolean): string => `
    <div style="font-family: inherit; font-size: 13px; max-width: 240px; padding: 2px;">
      <b style="font-size: 14px; color: #1B1411;">${escapeHtml(place.name)}</b>
      <div style="color: #D64018; font-size: 12px; margin-top: 2px;">★ ${Number(place.rating) || 0} (${Number(place.reviewsCount) || 0} ulasan) • ${dist} km</div>
      <div style="color: #63564F; font-size: 11px; margin-top: 4px;">${escapeHtml(place.address)}</div>
      <div style="margin-top: 6px; font-weight: 600; color: #D64018;">Menu Unggulan: ${escapeHtml(place.featuredMenu)}</div>
      <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #E8DDD2; display: flex; align-items: center; justify-content: space-between;">
        <button
          id="btn-fav-popup-${escapeHtml(place.id)}"
          type="button"
          title="${isFav ? 'Hapus Lokasi Favorit' : 'Simpan Tempat Favorit'}"
          style="padding: 5px 12px; border-radius: 9999px; font-size: 11px; font-weight: 700; cursor: pointer; border: 1px solid ${isFav ? '#F2D2C7' : '#D64018'}; background: ${isFav ? '#FDF0EB' : '#D64018'}; color: ${isFav ? '#D64018' : '#ffffff'}; transition: all 0.2s;"
        >
          ${isFav ? '❤️ Favorit' : '🤍 Simpan Tempat Favorit'}
        </button>
      </div>
    </div>
  `;

  const bindPopupFavoriteButton = (place: CulinaryPlace) => {
    const btn = document.getElementById(`btn-fav-popup-${place.id}`);
    if (btn) {
      btn.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        handleToggleFavoritePlaceRef.current(place);
      };
    }
  };

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    try {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      placeMarkersRef.current.forEach(({ marker }) => marker.remove());
      placeMarkersRef.current.clear();

      const userIcon = L.divIcon({
        html: `
          <div class="relative flex items-center justify-center w-8 h-8">
            <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#1B5E43]/40 opacity-75"></span>
            <span class="relative inline-flex rounded-full h-5 w-5 bg-[#1B5E43] border-2 border-[#FAF6F0] shadow-md"></span>
          </div>
        `,
        className: 'user-gps-marker',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });

      const userMarker = L.marker([userLocation.lat, userLocation.lng], {
        icon: userIcon
      })
        .addTo(map)
        .bindPopup(
          hasLiveGps
            ? '<b>Lokasi GPS Anda</b><br/>Posisi aktif perangkat saat ini.'
            : '<b>Lokasi Acuan Standar</b><br/>Area Kampus ITK, Balikpapan.'
        );
      userMarkerRef.current = userMarker;

      filteredPlaces.forEach(place => {
        if (!isValidCoordinate(place.lat, place.lng)) return;

        const placeIcon = L.divIcon({
          html: `
            <div class="flex items-center justify-center w-9 h-9 rounded-full bg-[#D64018] text-white shadow-lg border-2 border-[#FAF6F0] hover:scale-110 transition-transform cursor-pointer">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>
            </div>
          `,
          className: 'custom-culinary-pin',
          iconSize: [36, 36],
          iconAnchor: [18, 36]
        });

        const dist = calculateDistance(
          userLocation.lat,
          userLocation.lng,
          place.lat,
          place.lng
        );

        const isFav = favoritePlaceIdsRef.current.includes(place.id);
        const popupContent = buildPlacePopupHtml(place, dist, isFav);

        const marker = L.marker([place.lat, place.lng], { icon: placeIcon })
          .addTo(map)
          .bindPopup(popupContent);

        marker.on('click', () => {
          setSelectedPlace(place);
        });

        marker.on('popupopen', () => {
          bindPopupFavoriteButton(place);
        });

        placeMarkersRef.current.set(place.id, { marker, place });
      });
    } catch {
      // Aman pada lingkungan pengujian DOM
    }
  }, [userLocation, filteredPlaces, hasLiveGps]);

  // Perbarui isi popup secara in-place saat daftar favorit berubah tanpa menghancurkan marker/popup yang terbuka
  useEffect(() => {
    try {
      placeMarkersRef.current.forEach(({ marker, place }) => {
        const dist = calculateDistance(
          userLocation.lat,
          userLocation.lng,
          place.lat,
          place.lng
        );
        const isFav = favoritePlaceIds.includes(place.id);
        marker.setPopupContent(buildPlacePopupHtml(place, dist, isFav));
        if (marker.isPopupOpen()) {
          bindPopupFavoriteButton(place);
        }
      });
    } catch {
      // Aman pada lingkungan pengujian DOM
    }
  }, [favoritePlaceIds, userLocation]);

  const requestGpsLocation = () => {
    if (isLocating) return;
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      const reqId = ++gpsReqIdRef.current;
      setIsLocating(true);
      showToast('Meminta izin akses lokasi perangkat (GPS)...');
      navigator.geolocation.getCurrentPosition(
        pos => {
          if (!isMountedRef.current || gpsReqIdRef.current !== reqId) return;
          setIsLocating(false);
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          if (isValidCoordinate(lat, lng)) {
            const newPos = { lat, lng };
            setHasLiveGps(true);
            setUserLocation(newPos);
            if (mapInstanceRef.current) {
              mapInstanceRef.current.flyTo([newPos.lat, newPos.lng], 14, {
                duration: 1.5
              });
            }
            showToast('Lokasi GPS berhasil diperbarui!');
          } else {
            if (!hasLiveGpsRef.current) {
              setUserLocation(DEFAULT_BALIKPAPAN_COORDS);
            }
            showToast(
              'Koordinat GPS tidak valid, menggunakan lokasi standar Balikpapan.',
              3500,
              'warning'
            );
          }
        },
        err => {
          if (!isMountedRef.current || gpsReqIdRef.current !== reqId) return;
          setIsLocating(false);
          const code =
            err && typeof err === 'object' && 'code' in err
              ? (err as GeolocationPositionError).code
              : 1;
          if (code === 3) {
            showToast(
              'Waktu pencarian GPS habis. Silakan coba lagi beberapa saat lagi.',
              3500,
              'warning'
            );
            return;
          }
          if (code === 2) {
            if (!hasLiveGpsRef.current) {
              setUserLocation(DEFAULT_BALIKPAPAN_COORDS);
            }
            showToast(
              'Sinyal lokasi GPS tidak tersedia, menggunakan lokasi standar kota Balikpapan.',
              3500,
              'warning'
            );
            return;
          }
          setHasLiveGps(false);
          setUserLocation(DEFAULT_BALIKPAPAN_COORDS);
          showToast(
            'Izin lokasi GPS ditolak, menggunakan lokasi standar kota Balikpapan (ITK).',
            3500,
            'warning'
          );
        },
        { timeout: 8000, maximumAge: 60000, enableHighAccuracy: false }
      );
    } else {
      setHasLiveGps(false);
      setUserLocation(DEFAULT_BALIKPAPAN_COORDS);
      showToast(
        'Peramban tidak mendukung geolokasi GPS, menggunakan lokasi standar kota Balikpapan.',
        3500,
        'warning'
      );
    }
  };

  const focusOnPlace = (place: CulinaryPlace) => {
    if (selectedPlace?.id === place.id) {
      detailCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    setSelectedPlace(place);
    if (mapInstanceRef.current && isValidCoordinate(place.lat, place.lng)) {
      try {
        mapInstanceRef.current.flyTo([place.lat, place.lng], 15, { duration: 1.2 });
      } catch {
        // Aman pada lingkungan pengujian headless
      }
    }
  };

  const handleResetAllFilters = () => {
    setSearchQuery('');
    setSelectedCategory('Semua');
    setPriceFilter('Semua Harga');
    setSortBy('default');
    onClearExternalSearch?.();
  };

  return (
    <div className="space-y-6 pb-16 animate-bemas-up min-w-0">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-28 sm:top-20 right-4 sm:right-6 z-[70] max-w-[calc(100vw-2rem)] sm:max-w-md bg-[#1B1411] text-[#FAF6F0] text-xs px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2.5 animate-bounce-subtle"
        >
          {toastTone === 'warning' ? (
            <AlertCircle className="w-4 h-4 text-[#FDBA74] shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#6EE7B7] shrink-0" />
          )}
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}

      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 px-5 sm:px-8 text-xs text-[#63564F] font-medium min-w-0">
        <button
          type="button"
          onClick={onGoHome}
          className="hover:text-[#D64018] transition-colors cursor-pointer font-medium"
        >
          Beranda
        </button>
        <ChevronRight className="w-3.5 h-3.5 text-[#63564F]/70 shrink-0" aria-hidden="true" />
        <span aria-current="page" className="text-[#D64018] font-bold">
          Kuliner GIS • Beli di Luar
        </span>
      </nav>

      {/* Header Bar */}
      <section
        aria-label="Eksplorasi Peta Kuliner GIS"
        className="bemas-card bemas-editorial-grid rounded-[2rem] p-5 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-5 relative overflow-hidden min-w-0"
      >
        <div className="space-y-2 min-w-0">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] text-xs font-bold">
            <MapPin className="w-3.5 h-3.5" />
            <span>Peta Interaktif GIS</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-[#1B1411] leading-tight">
            Eksplorasi Tempat Kuliner Sekitarmu
          </h2>
          <p className="text-xs sm:text-sm text-[#63564F] max-w-2xl leading-relaxed">
            Temukan warung makan, kafe, dan restoran di Balikpapan dengan pemetaan GIS, estimasi harga menu, dan navigasi rute.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto md:shrink-0">
          <button
            type="button"
            disabled={isLocating}
            onClick={requestGpsLocation}
            className="flex items-center gap-1.5 px-4 sm:px-5 py-2.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs sm:text-sm font-bold transition shadow-xs disabled:opacity-60 cursor-pointer"
          >
            <Navigation className="w-4 h-4 shrink-0" />
            <span>{isLocating ? 'Mencari GPS...' : 'Gunakan GPS Saya'}</span>
          </button>

          <button
            type="button"
            onClick={onGoToRecipe}
            className="flex items-center gap-1.5 px-4 sm:px-5 py-2.5 rounded-full bg-[#EAF4EE] hover:bg-[#DCEFE4] border border-[#CFE3D6] text-[#1B5E43] text-xs sm:text-sm font-bold transition cursor-pointer"
          >
            <Utensils className="w-4 h-4 shrink-0" />
            <span>Mau Masak Saja</span>
          </button>
        </div>
      </section>

      {/* Search, Sort, Category & Price Filters */}
      <div className="space-y-3 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
          <div className="relative w-full sm:w-80 min-w-0">
            <Search className="w-4 h-4 text-[#63564F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Cari lokasi atau menu kuliner"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cari soto, kepiting, bakso, cafe..."
              className="w-full pl-10 pr-9 py-2.5 rounded-full border border-[#E8DDD2] text-xs text-[#1B1411] placeholder:text-[#63564F]/75 bg-white focus:outline-hidden focus:border-[#D64018] transition-colors shadow-2xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Hapus pencarian"
                onClick={() => {
                  setSearchQuery('');
                  onClearExternalSearch?.();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center text-[#63564F] hover:text-[#D64018] hover:bg-[#FAF6F0] text-xs font-bold transition cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto min-w-0">
            <label
              htmlFor="map-sort-select"
              className="text-xs font-semibold text-[#63564F] whitespace-nowrap shrink-0"
            >
              Urutkan:
            </label>
            <select
              id="map-sort-select"
              aria-label="Urutkan tempat kuliner"
              value={sortBy}
              onChange={e => setSortBy(e.target.value as SortOption)}
              className="min-w-0 max-w-full flex-1 sm:flex-initial px-4 py-2 rounded-full border border-[#E8DDD2] bg-white text-xs font-bold text-[#1B1411] focus:outline-hidden focus:border-[#D64018] cursor-pointer"
            >
              <option value="default">Rekomendasi</option>
              <option value="nearest">Terdekat</option>
              <option value="rating">Rating Tertinggi</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            {CATEGORIES.map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 sm:px-3.5 py-1.5 text-[11px] sm:text-xs rounded-full font-bold whitespace-nowrap transition-all cursor-pointer border ${
                  selectedCategory === cat
                    ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
                    : 'bg-white text-[#63564F] border-[#E8DDD2] hover:border-[#1B1411]/40 hover:text-[#1B1411]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            {PRICE_FILTERS.map(price => (
              <button
                key={price}
                type="button"
                onClick={() => setPriceFilter(price)}
                className={`px-3 sm:px-3.5 py-1.5 text-[11px] sm:text-xs rounded-full font-bold whitespace-nowrap transition-all cursor-pointer border ${
                  priceFilter === price
                    ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
                    : 'bg-white text-[#63564F] border-[#E8DDD2] hover:border-[#1B1411]/40 hover:text-[#1B1411]'
                }`}
              >
                {price}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Grid: Map & Places */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0">
        {/* Leaflet Map Box (7 Cols) */}
        <div className="lg:col-span-7 min-w-0 bemas-card p-3 rounded-3xl flex flex-col h-[340px] sm:h-[440px] lg:h-[560px]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 text-xs text-[#63564F] border-b border-[#E8DDD2] mb-2">
            <span className="flex items-center gap-2 font-bold text-[#1B1411] min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-[#1B5E43] animate-pulse shrink-0"></span>
              <span>Peta GIS OpenStreetMap Aktif</span>
            </span>
            <span className="text-[11px] bg-[#FAF6F0] text-[#1B1411] font-semibold px-3 py-1 rounded-full border border-[#E8DDD2] whitespace-nowrap shrink-0">
              {filteredPlaces.length} Tempat Terpetakan
            </span>
          </div>

          <div className="flex-1 w-full rounded-2xl overflow-hidden relative">
            <div ref={mapContainerRef} data-testid="gis-map-container" className="w-full h-full" />
          </div>
        </div>

        {/* Places List (5 Cols) */}
        <div className="lg:col-span-5 min-w-0 space-y-4 lg:max-h-[560px] lg:overflow-y-auto lg:pr-1 pb-24 lg:pb-12 bemas-scroll">
          {/* Selected Place Card Highlight */}
          {selectedPlace && (
            <div
              ref={detailCardRef}
              data-testid="selected-place-detail"
              className="bemas-card border-[#F2D2C7] rounded-3xl p-4 sm:p-5 space-y-4 min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018]">
                    Detail Tempat Kuliner
                  </span>
                  {selectedPlace.isVerified && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6]">
                      <BadgeCheck className="w-3 h-3 shrink-0" />
                      <span>Terverifikasi</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    title={
                      isPlaceFavorited(selectedPlace.id)
                        ? 'Hapus dari Favorit'
                        : 'Simpan Lokasi Favorit'
                    }
                    aria-label={
                      isPlaceFavorited(selectedPlace.id)
                        ? 'Hapus dari Favorit'
                        : 'Simpan Lokasi Favorit'
                    }
                    onClick={e => {
                      e.stopPropagation();
                      handleToggleFavoritePlace(selectedPlace);
                    }}
                    className="p-1.5 rounded-full text-[#D64018] hover:bg-[#FDF0EB] transition cursor-pointer"
                  >
                    <Heart
                      className={`w-4 h-4 ${
                        isPlaceFavorited(selectedPlace.id)
                          ? 'fill-[#D64018] text-[#D64018]'
                          : 'text-[#63564F]'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPlace(null)}
                    className="text-xs text-[#63564F] hover:text-[#D64018] font-bold cursor-pointer px-1.5 py-0.5"
                  >
                    Tutup ✕
                  </button>
                </div>
              </div>

              <div className="flex gap-3.5 items-start">
                <img
                  key={`${selectedPlace.id}-${selectedPlace.imageUrl}`}
                  src={selectedPlace.imageUrl}
                  alt={selectedPlace.name}
                  onError={handlePlaceImageError}
                  className="w-20 h-20 rounded-2xl object-cover shrink-0 border border-[#E8DDD2] bg-[#FAF6F0]"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap mb-1">
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]">
                      {selectedPlace.category}
                    </span>
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF6F0] text-[#1B1411] border border-[#E8DDD2]">
                      {selectedPlace.priceRange}
                    </span>
                  </div>
                  <h3 className="font-display font-extrabold text-[#1B1411] text-lg leading-snug">
                    {selectedPlace.name}
                  </h3>
                  <p className="flex items-center gap-1 text-xs mt-1">
                    <span className="font-bold text-[#1B1411] inline-flex items-center gap-1">
                      <Star className="w-3.5 h-3.5 fill-[#C47D1A] text-[#C47D1A]" />
                      <span>{selectedPlace.rating}</span>
                    </span>
                    <span className="text-[#63564F]">
                      ({selectedPlace.reviewsCount} ulasan)
                    </span>
                  </p>
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-[#63564F]">
                <p className="flex items-start gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#D64018] shrink-0 mt-0.5" />
                  <span>{selectedPlace.address}</span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#63564F] shrink-0" />
                  <span>{selectedPlace.operatingHours}</span>
                </p>
              </div>

              <div className="pt-3 border-t border-[#E8DDD2] text-xs">
                <p className="font-bold text-[#D64018] mb-0.5">Menu Unggulan Rekomendasi:</p>
                <p className="text-[#1B1411] font-medium">{selectedPlace.featuredMenu}</p>
              </div>

              {Array.isArray(selectedPlace.menuList) && selectedPlace.menuList.length > 0 && (
                <div className="pt-3 border-t border-[#E8DDD2]">
                  <div className="flex items-center justify-between mb-2">
                    <p className="font-display text-sm font-bold text-[#1B1411]">Daftar Menu &amp; Harga</p>
                    <span className="text-[11px] text-[#63564F] font-medium">
                      {selectedPlace.menuList.length} menu
                    </span>
                  </div>
                  <ul className="divide-y divide-[#E8DDD2]">
                    {selectedPlace.menuList.map(item => (
                      <li
                        key={item.id}
                        className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-[#1B1411]">{item.name}</span>
                            {item.isPopular && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018]">
                                Terlaris
                              </span>
                            )}
                          </div>
                          {item.description && (
                            <p className="text-[11px] text-[#63564F] mt-0.5">{item.description}</p>
                          )}
                        </div>
                        <span className="font-bold text-[#D64018] whitespace-nowrap shrink-0">
                          {formatRupiah(item.price)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E8DDD2]">
                <span className="text-xs font-bold text-[#1B1411]">
                  Jarak:{' '}
                  {calculateDistance(
                    userLocation.lat,
                    userLocation.lng,
                    selectedPlace.lat,
                    selectedPlace.lng
                  )}{' '}
                  km
                </span>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    disabled={isSendingPriceFlag}
                    onClick={() => void handleQuickPriceFlag(selectedPlace)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#63564F] hover:text-[#D64018] bg-[#FAF6F0] hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#F2D2C7] px-3.5 py-1.5 rounded-full transition cursor-pointer disabled:opacity-60"
                  >
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>{isSendingPriceFlag ? 'Mengirim...' : 'Harga berbeda?'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isLoggingDineOut}
                    onClick={() => void handleLogDineOutHere(selectedPlace)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#1B5E43] hover:bg-[#DCEFE4] bg-[#EAF4EE] border border-[#CFE3D6] px-3.5 py-1.5 rounded-full transition cursor-pointer disabled:opacity-60"
                  >
                    <Utensils className="w-3.5 h-3.5" />
                    <span>{isLoggingDineOut ? 'Mencatat...' : 'Jadi makan di sini'}</span>
                  </button>
                  {selectedPlace.phone && (
                    <a
                      href={`tel:${selectedPlace.phone}`}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#1B1411] hover:text-[#D64018] bg-white border border-[#E8DDD2] hover:border-[#F2D2C7] px-3.5 py-1.5 rounded-full transition"
                    >
                      <Phone className="w-3.5 h-3.5 text-[#D64018]" />
                      <span>Hubungi</span>
                    </a>
                  )}
                  {isValidCoordinate(selectedPlace.lat, selectedPlace.lng) && (
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                        `${selectedPlace.lat},${selectedPlace.lng}`
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-[#D64018] hover:bg-[#B83210] px-4 py-1.5 rounded-full shadow-xs transition"
                    >
                      Rute Google Maps <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Place Cards */}
          {filteredPlaces.length === 0 ? (
            <div className="bemas-card rounded-3xl p-8 text-center text-[#63564F] space-y-3">
              <p className="text-xs font-medium">
                {searchQuery.trim()
                  ? `Tidak ada kuliner yang cocok dengan kata kunci "${searchQuery}".`
                  : 'Tidak ada kuliner yang cocok dengan kombinasi kategori dan harga yang dipilih.'}
              </p>
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="px-5 py-2 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs font-bold transition cursor-pointer"
              >
                Reset Pencarian
              </button>
            </div>
          ) : (
            <div className="bemas-card rounded-3xl divide-y divide-[#E8DDD2] overflow-hidden min-w-0">
              {filteredPlaces.map(place => {
                const dist = calculateDistance(
                  userLocation.lat,
                  userLocation.lng,
                  place.lat,
                  place.lng
                );
                const startingPrice = getStartingPrice(place);
                const isSelected = selectedPlace?.id === place.id;

                return (
                  <div
                    key={place.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => focusOnPlace(place)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        focusOnPlace(place);
                      }
                    }}
                    className={`p-3.5 sm:p-4 transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-inset focus:ring-[#D64018]/40 ${
                      isSelected
                        ? 'bg-[#FDF0EB]/70 border-l-4 border-l-[#D64018]'
                        : 'hover:bg-[#FAF6F0]/80'
                    }`}
                  >
                    <div className="flex gap-3 sm:gap-3.5 min-w-0">
                      <img
                        src={place.imageUrl}
                        alt={place.name}
                        onError={handlePlaceImageError}
                        className="w-20 h-20 rounded-2xl object-cover shrink-0 bg-[#FAF6F0] border border-[#E8DDD2]"
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-1">
                          <span className="text-[10px] font-bold text-[#D64018] bg-[#FDF0EB] border border-[#F2D2C7] px-2.5 py-0.5 rounded-full">
                            {place.category}
                          </span>
                          <button
                            type="button"
                            title={
                              isPlaceFavorited(place.id)
                                ? 'Hapus dari Favorit'
                                : 'Simpan Lokasi Favorit'
                            }
                            aria-label={
                              isPlaceFavorited(place.id)
                                ? 'Hapus dari Favorit'
                                : 'Simpan Lokasi Favorit'
                            }
                            onClick={e => {
                              e.stopPropagation();
                              handleToggleFavoritePlace(place);
                            }}
                            className="p-1 rounded-full text-[#D64018] hover:bg-[#FDF0EB] transition cursor-pointer shrink-0"
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${
                                isPlaceFavorited(place.id)
                                  ? 'fill-[#D64018] text-[#D64018]'
                                  : 'text-[#63564F]'
                              }`}
                            />
                          </button>
                        </div>

                        <h4 className="font-display font-bold text-[#1B1411] text-sm truncate mt-1">
                          {place.name}
                        </h4>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#63564F] mt-1">
                          <div className="flex items-center gap-0.5 text-[#1B1411] font-bold">
                            <Star className="w-3 h-3 fill-[#C47D1A] text-[#C47D1A]" />
                            <span>{place.rating}</span>
                          </div>
                          <span>•</span>
                          <span className="text-[#D64018] font-bold">{dist} km</span>
                          <span>•</span>
                          <span>{place.priceRange}</span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#63564F] mt-1.5">
                          <div className="flex items-center gap-1 truncate min-w-0">
                            <Clock className="w-3 h-3 text-[#63564F]/70 shrink-0" />
                            <span className="truncate">{place.operatingHours}</span>
                          </div>
                          {startingPrice !== null && (
                            <span className="font-bold text-[#1B1411] whitespace-nowrap shrink-0">
                              Mulai {formatRupiah(startingPrice)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
