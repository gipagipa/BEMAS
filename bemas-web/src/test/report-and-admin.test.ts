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
import { apiRequest } from '../services/apiClient';
import { configureMockServer, MOCK_PAYMENT_SECRETS } from './mockApiServer';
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

  it('Fase 4 Parity mockApiServer: tokenVersion refresh, IDOR reports/my, 401 admin/pro, AI cache/quota, Xendit/Midtrans webhook & health', async () => {
    // 1. Health timestamp & admin/pro 401 saat belum login
    const healthRes = await fetch('/api/v1/health');
    const healthBody = await healthRes.json();
    expect(healthRes.status).toBe(200);
    expect(typeof healthBody.timestamp).toBe('string');

    const unauthAdminPro = await fetch('/api/v1/admin/pro/overview');
    expect(unauthAdminPro.status).toBe(401);

    // 2. Login -> PATCH /auth/password menghasilkan token baru & token lama otomatis ditolak (tokenVersion)
    const loginRes = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'giva@student.itk.ac.id', password: DEFAULT_DEMO_PASSWORD })
    });
    const loginJson = await loginRes.json();
    const oldToken = loginJson.token as string;
    expect(oldToken).toContain(':v0');

    const pwChangeRes = await fetch('/api/v1/auth/password', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${oldToken}`
      },
      body: JSON.stringify({ currentPassword: DEFAULT_DEMO_PASSWORD, newPassword: 'PasswordBaru123!' })
    });
    const pwChangeJson = await pwChangeRes.json();
    expect(pwChangeRes.status).toBe(200);
    expect(pwChangeJson.token).toContain(':v1');

    const staleMeRes = await fetch('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${oldToken}` }
    });
    expect(staleMeRes.status).toBe(401);

    const freshToken = pwChangeJson.token as string;

    // 3. GET /reports/my tidak membocorkan laporan anonim dengan email sama (IDOR)
    await fetch('/api/v1/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Anon',
        email: 'giva@student.itk.ac.id',
        category: 'Saran & Lainnya',
        subject: 'Laporan Anonim Parity',
        description: 'Laporan ini tanpa token sehingga tidak boleh tampil di reports/my.'
      })
    });
    const myRepRes = await fetch('/api/v1/reports/my', {
      headers: { Authorization: `Bearer ${freshToken}` }
    });
    const myRepJson = await myRepRes.json();
    expect(myRepRes.status).toBe(200);
    expect(
      myRepJson.reports.some((r: { subject: string }) => r.subject === 'Laporan Anonim Parity')
    ).toBe(false);

    // 4. AI server proxy auth + quota + shared cache
    configureMockServer({ aiServerKeyConfigured: true });
    const aiUnauth = await fetch('/api/v1/ai/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { contents: [{ parts: [{ text: 'hai' }] }] } })
    });
    expect(aiUnauth.status).toBe(401);
    expect((await aiUnauth.json()).code).toBe('AUTH_REQUIRED');

    for (let i = 0; i < 5; i++) {
      const okAi = await fetch('/api/v1/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
        body: JSON.stringify({ payload: { contents: [{ parts: [{ text: 'hai' }] }] } })
      });
      expect(okAi.status).toBe(200);
    }
    const quotaExceeded = await fetch('/api/v1/ai/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
      body: JSON.stringify({ payload: { contents: [{ parts: [{ text: 'hai' }] }] } })
    });
    expect(quotaExceeded.status).toBe(429);
    expect((await quotaExceeded.json()).code).toBe('AI_QUOTA_EXCEEDED');

    const saveCacheRes = await fetch('/api/v1/ai/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
      body: JSON.stringify({
        cacheKey: 'parity-cache-1',
        ingredientsKey: 'telur',
        recipes: [
          {
            id: 'c-1',
            title: 'Telur Orak-Arik',
            description: 'Praktis',
            matchedIngredients: ['Telur'],
            additionalIngredients: [],
            prepTime: '5 Menit',
            difficulty: 'Mudah',
            servings: 1,
            steps: ['Kocok telur lalu masak'],
            source: 'Curated'
          }
        ]
      })
    });
    expect(saveCacheRes.status).toBe(201);
    const getCacheRes = await fetch('/api/v1/ai/cache/parity-cache-1');
    expect(getCacheRes.status).toBe(200);

    // 5. Checkout + Webhook Xendit + Cancel clears activePackage/expiry + PUT reminders
    const freeReminderTest = await fetch('/api/v1/pro/reminders/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshToken}` }
    });
    expect(freeReminderTest.status).toBe(403);

    const checkoutRes = await fetch('/api/v1/pro/subscriptions/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
      body: JSON.stringify({ packageId: 'monthly_15k' })
    });
    const txId = (await checkoutRes.json()).transaction.id as string;

    const xenditBadAmt = await fetch('/api/v1/pro/subscriptions/webhook/xendit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-callback-token': MOCK_PAYMENT_SECRETS.xenditCallbackToken
      },
      body: JSON.stringify({ data: { reference_id: txId, status: 'SUCCEEDED', amount: 100, currency: 'IDR' } })
    });
    expect(xenditBadAmt.status).toBe(400);

    const xenditOk = await fetch('/api/v1/pro/subscriptions/webhook/xendit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-callback-token': MOCK_PAYMENT_SECRETS.xenditCallbackToken
      },
      body: JSON.stringify({ data: { reference_id: txId, status: 'SUCCEEDED', amount: 15000, currency: 'IDR' } })
    });
    expect(xenditOk.status).toBe(200);

    const putReminderRes = await fetch('/api/v1/pro/reminders/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
      body: JSON.stringify({ reminderChannels: { webPush: true, email: true, telegram: true } })
    });
    expect(putReminderRes.status).toBe(200);

    const proReminderTest = await fetch('/api/v1/pro/reminders/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshToken}` }
    });
    const proReminderJson = await proReminderTest.json();
    expect(proReminderTest.status).toBe(200);
    expect(proReminderJson.dispatched).toEqual({ webPush: false, email: true, telegram: false });

    const cancelRes = await fetch('/api/v1/pro/subscriptions/cancel', {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshToken}` }
    });
    const cancelJson = await cancelRes.json();
    expect(cancelRes.status).toBe(200);
    expect(cancelJson.state.activePackage).toBeNull();
    expect(cancelJson.state.subscriptionEndsAt).toBeNull();

    // 6. Webhook Midtrans SHA-512 + GET /admin/osm/nearby
    const checkoutSemRes = await fetch('/api/v1/pro/subscriptions/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshToken}` },
      body: JSON.stringify({ packageId: 'semester_59k' })
    });
    const semTxId = (await checkoutSemRes.json()).transaction.id as string;
    const rawSigInput = `${semTxId}20059000.00${MOCK_PAYMENT_SECRETS.midtransServerKey}`;
    const sigBuf = await globalThis.crypto.subtle.digest('SHA-512', new TextEncoder().encode(rawSigInput));
    const sigHex = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('');

    const badMidtrans = await fetch('/api/v1/pro/subscriptions/webhook/midtrans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: semTxId,
        status_code: '200',
        gross_amount: '59000.00',
        transaction_status: 'settlement',
        signature_key: 'bad-signature'
      })
    });
    expect(badMidtrans.status).toBe(401);

    const okMidtrans = await fetch('/api/v1/pro/subscriptions/webhook/midtrans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: semTxId,
        status_code: '200',
        gross_amount: '59000.00',
        transaction_status: 'settlement',
        signature_key: sigHex
      })
    });
    expect(okMidtrans.status).toBe(200);
    expect((await okMidtrans.json()).transaction.status).toBe('paid');

    const adminLoginRes = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@bemas.id', password: DEFAULT_DEMO_PASSWORD })
    });
    const adminToken = (await adminLoginRes.json()).token as string;
    const osmRes = await fetch('/api/v1/admin/osm/nearby?lat=-1.1525&lng=116.863&radius=2000', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    expect(osmRes.status).toBe(200);
    expect((await osmRes.json()).radiusMeters).toBe(2000);
  });

  it('Vercel Proxy Guard: apiRequest menolak respons 200 non-JSON (SPA index.html fallback saat VITE_API_BASE_URL kosong)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<!doctype html><html><body>BEMAS</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' }
      })
    );
    const res = await apiRequest('/api/v1/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: 'giva@student.itk.ac.id' })
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('VITE_API_BASE_URL');
    fetchSpy.mockRestore();
  });
});
