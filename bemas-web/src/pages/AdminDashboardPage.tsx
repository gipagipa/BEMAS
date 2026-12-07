import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  ChevronRight,
  Clock,
  Crown,
  Download,
  Edit3,
  Globe,
  Inbox,
  Key,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Store,
  Trash2,
  Users,
  X
} from 'lucide-react';
import {
  CulinaryPlace,
  IssueReport,
  MenuItem,
  PaymentTransaction,
  PlanTier,
  SubscriptionPackageId,
  SubscriptionStatus,
  User
} from '../types';

interface AdminProSubscriber {
  userId: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  planTier: PlanTier;
  subscriptionStatus: SubscriptionStatus;
  activePackage: SubscriptionPackageId | null;
  trialEndsAt: number | null;
  subscriptionEndsAt: number | null;
  weeklyBudgetIdr: number;
}
import {
  getStartingMealPrice,
  isValidCoordinate,
  notifyStorageSync,
  STORAGE_SYNC_EVENT
} from '../services/storage';
import { apiRequest } from '../services/apiClient';
import { hasActiveGeminiConnection } from '../services/aiPreferences';

interface AdminDashboardPageProps {
  currentUser: User | null;
  onNavigateToLogin: () => void;
  onNavigateToMap: () => void;
  onGoHome: () => void;
  onOpenApiKeyModal?: () => void;
}

const CATEGORIES: CulinaryPlace['category'][] = [
  'Warung Makan',
  'Cafe',
  'Restoran',
  'Bakso & Mie',
  'Street Food'
];
const PRICE_RANGES: CulinaryPlace['priceRange'][] = ['Murah', 'Sedang', 'Mahal'];

interface OsmCandidatePlace {
  osmId: string;
  osmType: 'node' | 'way' | 'relation';
  name: string;
  category: CulinaryPlace['category'];
  address: string;
  lat: number;
  lng: number;
  operatingHours: string;
  phone?: string;
  featuredMenu: string;
  priceRange: CulinaryPlace['priceRange'];
  imageUrl: string;
  menuList: MenuItem[];
  distanceKm: number;
  alreadyExists: boolean;
  sourceTag?: string;
}

const OSM_AREA_PRESETS = [
  { id: 'itk', label: 'Sekitar ITK Karang Joang', lat: -1.1525, lng: 116.863 },
  { id: 'kota', label: 'Balikpapan Kota & Damai', lat: -1.2654, lng: 116.8312 },
  { id: 'melawai', label: 'Balikpapan Selatan & Melawai', lat: -1.2756, lng: 116.8645 }
] as const;

type OsmPresetId = (typeof OSM_AREA_PRESETS)[number]['id'];

interface GeocodeCandidate {
  displayName: string;
  lat: number;
  lng: number;
}

interface PlaceFormState {
  name: string;
  category: CulinaryPlace['category'];
  address: string;
  lat: string;
  lng: string;
  operatingHours: string;
  phone: string;
  featuredMenu: string;
  priceRange: CulinaryPlace['priceRange'];
  imageUrl: string;
  isVerified: boolean;
  menuList: MenuItem[];
}

function createEmptyPlaceForm(): PlaceFormState {
  return {
    name: '',
    category: 'Warung Makan',
    address: '',
    lat: '-1.15250',
    lng: '116.86300',
    operatingHours: '09:00 - 21:00 WITA',
    phone: '',
    featuredMenu: '',
    priceRange: 'Murah',
    imageUrl: '',
    isVerified: true,
    menuList: [{ id: `menu-draft-${Date.now()}`, name: '', price: 18000, isPopular: true }]
  };
}

function formatRupiah(amount: number): string {
  return `Rp ${new Intl.NumberFormat('id-ID').format(Number(amount) || 0)}`;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  currentUser,
  onNavigateToLogin,
  onNavigateToMap,
  onGoHome,
  onOpenApiKeyModal
}) => {
  const hasApiKey = hasActiveGeminiConnection();
  const [adminTab, setAdminTab] = useState<'places' | 'reports' | 'pro'>('places');
  const [allPlaces, setAllPlaces] = useState<CulinaryPlace[]>([]);
  const [reports, setReports] = useState<IssueReport[]>([]);
  const [usersCount, setUsersCount] = useState<number>(0);
  const [proSubscribers, setProSubscribers] = useState<AdminProSubscriber[]>([]);
  const [proTransactions, setProTransactions] = useState<PaymentTransaction[]>([]);
  const [proRevenueIdr, setProRevenueIdr] = useState<number>(0);
  const [updatingProUserId, setUpdatingProUserId] = useState<string | null>(null);
  const [settlingTxId, setSettlingTxId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('Semua');
  const [showArchived, setShowArchived] = useState(false);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDispatchingSyncRef = useRef(false);

  const dispatchPlacesSync = () => {
    isDispatchingSyncRef.current = true;
    try {
      notifyStorageSync('places');
    } finally {
      isDispatchingSyncRef.current = false;
    }
  };

  // Create / Edit Modal state (FR-08 & FR-09)
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  const [formState, setFormState] = useState<PlaceFormState>(createEmptyPlaceForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [isGeocodingSearch, setIsGeocodingSearch] = useState(false);
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [geocodeCandidates, setGeocodeCandidates] = useState<GeocodeCandidate[]>([]);
  const [suggestedMapAddress, setSuggestedMapAddress] = useState<string | null>(null);
  const [geocodeNotice, setGeocodeNotice] = useState<string | null>(null);
  const formAddressRef = useRef(formState.address);
  formAddressRef.current = formState.address;

  // State Balasan Laporan Kendala (FR-11)
  const [replyingReportId, setReplyingReportId] = useState<string | null>(null);
  const [replyStatus, setReplyStatus] = useState<'Diproses' | 'Selesai'>('Selesai');
  const [replyText, setReplyText] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);

  // Delete Confirmation Modal state (FR-10)
  const [deleteTarget, setDeleteTarget] = useState<CulinaryPlace | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // OpenStreetMap Overpass Importer state
  const [isOsmModalOpen, setIsOsmModalOpen] = useState(false);
  const [osmPresetId, setOsmPresetId] = useState<OsmPresetId>('itk');
  const [osmRadius, setOsmRadius] = useState<1000 | 3000 | 5000>(3000);
  const [osmLoading, setOsmLoading] = useState(false);
  const [osmError, setOsmError] = useState<string | null>(null);
  const [osmCandidates, setOsmCandidates] = useState<OsmCandidatePlace[]>([]);
  const [osmHasSearched, setOsmHasSearched] = useState(false);
  const [importingOsmId, setImportingOsmId] = useState<string | null>(null);

  // Leaflet Pin Picker refs inside Create/Edit modal (SRS UCD-8 Alt Flow 3a)
  const pinMapContainerRef = useRef<HTMLDivElement>(null);
  const pinMapRef = useRef<L.Map | null>(null);
  const pinMarkerRef = useRef<L.Marker | null>(null);

  const refreshData = async () => {
    const [placesRes, reportsRes, proRes] = await Promise.all([
      apiRequest<{ success: boolean; places?: CulinaryPlace[]; usersCount?: number }>(
        '/api/v1/admin/places?includeDeleted=true'
      ),
      apiRequest<{ success: boolean; reports?: IssueReport[] }>('/api/v1/admin/reports'),
      apiRequest<{
        success: boolean;
        subscribers?: AdminProSubscriber[];
        transactions?: PaymentTransaction[];
        totalRevenueIdr?: number;
      }>('/api/v1/admin/pro/overview')
    ]);
    if (placesRes.ok && Array.isArray(placesRes.data?.places)) {
      setAllPlaces(placesRes.data.places);
      if (typeof placesRes.data.usersCount === 'number') {
        setUsersCount(placesRes.data.usersCount);
      }
    }
    if (reportsRes.ok && Array.isArray(reportsRes.data?.reports)) {
      setReports(reportsRes.data.reports);
    }
    if (proRes.ok && proRes.data?.success) {
      if (Array.isArray(proRes.data.subscribers)) setProSubscribers(proRes.data.subscribers);
      if (Array.isArray(proRes.data.transactions)) setProTransactions(proRes.data.transactions);
      if (typeof proRes.data.totalRevenueIdr === 'number') setProRevenueIdr(proRes.data.totalRevenueIdr);
    }
  };

  const handleAdminProAction = async (
    userId: string,
    action: 'activate_monthly' | 'activate_semester' | 'revoke_free'
  ) => {
    setUpdatingProUserId(userId);
    const res = await apiRequest<{ success: boolean; error?: string }>(
      `/api/v1/admin/pro/users/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ action })
      }
    );
    setUpdatingProUserId(null);
    if (res.ok && res.data?.success) {
      showToast(
        action === 'revoke_free'
          ? 'Langganan pengguna diturunkan ke paket Gratis.'
          : 'Paket BEMAS Pro pengguna berhasil diaktifkan.'
      );
      await refreshData();
    } else {
      showToast(res.error || 'Gagal mengubah status langganan.');
    }
  };

  const handleAdminSettleTransaction = async (transactionId: string) => {
    setSettlingTxId(transactionId);
    const res = await apiRequest<{ success: boolean; error?: string }>(
      `/api/v1/admin/pro/transactions/${encodeURIComponent(transactionId)}/settle`,
      { method: 'POST' }
    );
    setSettlingTxId(null);
    if (res.ok && res.data?.success) {
      showToast('Pembayaran QRIS berhasil diverifikasi lunas dan akun Pro aktif.');
      await refreshData();
    } else {
      showToast(res.error || 'Gagal memverifikasi pembayaran transaksi.');
    }
  };

  useEffect(() => {
    if (!currentUser || currentUser.role !== 'admin') return;
    refreshData();
    const handleSync = (event: Event) => {
      if (isDispatchingSyncRef.current) return;
      const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope;
      if (scope && scope !== 'places' && scope !== 'reports' && scope !== 'pro' && scope !== 'all') {
        return;
      }
      refreshData();
    };
    window.addEventListener(STORAGE_SYNC_EVENT, handleSync);
    return () => {
      window.removeEventListener(STORAGE_SYNC_EVENT, handleSync);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [currentUser]);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3500);
  };

  // Escape handler untuk modal form, konfirmasi hapus, & impor OpenStreetMap
  useEffect(() => {
    if (!isFormModalOpen && !deleteTarget && !isOsmModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteTarget) setDeleteTarget(null);
        else if (isFormModalOpen) setIsFormModalOpen(false);
        else if (isOsmModalOpen) setIsOsmModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFormModalOpen, deleteTarget, isOsmModalOpen]);

  const handleReverseGeocode = async (lat: number, lng: number, forceFillAddress = false) => {
    setIsReverseGeocoding(true);
    setGeocodeNotice(null);
    try {
      const res = await apiRequest<{
        success?: boolean;
        address?: string;
        displayName?: string;
        display_name?: string;
        result?: { address?: string; displayName?: string };
      }>(
        `/api/v1/admin/geocode/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      );
      if (!res.ok || !res.data) return;
      const resolvedAddress =
        (typeof res.data.address === 'string' && res.data.address.trim()) ||
        (typeof res.data.displayName === 'string' && res.data.displayName.trim()) ||
        (typeof res.data.display_name === 'string' && res.data.display_name.trim()) ||
        (typeof res.data.result?.address === 'string' && res.data.result.address.trim()) ||
        (typeof res.data.result?.displayName === 'string' && res.data.result.displayName.trim()) ||
        '';
      if (!resolvedAddress) return;

      if (forceFillAddress || !formAddressRef.current.trim()) {
        setFormState(prev => ({ ...prev, address: resolvedAddress }));
        setSuggestedMapAddress(null);
      } else {
        setSuggestedMapAddress(resolvedAddress);
      }
    } finally {
      setIsReverseGeocoding(false);
    }
  };

  // Inisialisasi Leaflet Pin Picker Map saat modal Tambah/Edit dibuka (SRS UCD-8 Alt 3a)
  useEffect(() => {
    if (!isFormModalOpen || !pinMapContainerRef.current) return;
    const container = pinMapContainerRef.current;
    let resizeObserver: ResizeObserver | null = null;
    let invalidateTimer: number | undefined;

    try {
      const startLat = isValidCoordinate(formState.lat, formState.lng)
        ? Number(formState.lat)
        : -1.1525;
      const startLng = isValidCoordinate(formState.lat, formState.lng)
        ? Number(formState.lng)
        : 116.863;

      const map = L.map(container).setView([startLat, startLng], 14);
      pinMapRef.current = map;

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);

      const pinIcon = L.divIcon({
        className: 'bemas-admin-pin',
        html: '<div style="width:24px;height:24px;border-radius:9999px;background:#D64018;border:3px solid #FAF6F0;box-shadow:0 3px 10px rgba(27,20,17,0.35);"></div>',
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });

      const marker = L.marker([startLat, startLng], { icon: pinIcon, draggable: true }).addTo(map);
      pinMarkerRef.current = marker;

      const applyPickedCoords = (latNum: number, lngNum: number) => {
        const latStr = latNum.toFixed(5);
        const lngStr = lngNum.toFixed(5);
        marker.setLatLng([latNum, lngNum]);
        if (typeof map.panTo === 'function') {
          map.panTo([latNum, lngNum]);
        }
        setFormState(prev => ({ ...prev, lat: latStr, lng: lngStr }));
        void handleReverseGeocode(latNum, lngNum, false);
      };

      map.on('click', (ev: L.LeafletMouseEvent) => {
        applyPickedCoords(ev.latlng.lat, ev.latlng.lng);
      });

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        applyPickedCoords(pos.lat, pos.lng);
      });

      invalidateTimer = window.setTimeout(() => {
        map.invalidateSize();
      }, 150);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          pinMapRef.current?.invalidateSize();
        });
        resizeObserver.observe(container);
      }
    } catch {
      // Aman di lingkungan jsdom tanpa canvas
    }

    return () => {
      if (invalidateTimer !== undefined) window.clearTimeout(invalidateTimer);
      if (resizeObserver) resizeObserver.disconnect();
      if (pinMapRef.current) {
        pinMapRef.current.remove();
        pinMapRef.current = null;
      }
      pinMarkerRef.current = null;
    };
  }, [isFormModalOpen]);

  // Sinkronkan posisi pin marker saat admin mengetik koordinat secara manual
  useEffect(() => {
    if (!isFormModalOpen || !pinMarkerRef.current || !pinMapRef.current) return;
    if (!isValidCoordinate(formState.lat, formState.lng)) return;
    try {
      const lat = Number(formState.lat);
      const lng = Number(formState.lng);
      pinMarkerRef.current.setLatLng([lat, lng]);
    } catch {
      // ignore in headless env
    }
  }, [formState.lat, formState.lng, isFormModalOpen]);

  const activePlaces = useMemo(() => allPlaces.filter(p => !p.deletedAt), [allPlaces]);
  const archivedPlaces = useMemo(() => allPlaces.filter(p => Boolean(p.deletedAt)), [allPlaces]);
  const newReportsCount = useMemo(
    () => reports.filter(r => r.status === 'Baru').length,
    [reports]
  );

  const visiblePlaces = useMemo(() => {
    const base = showArchived ? allPlaces : activePlaces;
    const cleanQ = searchQuery.trim().toLowerCase();
    return base.filter(place => {
      const matchCat = categoryFilter === 'Semua' || place.category === categoryFilter;
      if (!matchCat) return false;
      if (!cleanQ) return true;
      return (
        place.name.toLowerCase().includes(cleanQ) ||
        place.address.toLowerCase().includes(cleanQ) ||
        place.featuredMenu.toLowerCase().includes(cleanQ)
      );
    });
  }, [allPlaces, activePlaces, showArchived, searchQuery, categoryFilter]);

  if (!currentUser || currentUser.role !== 'admin') {
    return (
      <div className="py-10 max-w-xl mx-auto animate-bemas-up">
        <div className="bemas-card bemas-editorial-grid rounded-[2rem] p-8 sm:p-10 text-center space-y-6">
          <div className="w-16 h-16 bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] rounded-full flex items-center justify-center mx-auto">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight">
              Akses Terbatas Panel Admin
            </h1>
            <p className="text-xs sm:text-sm text-[#63564F] max-w-md mx-auto leading-relaxed">
              Halaman pengelolaan data kuliner dan pemantauan laporan kendala ini hanya dapat diakses oleh akun dengan peran <strong>Admin</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onNavigateToLogin}
              className="px-5 py-2.5 bg-[#D64018] hover:bg-[#B83210] text-white rounded-full text-xs font-bold transition shadow-xs cursor-pointer"
            >
              Masuk sebagai Admin
            </button>
            <button
              type="button"
              onClick={onGoHome}
              className="px-5 py-2.5 bg-white hover:bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411] rounded-full text-xs font-bold transition cursor-pointer"
            >
              Kembali ke Beranda
            </button>
          </div>
        </div>
      </div>
    );
  }

  const resetGeocodeHelpers = () => {
    setIsGeocodingSearch(false);
    setIsReverseGeocoding(false);
    setIsLocatingGps(false);
    setGeocodeCandidates([]);
    setSuggestedMapAddress(null);
    setGeocodeNotice(null);
  };

  const openCreateModal = () => {
    setEditingPlaceId(null);
    setFormState(createEmptyPlaceForm());
    setFormError(null);
    resetGeocodeHelpers();
    setIsFormModalOpen(true);
  };

  const openEditModal = (place: CulinaryPlace) => {
    const latest = allPlaces.find(p => p.id === place.id && !p.deletedAt);
    if (!latest) {
      showToast('Data tidak ditemukan');
      refreshData();
      return;
    }
    setEditingPlaceId(latest.id);
    setFormState({
      name: latest.name,
      category: latest.category,
      address: latest.address,
      lat: String(latest.lat),
      lng: String(latest.lng),
      operatingHours: latest.operatingHours,
      phone: latest.phone || '',
      featuredMenu: latest.featuredMenu,
      priceRange: latest.priceRange,
      imageUrl: latest.imageUrl,
      isVerified: Boolean(latest.isVerified),
      menuList:
        Array.isArray(latest.menuList) && latest.menuList.length > 0
          ? latest.menuList.map(m => ({ ...m }))
          : [{ id: `menu-${Date.now()}`, name: latest.featuredMenu, price: 18000, isPopular: true }]
    });
    setFormError(null);
    resetGeocodeHelpers();
    setIsFormModalOpen(true);
  };

  const applyMapFocus = (latNum: number, lngNum: number, zoom = 16) => {
    try {
      pinMarkerRef.current?.setLatLng([latNum, lngNum]);
      if (pinMapRef.current) {
        if (typeof pinMapRef.current.setView === 'function') {
          pinMapRef.current.setView([latNum, lngNum], zoom);
        } else if (typeof pinMapRef.current.panTo === 'function') {
          pinMapRef.current.panTo([latNum, lngNum]);
        }
      }
    } catch {
      // aman di jsdom tanpa canvas
    }
  };

  const handleSelectGeocodeCandidate = (candidate: GeocodeCandidate) => {
    setFormState(prev => ({
      ...prev,
      lat: candidate.lat.toFixed(5),
      lng: candidate.lng.toFixed(5),
      address: prev.address.trim() ? prev.address : candidate.displayName
    }));
    if (formState.address.trim()) {
      setSuggestedMapAddress(candidate.displayName);
    } else {
      setSuggestedMapAddress(null);
    }
    applyMapFocus(candidate.lat, candidate.lng, 16);
    setGeocodeNotice(null);
  };

  const handleGeocodeSearch = async () => {
    const query = formState.address.trim() || formState.name.trim();
    if (query.length < 3) {
      setGeocodeNotice('Masukkan minimal 3 karakter alamat atau nama tempat untuk dicari di peta.');
      return;
    }
    setIsGeocodingSearch(true);
    setGeocodeNotice(null);
    setGeocodeCandidates([]);
    try {
      const res = await apiRequest<{
        success?: boolean;
        results?: Array<Record<string, unknown>>;
        candidates?: Array<Record<string, unknown>>;
        error?: string;
      }>(`/api/v1/admin/geocode/search?q=${encodeURIComponent(query)}`);

      if (!res.ok) {
        setGeocodeNotice(res.error || 'Gagal mencari koordinat lokasi di peta.');
        return;
      }

      const rawList = Array.isArray(res.data?.results)
        ? res.data.results
        : Array.isArray(res.data?.candidates)
        ? res.data.candidates
        : Array.isArray(res.data)
        ? (res.data as Array<Record<string, unknown>>)
        : [];

      const candidates: GeocodeCandidate[] = rawList
        .map(item => {
          const latNum = Number(item?.lat);
          const lngNum = Number(item?.lng ?? item?.lon);
          const label =
            (typeof item?.address === 'string' && item.address.trim()) ||
            (typeof item?.displayName === 'string' && item.displayName.trim()) ||
            (typeof item?.display_name === 'string' && item.display_name.trim()) ||
            (typeof item?.name === 'string' && item.name.trim()) ||
            '';
          if (!Number.isFinite(latNum) || !Number.isFinite(lngNum) || !isValidCoordinate(latNum, lngNum)) {
            return null;
          }
          return {
            displayName: label || `${latNum.toFixed(5)}, ${lngNum.toFixed(5)}`,
            lat: latNum,
            lng: lngNum
          };
        })
        .filter((c): c is GeocodeCandidate => Boolean(c));

      if (candidates.length === 0) {
        setGeocodeNotice('Lokasi tidak ditemukan. Silakan klik atau geser pin pada peta secara manual.');
        return;
      }

      setGeocodeCandidates(candidates);
      const first = candidates[0];
      setFormState(prev => ({
        ...prev,
        lat: first.lat.toFixed(5),
        lng: first.lng.toFixed(5),
        address: prev.address.trim() ? prev.address : first.displayName
      }));
      if (formAddressRef.current.trim()) {
        setSuggestedMapAddress(first.displayName);
      }
      applyMapFocus(first.lat, first.lng, 16);
    } finally {
      setIsGeocodingSearch(false);
    }
  };

  const handleUseGpsLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeocodeNotice('Browser tidak mendukung fitur lokasi GPS.');
      return;
    }
    setIsLocatingGps(true);
    setGeocodeNotice(null);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const latNum = pos.coords.latitude;
        const lngNum = pos.coords.longitude;
        setFormState(prev => ({
          ...prev,
          lat: latNum.toFixed(5),
          lng: lngNum.toFixed(5)
        }));
        applyMapFocus(latNum, lngNum, 16);
        setIsLocatingGps(false);
        void handleReverseGeocode(latNum, lngNum, true);
      },
      () => {
        setIsLocatingGps(false);
        setGeocodeNotice('Gagal membaca lokasi GPS. Pastikan izin lokasi diaktifkan atau pilih titik di peta.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleAddMenuDraftRow = () => {
    setFormState(prev => ({
      ...prev,
      menuList: [
        ...prev.menuList,
        { id: `menu-${Date.now()}-${prev.menuList.length}`, name: '', price: 15000, isPopular: false }
      ]
    }));
  };

  const handleUpdateMenuDraftRow = (
    idx: number,
    patch: Partial<MenuItem>
  ) => {
    setFormState(prev => ({
      ...prev,
      menuList: prev.menuList.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    }));
  };

  const handleRemoveMenuDraftRow = (idx: number) => {
    setFormState(prev => ({
      ...prev,
      menuList: prev.menuList.filter((_, i) => i !== idx)
    }));
  };

  const handleSubmitPlaceForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    const cleanName = formState.name.trim();
    const cleanAddress = formState.address.trim();
    const cleanHours = formState.operatingHours.trim();
    const cleanFeaturedMenu = formState.featuredMenu.trim();
    const cleanImageUrl = formState.imageUrl.trim();

    if (cleanName.length < 2) {
      setFormError('Nama usaha/tempat minimal 2 karakter.');
      return;
    }
    if (cleanAddress.length < 5) {
      setFormError('Alamat lengkap minimal 5 karakter.');
      return;
    }
    if (cleanHours.length < 3) {
      setFormError('Jam operasional minimal 3 karakter (contoh: 08:00 - 21:00 WITA).');
      return;
    }
    if (cleanFeaturedMenu.length < 2) {
      setFormError('Menu unggulan minimal 2 karakter.');
      return;
    }
    if (cleanImageUrl) {
      let validUrl = false;
      try {
        const parsedUrl = new URL(cleanImageUrl);
        validUrl = parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
      } catch {
        validUrl = false;
      }
      if (!validUrl) {
        setFormError('URL foto tempat harus berupa tautan http:// atau https:// yang valid.');
        return;
      }
    }

    if (
      !formState.lat.trim() ||
      !formState.lng.trim() ||
      !isValidCoordinate(formState.lat, formState.lng)
    ) {
      setFormError('Format koordinat latitude/longitude tidak valid.');
      return;
    }

    const nonEmptyMenus = formState.menuList.filter(m => m.name.trim().length > 0);
    const resolvedMenuList: MenuItem[] =
      nonEmptyMenus.length > 0
        ? nonEmptyMenus
        : [
            {
              id: 'menu-default-1',
              name: cleanFeaturedMenu,
              price:
                formState.priceRange === 'Mahal'
                  ? 55000
                  : formState.priceRange === 'Sedang'
                  ? 28000
                  : 15000,
              isPopular: true
            }
          ];

    const payload = {
      name: cleanName,
      category: formState.category,
      address: cleanAddress,
      lat: Number(formState.lat),
      lng: Number(formState.lng),
      operatingHours: cleanHours,
      phone: formState.phone.trim(),
      featuredMenu: cleanFeaturedMenu,
      priceRange: formState.priceRange,
      imageUrl: cleanImageUrl,
      isVerified: formState.isVerified,
      menuList: resolvedMenuList
    };

    setIsSubmitting(true);
    try {
      if (editingPlaceId) {
        const res = await apiRequest<{ success: boolean; place?: CulinaryPlace }>(
          `/api/v1/admin/places/${encodeURIComponent(editingPlaceId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload)
          }
        );
        if (!res.ok) {
          setFormError(res.error || 'Gagal memperbarui data kuliner');
          return;
        }
        setIsFormModalOpen(false);
        await refreshData();
        dispatchPlacesSync();
        showToast('Data tempat kuliner berhasil diperbarui!');
      } else {
        const res = await apiRequest<{ success: boolean; place?: CulinaryPlace }>(
          '/api/v1/admin/places',
          {
            method: 'POST',
            body: JSON.stringify(payload)
          }
        );
        if (!res.ok) {
          setFormError(res.error || 'Gagal menambahkan data kuliner');
          return;
        }
        setIsFormModalOpen(false);
        await refreshData();
        dispatchPlacesSync();
        showToast('Tempat kuliner baru berhasil ditambahkan!');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDeletePlace = async () => {
    if (!deleteTarget || isSubmitting) return;
    const targetId = deleteTarget.id;
    setIsSubmitting(true);
    try {
      setDeleteTarget(null);
      const res = await apiRequest<{ success: boolean }>(`/api/v1/admin/places/${encodeURIComponent(targetId)}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        showToast(res.error || 'Data tidak ditemukan');
        return;
      }
      await refreshData();
      dispatchPlacesSync();
      showToast('Data Berhasil Dihapus (Soft Delete)');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRestorePlace = async (place: CulinaryPlace) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ success: boolean }>(
        `/api/v1/admin/places/${encodeURIComponent(place.id)}/restore`,
        { method: 'POST' }
      );
      if (res.ok) {
        await refreshData();
        dispatchPlacesSync();
        showToast(`"${place.name}" berhasil dipulihkan ke peta kuliner!`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenReply = (rep: IssueReport) => {
    setReplyingReportId(rep.id);
    setReplyStatus(rep.status === 'Diproses' ? 'Diproses' : 'Selesai');
    setReplyText(rep.adminReply || '');
  };

  const handleSendReply = async (reportId: string) => {
    if (isSendingReply) return;
    if (replyText.trim().length < 3) {
      showToast('Isi balasan minimal 3 karakter');
      return;
    }
    setIsSendingReply(true);
    try {
      const res = await apiRequest<{
        success: boolean;
        report?: IssueReport;
        emailSent?: boolean;
      }>(`/api/v1/admin/reports/${encodeURIComponent(reportId)}/reply`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: replyStatus,
          adminReply: replyText.trim()
        })
      });
      if (!res.ok) {
        showToast(res.error || 'Gagal mengirim balasan laporan');
        return;
      }
      setReplyingReportId(null);
      setReplyText('');
      await refreshData();
      showToast(
        res.data?.emailSent
          ? 'Balasan laporan berhasil dikirim & notifikasi email terkirim!'
          : 'Balasan laporan berhasil dikirim & status diperbarui!'
      );
    } finally {
      setIsSendingReply(false);
    }
  };

  const handleFetchOsmPlaces = async (
    targetPresetId: OsmPresetId = osmPresetId,
    targetRadius: 1000 | 3000 | 5000 = osmRadius
  ) => {
    const preset = OSM_AREA_PRESETS.find(p => p.id === targetPresetId) ?? OSM_AREA_PRESETS[0];
    setOsmLoading(true);
    setOsmError(null);
    setOsmHasSearched(true);
    try {
      const res = await apiRequest<{
        success: boolean;
        candidates?: OsmCandidatePlace[];
      }>(
        `/api/v1/admin/osm/nearby?lat=${preset.lat}&lng=${preset.lng}&radius=${targetRadius}`
      );
      if (!res.ok || !Array.isArray(res.data?.candidates)) {
        setOsmError(res.error || 'Gagal mengambil data tempat kuliner dari OpenStreetMap.');
        return;
      }
      setOsmCandidates(res.data.candidates);
    } finally {
      setOsmLoading(false);
    }
  };

  const handleOpenOsmModal = () => {
    setIsOsmModalOpen(true);
    if (!osmHasSearched) {
      void handleFetchOsmPlaces(osmPresetId, osmRadius);
    }
  };

  const handlePrefillFromOsm = (candidate: OsmCandidatePlace) => {
    setIsOsmModalOpen(false);
    setEditingPlaceId(null);
    setFormState({
      name: candidate.name,
      category: candidate.category,
      address: candidate.address,
      lat: candidate.lat.toFixed(5),
      lng: candidate.lng.toFixed(5),
      operatingHours: candidate.operatingHours,
      phone: candidate.phone || '',
      featuredMenu: candidate.featuredMenu,
      priceRange: candidate.priceRange,
      imageUrl: candidate.imageUrl,
      isVerified: true,
      menuList:
        Array.isArray(candidate.menuList) && candidate.menuList.length > 0
          ? candidate.menuList.map(item => ({ ...item }))
          : [
              {
                id: `menu-osm-${Date.now()}`,
                name: candidate.featuredMenu,
                price: 18000,
                isPopular: true
              }
            ]
    });
    setFormError(null);
    setIsFormModalOpen(true);
    showToast(`Data "${candidate.name}" siap ditinjau di formulir.`);
  };

  const handleQuickImportOsm = async (candidate: OsmCandidatePlace) => {
    if (importingOsmId || candidate.alreadyExists) return;
    setImportingOsmId(candidate.osmId);
    setOsmError(null);
    try {
      const res = await apiRequest<{ success: boolean; place?: CulinaryPlace }>(
        '/api/v1/admin/places',
        {
          method: 'POST',
          body: JSON.stringify({
            name: candidate.name,
            category: candidate.category,
            address: candidate.address,
            lat: candidate.lat,
            lng: candidate.lng,
            operatingHours: candidate.operatingHours,
            phone: candidate.phone || '',
            featuredMenu: candidate.featuredMenu,
            priceRange: candidate.priceRange,
            imageUrl: candidate.imageUrl,
            isVerified: true,
            menuList: candidate.menuList
          })
        }
      );
      if (!res.ok) {
        setOsmError(res.error || `Gagal mengimpor "${candidate.name}".`);
        return;
      }
      setOsmCandidates(prev =>
        prev.map(item =>
          item.osmId === candidate.osmId ? { ...item, alreadyExists: true } : item
        )
      );
      await refreshData();
      dispatchPlacesSync();
      showToast(`"${candidate.name}" berhasil diimpor ke peta kuliner!`);
    } finally {
      setImportingOsmId(null);
    }
  };

  return (
    <div className="space-y-6 pb-16 max-w-6xl mx-auto animate-bemas-up">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-28 sm:top-20 right-4 sm:right-6 z-[70] max-w-[calc(100vw-2rem)] sm:max-w-md bg-[#1B1411] text-[#FAF6F0] text-xs px-4 py-3 rounded-2xl shadow-xl border border-white/10 flex items-center gap-2.5 animate-bemas-pop"
        >
          <CheckCircle2 className="w-4 h-4 text-[#6EE7B7] shrink-0" />
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}

      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 px-6 sm:px-9 text-xs text-[#63564F] font-medium">
        <button
          type="button"
          onClick={onGoHome}
          className="hover:text-[#D64018] transition-colors cursor-pointer font-medium"
        >
          Beranda
        </button>
        <ChevronRight className="w-3.5 h-3.5 text-[#63564F]/70" />
        <span className="text-[#D64018] font-semibold">Panel Kontrol Admin</span>
      </nav>

      {/* Admin Header Banner */}
      <div className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-9 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] text-xs font-bold w-fit">
            <ShieldCheck className="w-3.5 h-3.5 text-[#D64018]" />
            <span>Panel Admin BEMAS</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight">
            Manajemen Data Kuliner &amp; Pemantauan Sistem
          </h1>
          <p className="text-xs sm:text-sm text-[#63564F] max-w-2xl leading-relaxed">
            Kelola titik kuliner pada peta GIS BEMAS secara langsung dengan validasi koordinat spasial dan penghapusan lunak (Soft Delete).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenApiKeyModal?.()}
            className="px-4 py-2.5 rounded-full bg-white hover:bg-[#FDF0EB] text-[#1B1411] hover:text-[#D64018] border border-[#E8DDD2] hover:border-[#D64018]/40 text-xs font-bold transition inline-flex items-center gap-2 shrink-0 cursor-pointer shadow-2xs"
          >
            <Key className="w-3.5 h-3.5 text-[#D64018]" />
            <span>Atur API Key Gemini</span>
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${
                hasApiKey ? 'bg-[#1B5E43]' : 'bg-[#D9461E]/40'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={onNavigateToMap}
            className="px-5 py-2.5 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-[#FAF6F0] text-xs font-bold transition inline-flex items-center gap-2 shrink-0 cursor-pointer shadow-xs"
          >
            <MapPin className="w-4 h-4 text-[#FDBA74]" />
            <span>Lihat Peta Publik</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bemas-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-[#63564F] text-xs font-semibold">
            <span>Kuliner Aktif</span>
            <Store className="w-4 h-4 text-[#D64018]" />
          </div>
          <div className="font-display text-2xl font-extrabold text-[#1B1411] mt-1.5">
            {activePlaces.length}
          </div>
          <p className="text-[11px] text-[#63564F] mt-0.5">Tampil di peta interaktif</p>
        </div>

        <div className="bemas-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-[#63564F] text-xs font-semibold">
            <span>Arsip Terhapus</span>
            <Archive className="w-4 h-4 text-[#C47D1A]" />
          </div>
          <div className="font-display text-2xl font-extrabold text-[#1B1411] mt-1.5">
            {archivedPlaces.length}
          </div>
          <p className="text-[11px] text-[#63564F] mt-0.5">Dapat dipulihkan kapan saja</p>
        </div>

        <div className="bemas-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-[#63564F] text-xs font-semibold">
            <span>Akun Terdaftar</span>
            <Users className="w-4 h-4 text-[#1B5E43]" />
          </div>
          <div className="font-display text-2xl font-extrabold text-[#1B1411] mt-1.5">
            {usersCount}
          </div>
          <p className="text-[11px] text-[#63564F] mt-0.5">Pengguna &amp; Admin</p>
        </div>

        <div className="bemas-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-[#63564F] text-xs font-semibold">
            <span>Laporan Masuk</span>
            <Inbox className="w-4 h-4 text-[#D64018]" />
          </div>
          <div className="font-display text-2xl font-extrabold text-[#1B1411] mt-1.5">
            {reports.length}
          </div>
          <p className="text-[11px] text-[#D64018] font-semibold mt-0.5">
            {newReportsCount} berstatus Baru
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Menu Admin">
        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'places'}
          onClick={() => setAdminTab('places')}
          className={`px-4 py-2 rounded-full text-xs font-bold transition inline-flex items-center gap-2 cursor-pointer border ${
            adminTab === 'places'
              ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
              : 'bg-white border-[#E8DDD2] text-[#63564F] hover:text-[#1B1411] hover:border-[#1B1411]/40'
          }`}
        >
          <Store className="w-4 h-4" />
          <span>Kelola Data Kuliner</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'reports'}
          onClick={() => setAdminTab('reports')}
          className={`px-4 py-2 rounded-full text-xs font-bold transition inline-flex items-center gap-2 cursor-pointer border ${
            adminTab === 'reports'
              ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
              : 'bg-white border-[#E8DDD2] text-[#63564F] hover:text-[#1B1411] hover:border-[#1B1411]/40'
          }`}
        >
          <Inbox className="w-4 h-4" />
          <span>Laporan Kendala Masuk ({reports.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'pro'}
          onClick={() => setAdminTab('pro')}
          className={`px-4 py-2 rounded-full text-xs font-bold transition inline-flex items-center gap-2 cursor-pointer border ${
            adminTab === 'pro'
              ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
              : 'bg-white border-[#E8DDD2] text-[#63564F] hover:text-[#1B1411] hover:border-[#1B1411]/40'
          }`}
        >
          <Crown className="w-4 h-4" />
          <span>Pelanggan &amp; Transaksi Pro ({proSubscribers.length})</span>
        </button>
      </div>

      {/* TAB 1: KELOLA DATA KULINER (FR-08, FR-09, FR-10) */}
      {adminTab === 'places' && (
        <div className="bemas-card rounded-3xl p-5 sm:p-7 space-y-5">
          {/* Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-[#E8DDD2]">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-[#63564F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Cari data kuliner admin"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Cari nama usaha atau alamat..."
                  className="w-full pl-9 pr-4 py-2 rounded-full border border-[#E8DDD2] bg-[#FAF6F0] text-xs text-[#1B1411] placeholder:text-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white transition-colors"
                />
              </div>

              <select
                aria-label="Filter kategori admin"
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
                className="px-3.5 py-2 rounded-full border border-[#E8DDD2] bg-[#FAF6F0] text-xs font-semibold text-[#1B1411] focus:outline-hidden focus:border-[#D64018]"
              >
                <option value="Semua">Semua Kategori</option>
                {CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#63564F] cursor-pointer px-2 py-1">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={e => setShowArchived(e.target.checked)}
                  className="w-4 h-4 accent-[#D64018] rounded cursor-pointer"
                />
                <span>Tampilkan Arsip Terhapus ({archivedPlaces.length})</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleOpenOsmModal}
                className="px-4 py-2.5 rounded-full bg-[#FDF0EB] hover:bg-[#F2D2C7]/70 border border-[#F2D2C7] text-[#D64018] text-xs font-bold transition inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Globe className="w-4 h-4" />
                <span>Ambil dari OpenStreetMap</span>
              </button>

              <button
                type="button"
                onClick={openCreateModal}
                className="px-4 py-2.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs font-bold shadow-xs transition inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Tempat Kuliner</span>
              </button>
            </div>
          </div>

          {/* List / Table */}
          {visiblePlaces.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#63564F] border border-dashed border-[#E8DDD2] rounded-2xl">
              Tidak ada data kuliner yang sesuai dengan filter saat ini.
            </div>
          ) : (
            <div className="divide-y divide-[#E8DDD2]">
              {visiblePlaces.map(place => {
                const startPrice = getStartingMealPrice(place);
                const isDeleted = Boolean(place.deletedAt);

                return (
                  <div
                    key={place.id}
                    data-testid={`admin-place-row-${place.id}`}
                    className={`py-4 first:pt-1 last:pb-1 transition flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                      isDeleted ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <img
                        src={place.imageUrl}
                        alt={place.name}
                        className="w-16 h-16 rounded-xl object-cover border border-[#E8DDD2] shrink-0 bg-[#FAF6F0]"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-extrabold text-[#1B1411]">{place.name}</h3>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]">
                            {place.category}
                          </span>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411]">
                            {place.priceRange}
                            {startPrice ? ` • Mulai ${formatRupiah(startPrice)}` : ''}
                          </span>
                          {isDeleted ? (
                            <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FDF0EB] text-[#B91C1C] border border-[#F2D2C7]">
                              Arsip Terhapus
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6]">
                              Aktif
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#63564F]">{place.address}</p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#63564F]">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-[#63564F]" />
                            <span>{place.operatingHours}</span>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-[#D64018]" />
                            <span>
                              {Number(place.lat).toFixed(4)}, {Number(place.lng).toFixed(4)}
                            </span>
                          </span>
                          <span className="font-semibold text-[#1B1411]">{place.featuredMenu}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isDeleted ? (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleRestorePlace(place)}
                          className="px-3.5 py-2 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Pulihkan</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(place)}
                            aria-label={`Edit ${place.name}`}
                            className="px-3.5 py-2 rounded-full bg-white hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#D64018] text-[#1B1411] hover:text-[#D64018] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(place)}
                            aria-label={`Hapus ${place.name}`}
                            className="px-3.5 py-2 rounded-full bg-[#FDF0EB] hover:bg-[#F2D2C7]/70 border border-[#F2D2C7] text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: LAPORAN KENDALA MASUK & BALASAN ADMIN (FR-11) */}
      {adminTab === 'reports' && (
        <div className="bemas-card rounded-3xl p-6 sm:p-7 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3.5 border-b border-[#E8DDD2]">
            <div>
              <h2 className="font-display text-xl font-bold text-[#1B1411] tracking-tight">
                Kotak Masuk Laporan Kendala
              </h2>
              <p className="text-xs text-[#63564F] mt-0.5">
                Tinjau laporan dari pengguna, kirim balasan solusi, dan perbarui status tiket.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[11px] font-bold text-[#1B5E43] w-fit">
              Tiket Laporan Aktif
            </span>
          </div>

          {reports.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#63564F]">
              Belum ada laporan kendala masuk
            </div>
          ) : (
            <div className="divide-y divide-[#E8DDD2]">
              {reports.map(rep => (
                <div key={rep.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs sm:text-sm font-bold text-[#1B1411]">
                        {rep.subject}
                      </span>
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F]">
                        {rep.category}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                        rep.status === 'Selesai'
                          ? 'bg-[#EAF4EE] text-[#1B5E43] border-[#CFE3D6]'
                          : rep.status === 'Diproses'
                          ? 'bg-[#FEF7EA] text-[#9A5B13] border-[#E9CFA0]'
                          : 'bg-[#FDF0EB] text-[#D64018] border-[#F2D2C7]'
                      }`}
                    >
                      {rep.status}
                    </span>
                  </div>

                  <p className="text-xs text-[#63564F] leading-relaxed">{rep.description}</p>

                  {rep.adminReply && replyingReportId !== rep.id && (
                    <div className="pl-3 border-l-2 border-[#1B5E43] bg-[#EAF4EE]/60 rounded-r-xl py-2 pr-3 text-xs text-[#1B1411]">
                      <strong className="block text-[10px] uppercase tracking-wide text-[#1B5E43] mb-0.5">
                        Balasan Admin:
                      </strong>
                      {rep.adminReply}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px] text-[#63564F] pt-1 flex-wrap gap-2">
                    <span>
                      Pelapor: <strong className="text-[#1B1411]">{rep.name}</strong> ({rep.email})
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{new Date(rep.createdAt).toLocaleDateString('id-ID')}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          replyingReportId === rep.id ? setReplyingReportId(null) : handleOpenReply(rep)
                        }
                        className="px-3.5 py-1.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        {replyingReportId === rep.id ? 'Tutup' : rep.adminReply ? 'Ubah Balasan' : 'Balas Laporan'}
                      </button>
                    </div>
                  </div>

                  {replyingReportId === rep.id && (
                    <div className="mt-2 p-4 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] space-y-3">
                      <div className="flex items-center gap-3">
                        <label className="text-xs font-bold text-[#1B1411]">Status Tiket:</label>
                        <select
                          value={replyStatus}
                          onChange={e => setReplyStatus(e.target.value as 'Diproses' | 'Selesai')}
                          className="px-3 py-1.5 rounded-xl border border-[#E8DDD2] bg-white text-xs font-semibold text-[#1B1411]"
                        >
                          <option value="Diproses">Diproses</option>
                          <option value="Selesai">Selesai</option>
                        </select>
                      </div>
                      <textarea
                        rows={3}
                        value={replyText}
                        onChange={e => setReplyText(e.target.value)}
                        placeholder="Tulis tanggapan atau solusi untuk pelapor..."
                        className="w-full p-3 rounded-xl border border-[#E8DDD2] bg-white text-xs text-[#1B1411] focus:outline-hidden focus:border-[#D64018]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setReplyingReportId(null)}
                          className="px-4 py-1.5 rounded-full border border-[#E8DDD2] bg-white text-xs font-bold text-[#63564F] hover:text-[#1B1411] cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={isSendingReply}
                          onClick={() => void handleSendReply(rep.id)}
                          className="px-4 py-1.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                        >
                          {isSendingReply ? 'Mengirim...' : 'Kirim Balasan'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PELANGGAN & TRANSAKSI PRO (F14) */}
      {adminTab === 'pro' && (
        <div className="space-y-5">
          <div className="bemas-card rounded-3xl p-6 sm:p-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E8DDD2]">
              <div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1411] tracking-tight">
                  Manajemen Pelanggan &amp; Transaksi Pro
                </h2>
                <p className="text-xs text-[#63564F] mt-0.5">
                  Pantau paket Gratis, Trial 7 Hari, Pro Bulanan/Semester, serta aktifkan atau nonaktifkan langganan secara manual.
                </p>
              </div>
              <div className="rounded-2xl bg-[#EAF4EE] border border-[#CFE3D6] px-4 py-2.5 text-right">
                <p className="text-[11px] font-bold text-[#1B5E43]">Total Pemasukan Langganan</p>
                <p className="font-display text-lg font-extrabold text-[#1B5E43]">
                  Rp {proRevenueIdr.toLocaleString('id-ID')}
                </p>
              </div>
            </div>

            {proSubscribers.length === 0 ? (
              <p className="text-xs text-[#63564F] py-4">Belum ada data pelanggan terdaftar.</p>
            ) : (
              <div className="divide-y divide-[#E8DDD2]">
                {proSubscribers.map(sub => (
                  <div
                    key={sub.userId}
                    className="py-3.5 first:pt-1 last:pb-1 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-extrabold text-[#1B1411]">{sub.name}</span>
                        <span className="text-[11px] text-[#63564F]">{sub.email}</span>
                        <span
                          className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${
                            sub.planTier === 'pro'
                              ? 'bg-[#EAF4EE] text-[#1B5E43] border-[#CFE3D6]'
                              : sub.planTier === 'trial'
                              ? 'bg-[#FEF7EA] text-[#9A5B13] border-[#E9CFA0]'
                              : 'bg-[#FAF6F0] text-[#63564F] border-[#E8DDD2]'
                          }`}
                        >
                          {sub.planTier === 'pro'
                            ? sub.activePackage === 'semester_59k'
                              ? 'Pro Semester'
                              : 'Pro Bulanan'
                            : sub.planTier === 'trial'
                            ? 'Trial 7 Hr'
                            : 'Gratis'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#63564F] mt-0.5">
                        Status: {sub.subscriptionStatus} · Budget Mingguan: Rp {sub.weeklyBudgetIdr.toLocaleString('id-ID')}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={updatingProUserId === sub.userId}
                        onClick={() => void handleAdminProAction(sub.userId, 'activate_monthly')}
                        className="px-3 py-1.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 transition"
                      >
                        Aktifkan 15rb
                      </button>
                      <button
                        type="button"
                        disabled={updatingProUserId === sub.userId}
                        onClick={() => void handleAdminProAction(sub.userId, 'activate_semester')}
                        className="px-3 py-1.5 rounded-full bg-[#1B1411] hover:bg-[#332722] text-[#FAF6F0] text-[11px] font-bold cursor-pointer disabled:opacity-50 transition"
                      >
                        Aktifkan 59rb
                      </button>
                      <button
                        type="button"
                        disabled={updatingProUserId === sub.userId || sub.planTier === 'free'}
                        onClick={() => void handleAdminProAction(sub.userId, 'revoke_free')}
                        className="px-3 py-1.5 rounded-full bg-white hover:bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F] hover:text-[#1B1411] text-[11px] font-bold cursor-pointer disabled:opacity-40 transition"
                      >
                        Set Gratis
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bemas-card rounded-3xl p-6 sm:p-7 space-y-3">
            <h3 className="font-display text-lg font-bold text-[#1B1411] pb-2 border-b border-[#E8DDD2]">
              Riwayat Transaksi QRIS ({proTransactions.length})
            </h3>
            {proTransactions.length === 0 ? (
              <p className="text-xs text-[#63564F]">Belum ada transaksi pembayaran QRIS.</p>
            ) : (
              <div className="divide-y divide-[#E8DDD2]">
                {proTransactions.map(tx => (
                  <div
                    key={tx.id}
                    className="py-3 first:pt-1 last:pb-1 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-[#1B1411]">{tx.userName}</span>{' '}
                      <span className="text-[#63564F]">({tx.userEmail})</span> ·{' '}
                      <span className="text-[#63564F]">
                        {tx.packageId === 'semester_59k' ? 'Semester 59rb' : 'Bulanan 15rb'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-[#1B1411]">
                        Rp {tx.amountIdr.toLocaleString('id-ID')}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                          tx.status === 'paid'
                            ? 'bg-[#EAF4EE] text-[#1B5E43] border-[#CFE3D6]'
                            : tx.status === 'pending'
                            ? 'bg-[#FEF7EA] text-[#9A5B13] border-[#E9CFA0]'
                            : tx.status === 'failed'
                            ? 'bg-[#FDF0EB] text-[#B91C1C] border-[#F2D2C7]'
                            : 'bg-[#FAF6F0] text-[#63564F] border-[#E8DDD2]'
                        }`}
                      >
                        {tx.status === 'paid'
                          ? 'Lunas'
                          : tx.status === 'pending'
                          ? 'Menunggu'
                          : tx.status === 'cancelled'
                          ? 'Dibatalkan'
                          : tx.status === 'expired'
                          ? 'Kedaluwarsa'
                          : 'Gagal'}
                      </span>
                      {tx.status === 'pending' && (
                        <button
                          type="button"
                          disabled={settlingTxId === tx.id}
                          onClick={() => void handleAdminSettleTransaction(tx.id)}
                          className="px-3 py-1 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-[10px] font-bold cursor-pointer disabled:opacity-50 transition"
                        >
                          {settlingTxId === tx.id ? 'Memproses...' : 'Verifikasi Lunas'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL TAMBAH / EDIT TEMPAT KULINER (FR-08 & FR-09) */}
      {isFormModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[#1B1411]/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={editingPlaceId ? 'Edit Data Kuliner' : 'Tambah Tempat Kuliner'}
          onClick={() => setIsFormModalOpen(false)}
        >
          <div
            className="bemas-card rounded-3xl max-w-2xl w-full p-6 sm:p-7 shadow-2xl my-auto max-h-[90vh] overflow-y-auto bemas-scroll"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3.5 border-b border-[#E8DDD2] mb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#1B1411]">
                  {editingPlaceId ? 'Perbarui Data Kuliner' : 'Tambah Tempat Kuliner Baru'}
                </h2>
                <p className="text-[11px] text-[#63564F]">
                  Isi detail usaha atau klik peta pembantu untuk memilih koordinat Latitude/Longitude.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup Form Kuliner"
                onClick={() => setIsFormModalOpen(false)}
                className="p-2 rounded-full text-[#63564F] hover:text-[#1B1411] hover:bg-[#FAF6F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C] text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-[#B91C1C]" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitPlaceForm} noValidate className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="admin-place-name" className="block font-bold text-[#1B1411] mb-1">
                    Nama Usaha / Tempat <span className="text-[#D64018]">*</span>
                  </label>
                  <input
                    id="admin-place-name"
                    type="text"
                    value={formState.name}
                    onChange={e => setFormState(prev => ({ ...prev, name: e.target.value }))}
                    placeholder="Contoh: Warung Nasi Kuning ITK"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="admin-place-category" className="block font-bold text-[#1B1411] mb-1">
                      Kategori
                    </label>
                    <select
                      id="admin-place-category"
                      value={formState.category}
                      onChange={e =>
                        setFormState(prev => ({
                          ...prev,
                          category: e.target.value as CulinaryPlace['category']
                        }))
                      }
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] font-semibold"
                    >
                      {CATEGORIES.map(c => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="admin-place-price-range" className="block font-bold text-[#1B1411] mb-1">
                      Rentang Harga
                    </label>
                    <select
                      id="admin-place-price-range"
                      value={formState.priceRange}
                      onChange={e =>
                        setFormState(prev => ({
                          ...prev,
                          priceRange: e.target.value as CulinaryPlace['priceRange']
                        }))
                      }
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] font-semibold"
                    >
                      {PRICE_RANGES.map(pr => (
                        <option key={pr} value={pr}>
                          {pr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="admin-place-address" className="block font-bold text-[#1B1411]">
                    Alamat Lengkap <span className="text-[#D64018]">*</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleGeocodeSearch()}
                      disabled={isGeocodingSearch || isLocatingGps}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#E8DDD2] hover:border-[#D64018] text-[#1B1411] hover:text-[#D64018] font-bold text-[11px] cursor-pointer disabled:opacity-50 transition"
                    >
                      {isGeocodingSearch ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Search className="w-3 h-3 text-[#D64018]" />
                      )}
                      <span>Cari di Peta</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleUseGpsLocation}
                      disabled={isLocatingGps || isGeocodingSearch}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#E8DDD2] hover:border-[#1B5E43] text-[#1B1411] hover:text-[#1B5E43] font-bold text-[11px] cursor-pointer disabled:opacity-50 transition"
                    >
                      {isLocatingGps ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <MapPin className="w-3 h-3 text-[#1B5E43]" />
                      )}
                      <span>Gunakan GPS</span>
                    </button>
                  </div>
                </div>
                <input
                  id="admin-place-address"
                  type="text"
                  value={formState.address}
                  onChange={e => {
                    setSuggestedMapAddress(null);
                    setFormState(prev => ({ ...prev, address: e.target.value }));
                  }}
                  placeholder="Jl. Soekarno Hatta Km 15, Karang Joang, Balikpapan"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                />

                {suggestedMapAddress && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FDF0EB] border border-[#F2D2C7]">
                    <span className="text-[11px] text-[#574F49] truncate max-w-full sm:max-w-[70%]">
                      Alamat titik peta: <strong className="text-[#1B1411]">{suggestedMapAddress}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setFormState(prev => ({ ...prev, address: suggestedMapAddress }));
                        setSuggestedMapAddress(null);
                      }}
                      className="px-2.5 py-1 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white font-bold text-[11px] cursor-pointer shrink-0 transition"
                    >
                      Isi Alamat dari Titik Peta
                    </button>
                  </div>
                )}

                {geocodeNotice && (
                  <p className="text-[11px] text-[#9A5B13] font-medium">{geocodeNotice}</p>
                )}

                {geocodeCandidates.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {geocodeCandidates.map((cand, idx) => (
                      <button
                        key={`${cand.lat}-${cand.lng}-${idx}`}
                        type="button"
                        onClick={() => handleSelectGeocodeCandidate(cand)}
                        className="px-2.5 py-1 rounded-full bg-[#FAF6F0] hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#D64018] text-[11px] font-medium text-[#1B1411] text-left max-w-full truncate cursor-pointer transition"
                      >
                        📍 {cand.displayName}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="admin-place-hours" className="block font-bold text-[#1B1411] mb-1">
                    Jam Operasional <span className="text-[#D64018]">*</span>
                  </label>
                  <input
                    id="admin-place-hours"
                    type="text"
                    value={formState.operatingHours}
                    onChange={e =>
                      setFormState(prev => ({ ...prev, operatingHours: e.target.value }))
                    }
                    placeholder="08:00 - 21:00 WITA"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                  />
                </div>

                <div>
                  <label htmlFor="admin-place-phone" className="block font-bold text-[#1B1411] mb-1">
                    Kontak / Telepon
                  </label>
                  <input
                    id="admin-place-phone"
                    type="text"
                    value={formState.phone}
                    onChange={e => setFormState(prev => ({ ...prev, phone: e.target.value }))}
                    placeholder="0812-xxxx-xxxx"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="admin-place-featured-menu" className="block font-bold text-[#1B1411] mb-1">
                    Menu Unggulan <span className="text-[#D64018]">*</span>
                  </label>
                  <input
                    id="admin-place-featured-menu"
                    type="text"
                    value={formState.featuredMenu}
                    onChange={e =>
                      setFormState(prev => ({ ...prev, featuredMenu: e.target.value }))
                    }
                    placeholder="Contoh: Nasi Kuning Ikan Haruan"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                  />
                </div>

                <div>
                  <label htmlFor="admin-place-image" className="block font-bold text-[#1B1411] mb-1">
                    URL Foto Tempat
                  </label>
                  <input
                    id="admin-place-image"
                    type="url"
                    value={formState.imageUrl}
                    onChange={e => setFormState(prev => ({ ...prev, imageUrl: e.target.value }))}
                    placeholder="https://images.unsplash.com/..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DDD2] bg-[#FAF6F0] text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                  />
                </div>
              </div>

              {/* Koordinat + Pin Peta Pembantu (SRS UCD-8 Alt 3a) */}
              <div className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#1B1411]">
                    Koordinat Lokasi (Desimal atau Klik/Geser Pin Peta)
                  </span>
                  <span className="text-[10px] text-[#D64018] font-semibold">
                    {isReverseGeocoding
                      ? 'Mengambil alamat titik peta...'
                      : 'Klik peta atau seret pin untuk atur lokasi'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="admin-place-lat" className="block font-semibold text-[#63564F] mb-1">
                      Latitude <span className="text-[#D64018]">*</span>
                    </label>
                    <input
                      id="admin-place-lat"
                      type="text"
                      value={formState.lat}
                      onChange={e => setFormState(prev => ({ ...prev, lat: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8DDD2] bg-white font-mono text-xs text-[#1B1411]"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-place-lng" className="block font-semibold text-[#63564F] mb-1">
                      Longitude <span className="text-[#D64018]">*</span>
                    </label>
                    <input
                      id="admin-place-lng"
                      type="text"
                      value={formState.lng}
                      onChange={e => setFormState(prev => ({ ...prev, lng: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8DDD2] bg-white font-mono text-xs text-[#1B1411]"
                    />
                  </div>
                </div>
                <div
                  ref={pinMapContainerRef}
                  data-testid="admin-pin-picker-map"
                  className="w-full h-56 rounded-xl border border-[#E8DDD2] overflow-hidden bg-white relative z-0"
                />
              </div>

              {/* Editor Daftar Menu */}
              <div className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#1B1411]">Daftar Menu &amp; Harga (Opsional)</span>
                  <button
                    type="button"
                    onClick={handleAddMenuDraftRow}
                    className="px-3 py-1 rounded-full bg-white border border-[#E8DDD2] hover:border-[#D64018] text-[#D64018] font-bold text-[11px] cursor-pointer"
                  >
                    + Tambah Menu
                  </button>
                </div>
                {formState.menuList.map((menu, idx) => (
                  <div key={menu.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      aria-label={`Nama menu ${idx + 1}`}
                      value={menu.name}
                      onChange={e => handleUpdateMenuDraftRow(idx, { name: e.target.value })}
                      placeholder="Nama hidangan..."
                      className="col-span-6 px-2.5 py-1.5 rounded-lg border border-[#E8DDD2] bg-white text-xs text-[#1B1411]"
                    />
                    <input
                      type="number"
                      aria-label={`Harga menu ${idx + 1}`}
                      value={menu.price}
                      onChange={e =>
                        handleUpdateMenuDraftRow(idx, { price: Number(e.target.value) || 0 })
                      }
                      className="col-span-4 px-2.5 py-1.5 rounded-lg border border-[#E8DDD2] bg-white text-xs font-mono text-[#1B1411]"
                    />
                    <button
                      type="button"
                      aria-label={`Hapus menu ${idx + 1}`}
                      onClick={() => handleRemoveMenuDraftRow(idx)}
                      className="col-span-2 py-1.5 rounded-lg bg-white border border-[#E8DDD2] text-[#B91C1C] hover:bg-[#FDF0EB] font-bold text-[11px] cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#E8DDD2]">
                <button
                  type="button"
                  onClick={() => setIsFormModalOpen(false)}
                  className="px-4 py-2.5 rounded-full bg-[#FAF6F0] hover:bg-[#E8DDD2]/60 text-[#1B1411] font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white font-bold shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {editingPlaceId ? 'Perbarui' : 'Simpan Data'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DIALOG KONFIRMASI HAPUS DATA KULINER (FR-10 / SRS UCD-10) */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[60] bg-[#1B1411]/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi Hapus Data Kuliner"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="bemas-card rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C] flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-[#1B1411]">
                  Hapus Data Kuliner
                </h2>
                <p className="text-xs text-[#63564F]">{deleteTarget.name}</p>
              </div>
            </div>

            <p className="text-xs text-[#1B1411] leading-relaxed font-semibold">
              Apakah Anda yakin ingin menghapus data ini?
            </p>
            <p className="text-[11px] text-[#63564F] leading-relaxed">
              Tempat kuliner akan diarsipkan (Soft Delete) sehingga tidak tampil lagi pada peta pengguna, namun tetap dapat dipulihkan dari tab Arsip Admin.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#E8DDD2]">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-full bg-[#FAF6F0] hover:bg-[#E8DDD2]/60 text-xs font-bold text-[#1B1411] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmDeletePlace}
                className="px-4 py-2 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL IMPOR DATA KULINER DARI OPENSTREETMAP */}
      {isOsmModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[#1B1411]/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Impor Data Kuliner dari OpenStreetMap"
          onClick={() => setIsOsmModalOpen(false)}
        >
          <div
            className="bemas-card rounded-3xl max-w-3xl w-full p-6 sm:p-7 shadow-2xl my-auto max-h-[90vh] flex flex-col gap-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-[#E8DDD2]">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] text-[11px] font-bold">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Asisten Pengisian Data Peta</span>
                </div>
                <h2 className="font-display text-lg font-bold text-[#1B1411]">
                  Ambil Kandidat Kuliner dari OpenStreetMap
                </h2>
                <p className="text-xs text-[#63564F]">
                  Cari tempat makan terbuka di Balikpapan, lalu tinjau di formulir atau langsung impor dalam satu klik.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup Modal OpenStreetMap"
                onClick={() => setIsOsmModalOpen(false)}
                className="p-2 rounded-full text-[#63564F] hover:text-[#1B1411] hover:bg-[#FAF6F0] cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Area Preset & Radius Controls */}
            <div className="p-4 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] space-y-3">
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[#1B1411] block">
                  Pilih Wilayah Pencarian
                </span>
                <div className="flex flex-wrap gap-2">
                  {OSM_AREA_PRESETS.map(preset => {
                    const active = osmPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setOsmPresetId(preset.id)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                          active
                            ? 'bg-[#1B1411] text-[#FAF6F0] border-[#1B1411] shadow-xs'
                            : 'bg-white text-[#1B1411] border-[#E8DDD2] hover:border-[#D64018]/60'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-[#63564F]">Radius:</span>
                  {([1000, 3000, 5000] as const).map(radiusVal => (
                    <button
                      key={radiusVal}
                      type="button"
                      onClick={() => setOsmRadius(radiusVal)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                        osmRadius === radiusVal
                          ? 'bg-[#FDF0EB] text-[#D64018] border-[#F2D2C7]'
                          : 'bg-white text-[#63564F] border-[#E8DDD2] hover:text-[#1B1411]'
                      }`}
                    >
                      {radiusVal / 1000} km
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={osmLoading}
                  onClick={() => void handleFetchOsmPlaces(osmPresetId, osmRadius)}
                  className="px-4 py-2 rounded-full bg-[#D64018] hover:bg-[#B83210] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  {osmLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Mengambil Data...</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-3.5 h-3.5" />
                      <span>Cari Data Peta</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {osmError && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C] text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-[#B91C1C]" />
                <span>{osmError}</span>
              </div>
            )}

            {/* Candidate Results */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#E8DDD2] pr-1 bemas-scroll min-h-[200px]">
              {osmLoading ? (
                <div className="py-12 text-center space-y-2 text-xs text-[#63564F]">
                  <Loader2 className="w-7 h-7 animate-spin text-[#D64018] mx-auto" />
                  <p className="font-semibold text-[#1B1411]">
                    Mengambil titik kuliner dari OpenStreetMap...
                  </p>
                  <p className="text-[11px]">Mohon tunggu sebentar.</p>
                </div>
              ) : osmCandidates.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#63564F] border border-dashed border-[#E8DDD2] rounded-2xl">
                  {osmHasSearched
                    ? 'Belum ditemukan tempat kuliner di radius ini. Coba perbesar radius ke 5 km atau pilih wilayah lain.'
                    : 'Pilih wilayah dan klik "Cari Data Peta" untuk melihat daftar tempat kuliner.'}
                </div>
              ) : (
                osmCandidates.map(candidate => {
                  const isImporting = importingOsmId === candidate.osmId;
                  return (
                    <div
                      key={candidate.osmId}
                      className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-extrabold text-[#1B1411]">{candidate.name}</h3>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FDF0EB] text-[#D64018] border border-[#F2D2C7]">
                            {candidate.category}
                          </span>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F]">
                            {candidate.distanceKm} km
                          </span>
                          {candidate.alreadyExists && (
                            <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6]">
                              Sudah di Peta
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#63564F] line-clamp-1">{candidate.address}</p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#63564F]">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>{candidate.operatingHours}</span>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-[#D64018]" />
                            <span>
                              {candidate.lat.toFixed(4)}, {candidate.lng.toFixed(4)}
                            </span>
                          </span>
                          <span className="text-[#1B1411] font-medium">{candidate.featuredMenu}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handlePrefillFromOsm(candidate)}
                          className="px-3.5 py-2 rounded-full bg-white hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#F2D2C7] text-[#1B1411] hover:text-[#D64018] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Isi Form</span>
                        </button>

                        <button
                          type="button"
                          disabled={candidate.alreadyExists || Boolean(importingOsmId)}
                          onClick={() => void handleQuickImportOsm(candidate)}
                          className={`px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition ${
                            candidate.alreadyExists
                              ? 'bg-[#EAF4EE] text-[#1B5E43] border border-[#CFE3D6] cursor-default'
                              : 'bg-[#D64018] hover:bg-[#B83210] disabled:opacity-60 text-white cursor-pointer shadow-xs'
                          }`}
                        >
                          {isImporting ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Mengimpor...</span>
                            </>
                          ) : candidate.alreadyExists ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Terdaftar</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" />
                              <span>Impor 1-Klik</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E8DDD2] text-[11px] text-[#63564F]">
              <span>Data peta &copy; Kontributor OpenStreetMap (Overpass API)</span>
              <button
                type="button"
                onClick={() => setIsOsmModalOpen(false)}
                className="px-4 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#E8DDD2]/60 text-[#1B1411] font-bold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboardPage;
