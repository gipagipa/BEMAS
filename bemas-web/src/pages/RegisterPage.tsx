import React, { useState } from 'react';
import { ChefHat, Eye, EyeOff, AlertCircle, CheckCircle2, ArrowLeft } from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { User } from '../types';
import { AuthShowcasePanel } from '../components/AuthShowcasePanel';

interface RegisterPageProps {
  onRegisterSuccess: (registeredEmail: string) => void;
  onNavigateToLogin: () => void;
  onNavigateToHome?: () => void;
}

export const RegisterPage: React.FC<RegisterPageProps> = ({
  onRegisterSuccess,
  onNavigateToLogin,
  onNavigateToHome
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsSubmitting(true);

    try {
      if (!name.trim()) {
        setErrorMessage('Nama lengkap wajib diisi.');
        return;
      }
      if (!email.trim()) {
        setErrorMessage('Alamat email wajib diisi.');
        return;
      }
      if (!password) {
        setErrorMessage('Kata sandi wajib diisi.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage('Konfirmasi kata sandi tidak cocok.');
        return;
      }
      if (!agreeTerms) {
        setErrorMessage('Anda harus menyetujui syarat & ketentuan BEMAS.');
        return;
      }

      const res = await apiRequest<{ success: boolean; user?: User; error?: string }>(
        '/api/v1/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            name,
            email,
            password,
            role: 'user'
          })
        }
      );

      if (!res.ok || !res.data?.user) {
        setErrorMessage(res.error || 'Pendaftaran gagal, periksa kembali data Anda.');
        return;
      }

      setSuccessMessage('Pendaftaran akun berhasil! Mengarahkan ke halaman login...');
      onRegisterSuccess(res.data.user.email);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#1B1411] flex items-center justify-center p-4 sm:p-8 antialiased">
      <div className="w-full max-w-5xl bg-white rounded-[2rem] shadow-xl border border-[#E8DDD2] overflow-hidden grid grid-cols-1 lg:grid-cols-2">
        {/* LEFT COLUMN: EDITORIAL REGISTER FORM */}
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
          <div className="my-6 max-w-sm w-full mx-auto space-y-5">
            <div className="text-center space-y-1">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1C1613] tracking-tight">
                Buat Akun
              </h1>
              <p className="text-xs text-[#6B5E57]">
                Daftar untuk simpan resep favorit, warung pilihan, dan riwayat laporanmu
              </p>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div
                role="status"
                className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>{successMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
              <div>
                <label htmlFor="register-name" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                  Nama Lengkap
                </label>
                <input
                  id="register-name"
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Contoh: Giva Asilah"
                  className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] px-1 py-2 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                />
              </div>

              <div>
                <label htmlFor="register-email" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                  Email
                </label>
                <input
                  id="register-email"
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] px-1 py-2 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="register-password" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                    Kata Sandi
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="register-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="Min. 8 karakter"
                      className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] pl-1 pr-7 py-2 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Sembunyikan Kata Sandi' : 'Tampilkan Kata Sandi'}
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 text-[#6B5E57] hover:text-[#1C1613] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="register-confirm-password" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                    Ulangi Sandi
                  </label>
                  <input
                    id="register-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi kata sandi"
                    className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] px-1 py-2 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  id="register-terms"
                  type="checkbox"
                  checked={agreeTerms}
                  onChange={e => setAgreeTerms(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-[#D9461E] cursor-pointer"
                />
                <span className="text-[11px] text-[#6B5E57] font-medium">
                  Saya menyetujui Ketentuan Layanan &amp; Privasi BEMAS
                </span>
              </label>

              <button
                type="submit"
                disabled={isSubmitting}
                aria-label="Daftar Akun Dapur BEMAS"
                className="w-full py-3 bg-[#1C1613] hover:bg-[#D9461E] text-white rounded-xl text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
              >
                {isSubmitting ? 'Mendaftarkan...' : 'Daftar'}
              </button>
            </form>

            <p className="text-center text-xs text-[#6B5E57]">
              Sudah punya akun?{' '}
              <button
                type="button"
                onClick={onNavigateToLogin}
                className="font-bold text-[#1C1613] hover:text-[#D9461E] hover:underline cursor-pointer"
              >
                Masuk di sini
              </button>
            </p>
          </div>

          <p className="text-center text-[11px] text-[#6B5E57]/80">
            © 2026 BEMAS • Beli atau Masak
          </p>
        </div>

        {/* RIGHT COLUMN: GEOMETRIC WARM BEMAS SHOWCASE */}
        <AuthShowcasePanel />
      </div>
    </div>
  );
};
