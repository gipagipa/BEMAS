import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Package,
  QrCode,
  Receipt,
  ShieldCheck,
  Sparkles,
  Zap
} from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { STORAGE_KEYS, STORAGE_SYNC_EVENT } from '../services/storage';
import {
  PaymentTransaction,
  ProOverviewResponse,
  SubscriptionPackageId,
  User
} from '../types';

interface SubscriptionSectionProps {
  currentUser: User | null;
  onNavigateToPro?: () => void;
  onOpenAuthModal?: () => void;
}

const formatIdr = (amount: number): string =>
  `Rp ${Math.max(0, Math.round(amount || 0)).toLocaleString('id-ID')}`;

const COMPARISON_ROWS: Array<{ feature: string; free: string; pro: string }> = [
  { feature: 'Masak vs Beli + Peta Warung & Lapor Harga', free: 'Termasuk', pro: 'Termasuk' },
  { feature: 'Resep AI + Chef AI', free: '5 resep/hari', pro: '20 resep/hari' },
  { feature: 'Rencana Makan Malam Sesuai Budget', free: 'Pratinjau 1 hari', pro: '7 hari penuh' },
  { feature: 'Stok Kulkas Otomatis & Hitung Kedaluwarsa', free: 'Terkunci', pro: 'Termasuk' },
  { feature: 'Daftar Belanja Otomatis & Replan Jadwal', free: 'Terkunci', pro: 'Termasuk' },
  { feature: 'Mode "Hari Capek" (≤10 mnt / warung hemat)', free: 'Terkunci', pro: 'Termasuk' },
  { feature: 'Foto Struk / Belanjaan Pasar + Konfirmasi AI', free: 'Terkunci', pro: '30 foto/bulan' },
  { feature: 'Laporan Hemat Mingguan & Pengingat Harian', free: 'Terkunci', pro: 'Maks. 2×/hari' }
];

const SegmentProgressBar: React.FC<{ filled: number; accent: 'green' | 'orange' }> = ({
  filled,
  accent
}) => {
  const activeColor = accent === 'orange' ? 'bg-[#D64018]' : 'bg-[#1B5E43]';
  const inactiveColor = accent === 'orange' ? 'bg-[#F2D2C7]/70' : 'bg-[#CFE3D6]';

  return (
    <div className="flex items-center gap-1" aria-hidden="true">
      {Array.from({ length: 8 }).map((_, idx) => (
        <span
          key={idx}
          className={`h-1.5 flex-1 rounded-full transition-colors ${
            idx < filled ? activeColor : inactiveColor
          }`}
        />
      ))}
    </div>
  );
};

const QR_MATRIX_SIZE = 25;
const QR_QUIET_ZONE = 2;

function isFinderCell(row: number, col: number): { inZone: boolean; dark: boolean } {
  const corners: Array<[number, number]> = [
    [0, 0],
    [0, QR_MATRIX_SIZE - 7],
    [QR_MATRIX_SIZE - 7, 0]
  ];
  for (const [r0, c0] of corners) {
    const dr = row - r0;
    const dc = col - c0;
    if (dr >= -1 && dr <= 7 && dc >= -1 && dc <= 7) {
      if (dr < 0 || dr > 6 || dc < 0 || dc > 6) {
        return { inZone: true, dark: false };
      }
      const isOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const isInnerCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      return { inZone: true, dark: isOuter || isInnerCenter };
    }
  }
  return { inZone: false, dark: false };
}

function buildQrisMatrix(code: string): boolean[][] {
  let seed = 2166136261;
  const input = code || 'BEMAS-QRIS-DEFAULT';
  for (let i = 0; i < input.length; i++) {
    seed ^= input.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const nextBit = (r: number, c: number): boolean => {
    seed ^= (r * 31 + c * 17 + 0x9e3779b9) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519);
    seed = Math.imul(seed ^ (seed >>> 13), 3266489917);
    return ((seed >>> 24) & 1) === 1;
  };

  const matrix: boolean[][] = [];
  for (let r = 0; r < QR_MATRIX_SIZE; r++) {
    const rowArr: boolean[] = [];
    for (let c = 0; c < QR_MATRIX_SIZE; c++) {
      const finder = isFinderCell(r, c);
      if (finder.inZone) {
        rowArr.push(finder.dark);
        continue;
      }
      // Clear center area for QRIS badge
      if (r >= 10 && r <= 14 && c >= 8 && c <= 16) {
        rowArr.push(false);
        continue;
      }
      // Timing patterns
      if (r === 6 || c === 6) {
        rowArr.push((r + c) % 2 === 0);
        continue;
      }
      rowArr.push(nextBit(r, c));
    }
    matrix.push(rowArr);
  }
  return matrix;
}

const QrisMatrixSvg: React.FC<{ qrisCode: string }> = ({ qrisCode }) => {
  const matrix = React.useMemo(() => buildQrisMatrix(qrisCode), [qrisCode]);
  const totalDim = QR_MATRIX_SIZE + QR_QUIET_ZONE * 2;

  return (
    <svg
      viewBox={`0 0 ${totalDim} ${totalDim}`}
      role="img"
      aria-label={`Kode QR Pembayaran QRIS (${qrisCode})`}
      className="w-44 h-44 rounded-xl border border-[#E8DDD2] bg-white p-1.5 shadow-2xs"
    >
      <rect x={0} y={0} width={totalDim} height={totalDim} fill="#FFFFFF" />
      {matrix.map((row, r) =>
        row.map((isDark, c) =>
          isDark ? (
            <rect
              key={`${r}-${c}`}
              x={c + QR_QUIET_ZONE}
              y={r + QR_QUIET_ZONE}
              width={1}
              height={1}
              fill="#1B1411"
            />
          ) : null
        )
      )}
      <rect
        x={QR_QUIET_ZONE + 8.2}
        y={QR_QUIET_ZONE + 10.2}
        width={8.6}
        height={4.6}
        rx={0.9}
        fill="#FFFFFF"
        stroke="#E8DDD2"
        strokeWidth={0.25}
      />
      <text
        x={totalDim / 2}
        y={QR_QUIET_ZONE + 13.15}
        textAnchor="middle"
        fontSize="2.2"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        fill="#D64018"
        letterSpacing="0.18"
      >
        QRIS
      </text>
    </svg>
  );
};

export const SubscriptionSection: React.FC<SubscriptionSectionProps> = ({
  currentUser,
  onNavigateToPro,
  onOpenAuthModal
}) => {
  const [overview, setOverview] = useState<ProOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingTx, setPendingTx] = useState<PaymentTransaction | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(900);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [proActivatedBanner, setProActivatedBanner] = useState<{ packageLabel: string } | null>(
    null
  );
  const [isComparisonOpen, setIsComparisonOpen] = useState(true);
  const isDispatchingSyncRef = useRef(false);
  const isMountedRef = useRef(true);
  const subReqIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      subReqIdRef.current += 1;
    };
  }, []);

  const dispatchProActivated = useCallback((planTier: string, packageLabel: string) => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
    if (typeof CustomEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('bemas-pro-activated', {
          detail: { planTier, packageLabel }
        })
      );
    } else {
      window.dispatchEvent(new Event('bemas-pro-activated'));
    }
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

  const loadProState = useCallback(async () => {
    const reqId = ++subReqIdRef.current;
    if (!currentUser) {
      setIsLoading(false);
      setOverview(null);
      setPendingTx(null);
      return;
    }
    setIsLoading(true);
    const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/state');
    if (!isMountedRef.current || reqId !== subReqIdRef.current) return;
    setIsLoading(false);
    if (res.ok && res.data?.success) {
      setOverview(res.data);
      const activePending = res.data.transactions.find(t => t.status === 'pending') || null;
      setPendingTx(activePending);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadProState();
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

  const handleStartTrial = async () => {
    if (!currentUser) {
      onOpenAuthModal?.();
      return;
    }
    if (isSubmitting) return;
    subReqIdRef.current += 1;
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/trial/start', {
        method: 'POST'
      });
      if (res.ok && res.data?.success) {
        subReqIdRef.current += 1;
        setOverview(res.data);
        setPendingTx(null);
        setProActivatedBanner({ packageLabel: 'Trial 7 Hari Gratis' });
        setFeedback({
          tone: 'ok',
          text: 'Trial 7 Hari BEMAS Pro aktif! Semua fitur Rencana Makan sekarang terbuka.'
        });
        dispatchProSync();
        dispatchProActivated(res.data.state.planTier, 'Trial 7 Hari Gratis');
      } else {
        setFeedback({
          tone: 'err',
          text: res.error || 'Gagal mengaktifkan Trial 7 Hari Gratis.'
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartCheckout = async (packageId: Exclude<SubscriptionPackageId, 'trial_7d'>) => {
    if (!currentUser) {
      onOpenAuthModal?.();
      return;
    }
    if (isSubmitting) return;
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ success: boolean; transaction: PaymentTransaction }>(
        '/api/v1/pro/subscriptions/checkout',
        {
          method: 'POST',
          body: JSON.stringify({ packageId })
        }
      );
      if (res.ok && res.data?.success) {
        setPendingTx(res.data.transaction);
      } else {
        setFeedback({
          tone: 'err',
          text: res.error || 'Gagal membuat tagihan QRIS.'
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const activateProFromPaidTx = useCallback(
    (paidTx: PaymentTransaction, nextOverview?: ProOverviewResponse | null) => {
      const paidPackageLabel =
        paidTx.packageId === 'semester_59k'
          ? 'BEMAS Pro Semester (6 Bulan)'
          : 'BEMAS Pro Bulanan (30 Hari)';
      subReqIdRef.current += 1;
      if (nextOverview) {
        setOverview(nextOverview);
      } else {
        void loadProState();
      }
      setPendingTx(null);
      setProActivatedBanner({ packageLabel: paidPackageLabel });
      setFeedback({
        tone: 'ok',
        text: 'Pembayaran QRIS diterima! BEMAS Pro Anda langsung aktif.'
      });
      dispatchProSync();
      dispatchProActivated(nextOverview?.state.planTier || 'pro', paidPackageLabel);
    },
    [dispatchProActivated, dispatchProSync, loadProState]
  );

  // Hitung mundur & polling otomatis status pembayaran QRIS tanpa tombol konfirmasi manual
  useEffect(() => {
    if (!pendingTx || pendingTx.status !== 'pending' || !currentUser) return;

    const createdMs = Date.parse(pendingTx.createdAt);
    const expiresMs = (Number.isFinite(createdMs) ? createdMs : Date.now()) + 15 * 60 * 1000;
    let cancelled = false;
    let expiryHandled = false;

    const pollStatus = async (): Promise<PaymentTransaction['status'] | null> => {
      const res = await apiRequest<{
        success?: boolean;
        transaction?: PaymentTransaction;
        overview?: ProOverviewResponse;
      }>(`/api/v1/pro/subscriptions/transactions/${encodeURIComponent(pendingTx.id)}`);
      if (cancelled || !isMountedRef.current || !res.ok || !res.data?.transaction) return null;

      const latestTx = res.data.transaction;
      if (latestTx.status === 'paid') {
        activateProFromPaidTx(latestTx, res.data.overview ?? null);
      } else if (
        latestTx.status === 'failed' ||
        latestTx.status === 'cancelled' ||
        latestTx.status === 'expired'
      ) {
        setPendingTx(null);
        setFeedback({
          tone: 'err',
          text:
            latestTx.status === 'cancelled'
              ? 'Tagihan pembayaran QRIS telah dibatalkan.'
              : latestTx.status === 'expired'
              ? 'Tagihan QRIS telah kedaluwarsa (batas 15 menit). Silakan buat tagihan baru.'
              : 'Pembayaran QRIS gagal diproses. Silakan buat tagihan baru.'
        });
        void loadProState();
      }
      return latestTx.status;
    };

    const syncRemaining = () => {
      const rem = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      setRemainingSeconds(rem);
      if (rem <= 0 && !expiryHandled) {
        expiryHandled = true;
        window.clearInterval(countdownTimer);
        window.clearInterval(pollTimer);
        void pollStatus().then(latestStatus => {
          if (cancelled || !isMountedRef.current) return;
          if (!latestStatus || latestStatus === 'pending') {
            setPendingTx(null);
            setFeedback({
              tone: 'err',
              text: 'Tagihan QRIS telah kedaluwarsa (batas 15 menit). Silakan buat tagihan baru.'
            });
            void loadProState();
          }
        });
      }
    };

    const countdownTimer = window.setInterval(syncRemaining, 1000);
    const pollTimer = window.setInterval(() => {
      void pollStatus();
    }, 2500);
    syncRemaining();

    return () => {
      cancelled = true;
      window.clearInterval(countdownTimer);
      window.clearInterval(pollTimer);
    };
  }, [activateProFromPaidTx, currentUser, loadProState, pendingTx]);

  const handleCancelPendingTx = async () => {
    if (!pendingTx || isSubmitting) return;
    const txId = pendingTx.id;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ success?: boolean; transaction?: PaymentTransaction }>(
        `/api/v1/pro/subscriptions/transactions/${encodeURIComponent(txId)}/cancel`,
        { method: 'POST' }
      );
      if (res.ok) {
        setPendingTx(null);
        await loadProState();
        setFeedback({
          tone: 'ok',
          text: 'Tagihan QRIS dibatalkan. Anda dapat memilih paket lain kapan saja.'
        });
        return;
      }

      if (res.status === 409) {
        const latestRes = await apiRequest<{
          success?: boolean;
          transaction?: PaymentTransaction;
          overview?: ProOverviewResponse;
        }>(`/api/v1/pro/subscriptions/transactions/${encodeURIComponent(txId)}`);
        if (latestRes.ok && latestRes.data?.transaction?.status === 'paid') {
          activateProFromPaidTx(latestRes.data.transaction, latestRes.data.overview ?? null);
          return;
        }
        setPendingTx(null);
        await loadProState();
        setFeedback({
          tone: 'err',
          text: res.error || 'Tagihan sudah diproses sebelumnya.'
        });
        return;
      }

      setFeedback({
        tone: 'err',
        text: res.error || 'Gagal membatalkan tagihan QRIS. Silakan coba lagi.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelSubscription = async () => {
    if (!currentUser || isSubmitting) return;
    subReqIdRef.current += 1;
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/subscriptions/cancel', {
        method: 'POST'
      });
      if (res.ok && res.data?.success) {
        subReqIdRef.current += 1;
        setOverview(res.data);
        setPendingTx(null);
        setProActivatedBanner(null);
        setFeedback({
          tone: 'ok',
          text: 'Langganan dihentikan dalam 1 klik tanpa penalti atau biaya tersembunyi.'
        });
        dispatchProSync();
      } else {
        setFeedback({
          tone: 'err',
          text: res.error || 'Gagal menghentikan langganan.'
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const state = overview?.state;
  const isProOrTrial = Boolean(state && state.planTier !== 'free');
  const remainingTrialDays = state?.trialEndsAt
    ? Math.max(0, Math.ceil((state.trialEndsAt - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;

  return (
    <section
      aria-labelledby="subscription-section-heading"
      className="bemas-card rounded-[2rem] p-5 sm:p-7 space-y-6"
    >
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#E8DDD2]">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                state?.planTier === 'pro'
                  ? 'bg-[#1B5E43] text-white'
                  : state?.planTier === 'trial'
                  ? 'bg-[#1B1411] text-[#FAF6F0]'
                  : 'bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F]'
              }`}
            >
              {state?.planTier === 'pro' ? (
                <>
                  <Crown className="w-3.5 h-3.5" />
                  <span>BEMAS Pro Aktif</span>
                </>
              ) : state?.planTier === 'trial' ? (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{`Trial Pro (${remainingTrialDays} hari tersisa)`}</span>
                </>
              ) : (
                <span>Gratis</span>
              )}
            </span>

            {isLoading && (
              <span className="text-[11px] font-medium text-[#63564F]">Memuat status...</span>
            )}
          </div>

          <h2
            id="subscription-section-heading"
            className="font-display text-xl sm:text-2xl font-extrabold text-[#1B1411] tracking-tight"
          >
            Paket Langganan BEMAS Pro
          </h2>
          <p className="text-xs sm:text-sm text-[#63564F] max-w-2xl leading-relaxed">
            Setara satu porsi makan hemat per bulan. Aktifkan rencana makan 7 hari, stok kulkas
            anti food-waste, dan scan struk AI — bisa berhenti kapan saja dalam 1 klik.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isProOrTrial && onNavigateToPro && (
            <button
              type="button"
              onClick={onNavigateToPro}
              className="px-4 py-2 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer transition-colors shadow-xs"
            >
              Buka Rencana Makan →
            </button>
          )}
          {isProOrTrial && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleCancelSubscription}
              className="px-4 py-2 rounded-full border border-[#F2D2C7] bg-[#FDF0EB] hover:bg-[#FADFD4] text-[#D64018] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
            >
              Berhenti Pro
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.tone === 'err' ? 'alert' : 'status'}
          className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5 ${
            feedback.tone === 'ok'
              ? 'bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43]'
              : 'bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C]'
          }`}
        >
          {feedback.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Post-Subscription Pro Welcome Banner */}
      {proActivatedBanner && isProOrTrial && (
        <div
          role="status"
          className="rounded-3xl border-2 border-[#1B5E43] bg-gradient-to-r from-[#EAF4EE] via-[#F4FAF6] to-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-[#1B5E43] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Crown className="w-5 h-5" />
            </span>
            <div className="space-y-1 min-w-0">
              <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-[#1B5E43] bg-white border border-[#CFE3D6] px-2.5 py-0.5 rounded-full">
                {proActivatedBanner.packageLabel}
              </span>
              <h3 className="font-display text-base sm:text-lg font-extrabold text-[#1B1411]">
                Selamat! Akun BEMAS Pro Anda Sudah Aktif
              </h3>
              <p className="text-xs text-[#4A3F3A] leading-relaxed">
                Semua fitur Meal Plan 7 Hari, Stok Kulkas, &amp; Scan Struk AI sekarang siap digunakan.
              </p>
            </div>
          </div>
          {onNavigateToPro && (
            <button
              type="button"
              onClick={onNavigateToPro}
              className="px-5 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer transition-colors shadow-xs shrink-0"
            >
              Mulai Gunakan Fitur Pro →
            </button>
          )}
        </div>
      )}

      {/* 3 Responsive Tier Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
        {/* Card 1: Trial 7 Hari Gratis */}
        <article className="rounded-3xl border border-[#CFE3D6] bg-[#EAF4EE]/60 p-5 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#1B5E43]">
                  Trial 7 Hari
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#CFE3D6] text-[#1B5E43] text-[10px] font-bold">
                  Cocok untuk coba
                </span>
              </div>
              <h3 className="font-display text-lg font-extrabold text-[#1B1411]">
                Trial 7 Hari Gratis
              </h3>
              <SegmentProgressBar filled={2} accent="green" />
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#63564F]">Cocok untuk coba:</p>
              <div className="flex flex-wrap gap-1.5">
                {['Meal Plan 7 Hari', 'Stok Kulkas', 'Anti Food-Waste'].map(tag => (
                  <span
                    key={tag}
                    className="px-2.5 py-0.5 rounded-full bg-white border border-[#CFE3D6] text-[10px] font-bold text-[#1B5E43]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <ul className="space-y-2 text-xs text-[#1B1411]">
              <li className="flex items-start gap-2">
                <CalendarCheck className="w-4 h-4 text-[#1B5E43] shrink-0 mt-0.5" />
                <span>Rencana masak malam 7 hari penuh sesuai budget</span>
              </li>
              <li className="flex items-start gap-2">
                <Package className="w-4 h-4 text-[#1B5E43] shrink-0 mt-0.5" />
                <span>Stok kulkas otomatis &amp; hitung mundur kedaluwarsa</span>
              </li>
              <li className="flex items-start gap-2">
                <Zap className="w-4 h-4 text-[#1B5E43] shrink-0 mt-0.5" />
                <span>Akses Mode Hari Capek selama 7 hari penuh</span>
              </li>
            </ul>
          </div>

          <div className="pt-4 border-t border-[#CFE3D6] space-y-3">
            <div>
              <p className="text-xs text-[#63564F] line-through">Rp 15.000/minggu</p>
              <p className="font-display text-2xl font-extrabold text-[#1B1411]">
                Rp 0 <span className="text-xs font-semibold text-[#63564F]">/ 7 hari</span>
              </p>
              <p className="text-[11px] font-semibold text-[#1B5E43]">
                Gratis penuh tanpa biaya otomatis
              </p>
            </div>
            <button
              type="button"
              disabled={
                isSubmitting ||
                Boolean(currentUser && state && (state.trialUsed || state.planTier !== 'free'))
              }
              onClick={handleStartTrial}
              className="w-full py-2.5 px-4 rounded-full bg-white hover:bg-[#FAF6F0] border border-[#1B5E43] text-[#1B5E43] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {!currentUser
                ? 'Masuk untuk Coba Gratis 7 Hari'
                : state?.trialUsed
                ? 'Trial Sudah Digunakan'
                : state && state.planTier !== 'free'
                ? 'Sudah Pro/Trial'
                : 'Coba Gratis 7 Hari'}
            </button>
          </div>
        </article>

        {/* Card 2: Pro Bulanan · 30 Hari */}
        <article className="rounded-3xl border-2 border-[#1B5E43] bg-[#EAF4EE] p-5 flex flex-col justify-between gap-5 shadow-sm">
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#1B5E43]">
                  Fleksibel
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#1B5E43] text-white text-[10px] font-bold">
                  Paling Populer
                </span>
              </div>
              <h3 className="font-display text-lg font-extrabold text-[#1B1411]">
                Pro Bulanan · 30 Hari
              </h3>
              <SegmentProgressBar filled={5} accent="green" />
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#63564F]">Ideal untuk kamu:</p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Meal Plan 7 Hari',
                  '30× Scan Struk AI',
                  'Mode Hari Capek',
                  'Pengingat Pagi-Sore'
                ].map(tag => (
                  <span
                    key={tag}
                    className="px-2.5 py-0.5 rounded-full bg-white border border-[#CFE3D6] text-[10px] font-bold text-[#1B5E43]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <ul className="space-y-2 text-xs text-[#1B1411]">
              <li className="flex items-start gap-2">
                <CalendarCheck className="w-4 h-4 text-[#1B5E43] shrink-0 mt-0.5" />
                <span>Rencana makan 7 hari otomatis</span>
              </li>
              <li className="flex items-start gap-2">
                <Receipt className="w-4 h-4 text-[#1B5E43] shrink-0 mt-0.5" />
                <span>30× foto struk &amp; konfirmasi AI</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1B5E43] shrink-0 mt-0.5" />
                <span>Berhenti 1 klik kapan saja</span>
              </li>
            </ul>
          </div>

          <div className="pt-4 border-t border-[#CFE3D6] space-y-3">
            <div>
              <p className="text-xs text-[#63564F] line-through">Mulai dari Rp 25.000/bln</p>
              <p className="font-display text-2xl font-extrabold text-[#1B1411]">
                Rp 15.000<span className="text-xs font-semibold text-[#63564F]">/bulan</span>
              </p>
              <p className="text-[11px] font-semibold text-[#1B5E43]">Setara Rp 500/hari</p>
            </div>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => handleStartCheckout('monthly_15k')}
              className="w-full py-2.5 px-4 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer transition-colors shadow-xs disabled:opacity-60"
            >
              {!currentUser ? 'Masuk untuk Langganan via QRIS' : 'Langganan via QRIS · Rp 15.000'}
            </button>
          </div>
        </article>

        {/* Card 3: Pro Semester · 6 Bulan */}
        <article className="rounded-3xl border border-[#F2D2C7] bg-[#FDF0EB] p-5 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#D64018]">
                  Paket Mahasiswa
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#D64018] text-white text-[10px] font-bold">
                  Hemat 35%
                </span>
              </div>
              <h3 className="font-display text-lg font-extrabold text-[#1B1411]">
                Pro Semester · 6 Bulan
              </h3>
              <SegmentProgressBar filled={8} accent="orange" />
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#63564F]">Ideal untuk kamu:</p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Semua Fitur Pro',
                  '6 Bulan Tanpa Repot',
                  'Prioritas Stok Kulkas',
                  'Hemat Jangka Panjang'
                ].map(tag => (
                  <span
                    key={tag}
                    className="px-2.5 py-0.5 rounded-full bg-white border border-[#F2D2C7] text-[10px] font-bold text-[#D64018]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <ul className="space-y-2 text-xs text-[#1B1411]">
              <li className="flex items-start gap-2">
                <Crown className="w-4 h-4 text-[#D64018] shrink-0 mt-0.5" />
                <span>Semua fitur Pro aktif penuh selama 180 hari</span>
              </li>
              <li className="flex items-start gap-2">
                <Sparkles className="w-4 h-4 text-[#D64018] shrink-0 mt-0.5" />
                <span>20 resep AI/hari &amp; 30× scan struk AI tiap bulan</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D64018] shrink-0 mt-0.5" />
                <span>Lebih hemat untuk 1 semester kuliah penuh</span>
              </li>
            </ul>
          </div>

          <div className="pt-4 border-t border-[#F2D2C7] space-y-3">
            <div>
              <p className="text-xs text-[#63564F] line-through">Rp 90.000/6 bln</p>
              <p className="font-display text-2xl font-extrabold text-[#1B1411]">
                Rp 59.000<span className="text-xs font-semibold text-[#63564F]">/6 bulan</span>
              </p>
              <p className="text-[11px] font-semibold text-[#D64018]">Setara ~Rp 9.800/bulan</p>
            </div>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => handleStartCheckout('semester_59k')}
              className="w-full py-2.5 px-4 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs font-bold cursor-pointer transition-colors shadow-xs disabled:opacity-60"
            >
              {!currentUser ? 'Masuk untuk Langganan via QRIS' : 'Langganan via QRIS · Rp 59.000'}
            </button>
          </div>
        </article>
      </div>

      {/* Tagihan Pembayaran QRIS Card */}
      {pendingTx && (
        <div className="rounded-3xl border-2 border-[#1B1411] bg-white overflow-hidden shadow-md">
          {/* Top Merchant Strip */}
          <div className="bg-[#1B1411] text-[#FAF6F0] px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-white text-[#1B1411] flex items-center justify-center shrink-0">
                <QrCode className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#FAF6F0]/75">
                  QRIS · Standar Pembayaran Nasional
                </p>
                <p className="text-xs sm:text-sm font-extrabold tracking-tight truncate">
                  BEMAS KULINER DIGITAL · <span className="font-mono font-semibold text-[#FAF6F0]/85">NMID: ID1026000881294</span>
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-[#D64018] text-white text-[10px] font-extrabold uppercase tracking-wider shrink-0">
              Tagihan Pembayaran QRIS
            </span>
          </div>

          {/* Card Body */}
          <div className="p-5 sm:p-6 bg-[#FAF6F0]/55 flex flex-col md:flex-row items-center md:items-stretch gap-6">
            {/* Crisp SVG QR Matrix or Midtrans QR Image */}
            <div className="flex flex-col items-center justify-center gap-2 bg-white border border-[#E8DDD2] rounded-2xl p-4 shrink-0">
              {/^https:\/\//i.test(pendingTx.qrisCode) ? (
                <img
                  src={pendingTx.qrisCode}
                  alt={`Kode QR Pembayaran QRIS (${pendingTx.id})`}
                  className="w-44 h-44 rounded-xl border border-[#E8DDD2] bg-white p-1.5 object-contain shadow-2xs"
                />
              ) : (
                <QrisMatrixSvg qrisCode={pendingTx.qrisCode} />
              )}
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#63564F]">
                Scan via m-Banking / e-Wallet
              </span>
            </div>

            {/* Payment Details & Actions */}
            <div className="flex-1 min-w-0 flex flex-col justify-between gap-4 w-full text-center md:text-left">
              <div className="space-y-2.5">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#1B5E43]">
                    {pendingTx.packageId === 'semester_59k'
                      ? 'BEMAS Pro Semester (6 Bulan)'
                      : 'BEMAS Pro Bulanan (30 Hari)'}
                  </span>
                  <h3 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] mt-0.5">
                    {formatIdr(pendingTx.amountIdr)}
                  </h3>
                </div>

                <div className="rounded-xl bg-white border border-[#E8DDD2] px-3.5 py-2.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[#63564F] font-medium">Kode Referensi</span>
                    <span className="font-mono font-bold text-[#1B1411]">{pendingTx.id}</span>
                  </div>
                  <p className="font-mono text-[10px] text-[#63564F] break-all text-left">
                    {pendingTx.qrisCode}
                  </p>
                </div>

                <p className="text-xs text-[#63564F] leading-relaxed">
                  Pindai kode QR menggunakan aplikasi m-Banking atau e-Wallet pilihan Anda. Status
                  BEMAS Pro Anda akan aktif secara otomatis begitu pembayaran diterima sistem.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E8DDD2]">
                <div
                  role="status"
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] text-xs font-bold"
                >
                  <span className="w-2 h-2 rounded-full bg-[#1B5E43] animate-pulse" aria-hidden="true" />
                  <span>
                    Menunggu Pembayaran ·{' '}
                    {String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:
                    {String(remainingSeconds % 60).padStart(2, '0')}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleCancelPendingTx}
                  className="px-4 py-2 rounded-full bg-white hover:bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F] hover:text-[#1B1411] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                >
                  Batalkan Tagihan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent Transactions (if any) */}
      {overview && overview.transactions.length > 0 && (
        <div className="pt-2 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#63564F]">
            Riwayat Transaksi Terakhir
          </h3>
          <div className="rounded-2xl border border-[#E8DDD2] divide-y divide-[#E8DDD2] overflow-hidden">
            {overview.transactions.slice(0, 3).map(tx => (
              <div
                key={tx.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-[#FAF6F0]/60 px-4 py-2.5 text-xs"
              >
                <span className="font-bold text-[#1B1411]">
                  {tx.packageId === 'semester_59k'
                    ? 'BEMAS Pro Semester (6 Bln)'
                    : 'BEMAS Pro Bulanan'}{' '}
                  · {formatIdr(tx.amountIdr)}
                </span>
                <span
                  className={`font-bold px-2.5 py-0.5 rounded-full ${
                    tx.status === 'paid'
                      ? 'bg-[#EAF4EE] text-[#1B5E43]'
                      : tx.status === 'pending'
                      ? 'bg-[#FEF7EA] text-[#9A5B13]'
                      : tx.status === 'failed'
                      ? 'bg-[#FDF0EB] text-[#B91C1C]'
                      : 'bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F]'
                  }`}
                >
                  {tx.status === 'paid'
                    ? 'Lunas (QRIS)'
                    : tx.status === 'pending'
                    ? 'Menunggu Pembayaran'
                    : tx.status === 'cancelled'
                    ? 'Dibatalkan'
                    : tx.status === 'expired'
                    ? 'Kedaluwarsa'
                    : 'Gagal'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Perbandingan Gratis vs BEMAS Pro Table */}
      <div className="rounded-2xl border border-[#E8DDD2] bg-[#FAF6F0]/60 overflow-hidden">
        <button
          type="button"
          onClick={() => setIsComparisonOpen(prev => !prev)}
          aria-expanded={isComparisonOpen}
          className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[#FAF6F0] transition-colors"
        >
          <span className="font-display text-sm sm:text-base font-bold text-[#1B1411]">
            Perbandingan Gratis vs BEMAS Pro
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#63564F] shrink-0">
            <span>{isComparisonOpen ? 'Sembunyikan' : 'Lihat Detail'}</span>
            {isComparisonOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>

        {isComparisonOpen && (
          <div className="px-4 sm:px-5 pb-4 overflow-x-auto border-t border-[#E8DDD2] bg-white">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#E8DDD2] text-[11px] uppercase tracking-wider text-[#63564F]">
                  <th className="py-2.5 pr-4">Fitur</th>
                  <th className="py-2.5 px-3">Gratis</th>
                  <th className="py-2.5 pl-3 text-[#1B5E43]">BEMAS Pro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8DDD2]">
                {COMPARISON_ROWS.map(row => (
                  <tr key={row.feature}>
                    <td className="py-2.5 pr-4 font-medium text-[#1B1411]">{row.feature}</td>
                    <td className="py-2.5 px-3 text-[#63564F]">{row.free}</td>
                    <td className="py-2.5 pl-3 font-bold text-[#1B5E43]">
                      <span className="inline-flex items-center gap-1">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{row.pro}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
