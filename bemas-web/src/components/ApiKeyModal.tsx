import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Key,
  Check,
  ExternalLink,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Eye,
  EyeOff
} from 'lucide-react';
import { STORAGE_KEYS } from '../services/storage';
import {
  getGeminiApiKey,
  getUserGeminiApiKey,
  isGeminiLocalMode,
  isServerGeminiConfigured,
  isUsingEnvGeminiKey,
  setGeminiApiKey,
  setGeminiLocalMode
} from '../services/aiPreferences';
import { validateGeminiApiKey, resetGeminiModelCache } from '../services/gemini';
import { getAuthToken } from '../services/apiClient';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({ isOpen, onClose }) => {
  const [apiKey, setApiKey] = useState(() => getUserGeminiApiKey());
  const [showKey, setShowKey] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    message: string;
  } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const validationReqIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      validationReqIdRef.current += 1;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  // Sinkronkan state modal setiap kali dibuka, dan batalkan validasi/timer bila ditutup lebih awal
  useEffect(() => {
    if (isOpen) {
      setApiKey(getUserGeminiApiKey());
      setValidationResult(null);
      setIsSaved(false);
      setShowKey(false);
      setIsValidating(false);
    } else {
      validationReqIdRef.current += 1;
      setIsValidating(false);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    }
  }, [isOpen]);

  // Tutup modal dengan tombol Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleTestKey = async () => {
    const keyToTest = apiKey.trim();
    if (!keyToTest) {
      setValidationResult({
        valid: false,
        message: 'Kunci API kosong. Silakan masukkan kunci API Anda.'
      });
      return;
    }
    const reqId = ++validationReqIdRef.current;
    setValidationResult(null);
    setIsValidating(true);
    try {
      const res = await validateGeminiApiKey(keyToTest);
      if (!isMountedRef.current || validationReqIdRef.current !== reqId) return;
      setValidationResult(res);
    } catch (err) {
      if (!isMountedRef.current || validationReqIdRef.current !== reqId) return;
      setValidationResult({
        valid: false,
        message: err instanceof Error ? err.message : 'Gagal menghubungi server Google Gemini'
      });
    } finally {
      if (isMountedRef.current && validationReqIdRef.current === reqId) {
        setIsValidating(false);
      }
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isValidating || isSaved) return;
    validationReqIdRef.current += 1;
    setGeminiApiKey(apiKey);
    if (!apiKey.trim() && (isServerGeminiConfigured() || isUsingEnvGeminiKey())) {
      setGeminiLocalMode(false);
    }
    resetGeminiModelCache();
    // Hapus cache resep lama agar resep berikutnya langsung di-generate live dari API Gemini baru
    try {
      localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);
    } catch {
      // ignore
    }
    setIsSaved(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      if (!isMountedRef.current) return;
      setIsSaved(false);
      saveTimerRef.current = null;
      onClose();
    }, 1200);
  };

  const handleUseLocalMode = () => {
    validationReqIdRef.current += 1;
    setIsValidating(false);
    setGeminiLocalMode(true);
    resetGeminiModelCache();
    setValidationResult(null);
    setIsSaved(false);
    onClose();
  };

  const handleEnableLiveAi = () => {
    validationReqIdRef.current += 1;
    setIsValidating(false);
    setGeminiLocalMode(false);
    resetGeminiModelCache();
    setValidationResult(null);
    setIsSaved(false);
    onClose();
  };

  const isLocalMode = isGeminiLocalMode();
  const isEnvKeyActive = isUsingEnvGeminiKey();
  const isServerKeyActive = !isLocalMode && !getUserGeminiApiKey() && isServerGeminiConfigured();
  const isAuthenticated = Boolean(getAuthToken());
  const canResumeLiveAi =
    isLocalMode && (isServerGeminiConfigured() || getUserGeminiApiKey().length > 0);
  const hasSavedOrTypedKey =
    !isLocalMode && (apiKey.trim().length > 0 || getGeminiApiKey().length > 0 || isServerKeyActive);

  return (
    <div
      className="fixed inset-0 z-[60] bg-[#1C1613]/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pengaturan Google Gemini API Key"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-[#EAE0D5] relative"
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup Modal"
          title="Tutup Modal"
          className="absolute right-5 top-5 p-1.5 rounded-lg text-[#6B5E57] hover:text-[#1C1613] hover:bg-[#FAF6F0] transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-3 pr-8">
          <div className="w-10 h-10 rounded-xl bg-[#FDF0EB] border border-[#F5C6B8] text-[#D9461E] flex items-center justify-center shrink-0">
            <Key className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#1C1613]">Google Gemini API Key</h3>
            <p className="text-[11px] text-[#6B5E57]">Integrasi Kecerdasan Buatan BEMAS</p>
          </div>
        </div>

        <p className="text-xs text-[#6B5E57] mb-4 leading-relaxed">
          Kunci API ini menghubungkan BEMAS dengan{' '}
          <code className="px-1.5 py-0.5 rounded bg-[#FAF6F0] text-[#1C1613] border border-[#EAE0D5] font-mono text-[11px]">
            Google Gemini Flash
          </code>{' '}
          secara langsung saat Anda meminta rekomendasi resep kreatif atau berdiskusi dengan Chef AI.
          {isServerKeyActive && !isAuthenticated && (
            <span className="block mt-1.5 text-[11px] font-medium text-[#D9461E]">
              Server memiliki API key bersama (wajib login akun BEMAS untuk menggunakannya), atau isi API key pribadi Anda di bawah agar dapat dipakai kapan saja.
            </span>
          )}
        </p>

        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="gemini-api-key-input" className="font-bold text-[#1C1613]">
                Kunci API Gemini
              </label>
              <button
                type="button"
                onClick={handleTestKey}
                disabled={!apiKey.trim() || isValidating}
                className="text-[11px] text-[#D9461E] hover:text-[#C03A16] font-bold hover:underline disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
              >
                {isValidating ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>Menguji...</span>
                  </>
                ) : (
                  <span>⚡ Uji Validitas Kunci</span>
                )}
              </button>
            </div>
            <div className="relative">
              <input
                id="gemini-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={e => {
                  validationReqIdRef.current += 1;
                  setIsValidating(false);
                  setApiKey(e.target.value);
                  setValidationResult(null);
                }}
                placeholder="AIzaSy..."
                className="w-full pl-3 pr-10 py-2.5 rounded-xl border border-[#EAE0D5] bg-[#FAF6F0] text-[#1C1613] placeholder-[#6B5E57]/65 font-mono focus:outline-hidden focus:border-[#D9461E] focus:bg-white focus:ring-2 focus:ring-[#D9461E]/20 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowKey(prev => !prev)}
                aria-label={showKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                title={showKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#6B5E57] hover:text-[#1C1613] hover:bg-[#EAE0D5]/50 transition-colors cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Validation Result Alert */}
          {validationResult && (
            <div
              className={`p-3 rounded-xl border flex items-start gap-2 text-[11px] leading-relaxed ${
                validationResult.valid
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {validationResult.valid ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <div className="flex-1">
                <p className="font-bold mb-0.5">
                  {validationResult.valid ? 'Kunci API Valid & Aktif!' : 'Kunci API Gagal / Tidak Aktif'}
                </p>
                <p>{validationResult.message}</p>
              </div>
            </div>
          )}

          <div className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#EAE0D5] text-[#1C1613] text-[11px] leading-relaxed space-y-2">
            <p className="font-bold flex items-center gap-1.5 text-[#1C1613]">
              <Sparkles className="w-3.5 h-3.5 text-[#D9461E]" />
              <span>Live Gemini AI vs Mode Lokal</span>
            </p>
              <p className="text-[#6B5E57]">
                Dengan API key aktif, BEMAS menjalankan <strong className="text-[#1C1613]">Live Gemini AI</strong> untuk racikan resep dinamis dan obrolan koki kontekstual. Tanpa API key, aplikasi otomatis berjalan pada <strong className="text-[#1C1613]">Mode Lokal</strong> yang cepat dan tetap akurat menggunakan mesin kuliner bawaan.
              </p>
              {isServerKeyActive && (
                <p className="text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  ✓ Kunci Gemini AI server BEMAS aktif dan terlindungi di backend. Anda tetap dapat memasukkan kunci pribadi opsional atau beralih ke Mode Lokal.
                </p>
              )}
              {isEnvKeyActive && (
                <p className="text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  ✓ Kunci bawaan lingkungan aplikasi sedang aktif secara default. Anda tetap dapat memasukkan kunci sendiri atau beralih ke Mode Lokal.
                </p>
              )}
            {hasSavedOrTypedKey && (
              <button
                type="button"
                onClick={handleUseLocalMode}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#EAE0D5] hover:border-[#D9461E]/40 text-[11px] font-semibold text-[#6B5E57] hover:text-[#D9461E] transition-colors cursor-pointer"
              >
                Pakai Mode Lokal
              </button>
            )}
            {canResumeLiveAi && (
              <button
                type="button"
                onClick={handleEnableLiveAi}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:border-emerald-400 text-[11px] font-semibold text-emerald-800 transition-colors cursor-pointer"
              >
                Aktifkan Kembali Live Gemini AI
              </button>
            )}
          </div>

          <div className="pt-1">
            <p className="text-[11px] text-[#6B5E57] mb-3 leading-relaxed">
              💡 <strong className="text-[#1C1613]">Tips AI Studio:</strong> Di Google AI Studio, pilih opsi{' '}
              <strong className="text-[#1C1613]">&quot;Create API key in NEW project&quot;</strong> agar kuota gratis (Free Tier) langsung aktif tanpa perlu kartu kredit.
            </p>
            <div className="flex items-center justify-between gap-3">
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[#D9461E] hover:text-[#C03A16] hover:underline flex items-center gap-1 font-semibold"
              >
                Dapatkan API Key Gratis <ExternalLink className="w-3 h-3" />
              </a>

              <button
                type="submit"
                disabled={isValidating || isSaved}
                className="px-4 py-2 rounded-xl bg-[#1C1613] hover:bg-[#322723] text-white font-bold flex items-center gap-1.5 shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isSaved ? <Check className="w-4 h-4 text-emerald-400" /> : null}
                <span>{isSaved ? 'Tersimpan!' : 'Simpan Kunci'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
