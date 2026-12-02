import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetGeminiModelCache } from '../services/gemini';
import { setServerGeminiConfigured } from '../services/aiPreferences';
import { resetMockApiServer } from './mockApiServer';

beforeEach(() => {
  setServerGeminiConfigured(false);
  resetGeminiModelCache();
  resetMockApiServer();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  setServerGeminiConfigured(false);
  resetGeminiModelCache();
  if (typeof window !== 'undefined' && window.history?.replaceState) {
    window.history.replaceState(null, '', '/');
  }
});

// Mock window.scrollTo and scrollIntoView in jsdom
Object.defineProperty(window, 'scrollTo', {
  value: vi.fn(),
  writable: true,
});

if (typeof window.HTMLElement.prototype.scrollIntoView !== 'function') {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
}
