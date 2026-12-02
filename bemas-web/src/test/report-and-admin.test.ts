import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DEMO_PASSWORD,
  DEFAULT_USERS,
  STORAGE_KEYS,
  generateJwtToken,
  hashPasswordPbkdf2,
  sanitizeText,
  storage,
  verifyJwtToken,
  verifyPasswordAsync,
} from '../services/storage';
import {
  buildIngredientSceneSvgDataUrl,
  ensureRecipeDetails,
  generateRecipesWithAI,
  getCachedRecipes,
  getRecipeCacheKey,
  isGenericCameraFileName,
  isNonEdibleItem,
  saveCachedRecipes,
} from '../services/gemini';
import { isNonEdibleChatPrompt } from '../services/agentChat';
import type { Recipe } from '../types';

async function loginAsAdmin() {
  const result = await storage.authenticateUserAsync('admin@bemas.id', DEFAULT_DEMO_PASSWORD, {
    rememberMe: true,
  });
  expect(result.success).toBe(true);
  expect(result.user?.role).toBe('admin');
  return result.user!;
}

async function loginAsUser() {
  const result = await storage.authenticateUserAsync('giva@student.itk.ac.id', DEFAULT_DEMO_PASSWORD, {
    rememberMe: true,
  });
  expect(result.success).toBe(true);
  expect(result.user?.role).toBe('user');
  return result.user!;
}

describe('FR-07: Issue Reports Storage & Validation', () => {
  it('menolak laporan jika deskripsi kendala kosong', () => {
    const res = storage.submitIssueReport({
      name: 'Budi Mahasiswa',
      email: 'budi@student.itk.ac.id',
      category: 'Bug / Error Aplikasi',
      subject: 'Tombol Peta Macet',
      description: '   ',
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('Deskripsi kendala wajib diisi');
  });

  it('menyimpan laporan dengan status awal Baru, sanitasi XSS, dan mendukung filter listing', () => {
    const submitRes = storage.submitIssueReport({
      name: '<script>alert(1)</script>Rani',
      email: 'rani@student.itk.ac.id',
      category: 'Kendala Peta / GPS',
      subject: 'Pin Lokasi Bergeser<img src=x onerror=alert(2)>',
      description: 'Koordinat Warung Mba Salwa kurang tepat di peta.',
      userId: 'usr-rani',
    });

    expect(submitRes.success).toBe(true);
    expect(submitRes.report).toBeDefined();
    expect(submitRes.report?.status).toBe('Baru');
    expect(submitRes.report?.name).not.toContain('<script>');
    expect(submitRes.report?.name).not.toContain('</script>');
    expect(submitRes.report?.subject).not.toContain('<img');
    expect(submitRes.report?.name).toContain('Rani');

    storage.submitIssueReport({
      name: 'Doni',
      email: 'doni@student.itk.ac.id',
      category: 'Kendala Resep AI',
      subject: 'Resep lambat',
      description: 'Respon agak lama saat jaringan lambat.',
      userId: 'usr-doni',
    });

    const allReports = storage.getIssueReports();
    expect(allReports).toHaveLength(2);

    const raniByUserId = storage.getIssueReports({ userId: 'usr-rani' });
    expect(raniByUserId).toHaveLength(1);
    expect(raniByUserId[0].email).toBe('rani@student.itk.ac.id');

    const doniByEmail = storage.getIssueReports({ email: 'doni@student.itk.ac.id' });
    expect(doniByEmail).toHaveLength(1);
    expect(doniByEmail[0].subject).toBe('Resep lambat');
  });
});

describe('FR-08 s.d. FR-10: Admin Culinary CRUD & Soft Delete', () => {
  const validPlaceInput = {
    name: 'Warung Kampus Nusantara',
    category: 'Warung Makan' as const,
    address: 'Jl. Soekarno Hatta Km 14, Balikpapan',
    lat: -1.1489,
    lng: 116.8632,
    operatingHours: '08:00 - 21:00 WITA',
    featuredMenu: 'Ayam Bakar Madu & Sambal Korek',
    priceRange: 'Murah' as const,
    isVerified: true,
  };

  it('menolak penambahan data kuliner oleh non-admin atau pengguna belum login', async () => {
    const anonResult = storage.createCulinaryPlace(validPlaceInput);
    expect(anonResult.success).toBe(false);
    expect(anonResult.error).toBe('Akses ditolak: hanya Admin yang dapat menambahkan data kuliner');

    await loginAsUser();
    const userResult = storage.createCulinaryPlace(validPlaceInput);
    expect(userResult.success).toBe(false);
    expect(userResult.error).toBe('Akses ditolak: hanya Admin yang dapat menambahkan data kuliner');
  });

  it('memvalidasi format koordinat desimal saat Admin menambah tempat kuliner', async () => {
    await loginAsAdmin();

    const invalidCoordResult = storage.createCulinaryPlace({
      ...validPlaceInput,
      lat: Number.NaN,
    });
    expect(invalidCoordResult.success).toBe(false);
    expect(invalidCoordResult.error).toBeDefined();

    const outOfRangeResult = storage.createCulinaryPlace({
      ...validPlaceInput,
      lat: -95.5,
    });
    expect(outOfRangeResult.success).toBe(false);
  });

  it('mengizinkan Admin create, update (termasuk sinkronisasi favorit), soft delete, dan restore data kuliner', async () => {
    await loginAsAdmin();

    const created = storage.createCulinaryPlace(validPlaceInput);
    expect(created.success).toBe(true);
    expect(created.place).toBeDefined();
    const createdId = created.place!.id;

    expect(storage.getPlaces().some((p) => p.id === createdId)).toBe(true);

    // Tambah ke favorit untuk menguji sinkronisasi saat update
    const favToggle = storage.toggleFavoritePlace('adm-1', created.place!);
    expect(favToggle.favorited).toBe(true);

    const missingUpdate = storage.updateCulinaryPlace('id-tidak-ada', {
      ...validPlaceInput,
      name: 'Ubah',
    });
    expect(missingUpdate.success).toBe(false);
    expect(missingUpdate.error).toBe('Data tidak ditemukan');

    const updated = storage.updateCulinaryPlace(createdId, {
      ...validPlaceInput,
      name: 'Warung Kampus Nusantara (Baru)',
      priceRange: 'Sedang',
    });
    expect(updated.success).toBe(true);
    expect(updated.place?.name).toBe('Warung Kampus Nusantara (Baru)');

    const syncedFavs = storage.getFavoritePlaces('adm-1');
    const syncedTarget = syncedFavs.find((p) => p.id === createdId);
    expect(syncedTarget?.name).toBe('Warung Kampus Nusantara (Baru)');
    expect(syncedTarget?.priceRange).toBe('Sedang');

    const deleted = storage.softDeleteCulinaryPlace(createdId);
    expect(deleted.success).toBe(true);
    expect(storage.getPlaces().some((p) => p.id === createdId)).toBe(false);

    const adminListAfterDelete = storage.getAllPlacesForAdmin();
    const archivedItem = adminListAfterDelete.find((p) => p.id === createdId);
    expect(archivedItem).toBeDefined();
    expect(archivedItem?.deletedAt).toBeTruthy();

    const restored = storage.restoreCulinaryPlace(createdId);
    expect(restored.success).toBe(true);
    expect(restored.place?.deletedAt).toBeNull();
    expect(storage.getPlaces().some((p) => p.id === createdId)).toBe(true);
  });
});

describe('Security, Web Crypto PBKDF2, Session & Sanitization', () => {
  it('menghasilkan dan memverifikasi hash Web Crypto PBKDF2-SHA256 secara asinkron', async () => {
    const hash = await hashPasswordPbkdf2('RahasiaMahasiswa#2026');
    expect(hash.startsWith('$pbkdf2-sha256$')).toBe(true);

    expect(await verifyPasswordAsync('RahasiaMahasiswa#2026', hash)).toBe(true);
    expect(await verifyPasswordAsync('SalahPassword', hash)).toBe(false);
  });

  it('meng-upgrade hash legacy $2b$10$ ke $pbkdf2-sha256$ secara transparan saat login berhasil', async () => {
    const legacyUsers = DEFAULT_USERS.map((u) => ({ ...u }));
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(legacyUsers));

    const loginRes = await storage.authenticateUserAsync(
      'giva@student.itk.ac.id',
      DEFAULT_DEMO_PASSWORD,
      { rememberMe: true }
    );
    expect(loginRes.success).toBe(true);

    const updatedUsers = JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS) || '[]');
    const giva = updatedUsers.find((u: { email: string }) => u.email === 'giva@student.itk.ac.id');
    expect(giva.passwordHash.startsWith('$pbkdf2-sha256$')).toBe(true);
    expect(await verifyPasswordAsync(DEFAULT_DEMO_PASSWORD, giva.passwordHash)).toBe(true);
  });

  it('menyimpan sesi ke sessionStorage saat rememberMe bernilai false dan menerbitkan JWT berformat Unix seconds', async () => {
    const authRes = await storage.authenticateUserAsync('giva@student.itk.ac.id', DEFAULT_DEMO_PASSWORD, {
      rememberMe: false,
    });
    expect(authRes.success).toBe(true);

    expect(sessionStorage.getItem(STORAGE_KEYS.CURRENT_USER)).toBeTruthy();
    expect(sessionStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEYS.CURRENT_USER)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeNull();

    const token = generateJwtToken(authRes.user!);
    const verified = verifyJwtToken(token);
    expect(verified.valid).toBe(true);
    expect(verified.payload).toBeDefined();
    expect(verified.payload!.iat).toBeLessThan(10_000_000_000);
    expect(verified.payload!.exp).toBeLessThan(10_000_000_000);
    expect(verified.payload!.exp).toBeGreaterThan(verified.payload!.iat);
  });

  it('membersihkan status lockout email lama ketika pengguna baru mendaftar dengan email tersebut', async () => {
    const targetEmail = 'barudaftar@student.itk.ac.id';
    for (let i = 0; i < 5; i++) {
      await storage.authenticateUserAsync(targetEmail, 'PasswordSalah123');
    }

    const regRes = await storage.registerUserAsync({
      name: 'Mahasiswa Baru',
      email: targetEmail,
      password: 'PasswordKuat123!',
    });
    expect(regRes.success).toBe(true);

    const loginAfterReg = await storage.authenticateUserAsync(targetEmail, 'PasswordKuat123!', {
      rememberMe: true,
    });
    expect(loginAfterReg.success).toBe(true);
  });

  it('mendukung Mode Lokal Gemini untuk menonaktifkan kunci API aktif', () => {
    storage.setGeminiApiKey('AIzaSyDemoKeyValueForUnitTestOnly12345');
    expect(storage.isGeminiLocalMode()).toBe(false);
    expect(storage.getGeminiApiKey()).toBe('AIzaSyDemoKeyValueForUnitTestOnly12345');

    storage.setGeminiLocalMode(true);
    expect(storage.isGeminiLocalMode()).toBe(true);
    expect(storage.getGeminiApiKey()).toBe('');
  });

  it('mempertahankan teks aman dengan karakter < dan Biodata: sambil membuang muatan XSS', () => {
    expect(sanitizeText('Menu cepat < 20 menit')).toBe('Menu cepat < 20 menit');
    expect(sanitizeText('A <3 B')).toBe('A <3 B');
    expect(sanitizeText('Biodata: Budi')).toBe('Biodata: Budi');
    expect(sanitizeText('<b>Budi</b>')).toBe('Budi');
    const cleanScript = sanitizeText('<script>alert("xss")</script>Sup Ayam');
    expect(cleanScript).not.toContain('<script>');
    expect(cleanScript).not.toContain('</script>');
    expect(cleanScript).toContain('Sup Ayam');
    expect(sanitizeText('javascript:alert(1) Gorengan')).not.toContain('javascript:');
  });
});

describe('Gemini Culinary Guardrail, Vision, Cache & Chat Hardening', () => {
  it('mengenali penamaan kamera generik secara akurat', () => {
    expect(isGenericCameraFileName('IMG20261120141500.jpg')).toBe(true);
    expect(isGenericCameraFileName('DSC00123.JPG')).toBe(true);
    expect(isGenericCameraFileName('image0.jpeg')).toBe(true);
    expect(isGenericCameraFileName('bayam_segar_pasar.jpg')).toBe(false);
  });

  it('meloloskan istilah kuliner Indonesia aman dan memblokir benda beracun', () => {
    expect(isNonEdibleItem('batu es')).toBe(false);
    expect(isNonEdibleItem('pucuk paku')).toBe(false);
    expect(isNonEdibleItem('kayu secang')).toBe(false);
    expect(isNonEdibleItem('kerang kipas')).toBe(false);
    expect(isNonEdibleItem('es palu butung')).toBe(false);

    expect(isNonEdibleItem('baygon')).toBe(true);
    expect(isNonEdibleItem('boraks')).toBe(true);
    expect(isNonEdibleItem('formalin')).toBe(true);
    expect(isNonEdibleItem('deterjen')).toBe(true);
  });

  it('tidak memblokir pertanyaan dapur wajar yang menyebut kata kulkas di chatbot', () => {
    expect(isNonEdibleChatPrompt('Tips simpan tahu agar awet tanpa kulkas')).toBe(false);
    expect(isNonEdibleChatPrompt('Kulkas saya cuma ada telur dan tahu, masak apa?')).toBe(false);
    expect(isNonEdibleChatPrompt('cara masak kulkas goreng')).toBe(true);
  });

  it('aman memproses emoji pasangan surrogate UTF-16 pada generator SVG bahan', () => {
    const svgUrl = buildIngredientSceneSvgDataUrl(['Telur Ayam Segar🥚🥚']);
    expect(svgUrl.startsWith('data:image/svg+xml')).toBe(true);
    expect(() => decodeURIComponent(svgUrl.split(',')[1] || '')).not.toThrow();
  });

  it('menghapus duplikasi bahan pada ensureRecipeDetails', () => {
    const recipe: Recipe = {
      id: 'rec-dup-1',
      title: 'Tumis Telur Tahu',
      description: 'Olahan praktis telur dan tahu.',
      matchedIngredients: ['Telur', 'telur', 'Tahu Putih', 'Bawang Putih'],
      additionalIngredients: [],
      detailedIngredients: [
        { name: 'Telur', amount: '2 butir', isMain: true },
        { name: 'telur', amount: '2 butir', isMain: true },
        { name: 'Tahu Putih', amount: '1 kotak', isMain: false },
      ],
      steps: ['Kocok telur dan goreng tahu.'],
      prepTime: '15 Menit',
      difficulty: 'Mudah',
      servings: 2,
      source: 'Curated',
    };

    const normalized = ensureRecipeDetails(recipe);
    const telurCount = normalized.detailedIngredients?.filter((item) =>
      item.name.toLowerCase().includes('telur')
    ).length;
    expect(telurCount).toBe(1);
  });

  it('pulih dari RECIPE_CACHE korup dan melewati cache non-Gemini saat strictApi bernilai true', async () => {
    const cacheKey = getRecipeCacheKey(['telur']);
    localStorage.setItem(STORAGE_KEYS.RECIPE_CACHE, '{json-rusak:::');
    expect(getCachedRecipes(cacheKey)).toBeNull();

    const cachedSample: Recipe[] = [
      {
        id: 'cached-1',
        title: 'Nasi Telur Cache',
        description: 'Versi cache lokal.',
        matchedIngredients: ['Telur', 'Nasi'],
        additionalIngredients: [],
        steps: ['Goreng telur'],
        prepTime: '10 Menit',
        difficulty: 'Mudah',
        servings: 1,
        source: 'Curated',
      },
    ];
    saveCachedRecipes(cacheKey, cachedSample);
    storage.setGeminiApiKey('AIzaSyFakeTestKey123456');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/ai/generate')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          title: 'Omelet API Segar',
                          description: 'Omelet hangat tinggi protein.',
                          matchedIngredients: ['Telur'],
                          additionalIngredients: ['Daun Bawang'],
                          steps: ['Kocok telur lalu dadar hingga matang.'],
                          prepTime: '8 Menit',
                          difficulty: 'Mudah',
                          servings: 1,
                        },
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-flash-lite-latest',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const recipes = await generateRecipesWithAI(['telur'], { strictApi: true });

    expect(fetchSpy).toHaveBeenCalled();
    expect(recipes[0].title).toBe('Omelet API Segar');
    fetchSpy.mockRestore();
  });
});
