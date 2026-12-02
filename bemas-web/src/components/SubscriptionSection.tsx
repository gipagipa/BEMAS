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

export const SubscriptionSection: React.FC<SubscriptionSectionProps> = ({
  currentUser,
  onNavigateToPro,
  onOpenAuthModal
}) => {
  const [overview, setOverview] = useState<ProOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingTx, setPendingTx] = useState<PaymentTransaction | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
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
        setFeedback({
          tone: 'ok',
          text: 'Trial 7 Hari BEMAS Pro aktif! Semua fitur Rencana Makan sekarang terbuka.'
        });
        dispatchProSync();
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
          text: res.error || 'Gagal membuat pembayaran QRIS Sandbox.'
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmSandboxPayment = async () => {
    if (!pendingTx || isSubmitting) return;
    subReqIdRef.current += 1;
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await apiRequest<ProOverviewResponse>('/api/v1/pro/subscriptions/confirm-sandbox', {
        method: 'POST',
        body: JSON.stringify({ transactionId: pendingTx.id })
      });
      if (res.ok && res.data?.success) {
        subReqIdRef.current += 1;
        setOverview(res.data);
        setPendingTx(null);
        setFeedback({
          tone: 'ok',
          text: 'Pembayaran QRIS Sandbox terkonfirmasi! BEMAS Pro Anda langsung aktif.'
        });
        dispatchProSync();
      } else {
        setFeedback({
          tone: 'err',
          text: res.error || 'Gagal mengonfirmasi pembayaran QRIS Sandbox.'
        });
      }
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
                  <Crown className="w-3.5 h-3.5" /> BEMAS Pro Aktif
                </>
              ) : state?.planTier === 'trial' ? (
                <>
                  <Sparkles className="w-3.5 h-3.5" /> Trial Pro ({remainingTrialDays} hari tersisa)
                </>
              ) : (
                <>Gratis</>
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
                Boolean(currentUser && (state?.trialUsed || state?.planTier !== 'free'))
              }
              onClick={handleStartTrial}
              className="w-full py-2.5 px-4 rounded-full bg-white hover:bg-[#FAF6F0] border border-[#1B5E43] text-[#1B5E43] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {!currentUser
                ? 'Masuk untuk Trial 7 Hari Gratis'
                : state?.trialUsed
                ? 'Trial Sudah Digunakan'
                : state && state.planTier !== 'free'
                ? 'Sudah Pro/Trial'
                : 'Aktifkan Trial 7 Hari Gratis'}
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
              {!currentUser ? 'Masuk untuk Bayar QRIS' : 'Bayar QRIS Sandbox Rp 15.000'}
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
              {!currentUser ? 'Masuk untuk Bayar QRIS' : 'Bayar QRIS Sandbox Rp 59.000'}
            </button>
          </div>
        </article>
      </div>

      {/* QRIS Sandbox Checkout Confirmation Box */}
      {pendingTx && (
        <div className="rounded-3xl border-2 border-[#1B1411] bg-[#FAF6F0] p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-white border border-[#E8DDD2] flex items-center justify-center shrink-0">
                <QrCode className="w-5 h-5 text-[#1B1411]" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#1B1411]">
                  Pembayaran QRIS Sandbox (
                  {pendingTx.packageId === 'semester_59k' ? 'Semester' : 'Bulanan'})
                </p>
                <p className="text-xs text-[#63564F]">
                  Nominal: <strong className="text-[#1B1411]">{formatIdr(pendingTx.amountIdr)}</strong> ·
                  ID: {pendingTx.id}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingTx(null)}
              className="text-xs font-bold text-[#63564F] hover:text-[#1B1411] cursor-pointer"
            >
              Tutup
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-[#E8DDD2] p-3.5 text-center space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#63564F]">
              Kode QRIS Sandbox Simulasi
            </p>
            <p className="font-mono text-xs text-[#1B1411] break-all">{pendingTx.qrisCode}</p>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleConfirmSandboxPayment}
              className="px-5 py-2.5 rounded-full bg-[#1B5E43] hover:bg-[#144733] text-white text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
            >
              {isSubmitting ? 'Mengonfirmasi...' : 'Simulasikan Pembayaran QRIS Berhasil'}
            </button>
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
                      : 'bg-[#FDF0EB] text-[#D64018]'
                  }`}
                >
                  {tx.status === 'paid' ? 'Lunas (Sandbox)' : tx.status}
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
