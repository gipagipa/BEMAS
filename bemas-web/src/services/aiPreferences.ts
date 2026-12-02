import { User } from '../types';
import {
  STORAGE_KEYS,
  notifyStorageSync,
  safeGetItem,
  safeRemoveItem,
  safeSetItem
} from './storage';

export const DEMO_LOGIN_PASSWORD = 'Password123!';

export const DEMO_ACCOUNTS: User[] = [
  {
    id: 'usr-1',
    name: 'Giva Asilah (Mahasiswa)',
    email: 'giva@student.itk.ac.id',
    role: 'user',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=200&q=80',
    createdAt: '2026-09-23'
  },
  {
    id: 'usr-pro-1',
    name: 'Rina Mahasiswa (Pro 1)',
    email: 'pro1@student.itk.ac.id',
    role: 'user',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
    createdAt: '2026-09-25'
  },
  {
    id: 'usr-pro-2',
    name: 'Dimas Kos (Pro 2)',
    email: 'pro2@student.itk.ac.id',
    role: 'user',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=200&q=80',
    createdAt: '2026-09-26'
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

let serverAiConfigured = false;

export function isServerGeminiConfigured(): boolean {
  return serverAiConfigured;
}

export function setServerGeminiConfigured(configured: boolean): void {
  const next = Boolean(configured);
  if (serverAiConfigured !== next) {
    serverAiConfigured = next;
    notifyStorageSync('apikey');
  }
}

export function isGeminiLocalMode(): boolean {
  return safeGetItem(STORAGE_KEYS.GEMINI_LOCAL_MODE) === 'true';
}

export function setGeminiLocalMode(enabled: boolean): void {
  if (enabled) {
    safeSetItem(STORAGE_KEYS.GEMINI_LOCAL_MODE, 'true');
    safeRemoveItem(STORAGE_KEYS.GEMINI_API_KEY);
  } else {
    safeSetItem(STORAGE_KEYS.GEMINI_LOCAL_MODE, 'false');
  }
  safeRemoveItem(STORAGE_KEYS.RECIPE_CACHE);
  notifyStorageSync('apikey');
}

export function getUserGeminiApiKey(): string {
  const fromStorage = safeGetItem(STORAGE_KEYS.GEMINI_API_KEY);
  return fromStorage ? fromStorage.trim() : '';
}

export function isUsingEnvGeminiKey(): boolean {
  return false;
}

export function getGeminiApiKey(): string {
  if (isGeminiLocalMode()) {
    return '';
  }
  const fromStorage = safeGetItem(STORAGE_KEYS.GEMINI_API_KEY);
  if (fromStorage && fromStorage.trim().length > 0) {
    return fromStorage.trim();
  }
  return '';
}

export function setGeminiApiKey(key: string): void {
  const clean = (key || '').trim();
  if (clean) {
    safeSetItem(STORAGE_KEYS.GEMINI_LOCAL_MODE, 'false');
    safeSetItem(STORAGE_KEYS.GEMINI_API_KEY, clean);
  } else {
    safeRemoveItem(STORAGE_KEYS.GEMINI_API_KEY);
  }
  notifyStorageSync('apikey');
}

export function hasActiveGeminiConnection(): boolean {
  return !isGeminiLocalMode() && (Boolean(getGeminiApiKey()) || isServerGeminiConfigured());
}
