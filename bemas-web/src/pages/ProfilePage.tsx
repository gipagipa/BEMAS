import React, { useEffect, useRef, useState } from 'react';
import {
  User as UserIcon,
  Lock,
  Heart,
  MapPin,
  LifeBuoy,
  CheckCircle2,
  AlertCircle,
  Wallet,
  LogIn,
  LogOut,
  ChevronRight
} from 'lucide-react';
import { CulinaryPlace, IssueReport, Recipe, User } from '../types';
import { apiRequest, refreshAuthSession } from '../services/apiClient';
import { safeGetItem, safeSetItem, notifyStorageSync } from '../services/storage';
import { SubscriptionSection } from '../components/SubscriptionSection';

const MEAL_BUDGET_KEY = 'bemas_meal_budget_idr';

interface ProfilePageProps {
  currentUser: User | null;
  onUserUpdated: (user: User) => void;
  onNavigateToLogin: () => void;
  onNavigateToRegister: () => void;
  onGoHome: () => void;
  onNavigateToReport?: () => void;
  onNavigateToPro?: () => void;
  onLogout?: () => void;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  currentUser,
  onUserUpdated,
  onNavigateToLogin,
  onNavigateToRegister,
  onGoHome,
  onNavigateToReport,
  onNavigateToPro,
  onLogout
}) => {
  const [name, setName] = useState(currentUser?.name || '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [budgetIdr, setBudgetIdr] = useState<number>(() => {
    const raw = Number(safeGetItem(MEAL_BUDGET_KEY) || 18000);
    return Number.isFinite(raw) && raw >= 8000 ? raw : 18000;
  });
  const [customBudgetInput, setCustomBudgetInput] = useState<string>(() => {
    const raw = Number(safeGetItem(MEAL_BUDGET_KEY) || 18000);
    return String(Number.isFinite(raw) && raw >= 8000 ? raw : 18000);
  });
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetSaved, setBudgetSaved] = useState(false);
  const budgetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [stats, setStats] = useState({ recipes: 0, places: 0, reports: 0 });

  useEffect(() => {
    return () => {
      if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setName(currentUser?.name || '');
  }, [currentUser?.name]);

  useEffect(() => {
    if (!currentUser) {
      setStats({ recipes: 0, places: 0, reports: 0 });
      return;
    }
    let cancelled = false;
    Promise.all([
      apiRequest<{ success: boolean; recipes?: Recipe[] }>('/api/v1/favorites/recipes'),
      apiRequest<{ success: boolean; places?: CulinaryPlace[] }>('/api/v1/favorites/places'),
      apiRequest<{ success: boolean; reports?: IssueReport[] }>('/api/v1/reports/my')
    ]).then(([recRes, placeRes, repRes]) => {
      if (cancelled) return;
      setStats({
        recipes: recRes.ok && Array.isArray(recRes.data?.recipes) ? recRes.data.recipes.length : 0,
        places: placeRes.ok && Array.isArray(placeRes.data?.places) ? placeRes.data.places.length : 0,
        reports: repRes.ok && Array.isArray(repRes.data?.reports) ? repRes.data.reports.length : 0
      });
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || profileSaving) return;
    setProfileMessage(null);
    if (name.trim().length < 2) {
      setProfileMessage({ tone: 'err', text: 'Nama lengkap minimal 2 karakter.' });
      return;
    }
    setProfileSaving(true);
    try {
      const res = await apiRequest<{ success: boolean; user?: User }>('/api/v1/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() })
      });
      if (!res.ok || !res.data?.user) {
        setProfileMessage({
          tone: 'err',
          text: res.error || 'Gagal memperbarui nama profil.'
        });
        return;
      }
      onUserUpdated(res.data.user);
      setProfileMessage({ tone: 'ok', text: 'Nama profil berhasil disimpan ke server.' });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || passwordSaving) return;
    setPasswordMessage(null);

    if (!currentPassword) {
      setPasswordMessage({ tone: 'err', text: 'Masukkan kata sandi saat ini terlebih dahulu.' });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordMessage({ tone: 'err', text: 'Konfirmasi kata sandi baru tidak cocok.' });
      return;
    }

    setPasswordSaving(true);
    try {
      const res = await apiRequest<{ success: boolean; message?: string; token?: string; user?: User }>(
        '/api/v1/auth/password',
        {
          method: 'PATCH',
          body: JSON.stringify({ currentPassword, newPassword })
        }
      );
      if (!res.ok) {
        setPasswordMessage({
          tone: 'err',
          text: res.error || 'Gagal mengganti kata sandi.'
        });
        return;
      }
      if (res.data?.token) {
        refreshAuthSession(res.data.user ?? currentUser, res.data.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordMessage({
        tone: 'ok',
        text: 'Kata sandi berhasil diperbarui dan sesi Anda tetap aktif.'
      });
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleSelectBudget = (val: number) => {
    setBudgetIdr(val);
    setCustomBudgetInput(String(val));
    setBudgetError(null);
    safeSetItem(MEAL_BUDGET_KEY, String(val));
    notifyStorageSync('budget');
    setBudgetSaved(true);
    if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
    budgetTimerRef.current = setTimeout(() => {
      setBudgetSaved(false);
      budgetTimerRef.current = null;
    }, 2000);
  };

  const handleApplyCustomBudget = () => {
    const parsed = Number(customBudgetInput);
    if (!Number.isFinite(parsed) || parsed < 8000 || parsed > 250000) {
      setBudgetSaved(false);
      setBudgetError('Target budget harus antara Rp 8.000 – Rp 250.000/porsi.');
      return;
    }
    handleSelectBudget(Math.round(parsed));
  };

  return (
    <div className="space-y-6 pb-20 max-w-5xl mx-auto animate-bemas-up">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 px-6 sm:px-9 text-xs text-[#63564F] font-medium">
        <button
          type="button"
          onClick={onGoHome}
          className="hover:text-[#D64018] transition-colors cursor-pointer font-medium"
        >
          Beranda
        </button>
        <ChevronRight className="w-3.5 h-3.5 text-[#63564F]/70" />
        <span className="text-[#D64018] font-semibold">Profil &amp; Tentang BEMAS</span>
      </nav>

      {/* BAGIAN 1: PROFIL AKUN PENGGUNA */}
      {currentUser ? (
        <div className="space-y-6">
          {/* Header Card + Live Stats */}
          <div className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-9 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-16 h-16 rounded-2xl bg-[#D64018] text-white flex items-center justify-center text-2xl font-display font-extrabold shadow-xs shrink-0">
                {Array.from(currentUser.name || 'U')[0]?.toUpperCase() || 'U'}
              </div>
              <div className="min-w-0">
                <span className="inline-block px-3 py-0.5 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] text-[10px] font-bold uppercase tracking-wider mb-1.5">
                  {currentUser.role === 'admin' ? 'Administrator' : 'Pengguna BEMAS'}
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight truncate">
                  {currentUser.name}
                </h1>
                <p className="text-xs sm:text-sm text-[#63564F] truncate mt-0.5">{currentUser.email}</p>
              </div>
            </div>

            <div className="grid grid-cols-3 divide-x divide-[#E8DDD2] bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl shrink-0">
              <div className="px-4 sm:px-5 py-3 text-center">
                <Heart className="w-4 h-4 text-[#D64018] mx-auto mb-1" />
                <p className="font-display text-lg font-extrabold text-[#1B1411]">{stats.recipes}</p>
                <p className="text-[11px] font-semibold text-[#63564F]">Resep</p>
              </div>
              <div className="px-4 sm:px-5 py-3 text-center">
                <MapPin className="w-4 h-4 text-[#1B5E43] mx-auto mb-1" />
                <p className="font-display text-lg font-extrabold text-[#1B1411]">{stats.places}</p>
                <p className="text-[11px] font-semibold text-[#63564F]">Kuliner</p>
              </div>
              <div className="px-4 sm:px-5 py-3 text-center">
                <LifeBuoy className="w-4 h-4 text-[#C47D1A] mx-auto mb-1" />
                <p className="font-display text-lg font-extrabold text-[#1B1411]">{stats.reports}</p>
                <p className="text-[11px] font-semibold text-[#63564F]">Laporan</p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-9 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight">
              Profil Akun &amp; Tentang BEMAS
            </h1>
            <p className="text-xs sm:text-sm text-[#63564F] max-w-xl leading-relaxed">
              Masuk atau buat akun untuk mengelola profil, mengubah kata sandi, dan menyimpan resep serta warung favoritmu.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onNavigateToLogin}
              className="px-5 py-2.5 bg-[#D64018] hover:bg-[#B83210] text-white rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Masuk Akun</span>
            </button>
            <button
              type="button"
              onClick={onNavigateToRegister}
              className="px-5 py-2.5 bg-white hover:bg-[#FAF6F0] border border-[#E8DDD2] text-[#1B1411] rounded-full text-xs font-bold cursor-pointer transition"
            >
              Daftar Baru
            </button>
          </div>
        </div>
      )}

      {/* BAGIAN 2: LANGGANAN & PAKET BEMAS PRO */}
      <SubscriptionSection
        currentUser={currentUser}
        onNavigateToPro={onNavigateToPro}
        onOpenAuthModal={onNavigateToLogin}
      />

      {currentUser && (
        <>
          {/* Grid Forms: Edit Profil & Ubah Kata Sandi */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Form Edit Profil */}
            <div className="bemas-card rounded-3xl p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-3 pb-3.5 border-b border-[#E8DDD2]">
                <span className="w-9 h-9 rounded-xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] flex items-center justify-center shrink-0">
                  <UserIcon className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="font-display text-lg font-bold text-[#1B1411] tracking-tight">
                    Informasi Profil
                  </h2>
                  <p className="text-xs text-[#63564F]">Perbarui nama tampilan akunmu</p>
                </div>
              </div>

              {profileMessage && (
                <div
                  role={profileMessage.tone === 'err' ? 'alert' : 'status'}
                  className={`p-3 rounded-2xl text-xs font-semibold flex items-center gap-2 ${
                    profileMessage.tone === 'ok'
                      ? 'bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43]'
                      : 'bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C]'
                  }`}
                >
                  {profileMessage.tone === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{profileMessage.text}</span>
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <label htmlFor="profile-name" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                    Nama Lengkap
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="profile-email" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                    Alamat Email
                  </label>
                  <input
                    id="profile-email"
                    type="email"
                    value={currentUser.email}
                    disabled
                    className="w-full bg-[#FAF6F0]/70 border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#63564F] cursor-not-allowed"
                  />
                </div>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="px-5 py-2.5 bg-[#D64018] hover:bg-[#B83210] text-white rounded-full text-xs font-bold transition disabled:opacity-60 cursor-pointer shadow-xs"
                >
                  {profileSaving ? 'Menyimpan...' : 'Simpan Nama Profil'}
                </button>
              </form>

              {/* Preferensi Budget Harian */}
              <div className="pt-4 border-t border-[#E8DDD2] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1B1411] inline-flex items-center gap-1.5">
                    <Wallet className="w-3.5 h-3.5 text-[#D64018]" />
                    <span>Target Budget Makan / Porsi</span>
                  </span>
                  <span className="text-xs font-extrabold text-[#D64018]">
                    Rp {new Intl.NumberFormat('id-ID').format(budgetIdr)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {[12000, 18000, 25000, 35000].map(val => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => handleSelectBudget(val)}
                      className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                        budgetIdr === val
                          ? 'bg-[#D64018] text-white border-[#D64018] shadow-xs'
                          : 'bg-[#FAF6F0] text-[#63564F] border-[#E8DDD2] hover:border-[#D64018] hover:text-[#1B1411]'
                      }`}
                    >
                      Rp {new Intl.NumberFormat('id-ID').format(val)}
                    </button>
                  ))}
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="number"
                      min={8000}
                      max={250000}
                      aria-label="Nominal budget makan per porsi"
                      value={customBudgetInput}
                      onChange={e => {
                        setCustomBudgetInput(e.target.value);
                        setBudgetError(null);
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyCustomBudget();
                        }
                      }}
                      placeholder="Nominal lain"
                      className="w-28 bg-[#FAF6F0] border border-[#E8DDD2] rounded-full px-3 py-1 text-[11px] font-bold text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={handleApplyCustomBudget}
                      className="px-3.5 py-1.5 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-white text-[11px] font-bold cursor-pointer transition-colors"
                    >
                      Terapkan
                    </button>
                  </div>
                </div>
                {budgetError && (
                  <p role="alert" className="text-[11px] text-[#B91C1C] font-semibold">
                    {budgetError}
                  </p>
                )}
                {budgetSaved && (
                  <p className="text-[11px] text-[#1B5E43] font-semibold">
                    Preferensi budget makan disimpan.
                  </p>
                )}
              </div>
            </div>

            {/* Form Ubah Kata Sandi (SRS 1.3) */}
            <div className="bemas-card rounded-3xl p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-3 pb-3.5 border-b border-[#E8DDD2]">
                <span className="w-9 h-9 rounded-xl bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43] flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="font-display text-lg font-bold text-[#1B1411] tracking-tight">
                    Keamanan &amp; Kata Sandi
                  </h2>
                  <p className="text-xs text-[#63564F]">Ganti kata sandi akun secara berkala</p>
                </div>
              </div>

              {passwordMessage && (
                <div
                  role={passwordMessage.tone === 'err' ? 'alert' : 'status'}
                  className={`p-3 rounded-2xl text-xs font-semibold flex items-center gap-2 ${
                    passwordMessage.tone === 'ok'
                      ? 'bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B5E43]'
                      : 'bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C]'
                  }`}
                >
                  {passwordMessage.tone === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{passwordMessage.text}</span>
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-3.5">
                <div>
                  <label htmlFor="current-password" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                    Kata Sandi Saat Ini
                  </label>
                  <input
                    id="current-password"
                    type="password"
                    value={currentPassword}
                    onChange={e => setCurrentPassword(e.target.value)}
                    placeholder="Masukkan sandi lama"
                    className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] placeholder:text-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="new-password" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                    Kata Sandi Baru
                  </label>
                  <input
                    id="new-password"
                    type="password"
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder="Min. 8 karakter (huruf besar, kecil & angka)"
                    className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] placeholder:text-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="confirm-new-password" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                    Konfirmasi Kata Sandi Baru
                  </label>
                  <input
                    id="confirm-new-password"
                    type="password"
                    value={confirmNewPassword}
                    onChange={e => setConfirmNewPassword(e.target.value)}
                    placeholder="Ulangi sandi baru"
                    className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] placeholder:text-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={passwordSaving}
                  className="px-5 py-2.5 bg-[#1B1411] hover:bg-[#D64018] text-[#FAF6F0] rounded-full text-xs font-bold transition disabled:opacity-60 cursor-pointer shadow-xs"
                >
                  {passwordSaving ? 'Memperbarui...' : 'Perbarui Kata Sandi'}
                </button>
              </form>
            </div>
          </div>
        </>
      )}

      {/* BAGIAN 3: BANTUAN & AKSI AKUN */}
      <div className="bemas-card rounded-3xl p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <span className="w-10 h-10 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] flex items-center justify-center shrink-0">
            <LifeBuoy className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#1B1411]">
              Bantuan &amp; Laporan Kendala
            </h2>
            <p className="text-xs text-[#63564F] mt-0.5">
              Ada harga warung yang berbeda, bug aplikasi, atau saran fitur? Kirim laporan ke tim BEMAS.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateToReport?.()}
            className="px-4 py-2.5 rounded-full bg-[#FAF6F0] hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#D64018] text-xs font-bold text-[#1B1411] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <LifeBuoy className="w-3.5 h-3.5 text-[#D64018]" />
            <span>Buka Laporan Kendala</span>
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={() => onLogout?.()}
              className="px-4 py-2.5 rounded-full bg-[#FDF0EB] hover:bg-[#FADFD4] border border-[#F2D2C7] text-xs font-bold text-[#B91C1C] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar Akun</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
