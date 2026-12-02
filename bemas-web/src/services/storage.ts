import {
  AuthResult,
  CulinaryPlace,
  StoredUser,
  User,
  Recipe,
  FavoriteRecipe,
  FavoritePlace,
  IssueReport,
  IssueReportCategory,
  MenuItem
} from '../types';
import { INITIAL_PLACES } from '../data/initialPlaces';
import {
  getGeminiApiKey as getGeminiApiKeyPref,
  getUserGeminiApiKey as getUserGeminiApiKeyPref,
  isGeminiLocalMode as isGeminiLocalModePref,
  isUsingEnvGeminiKey as isUsingEnvGeminiKeyPref,
  setGeminiApiKey as setGeminiApiKeyPref,
  setGeminiLocalMode as setGeminiLocalModePref
} from './aiPreferences';

export const STORAGE_KEYS = {
  USERS: 'bemas_users',
  CURRENT_USER: 'bemas_current_user',
  AUTH_TOKEN: 'bemas_auth_token',
  LOGIN_ATTEMPTS: 'bemas_login_attempts',
  PLACES: 'bemas_places',
  RECIPE_CACHE: 'bemas_recipe_cache',
  GEMINI_API_KEY: 'bemas_gemini_api_key',
  GEMINI_LOCAL_MODE: 'bemas_gemini_local_mode',
  FAVORITE_RECIPES: 'bemas_favorite_recipes',
  FAVORITE_PLACES: 'bemas_favorite_places',
  ISSUE_REPORTS: 'bemas_issue_reports'
} as const;

export const STORAGE_SYNC_EVENT = 'bemas-storage-sync';

export const MAX_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 Menit sesuai NFR-05
export const PBKDF2_ITERATIONS = 100000;
export const DEFAULT_DEMO_PASSWORD = 'Password123!';

const VALID_ROLES = new Set(['user', 'mitra', 'admin']);
const VALID_CATEGORIES: ReadonlyArray<CulinaryPlace['category']> = [
  'Warung Makan',
  'Cafe',
  'Restoran',
  'Street Food',
  'Bakso & Mie'
];
const VALID_PRICE_RANGES: ReadonlyArray<CulinaryPlace['priceRange']> = ['Murah', 'Sedang', 'Mahal'];
const VALID_REPORT_CATEGORIES: ReadonlyArray<IssueReportCategory> = [
  'Bug / Error Aplikasi',
  'Data Kuliner Tidak Akurat',
  'Kendala Resep AI',
  'Kendala Peta / GPS',
  'Saran & Lainnya'
];
const DEFAULT_PLACE_IMAGE =
  'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80';

interface LoginAttemptRecord {
  count: number;
  lastAttemptAt: number;
  lockedUntil?: number;
}

export function notifyStorageSync(scope = 'all'): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT, { detail: { scope } }));
  } catch {
    // ignore event dispatch errors in restricted environments
  }
}

export function safeGetItem(key: string, useSession = false): string | null {
  try {
    const store = useSession ? sessionStorage : localStorage;
    return store.getItem(key);
  } catch {
    return null;
  }
}

export function safeRemoveItem(key: string, useSession = false): void {
  try {
    const store = useSession ? sessionStorage : localStorage;
    store.removeItem(key);
  } catch {
    // ignore storage access errors
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return (
    candidate.name === 'QuotaExceededError' ||
    candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

/**
 * Escape string HTML untuk mencegah injeksi script / DOM XSS (SRS NFR-03 & Security Best Practices)
 */
export function escapeHtml(str: string): string {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Penyimpanan Web Storage dengan proteksi QuotaExceededError / SecurityError dan pembersihan cache otomatis
 */
export function safeSetItem(key: string, value: string, useSession = false): boolean {
  const store = useSession ? sessionStorage : localStorage;
  try {
    store.setItem(key, value);
    return true;
  } catch (e) {
    if (!useSession && isQuotaError(e) && key !== STORAGE_KEYS.RECIPE_CACHE) {
      try {
        // Hapus cache resep non-esensial untuk membebaskan ruang bagi data krusial
        localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);
        localStorage.setItem(key, value);
        return true;
      } catch {
        console.warn('Storage quota completely exhausted');
        return false;
      }
    }
    return false;
  }
}

/**
 * Sanitasi teks input untuk mencegah injeksi HTML / XSS (SRS UC-01 & UC-07)
 * Mempertahankan tanda matematika wajar seperti "Menu cepat < 20 menit" atau "A <3 B" dan kata "Biodata:".
 */
export function sanitizeText(input: string): string {
  if (typeof input !== 'string') return '';
  let clean = input
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // Zero-Width characters
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  // Hilangkan tag HTML lengkap maupun tidak tertutup secara rekursif (mencegah <<SCRIPT>alert(1)<</SCRIPT>)
  let previous: string;
  do {
    previous = clean;
    clean = clean
      .replace(/<+[^<>]*>/gm, '')
      .replace(/<+\/?[a-zA-Z!][a-zA-Z0-9-]*[\s\S]*$/gm, '');
  } while (clean !== previous);

  // Netralkan skema URI berbahaya secara rekursif agar nested javajavascript:script: tidak lolos
  let prevUri: string;
  do {
    prevUri = clean;
    clean = clean
      .replace(/javascript\s*:/gi, '')
      .replace(/\bdata\s*:/gi, '')
      .replace(/vbscript\s*:/gi, '');
  } while (clean !== prevUri);

  return clean.replace(/\s+/g, ' ').trim();
}

/**
 * Validasi format email sesuai standar RFC 5322 praktis (SRS UC-01 Langkah 4b)
 */
export function isValidEmail(email: string): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254 || trimmed.includes('..')) return false;

  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx !== trimmed.lastIndexOf('@')) return false;

  const localPart = trimmed.slice(0, atIdx);
  const domainPart = trimmed.slice(atIdx + 1);
  if (localPart.length > 64 || localPart.startsWith('.') || localPart.endsWith('.')) return false;
  if (domainPart.startsWith('.') || domainPart.endsWith('.')) return false;

  const domainLabels = domainPart.split('.');
  if (domainLabels.length < 2) return false;
  if (domainLabels.some(lbl => !lbl || lbl.startsWith('-') || lbl.endsWith('-'))) {
    return false;
  }

  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return emailRegex.test(trimmed);
}

/**
 * Perbandingan string waktu-konstan untuk verifikasi hash & signature token
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

/**
 * Enkripsi satu arah sinkron (kompatibel mundur untuk pengujian unit sinkron)
 */
export function hashPassword(password: string, salt = 'bemas_itk_2026'): string {
  const cleanSalt = salt.replace(/\$/g, '');
  const combined = `${cleanSalt}:${password}:bemas_pepper_v1`;
  let h1 = 0xdeadbeef ^ combined.length;
  let h2 = 0x41c6ce57 ^ combined.length;

  for (let i = 0; i < combined.length; i++) {
    const ch = combined.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `$2b$10$${cleanSalt}$${hex1}${hex2}`;
}

/**
 * Verifikasi kecocokan kata sandi terhadap hash tersimpan secara waktu-konstan (SRS UC-02 Langkah 4)
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith('$2b$10$')) {
    return false;
  }
  const parts = storedHash.split('$');
  // Format: ['', '2b', '10', '<salt>', '<hash>']
  if (parts.length !== 5) return false;
  const salt = parts[3];
  const expectedHash = hashPassword(password, salt);
  return constantTimeEqual(expectedHash, storedHash);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function generateRandomSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * Enkripsi satu arah kriptografis berbasis Web Crypto PBKDF2-SHA256 dengan CSPRNG Salt (NFR-03)
 */
export async function hashPasswordPbkdf2(
  password: string,
  saltHex?: string,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  const safeSaltHex = (saltHex || generateRandomSaltHex(16)).replace(/\$/g, '');
  const safeIter = Number.isInteger(iterations) && iterations >= 1 ? iterations : PBKDF2_ITERATIONS;
  const subtle = globalThis.crypto?.subtle;

  if (!subtle) {
    return hashPassword(password, safeSaltHex);
  }

  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits'
  ]);
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(safeSaltHex),
      iterations: safeIter,
      hash: 'SHA-256'
    },
    baseKey,
    256
  );
  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return `$pbkdf2-sha256$${safeIter}$${safeSaltHex}$${hashHex}`;
}

/**
 * Verifikasi kata sandi asinkron (mendukung PBKDF2-SHA256 maupun legacy hash sinkron)
 */
export async function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;

  if (storedHash.startsWith('$pbkdf2-sha256$')) {
    const parts = storedHash.split('$');
    // Format: ['', 'pbkdf2-sha256', '<iterations>', '<saltHex>', '<hashHex>']
    if (parts.length !== 5) return false;
    const iterations = Number.parseInt(parts[2], 10);
    const saltHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 1 || !saltHex) return false;
    const expected = await hashPasswordPbkdf2(password, saltHex, iterations);
    return constantTimeEqual(expected, storedHash);
  }

  return verifyPassword(password, storedHash);
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach(b => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(base64Url: string): string {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function signJwtInput(data: string): string {
  const pass1 = hashPassword(data, 'bemas_jwt_sig_v1').split('$').pop() || '';
  const pass2 = hashPassword(`${pass1}:${data}`, 'bemas_jwt_sig_v2').split('$').pop() || '';
  return toBase64Url(`${pass1}${pass2}`);
}

/**
 * Pembangkitan Token Sesi JWT sesuai RFC 7519 NumericDate (detik Unix) (SRS UC-02 Langkah 5 & NFR-04)
 */
export function generateJwtToken(user: User, expiresInMs = 24 * 60 * 60 * 1000): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec =
    expiresInMs < 0
      ? nowSec + Math.floor(expiresInMs / 1000)
      : nowSec + Math.max(1, Math.floor(expiresInMs / 1000));
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      role: user.role,
      iat: nowSec,
      exp: expSec
    })
  );
  const signature = signJwtInput(`${header}.${payload}`);
  return `${header}.${payload}.${signature}`;
}

/**
 * Validasi integritas dan masa berlaku Token Sesi JWT (NFR-04)
 */
export function verifyJwtToken(token: string): {
  valid: boolean;
  payload?: { sub: string; email: string; role: string; iat: number; exp: number };
} {
  if (!token || typeof token !== 'string') return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false };

  const [header, payload, signature] = parts;
  const expectedSig = signJwtInput(`${header}.${payload}`);
  if (!constantTimeEqual(signature, expectedSig)) {
    return { valid: false };
  }

  try {
    const parsedHeader = JSON.parse(fromBase64Url(header));
    if (!parsedHeader || parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'JWT') {
      return { valid: false };
    }
    const decoded = JSON.parse(fromBase64Url(payload));
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !decoded ||
      typeof decoded.exp !== 'number' ||
      !Number.isFinite(decoded.exp) ||
      typeof decoded.iat !== 'number' ||
      !Number.isFinite(decoded.iat) ||
      decoded.exp <= nowSec ||
      typeof decoded.sub !== 'string' ||
      decoded.sub.trim() === '' ||
      typeof decoded.email !== 'string' ||
      decoded.email.trim() === '' ||
      typeof decoded.role !== 'string' ||
      !VALID_ROLES.has(decoded.role)
    ) {
      return { valid: false };
    }
    return { valid: true, payload: decoded };
  } catch {
    return { valid: false };
  }
}

/**
 * Validasi koordinat geografis (Latitude & Longitude)
 * Mendukung parsing angka dan string numerik desimal secara ketat (menolak 0x10 / NaN / Infinity)
 */
export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  if (
    (typeof lat !== 'number' && typeof lat !== 'string') ||
    (typeof lng !== 'number' && typeof lng !== 'string')
  ) {
    return false;
  }

  const decimalPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
  let numLat: number;
  let numLng: number;

  if (typeof lat === 'string') {
    const trimmedLat = lat.trim();
    if (!trimmedLat || !decimalPattern.test(trimmedLat)) return false;
    numLat = Number(trimmedLat);
  } else {
    numLat = lat;
  }

  if (typeof lng === 'string') {
    const trimmedLng = lng.trim();
    if (!trimmedLng || !decimalPattern.test(trimmedLng)) return false;
    numLng = Number(trimmedLng);
  } else {
    numLng = lng;
  }

  return (
    Number.isFinite(numLat) &&
    Number.isFinite(numLng) &&
    numLat >= -90 &&
    numLat <= 90 &&
    numLng >= -180 &&
    numLng <= 180
  );
}

/**
 * Perhitungan jarak spasial Haversine dalam kilometer (SRS UC-04)
 */
export function calculateDistance(lat1: unknown, lon1: unknown, lat2: unknown, lon2: unknown): number {
  if (!isValidCoordinate(lat1, lon1) || !isValidCoordinate(lat2, lon2)) {
    return 0;
  }
  const nLat1 = Number(lat1);
  const nLon1 = Number(lon1);
  const nLat2 = Number(lat2);
  const nLon2 = Number(lon2);

  if (nLat1 === nLat2 && nLon1 === nLon2) {
    return 0;
  }
  const R = 6371; // Radius bumi dalam km
  const dLat = (nLat2 - nLat1) * (Math.PI / 180);
  const dLon = (nLon2 - nLon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(nLat1 * (Math.PI / 180)) *
      Math.cos(nLat2 * (Math.PI / 180)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const clampedA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
  return Math.round(R * c * 10) / 10;
}

/**
 * Menghitung harga menu utama terendah secara konsisten di seluruh aplikasi (Beranda, Resep, Peta, Favorit)
 */
export function getStartingMealPrice(place: CulinaryPlace): number | null {
  const menus = Array.isArray(place?.menuList) ? place.menuList : [];
  const popularPrices = menus
    .filter(m => m && m.isPopular && typeof m.price === 'number' && Number.isFinite(m.price) && m.price > 0)
    .map(m => m.price);
  if (popularPrices.length > 0) return Math.min(...popularPrices);

  const mealPrices = menus
    .filter(m => m && typeof m.price === 'number' && Number.isFinite(m.price) && m.price >= 10000)
    .map(m => m.price);
  if (mealPrices.length > 0) return Math.min(...mealPrices);

  const anyPrices = menus
    .filter(m => m && typeof m.price === 'number' && Number.isFinite(m.price) && m.price > 0)
    .map(m => m.price);
  return anyPrices.length > 0 ? Math.min(...anyPrices) : null;
}

/**
 * Penyaringan daftar tempat kuliner berdasarkan kata kunci, kategori, serta nama menu (SRS UC-04 & Langkah 4a)
 */
export function filterPlaces(
  places: CulinaryPlace[],
  searchQuery: string,
  selectedCategory: string
): CulinaryPlace[] {
  if (!Array.isArray(places)) return [];
  const normalizedQuery = sanitizeText(searchQuery).toLowerCase();
  const normalizedCat = selectedCategory?.trim() || 'Semua';

  return places.filter(place => {
    if (!place || typeof place !== 'object') return false;
    const matchCategory = normalizedCat === 'Semua' || place.category === normalizedCat;
    if (!matchCategory) return false;
    if (!normalizedQuery) return true;

    const menuNames = Array.isArray(place.menuList)
      ? place.menuList.map(m => (m && typeof m.name === 'string' ? m.name : ''))
      : [];

    const haystacks = [
      place.name,
      place.address,
      place.featuredMenu,
      place.category,
      ...menuNames
    ].map(s => (s || '').toLowerCase());

    return haystacks.some(h => h.includes(normalizedQuery));
  });
}

function safePlaceImageUrl(url?: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return DEFAULT_PLACE_IMAGE;
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // fallback below
  }
  return DEFAULT_PLACE_IMAGE;
}

function isValidPlaceRecord(p: unknown): p is CulinaryPlace {
  if (!p || typeof p !== 'object') return false;
  const candidate = p as Partial<CulinaryPlace>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.trim().length > 0 &&
    typeof candidate.name === 'string' &&
    candidate.name.trim().length > 0 &&
    typeof candidate.address === 'string' &&
    isValidCoordinate(candidate.lat, candidate.lng) &&
    Array.isArray(candidate.menuList)
  );
}

// Default Sample Users (disimpan dengan password terenkripsi sesuai NFR-03)
export const DEFAULT_USERS: User[] = [
  {
    id: 'usr-1',
    name: 'Giva Asilah (Mahasiswa)',
    email: 'giva@student.itk.ac.id',
    role: 'user',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=200&q=80',
    createdAt: '2026-09-23'
  },
  {
    id: 'adm-1',
    name: 'Admin BEMAS Pusat',
    email: 'admin@bemas.id',
    role: 'admin',
    avatar: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=200&q=80',
    createdAt: '2026-09-01'
  }
];

function getInitialStoredUsers(): StoredUser[] {
  return DEFAULT_USERS.map(u => ({
    ...u,
    passwordHash: hashPassword(DEFAULT_DEMO_PASSWORD, `salt_${u.id}`)
  }));
}

function stripPasswordHash(stored: StoredUser): User {
  const { passwordHash: _unused, ...publicUser } = stored;
  return publicUser;
}

function validateRegistrationInput(input: {
  name: string;
  email: string;
  password: string;
  confirmPassword?: string;
  role?: 'user' | 'mitra';
  agreeTerms?: boolean;
}): { valid: true; cleanName: string; cleanEmail: string; rawPassword: string; assignedRole: 'user' | 'mitra' } | { valid: false; error: string } {
  if (input.agreeTerms === false) {
    return {
      valid: false,
      error: 'Anda harus menyetujui Ketentuan Layanan & Kebijakan Privasi BEMAS'
    };
  }

  const cleanName = sanitizeText(input.name);
  const cleanEmail = (input.email || '').trim().toLowerCase();
  const rawPassword = input.password || '';
  const assignedRole: 'user' | 'mitra' = input.role === 'mitra' ? 'mitra' : 'user';

  if (!cleanName || cleanName.length < 2) {
    return {
      valid: false,
      error: 'Nama lengkap wajib diisi (minimal 2 karakter)'
    };
  }

  if (cleanName.length > 70) {
    return {
      valid: false,
      error: 'Nama lengkap terlalu panjang (maksimal 70 karakter)'
    };
  }

  if (!cleanEmail || !isValidEmail(cleanEmail)) {
    return {
      valid: false,
      error: 'Format email tidak valid'
    };
  }

  if (rawPassword.trim().length < 8) {
    return {
      valid: false,
      error: 'Kata sandi terlalu pendek (minimal 8 karakter)'
    };
  }

  if (rawPassword.length > 128) {
    return {
      valid: false,
      error: 'Kata sandi terlalu panjang (maksimal 128 karakter)'
    };
  }

  if (input.confirmPassword !== undefined && rawPassword !== input.confirmPassword) {
    return {
      valid: false,
      error: 'Konfirmasi kata sandi tidak cocok'
    };
  }

  return { valid: true, cleanName, cleanEmail, rawPassword, assignedRole };
}

function validateAndSanitizePlaceInput(input: {
  name: string;
  category: CulinaryPlace['category'];
  address: string;
  lat: unknown;
  lng: unknown;
  operatingHours: string;
  featuredMenu: string;
  priceRange: CulinaryPlace['priceRange'];
  phone?: string;
  imageUrl?: string;
  menuList?: Array<{ id?: string; name: string; price: number; description?: string; isPopular?: boolean }>;
  rating?: number;
  reviewsCount?: number;
  isVerified?: boolean;
}):
  | {
      valid: true;
      data: Omit<CulinaryPlace, 'id'>;
    }
  | { valid: false; error: string } {
  const name = sanitizeText(input.name);
  const address = sanitizeText(input.address);
  const operatingHours = sanitizeText(input.operatingHours);
  const featuredMenu = sanitizeText(input.featuredMenu);
  const phone = input.phone ? sanitizeText(input.phone) : undefined;

  if (!name || name.length < 2) {
    return { valid: false, error: 'Nama tempat kuliner wajib diisi (minimal 2 karakter)' };
  }
  if (!address || address.length < 5) {
    return { valid: false, error: 'Alamat lengkap wajib diisi (minimal 5 karakter)' };
  }
  if (!operatingHours) {
    return { valid: false, error: 'Jam operasional wajib diisi' };
  }
  if (!featuredMenu) {
    return { valid: false, error: 'Menu unggulan wajib diisi' };
  }
  if (!isValidCoordinate(input.lat, input.lng)) {
    return {
      valid: false,
      error: 'Format koordinat Latitude (-90 s.d. 90) & Longitude (-180 s.d. 180) tidak valid'
    };
  }

  const category = VALID_CATEGORIES.includes(input.category) ? input.category : 'Warung Makan';
  const priceRange = VALID_PRICE_RANGES.includes(input.priceRange) ? input.priceRange : 'Murah';
  const latNum = Number(String(input.lat).trim());
  const lngNum = Number(String(input.lng).trim());

  const cleanMenus: MenuItem[] = Array.isArray(input.menuList)
    ? input.menuList
        .map((m, idx): MenuItem | null => {
          const cleanMenuName = sanitizeText(m?.name || '');
          const priceNum = Number(m?.price);
          if (!cleanMenuName || !Number.isFinite(priceNum) || priceNum < 0) return null;
          return {
            id: m.id && typeof m.id === 'string' ? m.id : `menu-${Date.now()}-${idx}`,
            name: cleanMenuName,
            price: Math.round(priceNum),
            description: m.description ? sanitizeText(m.description) : undefined,
            isPopular: Boolean(m.isPopular)
          };
        })
        .filter((m): m is MenuItem => m !== null)
    : [];

  if (cleanMenus.length === 0) {
    cleanMenus.push({
      id: `menu-${Date.now()}-0`,
      name: featuredMenu,
      price: priceRange === 'Mahal' ? 65000 : priceRange === 'Sedang' ? 30000 : 18000,
      isPopular: true
    });
  }

  const rating =
    typeof input.rating === 'number' && Number.isFinite(input.rating)
      ? Math.min(5, Math.max(1, Math.round(input.rating * 10) / 10))
      : 4.6;
  const reviewsCount =
    typeof input.reviewsCount === 'number' && Number.isFinite(input.reviewsCount) && input.reviewsCount >= 0
      ? Math.round(input.reviewsCount)
      : 1;

  return {
    valid: true,
    data: {
      name,
      category,
      address,
      lat: latNum,
      lng: lngNum,
      operatingHours,
      phone,
      rating,
      reviewsCount,
      imageUrl: safePlaceImageUrl(input.imageUrl),
      featuredMenu,
      menuList: cleanMenus,
      priceRange,
      isVerified: input.isVerified ?? true,
      deletedAt: null
    }
  };
}

export const storage = {
  // --- Manajemen Data Pengguna (UC-01 & UC-02) ---
  getStoredUsers(): StoredUser[] {
    const data = safeGetItem(STORAGE_KEYS.USERS);
    if (!data) {
      const initial = getInitialStoredUsers();
      safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(initial));
      return initial;
    }
    try {
      const parsed = JSON.parse(data);
      const validUsers = Array.isArray(parsed)
        ? parsed.filter(
            (u): u is StoredUser =>
              Boolean(
                u &&
                  typeof u === 'object' &&
                  typeof u.id === 'string' &&
                  typeof u.email === 'string' &&
                  typeof u.passwordHash === 'string' &&
                  typeof u.role === 'string' &&
                  VALID_ROLES.has(u.role)
              )
          )
        : [];
      if (validUsers.length === 0) {
        const initial = getInitialStoredUsers();
        safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(initial));
        return initial;
      }
      return validUsers;
    } catch {
      const initial = getInitialStoredUsers();
      safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(initial));
      return initial;
    }
  },

  /**
   * UC-01: Registrasi Akun Baru (Sinkron untuk kompatibilitas API & pengujian langsung)
   */
  registerUser(input: {
    name: string;
    email: string;
    password: string;
    confirmPassword?: string;
    role?: 'user' | 'mitra';
    agreeTerms?: boolean;
  }): AuthResult {
    const check = validateRegistrationInput(input);
    if (!check.valid) {
      return { success: false, error: check.error };
    }

    const users = this.getStoredUsers();
    const emailExists = users.some(u => u.email.toLowerCase() === check.cleanEmail);
    if (emailExists) {
      return {
        success: false,
        error: 'Email sudah digunakan'
      };
    }

    const userId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const newStoredUser: StoredUser = {
      id: userId,
      name: check.cleanName,
      email: check.cleanEmail,
      role: check.assignedRole,
      passwordHash: hashPassword(check.rawPassword, `salt_${userId}`),
      createdAt: new Date().toISOString()
    };

    users.push(newStoredUser);
    if (!safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(users))) {
      return {
        success: false,
        error: 'Gagal menyimpan data akun karena penyimpanan perangkat penuh'
      };
    }

    this.saveLoginAttemptRecord(check.cleanEmail, null);
    notifyStorageSync('users');

    return {
      success: true,
      user: stripPasswordHash(newStoredUser)
    };
  },

  /**
   * UC-01: Registrasi Akun Baru dengan Enkripsi PBKDF2-SHA256 Web Crypto (NFR-03)
   */
  async registerUserAsync(input: {
    name: string;
    email: string;
    password: string;
    confirmPassword?: string;
    role?: 'user' | 'mitra';
    agreeTerms?: boolean;
  }): Promise<AuthResult> {
    const check = validateRegistrationInput(input);
    if (!check.valid) {
      return { success: false, error: check.error };
    }

    const users = this.getStoredUsers();
    const emailExists = users.some(u => u.email.toLowerCase() === check.cleanEmail);
    if (emailExists) {
      return {
        success: false,
        error: 'Email sudah digunakan'
      };
    }

    const userId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const passwordHash = await hashPasswordPbkdf2(check.rawPassword);
    const newStoredUser: StoredUser = {
      id: userId,
      name: check.cleanName,
      email: check.cleanEmail,
      role: check.assignedRole,
      passwordHash,
      createdAt: new Date().toISOString()
    };

    users.push(newStoredUser);
    if (!safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(users))) {
      return {
        success: false,
        error: 'Gagal menyimpan data akun karena penyimpanan perangkat penuh'
      };
    }

    this.saveLoginAttemptRecord(check.cleanEmail, null);
    notifyStorageSync('users');

    return {
      success: true,
      user: stripPasswordHash(newStoredUser)
    };
  },

  getLoginAttemptRecord(email: string): LoginAttemptRecord {
    const key = (email || '').trim().toLowerCase();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return { count: 0, lastAttemptAt: 0 };
    }
    const raw = safeGetItem(STORAGE_KEYS.LOGIN_ATTEMPTS);
    if (!raw) return { count: 0, lastAttemptAt: 0 };
    try {
      const map = JSON.parse(raw);
      if (map && typeof map === 'object' && !Array.isArray(map) && Object.prototype.hasOwnProperty.call(map, key)) {
        const val = map[key];
        if (val && typeof val === 'object' && typeof val.count === 'number' && Number.isFinite(val.count)) {
          const safeCount = Math.max(0, Math.floor(val.count));
          const safeLastAttempt =
            typeof val.lastAttemptAt === 'number' && Number.isFinite(val.lastAttemptAt) ? val.lastAttemptAt : 0;
          const safeLockedUntil =
            typeof val.lockedUntil === 'number' && Number.isFinite(val.lockedUntil) ? val.lockedUntil : undefined;

          const now = Date.now();
          if (!safeLockedUntil && safeLastAttempt > 0 && now - safeLastAttempt > LOCKOUT_DURATION_MS) {
            return { count: 0, lastAttemptAt: 0 };
          }

          return {
            count: safeCount,
            lastAttemptAt: safeLastAttempt,
            lockedUntil: safeLockedUntil
          };
        }
      }
      return { count: 0, lastAttemptAt: 0 };
    } catch {
      return { count: 0, lastAttemptAt: 0 };
    }
  },

  saveLoginAttemptRecord(email: string, record: LoginAttemptRecord | null): void {
    const key = (email || '').trim().toLowerCase();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return;
    }
    const raw = safeGetItem(STORAGE_KEYS.LOGIN_ATTEMPTS);
    const map: Record<string, LoginAttemptRecord> = Object.create(null);
    const now = Date.now();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const k of Object.keys(parsed)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
            const entry = parsed[k];
            if (!entry || typeof entry !== 'object') continue;
            const expiredLock =
              typeof entry.lockedUntil === 'number' && entry.lockedUntil <= now;
            const staleAttempt =
              !entry.lockedUntil &&
              typeof entry.lastAttemptAt === 'number' &&
              now - entry.lastAttemptAt > LOCKOUT_DURATION_MS;
            if (!expiredLock && !staleAttempt) {
              map[k] = entry;
            }
          }
        }
      } catch {
        // ignore parsing error
      }
    }
    if (record === null) {
      delete map[key];
    } else {
      map[key] = record;
    }

    const keys = Object.keys(map);
    if (keys.length > 100) {
      keys
        .sort((a, b) => (map[a].lastAttemptAt || 0) - (map[b].lastAttemptAt || 0))
        .slice(0, keys.length - 100)
        .forEach(oldKey => {
          delete map[oldKey];
        });
    }

    safeSetItem(STORAGE_KEYS.LOGIN_ATTEMPTS, JSON.stringify(map));
  },

  /**
   * UC-02: Login Akun & NFR-05: Blokir sementara setelah 5 kali gagal login berturut-turut
   */
  authenticateUser(
    email: string,
    password: string,
    options?: { rememberMe?: boolean }
  ): AuthResult {
    const cleanEmail = (email || '').trim().toLowerCase();
    const rawPassword = password || '';

    if (!cleanEmail || !rawPassword.trim()) {
      return {
        success: false,
        error: 'Email dan kata sandi wajib diisi'
      };
    }

    if (!isValidEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Format email tidak valid'
      };
    }

    const now = Date.now();
    const attempt = this.getLoginAttemptRecord(cleanEmail);

    // Cek apakah akun masih dalam masa blokir sementara (NFR-05)
    if (attempt.lockedUntil && attempt.lockedUntil > now) {
      return {
        success: false,
        error:
          'Akun diblokir sementara karena 5 kali percobaan login yang gagal berturut-turut. Silakan coba lagi nanti.',
        remainingAttempts: 0,
        lockedUntil: attempt.lockedUntil
      };
    }

    // Reset counter jika masa blokir sudah berakhir
    const activeCount = attempt.lockedUntil && attempt.lockedUntil <= now ? 0 : attempt.count;

    const users = this.getStoredUsers();
    const matchedUser = users.find(u => u.email.toLowerCase() === cleanEmail);
    const isPasswordValid = matchedUser
      ? verifyPassword(rawPassword, matchedUser.passwordHash)
      : false;

    if (!matchedUser || !isPasswordValid) {
      const nextCount = activeCount + 1;
      if (nextCount >= MAX_LOGIN_ATTEMPTS) {
        const lockedUntil = now + LOCKOUT_DURATION_MS;
        this.saveLoginAttemptRecord(cleanEmail, {
          count: nextCount,
          lastAttemptAt: now,
          lockedUntil
        });
        return {
          success: false,
          error:
            'Akun diblokir sementara karena 5 kali percobaan login yang gagal berturut-turut. Silakan coba lagi nanti.',
          remainingAttempts: 0,
          lockedUntil
        };
      }

      this.saveLoginAttemptRecord(cleanEmail, {
        count: nextCount,
        lastAttemptAt: now
      });

      return {
        success: false,
        error: 'Email atau password salah',
        remainingAttempts: MAX_LOGIN_ATTEMPTS - nextCount
      };
    }

    // Login berhasil -> Bersihkan catatan gagal & buat sesi JWT (NFR-04)
    this.saveLoginAttemptRecord(cleanEmail, null);
    const publicUser = stripPasswordHash(matchedUser);
    const token = generateJwtToken(publicUser);
    this.setCurrentUser(publicUser, token, options?.rememberMe ?? true);

    return {
      success: true,
      user: publicUser,
      token
    };
  },

  /**
   * UC-02: Login Akun Asinkron dengan Verifikasi PBKDF2-SHA256 & Migrasi Hash Otomatis
   */
  async authenticateUserAsync(
    email: string,
    password: string,
    options?: { rememberMe?: boolean }
  ): Promise<AuthResult> {
    const cleanEmail = (email || '').trim().toLowerCase();
    const rawPassword = password || '';

    if (!cleanEmail || !rawPassword.trim()) {
      return {
        success: false,
        error: 'Email dan kata sandi wajib diisi'
      };
    }

    if (!isValidEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Format email tidak valid'
      };
    }

    const now = Date.now();
    const attempt = this.getLoginAttemptRecord(cleanEmail);

    if (attempt.lockedUntil && attempt.lockedUntil > now) {
      return {
        success: false,
        error:
          'Akun diblokir sementara karena 5 kali percobaan login yang gagal berturut-turut. Silakan coba lagi nanti.',
        remainingAttempts: 0,
        lockedUntil: attempt.lockedUntil
      };
    }

    const activeCount = attempt.lockedUntil && attempt.lockedUntil <= now ? 0 : attempt.count;
    const users = this.getStoredUsers();
    const matchedIdx = users.findIndex(u => u.email.toLowerCase() === cleanEmail);
    const matchedUser = matchedIdx >= 0 ? users[matchedIdx] : undefined;

    const isPasswordValid = matchedUser
      ? await verifyPasswordAsync(rawPassword, matchedUser.passwordHash)
      : false;

    if (!matchedUser || !isPasswordValid) {
      const nextCount = activeCount + 1;
      if (nextCount >= MAX_LOGIN_ATTEMPTS) {
        const lockedUntil = now + LOCKOUT_DURATION_MS;
        this.saveLoginAttemptRecord(cleanEmail, {
          count: nextCount,
          lastAttemptAt: now,
          lockedUntil
        });
        return {
          success: false,
          error:
            'Akun diblokir sementara karena 5 kali percobaan login yang gagal berturut-turut. Silakan coba lagi nanti.',
          remainingAttempts: 0,
          lockedUntil
        };
      }

      this.saveLoginAttemptRecord(cleanEmail, {
        count: nextCount,
        lastAttemptAt: now
      });

      return {
        success: false,
        error: 'Email atau password salah',
        remainingAttempts: MAX_LOGIN_ATTEMPTS - nextCount
      };
    }

    // Upgrade transparan hash legacy menjadi PBKDF2-SHA256 saat login berhasil
    if (!matchedUser.passwordHash.startsWith('$pbkdf2-sha256$')) {
      try {
        users[matchedIdx] = {
          ...matchedUser,
          passwordHash: await hashPasswordPbkdf2(rawPassword)
        };
        safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(users));
      } catch {
        // pertahankan login bila Web Crypto tidak tersedia
      }
    }

    this.saveLoginAttemptRecord(cleanEmail, null);
    const publicUser = stripPasswordHash(matchedUser);
    const token = generateJwtToken(publicUser);
    this.setCurrentUser(publicUser, token, options?.rememberMe ?? true);

    return {
      success: true,
      user: publicUser,
      token
    };
  },

  /**
   * Mengambil sesi pengguna aktif yang tervalidasi token JWT-nya (mendukung localStorage & sessionStorage).
   * Tidak melakukan auto-login tersembunyi jika pengguna belum login atau sudah logout.
   */
  getCurrentUser(): User | null {
    let userJson = safeGetItem(STORAGE_KEYS.CURRENT_USER, false);
    let token = safeGetItem(STORAGE_KEYS.AUTH_TOKEN, false);

    if (!userJson || !token) {
      userJson = safeGetItem(STORAGE_KEYS.CURRENT_USER, true);
      token = safeGetItem(STORAGE_KEYS.AUTH_TOKEN, true);
    }

    if (!userJson || !token) {
      return null;
    }

    try {
      const user = JSON.parse(userJson) as User;
      const verification = verifyJwtToken(token);
      if (
        !verification.valid ||
        !verification.payload ||
        !user ||
        typeof user !== 'object' ||
        verification.payload.sub !== user.id ||
        verification.payload.email !== user.email ||
        verification.payload.role !== user.role
      ) {
        this.logoutUser();
        return null;
      }

      // Pastikan apabila user terdaftar di store lokal, perannya sinkron dengan token
      const rawUsers = safeGetItem(STORAGE_KEYS.USERS);
      if (rawUsers) {
        try {
          const parsedUsers = JSON.parse(rawUsers);
          if (Array.isArray(parsedUsers)) {
            const storedMatch = parsedUsers.find(
              u => u && typeof u === 'object' && u.id === user.id
            ) as StoredUser | undefined;
            if (storedMatch && storedMatch.role !== verification.payload.role) {
              this.logoutUser();
              return null;
            }
          }
        } catch {
          // ignore
        }
      }

      return user;
    } catch {
      this.logoutUser();
      return null;
    }
  },

  getAuthToken(): string | null {
    const user = this.getCurrentUser();
    if (!user) return null;
    return safeGetItem(STORAGE_KEYS.AUTH_TOKEN, false) || safeGetItem(STORAGE_KEYS.AUTH_TOKEN, true);
  },

  setCurrentUser(user: User | null, token?: string, rememberMe = true): void {
    if (user) {
      const jwt = token || generateJwtToken(user);
      const useSession = !rememberMe;
      safeRemoveItem(STORAGE_KEYS.CURRENT_USER, !useSession);
      safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, !useSession);
      safeSetItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user), useSession);
      safeSetItem(STORAGE_KEYS.AUTH_TOKEN, jwt, useSession);
      notifyStorageSync('auth');
    } else {
      this.logoutUser();
    }
  },

  logoutUser(): void {
    safeRemoveItem(STORAGE_KEYS.CURRENT_USER, false);
    safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, false);
    safeRemoveItem(STORAGE_KEYS.CURRENT_USER, true);
    safeRemoveItem(STORAGE_KEYS.AUTH_TOKEN, true);
    notifyStorageSync('auth');
  },

  // --- Lokasi Tempat Kuliner (UC-04, FR-08, FR-09, FR-10) ---
  getAllPlacesForAdmin(): CulinaryPlace[] {
    const data = safeGetItem(STORAGE_KEYS.PLACES);
    if (!data) {
      safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(INITIAL_PLACES));
      return INITIAL_PLACES;
    }
    try {
      const parsed = JSON.parse(data);
      const validPlaces = Array.isArray(parsed) ? parsed.filter(isValidPlaceRecord) : [];
      if (validPlaces.length === 0) {
        safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(INITIAL_PLACES));
        return INITIAL_PLACES;
      }
      return validPlaces;
    } catch {
      safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(INITIAL_PLACES));
      return INITIAL_PLACES;
    }
  },

  getPlaces(): CulinaryPlace[] {
    return this.getAllPlacesForAdmin().filter(place => !place.deletedAt);
  },

  /**
   * FR-08 / UC-08: Tambah Data Kuliner Baru (Khusus Admin)
   */
  createCulinaryPlace(input: {
    name: string;
    category: CulinaryPlace['category'];
    address: string;
    lat: unknown;
    lng: unknown;
    operatingHours: string;
    featuredMenu: string;
    priceRange: CulinaryPlace['priceRange'];
    phone?: string;
    imageUrl?: string;
    menuList?: Array<{ id?: string; name: string; price: number; description?: string; isPopular?: boolean }>;
    isVerified?: boolean;
  }): { success: boolean; place?: CulinaryPlace; error?: string } {
    const current = this.getCurrentUser();
    if (!current || current.role !== 'admin') {
      return {
        success: false,
        error: 'Akses ditolak: hanya Admin yang dapat menambahkan data kuliner'
      };
    }

    const validated = validateAndSanitizePlaceInput(input);
    if (!validated.valid) {
      return { success: false, error: validated.error };
    }

    const allPlaces = this.getAllPlacesForAdmin();
    const newPlace: CulinaryPlace = {
      id: `place-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ...validated.data
    };

    const nextPlaces = [newPlace, ...allPlaces];
    if (!safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(nextPlaces))) {
      return {
        success: false,
        error: 'Gagal menyimpan data kuliner karena penyimpanan penuh'
      };
    }

    notifyStorageSync('places');
    return { success: true, place: newPlace };
  },

  /**
   * FR-09 / UC-09: Perbarui Data Kuliner (Khusus Admin)
   */
  updateCulinaryPlace(
    id: string,
    updates: {
      name: string;
      category: CulinaryPlace['category'];
      address: string;
      lat: unknown;
      lng: unknown;
      operatingHours: string;
      featuredMenu: string;
      priceRange: CulinaryPlace['priceRange'];
      phone?: string;
      imageUrl?: string;
      menuList?: Array<{ id?: string; name: string; price: number; description?: string; isPopular?: boolean }>;
      isVerified?: boolean;
    }
  ): { success: boolean; place?: CulinaryPlace; error?: string } {
    const current = this.getCurrentUser();
    if (!current || current.role !== 'admin') {
      return {
        success: false,
        error: 'Akses ditolak: hanya Admin yang dapat memperbarui data kuliner'
      };
    }

    const allPlaces = this.getAllPlacesForAdmin();
    const targetIndex = allPlaces.findIndex(p => p.id === id && !p.deletedAt);
    if (targetIndex < 0) {
      return {
        success: false,
        error: 'Data tidak ditemukan'
      };
    }

    const existing = allPlaces[targetIndex];
    const validated = validateAndSanitizePlaceInput({
      ...updates,
      rating: existing.rating,
      reviewsCount: existing.reviewsCount
    });
    if (!validated.valid) {
      return { success: false, error: validated.error };
    }

    const updatedPlace: CulinaryPlace = {
      ...existing,
      ...validated.data,
      id: existing.id,
      deletedAt: null
    };

    const nextPlaces = [...allPlaces];
    nextPlaces[targetIndex] = updatedPlace;

    if (!safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(nextPlaces))) {
      return {
        success: false,
        error: 'Gagal memperbarui data kuliner karena penyimpanan penuh'
      };
    }

    // Sinkronkan juga salinan pada favorit pengguna jika tempat tersebut sudah disimpan
    const rawFavs = safeGetItem(STORAGE_KEYS.FAVORITE_PLACES);
    if (rawFavs) {
      try {
        const parsedFavs = JSON.parse(rawFavs);
        if (Array.isArray(parsedFavs)) {
          const syncedFavs = parsedFavs.map((f: FavoritePlace) =>
            f && (f.placeId === id || f.place?.id === id)
              ? { ...f, place: updatedPlace }
              : f
          );
          safeSetItem(STORAGE_KEYS.FAVORITE_PLACES, JSON.stringify(syncedFavs));
        }
      } catch {
        // ignore favorite sync failure
      }
    }

    notifyStorageSync('places');
    return { success: true, place: updatedPlace };
  },

  /**
   * FR-10 / UC-10: Hapus Data Kuliner dengan Soft Delete (Khusus Admin)
   */
  softDeleteCulinaryPlace(id: string): { success: boolean; error?: string } {
    const current = this.getCurrentUser();
    if (!current || current.role !== 'admin') {
      return {
        success: false,
        error: 'Akses ditolak: hanya Admin yang dapat menghapus data kuliner'
      };
    }

    const allPlaces = this.getAllPlacesForAdmin();
    const targetIndex = allPlaces.findIndex(p => p.id === id && !p.deletedAt);
    if (targetIndex < 0) {
      return {
        success: false,
        error: 'Data tidak ditemukan'
      };
    }

    const nextPlaces = [...allPlaces];
    nextPlaces[targetIndex] = {
      ...nextPlaces[targetIndex],
      deletedAt: new Date().toISOString()
    };

    if (!safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(nextPlaces))) {
      return {
        success: false,
        error: 'Gagal menghapus data kuliner'
      };
    }

    notifyStorageSync('places');
    return { success: true };
  },

  /**
   * Pemulihan data kuliner yang terhapus lunak (SRS UCD-10 Soft Delete)
   */
  restoreCulinaryPlace(id: string): { success: boolean; place?: CulinaryPlace; error?: string } {
    const current = this.getCurrentUser();
    if (!current || current.role !== 'admin') {
      return {
        success: false,
        error: 'Akses ditolak: hanya Admin yang dapat memulihkan data kuliner'
      };
    }

    const allPlaces = this.getAllPlacesForAdmin();
    const targetIndex = allPlaces.findIndex(p => p.id === id);
    if (targetIndex < 0) {
      return {
        success: false,
        error: 'Data tidak ditemukan'
      };
    }

    const restoredPlace: CulinaryPlace = {
      ...allPlaces[targetIndex],
      deletedAt: null
    };
    const nextPlaces = [...allPlaces];
    nextPlaces[targetIndex] = restoredPlace;

    if (!safeSetItem(STORAGE_KEYS.PLACES, JSON.stringify(nextPlaces))) {
      return {
        success: false,
        error: 'Gagal memulihkan data kuliner'
      };
    }

    notifyStorageSync('places');
    return { success: true, place: restoredPlace };
  },

  // --- Laporan Kendala / Bug (FR-07 / UC-07) ---
  getIssueReports(filter?: { userId?: string; email?: string }): IssueReport[] {
    const raw = safeGetItem(STORAGE_KEYS.ISSUE_REPORTS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const valid = parsed.filter(
        (r): r is IssueReport =>
          Boolean(
            r &&
              typeof r === 'object' &&
              typeof r.id === 'string' &&
              typeof r.name === 'string' &&
              typeof r.email === 'string' &&
              typeof r.description === 'string' &&
              typeof r.status === 'string'
          )
      );

      const filtered = valid.filter(r => {
        if (filter?.userId && r.userId === filter.userId) return true;
        if (filter?.email && r.email.toLowerCase() === filter.email.trim().toLowerCase()) return true;
        return !filter?.userId && !filter?.email;
      });

      return filtered.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    } catch {
      return [];
    }
  },

  submitIssueReport(input: {
    name: string;
    email: string;
    category: IssueReportCategory;
    subject: string;
    description: string;
    userId?: string | null;
  }): { success: boolean; report?: IssueReport; error?: string } {
    const cleanName = sanitizeText(input.name);
    const cleanEmail = (input.email || '').trim().toLowerCase();
    const cleanSubject = sanitizeText(input.subject);
    const cleanDescription = sanitizeText(input.description);
    const category = VALID_REPORT_CATEGORIES.includes(input.category)
      ? input.category
      : 'Bug / Error Aplikasi';

    if (!cleanDescription) {
      return {
        success: false,
        error: 'Deskripsi kendala wajib diisi'
      };
    }

    if (cleanDescription.length > 2000) {
      return {
        success: false,
        error: 'Deskripsi kendala terlalu panjang (maksimal 2000 karakter)'
      };
    }

    if (!cleanName || cleanName.length < 2) {
      return {
        success: false,
        error: 'Nama pelapor wajib diisi (minimal 2 karakter)'
      };
    }

    if (cleanName.length > 70) {
      return {
        success: false,
        error: 'Nama pelapor terlalu panjang (maksimal 70 karakter)'
      };
    }

    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Format email tidak valid'
      };
    }

    if (!cleanSubject || cleanSubject.length < 3) {
      return {
        success: false,
        error: 'Subjek kendala wajib diisi (minimal 3 karakter)'
      };
    }

    if (cleanSubject.length > 120) {
      return {
        success: false,
        error: 'Subjek kendala terlalu panjang (maksimal 120 karakter)'
      };
    }

    const nowIso = new Date().toISOString();
    const newReport: IssueReport = {
      id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: input.userId || null,
      name: cleanName,
      email: cleanEmail,
      category,
      subject: cleanSubject,
      description: cleanDescription,
      status: 'Baru',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const existing = this.getIssueReports();
    const nextReports = [newReport, ...existing];
    if (!safeSetItem(STORAGE_KEYS.ISSUE_REPORTS, JSON.stringify(nextReports))) {
      return {
        success: false,
        error: 'Gagal mengirim laporan karena penyimpanan penuh'
      };
    }

    notifyStorageSync('reports');
    return { success: true, report: newReport };
  },

  // --- Gemini API Key & Mode Lokal (UC-03) ---
  isGeminiLocalMode(): boolean {
    return isGeminiLocalModePref();
  },

  setGeminiLocalMode(enabled: boolean): void {
    setGeminiLocalModePref(enabled);
  },

  getUserGeminiApiKey(): string {
    return getUserGeminiApiKeyPref();
  },

  isUsingEnvGeminiKey(): boolean {
    return isUsingEnvGeminiKeyPref();
  },

  getGeminiApiKey(): string {
    return getGeminiApiKeyPref();
  },

  setGeminiApiKey(key: string): void {
    setGeminiApiKeyPref(key);
  },

  // --- Resep Favorit (FR-05 / UC-05) ---
  getFavoriteRecipes(userId: string): Recipe[] {
    if (!userId || typeof userId !== 'string') return [];
    const raw = safeGetItem(STORAGE_KEYS.FAVORITE_RECIPES);
    if (!raw) return [];
    try {
      const records = JSON.parse(raw) as FavoriteRecipe[];
      if (!Array.isArray(records)) return [];
      return records
        .filter(r => r && r.userId === userId && r.recipe && typeof r.recipe.id === 'string')
        .map(r => r.recipe);
    } catch {
      return [];
    }
  },

  isRecipeFavorited(userId: string, recipeId: string): boolean {
    if (!userId || !recipeId) return false;
    const favorites = this.getFavoriteRecipes(userId);
    return favorites.some(r => r.id === recipeId);
  },

  toggleFavoriteRecipe(userId: string, recipe: Recipe): { favorited: boolean; recipe: Recipe } {
    if (!userId || typeof userId !== 'string' || userId.trim() === '') {
      throw new Error('Silakan login terlebih dahulu untuk menyimpan resep favorit');
    }
    const current = this.getCurrentUser();
    if (!current || current.id !== userId) {
      throw new Error('Silakan login terlebih dahulu untuk menyimpan resep favorit');
    }
    if (!recipe || typeof recipe !== 'object' || !recipe.id || typeof recipe.id !== 'string') {
      throw new Error('Data resep tidak valid');
    }

    const raw = safeGetItem(STORAGE_KEYS.FAVORITE_RECIPES);
    let records: FavoriteRecipe[] = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          records = parsed.filter((r): r is FavoriteRecipe => Boolean(r && typeof r === 'object'));
        }
      } catch {
        records = [];
      }
    }

    const matchesTarget = (r: FavoriteRecipe) =>
      r && r.userId === userId && (r.recipeId === recipe.id || r.recipe?.id === recipe.id);

    if (records.some(matchesTarget)) {
      const remaining = records.filter(r => !matchesTarget(r));
      if (!safeSetItem(STORAGE_KEYS.FAVORITE_RECIPES, JSON.stringify(remaining))) {
        throw new Error('Gagal memperbarui daftar favorit karena penyimpanan penuh');
      }
      notifyStorageSync('favorites');
      return { favorited: false, recipe };
    } else {
      const clonedRecipe: Recipe = JSON.parse(JSON.stringify(recipe));
      const newFavorite: FavoriteRecipe = {
        id: `fav-rec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        userId,
        recipeId: recipe.id,
        recipe: clonedRecipe,
        savedAt: Date.now()
      };
      records.push(newFavorite);
      if (!safeSetItem(STORAGE_KEYS.FAVORITE_RECIPES, JSON.stringify(records))) {
        throw new Error('Gagal menyimpan resep favorit karena penyimpanan penuh');
      }
      notifyStorageSync('favorites');
      return { favorited: true, recipe: clonedRecipe };
    }
  },

  /**
   * Menghapus resep dari daftar favorit secara idempotent (kebal double-click race condition)
   */
  removeFavoriteRecipe(userId: string, recipeId: string): boolean {
    if (!userId || !recipeId) return false;
    const current = this.getCurrentUser();
    if (!current || current.id !== userId) return false;
    const raw = safeGetItem(STORAGE_KEYS.FAVORITE_RECIPES);
    if (!raw) return false;
    try {
      const records = JSON.parse(raw);
      if (!Array.isArray(records)) return false;
      const filtered = records.filter(
        (r: FavoriteRecipe) =>
          !(r && r.userId === userId && (r.recipeId === recipeId || r.recipe?.id === recipeId))
      );
      if (filtered.length !== records.length) {
        if (!safeSetItem(STORAGE_KEYS.FAVORITE_RECIPES, JSON.stringify(filtered))) {
          return false;
        }
        notifyStorageSync('favorites');
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },

  // --- Tempat Kuliner Favorit (FR-06 / UC-06) ---
  getFavoritePlaces(userId: string): CulinaryPlace[] {
    if (!userId || typeof userId !== 'string') return [];
    const raw = safeGetItem(STORAGE_KEYS.FAVORITE_PLACES);
    if (!raw) return [];
    try {
      const records = JSON.parse(raw) as FavoritePlace[];
      if (!Array.isArray(records)) return [];
      return records
        .filter(p => p && p.userId === userId && p.place && typeof p.place.id === 'string')
        .map(p => p.place);
    } catch {
      return [];
    }
  },

  isPlaceFavorited(userId: string, placeId: string): boolean {
    if (!userId || !placeId) return false;
    const favorites = this.getFavoritePlaces(userId);
    return favorites.some(p => p.id === placeId);
  },

  toggleFavoritePlace(userId: string, place: CulinaryPlace): { favorited: boolean; place: CulinaryPlace } {
    if (!userId || typeof userId !== 'string' || userId.trim() === '') {
      throw new Error('Silakan login terlebih dahulu untuk menyimpan lokasi favorit');
    }
    const current = this.getCurrentUser();
    if (!current || current.id !== userId) {
      throw new Error('Silakan login terlebih dahulu untuk menyimpan lokasi favorit');
    }
    if (!place || typeof place !== 'object' || !place.id || typeof place.id !== 'string') {
      throw new Error('Data tempat kuliner tidak valid');
    }

    const raw = safeGetItem(STORAGE_KEYS.FAVORITE_PLACES);
    let records: FavoritePlace[] = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          records = parsed.filter((p): p is FavoritePlace => Boolean(p && typeof p === 'object'));
        }
      } catch {
        records = [];
      }
    }

    const matchesTarget = (p: FavoritePlace) =>
      p && p.userId === userId && (p.placeId === place.id || p.place?.id === place.id);

    if (records.some(matchesTarget)) {
      const remaining = records.filter(p => !matchesTarget(p));
      if (!safeSetItem(STORAGE_KEYS.FAVORITE_PLACES, JSON.stringify(remaining))) {
        throw new Error('Gagal memperbarui lokasi favorit karena penyimpanan penuh');
      }
      notifyStorageSync('favorites');
      return { favorited: false, place };
    } else {
      const clonedPlace: CulinaryPlace = JSON.parse(JSON.stringify(place));
      const newFavorite: FavoritePlace = {
        id: `fav-place-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        userId,
        placeId: place.id,
        place: clonedPlace,
        savedAt: Date.now()
      };
      records.push(newFavorite);
      if (!safeSetItem(STORAGE_KEYS.FAVORITE_PLACES, JSON.stringify(records))) {
        throw new Error('Gagal menyimpan lokasi favorit karena penyimpanan penuh');
      }
      notifyStorageSync('favorites');
      return { favorited: true, place: clonedPlace };
    }
  },

  /**
   * Menghapus tempat kuliner dari favorit secara idempotent (kebal double-click race condition)
   */
  removeFavoritePlace(userId: string, placeId: string): boolean {
    if (!userId || !placeId) return false;
    const current = this.getCurrentUser();
    if (!current || current.id !== userId) return false;
    const raw = safeGetItem(STORAGE_KEYS.FAVORITE_PLACES);
    if (!raw) return false;
    try {
      const records = JSON.parse(raw);
      if (!Array.isArray(records)) return false;
      const filtered = records.filter(
        (p: FavoritePlace) =>
          !(p && p.userId === userId && (p.placeId === placeId || p.place?.id === placeId))
      );
      if (filtered.length !== records.length) {
        if (!safeSetItem(STORAGE_KEYS.FAVORITE_PLACES, JSON.stringify(filtered))) {
          return false;
        }
        notifyStorageSync('favorites');
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
};
