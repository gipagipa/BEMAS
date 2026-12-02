import React, { useState } from 'react';
import { ChefHat, Eye, EyeOff, AlertCircle, CheckCircle2, Info, ArrowLeft } from 'lucide-react';
import { User } from '../types';
import { DEMO_ACCOUNTS, DEMO_LOGIN_PASSWORD } from '../services/aiPreferences';
import { apiRequest, saveAuthSession } from '../services/apiClient';
import { AuthShowcasePanel } from '../components/AuthShowcasePanel';

interface LoginPageProps {
  onLoginSuccess: (user: User) => void;
  onNavigateToRegister: () => void;
  onNavigateToHome?: () => void;
  initialEmail?: string;
  registrationSuccessNotice?: boolean;
  authNotice?: string;
}

interface LoginApiPayload {
  success: boolean;
  user?: User;
  token?: string;
  error?: string;
  remainingAttempts?: number;
  lockedUntil?: number;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  onLoginSuccess,
  onNavigateToRegister,
  onNavigateToHome,
  initialEmail = '',
  registrationSuccessNotice = false,
  authNotice
}) => {
  const [email, setEmail] = useState(initialEmail || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [isForgotMode, setIsForgotMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState(initialEmail || '');
  const [forgotStatusMessage, setForgotStatusMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const showDemoAccounts =
    import.meta.env.DEV ||
    import.meta.env.MODE === 'test' ||
    import.meta.env.VITE_ENABLE_DEMO_LOGIN === 'true';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setForgotStatusMessage(null);
    setIsSubmitting(true);

    try {
      const res = await apiRequest<LoginApiPayload>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });

      if (!res.ok || !res.data?.user || !res.data?.token) {
        setErrorMessage(res.error || 'Email atau kata sandi salah.');
        setRemainingAttempts(res.data?.remainingAttempts ?? null);
        return;
      }

      saveAuthSession(res.data.user, res.data.token, rememberMe);
      setRemainingAttempts(null);
      onLoginSuccess(res.data.user);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickLogin = async (demoUser: User) => {
    if (isSubmitting) return;
    setErrorMessage(null);
    setForgotStatusMessage(null);
    setIsForgotMode(false);
    setEmail(demoUser.email);
    setPassword(DEMO_LOGIN_PASSWORD);
    setIsSubmitting(true);

    try {
      const res = await apiRequest<LoginApiPayload>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: demoUser.email, password: DEMO_LOGIN_PASSWORD })
      });

      if (res.ok && res.data?.user && res.data?.token) {
        saveAuthSession(res.data.user, res.data.token, rememberMe);
        setRemainingAttempts(null);
        onLoginSuccess(res.data.user);
      } else {
        setErrorMessage(res.error || 'Gagal masuk dengan akun demo');
        setRemainingAttempts(res.data?.remainingAttempts ?? null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setForgotStatusMessage(null);
    const cleanEmail = forgotEmail.trim();
    if (!cleanEmail) {
      setErrorMessage('Alamat email pemulihan wajib diisi.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ success: boolean; message?: string }>(
        '/api/v1/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail })
        }
      );
      if (!res.ok) {
        setErrorMessage(res.error || 'Gagal mengirim instruksi pemulihan kata sandi.');
        return;
      }
      setForgotStatusMessage(
        res.data?.message ||
          'Jika alamat email terdaftar di sistem BEMAS, instruksi pemulihan kata sandi telah dikirimkan.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#1B1411] flex items-center justify-center p-4 sm:p-8 antialiased">
      <div className="w-full max-w-5xl bg-white rounded-[2rem] shadow-xl border border-[#E8DDD2] overflow-hidden grid grid-cols-1 lg:grid-cols-2">
        {/* LEFT COLUMN: EDITORIAL LOGIN FORM */}
        <div className="p-7 sm:p-11 flex flex-col justify-between bg-white">
          {/* Top Brand + Back Link */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onNavigateToHome}
              className="flex items-center gap-2.5 text-left cursor-pointer group"
            >
              <span className="w-9 h-9 rounded-xl bg-[#1B1411] group-hover:bg-[#D64018] flex items-center justify-center text-white shadow-xs transition-colors">
                <ChefHat className="w-4 h-4" />
              </span>
              <span className="font-display text-xl font-extrabold tracking-tight text-[#1B1411]">
                BE<span className="text-[#D64018]">MAS</span>
              </span>
            </button>

            {onNavigateToHome && (
              <button
                type="button"
                onClick={onNavigateToHome}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#6B5E57] hover:text-[#D9461E] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Beranda</span>
              </button>
            )}
          </div>

          {/* Center Form */}
          <div className="my-8 max-w-sm w-full mx-auto space-y-6">
            <div className="text-center space-y-1.5">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1C1613] tracking-tight">
                {isForgotMode ? 'Pemulihan Kata Sandi' : 'Masuk Akun'}
              </h1>
              <p className="text-xs text-[#6B5E57]">
                {isForgotMode
                  ? 'Masukkan email akunmu untuk menerima tautan atur ulang kata sandi'
                  : 'Lanjutkan menyimpan resep dan tempat kuliner favoritmu'}
              </p>
            </div>

            {registrationSuccessNotice && !isForgotMode && (
              <div
                role="status"
                className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>Pendaftaran berhasil! Silakan masuk dengan akun barumu.</span>
              </div>
            )}

            {authNotice && !isForgotMode && (
              <div
                role="status"
                className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2"
              >
                <Info className="w-4 h-4 shrink-0 text-amber-600" />
                <span>{authNotice}</span>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold space-y-1"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{errorMessage}</span>
                </div>
                {remainingAttempts !== null && remainingAttempts > 0 && !isForgotMode && (
                  <p className="text-[11px] text-red-600 pl-6">
                    Sisa percobaan sebelum blokir sementara: {remainingAttempts}x
                  </p>
                )}
              </div>
            )}

            {forgotStatusMessage && isForgotMode && (
              <div
                role="status"
                className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-start gap-2 leading-relaxed"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                <span>{forgotStatusMessage}</span>
              </div>
            )}

            {isForgotMode ? (
              <form onSubmit={handleForgotSubmit} noValidate className="space-y-4">
                <div>
                  <label htmlFor="forgot-email" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                    Email Pemulihan
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    value={forgotEmail}
                    onChange={e => setForgotEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] px-1 py-2.5 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3 bg-[#1C1613] hover:bg-[#D9461E] text-white rounded-xl text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isSubmitting ? 'Mengirim Tautan...' : 'Kirim Tautan Reset'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsForgotMode(false);
                    setErrorMessage(null);
                    setForgotStatusMessage(null);
                  }}
                  className="w-full py-2.5 rounded-xl border border-[#EAE0D5] text-xs font-bold text-[#6B5E57] hover:text-[#1C1613] hover:bg-[#FAF6F0] transition-colors cursor-pointer"
                >
                  Kembali ke Halaman Masuk
                </button>
              </form>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] px-1 py-2.5 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="login-password" className="text-[11px] font-bold text-[#6B5E57]">
                      Kata Sandi
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setRemainingAttempts(null);
                        setForgotStatusMessage(null);
                        setForgotEmail(email || initialEmail || '');
                        setIsForgotMode(true);
                      }}
                      className="text-[11px] font-semibold text-[#D9461E] hover:underline cursor-pointer"
                    >
                      Lupa kata sandi?
                    </button>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] pl-1 pr-9 py-2.5 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Sembunyikan Kata Sandi' : 'Tampilkan Kata Sandi'}
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 text-[#6B5E57] hover:text-[#1C1613] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={e => setRememberMe(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-[#D9461E] cursor-pointer"
                  />
                  <span className="text-xs text-[#6B5E57] font-medium">Ingat sesi saya</span>
                </label>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  aria-label="Masuk ke Dapur BEMAS"
                  className="w-full py-3 bg-[#1C1613] hover:bg-[#D9461E] text-white rounded-xl text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isSubmitting ? 'Memverifikasi...' : 'Masuk'}
                </button>
              </form>
            )}

            <p className="text-center text-xs text-[#6B5E57]">
              Belum punya akun?{' '}
              <button
                type="button"
                onClick={onNavigateToRegister}
                className="font-bold text-[#1C1613] hover:text-[#D9461E] hover:underline cursor-pointer"
              >
                Daftar di sini
              </button>
            </p>
          </div>

          {/* Subtle Compact Demo Helper at Footer */}
          {showDemoAccounts && (
            <div className="pt-4 border-t border-[#FAF6F0] flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#6B5E57]">
              <span>Isi Akun Demo:</span>
              <button
                type="button"
                onClick={() => handleQuickLogin(DEMO_ACCOUNTS.find(a => a.id === 'usr-1') ?? DEMO_ACCOUNTS[0])}
                className="px-2.5 py-1 rounded-full bg-[#FAF6F0] hover:bg-[#FFF1ED] border border-[#EAE0D5] hover:border-[#F5CEC2] text-[#D9461E] font-bold cursor-pointer transition-colors"
              >
                User
              </button>
              <button
                type="button"
                onClick={() => handleQuickLogin(DEMO_ACCOUNTS.find(a => a.id === 'usr-pro-1') ?? DEMO_ACCOUNTS[1])}
                className="px-2.5 py-1 rounded-full bg-[#FFF8F5] hover:bg-[#FFE8DF] border border-[#FFD6C9] text-[#D9461E] font-bold cursor-pointer transition-colors"
              >
                Pro 1
              </button>
              <button
                type="button"
                onClick={() => handleQuickLogin(DEMO_ACCOUNTS.find(a => a.id === 'usr-pro-2') ?? DEMO_ACCOUNTS[2])}
                className="px-2.5 py-1 rounded-full bg-[#FFF8F5] hover:bg-[#FFE8DF] border border-[#FFD6C9] text-[#D9461E] font-bold cursor-pointer transition-colors"
              >
                Pro 2
              </button>
              <button
                type="button"
                onClick={() => handleQuickLogin(DEMO_ACCOUNTS.find(a => a.id === 'adm-1') ?? DEMO_ACCOUNTS[DEMO_ACCOUNTS.length - 1])}
                className="px-2.5 py-1 rounded-full bg-[#FAF6F0] hover:bg-[#FFF1ED] border border-[#EAE0D5] hover:border-[#F5CEC2] text-[#1C1613] font-bold cursor-pointer transition-colors"
              >
                Admin
              </button>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: GEOMETRIC WARM BEMAS SHOWCASE */}
        <AuthShowcasePanel />
      </div>
    </div>
  );
};
