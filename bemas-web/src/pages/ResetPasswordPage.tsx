import React, { useState } from 'react';
import { ChefHat, Eye, EyeOff, AlertCircle, ArrowLeft, KeyRound } from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { AuthShowcasePanel } from '../components/AuthShowcasePanel';

interface ResetPasswordPageProps {
  token: string;
  onResetSuccess: (notice: string) => void;
  onNavigateToLogin: () => void;
  onNavigateToHome?: () => void;
}

export const ResetPasswordPage: React.FC<ResetPasswordPageProps> = ({
  token,
  onResetSuccess,
  onNavigateToLogin,
  onNavigateToHome
}) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hasValidToken = token.trim().length >= 32;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);

    if (!hasValidToken) {
      setErrorMessage('Tautan pemulihan tidak lengkap atau kedaluwarsa. Silakan minta tautan baru.');
      return;
    }
    if (!newPassword) {
      setErrorMessage('Kata sandi baru wajib diisi.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ success: boolean; message?: string }>(
        '/api/v1/auth/reset-password',
        {
          method: 'POST',
          body: JSON.stringify({
            token: token.trim(),
            newPassword
          })
        }
      );

      if (!res.ok) {
        setErrorMessage(res.error || 'Gagal memperbarui kata sandi.');
        return;
      }

      onResetSuccess(
        res.data?.message ||
          'Kata sandi berhasil diperbarui! Silakan masuk dengan kata sandi baru Anda.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#1B1411] flex items-center justify-center p-4 sm:p-8 antialiased">
      <div className="w-full max-w-5xl bg-white rounded-[2rem] shadow-xl border border-[#E8DDD2] overflow-hidden grid grid-cols-1 lg:grid-cols-2">
        <div className="p-7 sm:p-11 flex flex-col justify-between bg-white">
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

          <div className="my-8 max-w-sm w-full mx-auto space-y-6">
            <div className="text-center space-y-1.5">
              <div className="w-11 h-11 rounded-2xl bg-[#FFF1ED] border border-[#F5CEC2] text-[#D9461E] flex items-center justify-center mx-auto mb-2">
                <KeyRound className="w-5 h-5" />
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1C1613] tracking-tight">
                Atur Ulang Kata Sandi
              </h1>
              <p className="text-xs text-[#6B5E57]">
                Buat kata sandi baru minimal 8 karakter dengan huruf besar, huruf kecil, dan angka
              </p>
            </div>

            {!hasValidToken && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-start gap-2 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <span>
                  Tautan pemulihan tidak lengkap atau kedaluwarsa. Silakan kembali ke halaman masuk untuk meminta tautan baru.
                </span>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor="reset-new-password" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                  Kata Sandi Baru
                </label>
                <div className="relative flex items-center">
                  <input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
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

              <div>
                <label htmlFor="reset-confirm-password" className="block text-[11px] font-bold text-[#6B5E57] mb-1">
                  Ulangi Kata Sandi Baru
                </label>
                <input
                  id="reset-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className="w-full bg-white border-b-2 border-[#EAE0D5] focus:border-[#D9461E] px-1 py-2.5 text-sm text-[#1C1613] placeholder-[#6B5E57]/50 focus:outline-hidden font-medium transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting || !hasValidToken}
                className="w-full py-3 bg-[#1C1613] hover:bg-[#D9461E] text-white rounded-xl text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
              >
                {isSubmitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
              </button>
            </form>

            <p className="text-center text-xs text-[#6B5E57]">
              Ingat kata sandi Anda?{' '}
              <button
                type="button"
                onClick={onNavigateToLogin}
                className="font-bold text-[#1C1613] hover:text-[#D9461E] hover:underline cursor-pointer"
              >
                Kembali ke Halaman Masuk
              </button>
            </p>
          </div>

          <p className="text-center text-[11px] text-[#6B5E57]/80">
            © 2026 BEMAS • Beli atau Masak
          </p>
        </div>

        <AuthShowcasePanel />
      </div>
    </div>
  );
};
