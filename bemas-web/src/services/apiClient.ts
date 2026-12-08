import { User } from '../types';
import { STORAGE_KEYS, notifyStorageSync, safeGetItem, safeRemoveItem, safeSetItem } from './storage';

// Saat lokal/Docker, kosong ('') agar memakai proxy '/api'.
// Saat deploy ke Vercel nanti, diisi URL backend (mis. https://bemas-api.onrender.com).
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

// 1. Mengambil token JWT dari localStorage (Ingat Saya) atau sessionStorage (sesi tab ini)
export function getAuthToken(): string | null {
  return safeGetItem(STORAGE_KEYS.AUTH_TOKEN, false) || safeGetItem(STORAGE_KEYS.AUTH_TOKEN, true);
}

// 1b. Membaca profil user yang tersimpan selama token JWT ada (verifikasi asli dilakukan oleh /api/v1/auth/me)
export function getStoredSessionUser(): User | null {
  const token = getAuthToken();
  const userJson = safeGetItem(STORAGE_KEYS.CURRENT_USER, false) || safeGetItem(STORAGE_KEYS.CURRENT_USER, true);
  if (!token || !userJson) return null;
  try {
    const parsed = JSON.parse(userJson) as User;
    if (parsed && typeof parsed.id === 'string' && typeof parsed.email === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

// 2. Menyimpan sesi user + token JWT setelah login berhasil dari server
export function saveAuthSession(user: User, token: string, rememberMe: boolean): void {
  // Bersihkan dulu kedua penyimpanan agar tidak ada token ganda yang bentrok
  safeRemoveItem(STORAGE_KEYS.CURRENT_USER, false);
  safeRemoveItem(STORAGE_KEYS.CURRENT_USER, true);
  safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, false);
  safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, true);

  const useSession = !rememberMe;
  safeSetItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user), useSession);
  safeSetItem(STORAGE_KEYS.AUTH_TOKEN, token, useSession);
  notifyStorageSync('auth');
}

// 2b. Memperbarui data profil user di penyimpanan sesi tanpa menghapus token JWT aktif
export function updateStoredSessionUser(user: User): void {
  const hasLocalToken = Boolean(safeGetItem(STORAGE_KEYS.AUTH_TOKEN, false));
  const useSession = !hasLocalToken;
  safeSetItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user), useSession);
  notifyStorageSync('auth');
}

// 2c. Memperbarui profil dan token JWT setelah ganti sandi tanpa memutus sesi aktif
export function refreshAuthSession(user: User, token: string): void {
  const hasLocalToken = Boolean(safeGetItem(STORAGE_KEYS.AUTH_TOKEN, false));
  const useSession = !hasLocalToken;
  safeSetItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user), useSession);
  safeSetItem(STORAGE_KEYS.AUTH_TOKEN, token, useSession);
  notifyStorageSync('auth');
}

// 3. Menghapus sesi saat logout atau token ditolak server (401)
export function clearAuthSession(): void {
  safeRemoveItem(STORAGE_KEYS.CURRENT_USER, false);
  safeRemoveItem(STORAGE_KEYS.CURRENT_USER, true);
  safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, false);
  safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, true);
  notifyStorageSync('auth');
}

// 4. Fungsi utama untuk memanggil semua endpoint Backend (/api/v1/...)
export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});

  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const externalSignal = options.signal;
  const forwardAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', forwardAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      signal: controller.signal
    });

    const json = await response.json().catch(() => null);

    if (
      response.status === 401 &&
      token &&
      token === getAuthToken() &&
      !path.startsWith('/api/v1/auth/login') &&
      !path.startsWith('/api/v1/auth/password')
    ) {
      clearAuthSession();
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data: json as T,
        error: (json && typeof json.error === 'string' && json.error) || `Permintaan gagal (HTTP ${response.status})`
      };
    }

    if (response.status !== 204 && json === null) {
      return {
        ok: false,
        status: response.status,
        error: 'Respons API tidak valid (bukan JSON). Pastikan VITE_API_BASE_URL mengarah ke backend BEMAS.'
      };
    }

    return {
      ok: true,
      status: response.status,
      data: json as T
    };
  } catch (err) {
    const isAborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      error: isAborted
        ? 'Permintaan ke server BEMAS melebihi batas waktu. Silakan coba beberapa saat lagi.'
        : 'Tidak dapat terhubung ke server BEMAS. Pastikan backend sedang berjalan.'
    };
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', forwardAbort);
    }
  }
}