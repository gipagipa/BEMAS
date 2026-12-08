import crypto from 'crypto';
import request from 'supertest';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createApp } from '../app';
import { config, loadConfig } from '../config/env';
import { INITIAL_PLACES } from '../db/initialSeedData';
import { InMemoryDataStore } from '../db/store';
import { mapOsmElementToCandidate, OsmFetcher } from '../services/osmOverpass';
import { createDefaultMailSender, MailSender } from '../services/mailService';
import { sanitizeText } from '../utils/security';
import {
  computeWeeklyReport,
  createInitialProState,
  generateSevenDayMealPlans,
  getMonthKey,
  getTodayIsoDate,
  ingredientsMatch,
  parseReceiptTextOrMarketPhoto,
  recomputeShoppingList,
  reconcileProStateOnLoad,
  replanUpcomingDays
} from '../services/proKitchenService';

interface RecordedEmail {
  kind: 'reset' | 'reply' | 'reminder';
  to: string;
  resetUrl?: string;
  subject?: string;
  adminReply?: string;
  message?: string;
}

describe('BEMAS REST API (FR-01 s.d. FR-11 + NFR-03..NFR-05)', () => {
  let app: ReturnType<typeof createApp>;
  let store: InMemoryDataStore;
  let sentEmails: RecordedEmail[];

  beforeEach(async () => {
    sentEmails = [];
    const mailSender: MailSender = {
      async sendPasswordResetEmail(params) {
        sentEmails.push({ kind: 'reset', to: params.to, resetUrl: params.resetUrl });
        return { sent: true, provider: 'smtp' };
      },
      async sendIssueReplyEmail(params) {
        sentEmails.push({
          kind: 'reply',
          to: params.to,
          subject: params.subject,
          adminReply: params.adminReply
        });
        return { sent: true, provider: 'smtp' };
      },
      async sendKitchenReminderEmail(params) {
        sentEmails.push({
          kind: 'reminder',
          to: params.to,
          subject: params.title,
          message: params.message
        });
        return { sent: true, provider: 'smtp' };
      }
    };
    store = await InMemoryDataStore.createSeeded('Password123!');
    app = createApp(store, { enableRateLimit: false, mailSender });
  });

  it('GET /api/v1/health mengembalikan status ok & database connected', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.database).toBe('connected');
  });

  it('FR-01: registrasi user berhasil, menolak duplikat email, dan menolak eskalasi role admin/mitra', async () => {
    const badRole = await request(app).post('/api/v1/auth/register').send({
      name: 'Hacker Admin',
      email: 'hacker@bemas.id',
      password: 'Password123!',
      role: 'admin'
    });
    expect(badRole.status).toBe(403);

    const badMitraRole = await request(app).post('/api/v1/auth/register').send({
      name: 'Pendaftar Mitra',
      email: 'mitra@bemas.id',
      password: 'Password123!',
      role: 'mitra'
    });
    expect(badMitraRole.status).toBe(403);

    const created = await request(app).post('/api/v1/auth/register').send({
      name: 'Budi Santoso',
      email: 'budi@itk.ac.id',
      password: 'Password123!'
    });
    expect(created.status).toBe(201);
    expect(created.body.user.email).toBe('budi@itk.ac.id');
    expect(created.body.user.role).toBe('user');
    expect(created.body.user.passwordHash).toBeUndefined();

    const dup = await request(app).post('/api/v1/auth/register').send({
      name: 'Budi Dua',
      email: 'BUDI@itk.ac.id',
      password: 'Password123!'
    });
    expect(dup.status).toBe(409);
  });

  it('FR-02 & NFR-05: login sukses menerbitkan JWT, dan 5x gagal mengunci akun (429)', async () => {
    const okLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.token).toBeTruthy();

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${okLogin.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('giva@student.itk.ac.id');

    for (let i = 0; i < 4; i++) {
      const fail = await request(app).post('/api/v1/auth/login').send({
        email: 'giva@student.itk.ac.id',
        password: 'SalahPassword1!'
      });
      expect(fail.status).toBe(401);
    }

    const fifth = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'SalahPassword1!'
    });
    expect(fifth.status).toBe(429);
    expect(fifth.body.lockedUntil).toBeGreaterThan(Date.now());

    const lockedCorrect = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    expect(lockedCorrect.status).toBe(429);
  });

  it('FR-04: endpoint publik places mendukung pencarian, filter kategori, dan urut terdekat (Haversine)', async () => {
    const res = await request(app)
      .get('/api/v1/places')
      .query({ lat: -1.1501, lng: 116.8617, sort: 'nearest', category: 'Warung Makan' });
    expect(res.status).toBe(200);
    expect(res.body.places.length).toBeGreaterThan(0);
    const distances = res.body.places.map((p: { distanceKm: number }) => p.distanceKm);
    const sorted = [...distances].sort((a, b) => a - b);
    expect(distances).toEqual(sorted);
  });

  it('FR-08..FR-10: akses admin dibatasi RBAC, CRUD + Soft Delete & Restore berjalan penuh', async () => {
    const userLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const userToken = userLogin.body.token;

    const forbidden = await request(app)
      .get('/api/v1/admin/places')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbidden.status).toBe(403);

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const adminToken = adminLogin.body.token;

    const adminPlacesRes = await request(app)
      .get('/api/v1/admin/places?includeDeleted=true')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminPlacesRes.status).toBe(200);
    expect(adminPlacesRes.body.usersCount).toBe(4);

    const created = await request(app)
      .post('/api/v1/admin/places')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Warung Baru Kampus',
        category: 'Warung Makan',
        address: 'Jl. Soekarno Hatta Km 15, Balikpapan',
        lat: -1.152,
        lng: 116.863,
        operatingHours: '08:00 - 20:00 WITA',
        featuredMenu: 'Nasi Kuning Ikan Haruan',
        priceRange: 'Murah',
        menuList: [{ name: 'Nasi Kuning Spesial', price: 15000, isPopular: true }]
      });
    expect(created.status).toBe(201);
    const placeId = created.body.place.id;

    const updated = await request(app)
      .patch(`/api/v1/admin/places/${placeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Warung Baru Kampus Revisi' });
    expect(updated.status).toBe(200);
    expect(updated.body.place.name).toBe('Warung Baru Kampus Revisi');

    const del = await request(app)
      .delete(`/api/v1/admin/places/${placeId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(200);

    const publicAfterDelete = await request(app).get('/api/v1/places');
    expect(publicAfterDelete.body.places.some((p: { id: string }) => p.id === placeId)).toBe(false);

    const restore = await request(app)
      .post(`/api/v1/admin/places/${placeId}/restore`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(restore.status).toBe(200);
    expect(restore.body.place.deletedAt).toBeNull();
  });

  it('FR-05 & FR-06: menyimpan dan menghapus favorit resep serta tempat kuliner', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const token = login.body.token;

    const toggleRec = await request(app)
      .post('/api/v1/favorites/recipes/toggle')
      .set('Authorization', `Bearer ${token}`)
      .send({
        recipe: {
          id: 'rec-test-1',
          title: 'Telur Dadar Padang',
          description: 'Tebal dan gurih',
          matchedIngredients: ['telur'],
          additionalIngredients: ['daun bawang'],
          prepTime: '15 Menit',
          difficulty: 'Mudah',
          servings: 2,
          steps: ['Kocok telur dan goreng.'],
          source: 'Curated'
        }
      });
    expect(toggleRec.status).toBe(200);
    expect(toggleRec.body.favorited).toBe(true);

    const listRec = await request(app)
      .get('/api/v1/favorites/recipes')
      .set('Authorization', `Bearer ${token}`);
    expect(listRec.body.recipes).toHaveLength(1);

    const togglePlace = await request(app)
      .post('/api/v1/favorites/places/toggle')
      .set('Authorization', `Bearer ${token}`)
      .send({ placeId: 'place-salwa' });
    expect(togglePlace.status).toBe(200);
    expect(togglePlace.body.favorited).toBe(true);

    const listPlace = await request(app)
      .get('/api/v1/favorites/places')
      .set('Authorization', `Bearer ${token}`);
    expect(listPlace.body.places).toHaveLength(1);
    expect(listPlace.body.places[0].id).toBe('place-salwa');
  });

  it('FR-07 & FR-11: pengguna mengirim laporan kendala, admin membalas & menyelesaikan laporan', async () => {
    const userLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const userToken = userLogin.body.token;

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const adminToken = adminLogin.body.token;

    const submit = await request(app)
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        name: 'Giva Asilah',
        email: 'giva@student.itk.ac.id',
        category: 'Data Kuliner Tidak Akurat',
        subject: 'Jam buka Warung Rahmad berubah',
        description: 'Saat ini buka mulai pukul 10:00 WITA.'
      });
    expect(submit.status).toBe(201);
    expect(submit.body.report.status).toBe('Baru');
    const reportId = submit.body.report.id;

    const reply = await request(app)
      .patch(`/api/v1/admin/reports/${reportId}/reply`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'Selesai',
        adminReply: 'Terima kasih laporannya, jam buka sudah kami perbarui di peta.'
      });
    expect(reply.status).toBe(200);
    expect(reply.body.report.status).toBe('Selesai');
    expect(reply.body.report.adminReply).toContain('perbarui');
    expect(reply.body.emailSent).toBe(true);
    expect(reply.body.report.emailSentAt).toBeTruthy();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].kind).toBe('reply');
    expect(sentEmails[0].to).toBe('giva@student.itk.ac.id');

    const myReports = await request(app)
      .get('/api/v1/reports/my')
      .set('Authorization', `Bearer ${userToken}`);
    expect(myReports.status).toBe(200);
    expect(myReports.body.reports[0].status).toBe('Selesai');
    expect(myReports.body.reports[0].adminReply).toContain('perbarui');
  });

  it('FR-11 resilience: balasan laporan tetap tersimpan (HTTP 200) meski provider email sedang tidak aktif/gagal', async () => {
    const seededStore = await InMemoryDataStore.createSeeded('Password123!');
    const fallbackMailSender: MailSender = {
      async sendPasswordResetEmail() {
        return { sent: false, provider: 'log' };
      },
      async sendIssueReplyEmail() {
        return { sent: false, provider: 'log', error: 'SMTP tidak dikonfigurasi' };
      },
      async sendKitchenReminderEmail() {
        return { sent: false, provider: 'log', error: 'SMTP tidak dikonfigurasi' };
      }
    };
    const fallbackApp = createApp(seededStore, {
      enableRateLimit: false,
      mailSender: fallbackMailSender
    });

    const repRes = await request(fallbackApp).post('/api/v1/reports').send({
      name: 'Budi',
      email: 'budi@itk.ac.id',
      category: 'Bug / Error Aplikasi',
      subject: 'Peta lambat dimuat',
      description: 'Peta lambat saat koneksi seluler.'
    });
    const adminLogin = await request(fallbackApp).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const replyRes = await request(fallbackApp)
      .patch(`/api/v1/admin/reports/${repRes.body.report.id}/reply`)
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({
        status: 'Selesai',
        adminReply: 'Kami sudah mengoptimalkan muatan peta.'
      });

    expect(replyRes.status).toBe(200);
    expect(replyRes.body.emailSent).toBe(false);
    expect(replyRes.body.emailProvider).toBe('log');
    expect(replyRes.body.report.status).toBe('Selesai');
  });

  it('UC-02 Langkah 2a: lupa & reset password anti-enumeration, satu kali pakai, dan memulihkan lockout', async () => {
    const unknownRes = await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'tidakada@itk.ac.id'
    });
    expect(unknownRes.status).toBe(200);
    expect(sentEmails).toHaveLength(0);

    // Kunci akun giva dengan 5x gagal login terlebih dahulu
    for (let i = 0; i < 5; i++) {
      await request(app).post('/api/v1/auth/login').send({
        email: 'giva@student.itk.ac.id',
        password: 'SalahPassword1!'
      });
    }

    const forgotRes = await request(app).post('/api/v1/auth/forgot-password').send({
      email: 'giva@student.itk.ac.id'
    });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.token).toBeUndefined();
    expect(sentEmails).toHaveLength(1);

    const resetUrl = sentEmails[0].resetUrl || '';
    const tokenMatch = resetUrl.match(/token=([a-f0-9]+)/i);
    expect(tokenMatch).not.toBeNull();
    const rawToken = tokenMatch![1];

    // Password lemah ditolak tanpa menghanguskan token
    const weakRes = await request(app).post('/api/v1/auth/reset-password').send({
      token: rawToken,
      newPassword: 'lemah'
    });
    expect(weakRes.status).toBe(400);

    // Password kuat berhasil reset & membersihkan lockout
    const okReset = await request(app).post('/api/v1/auth/reset-password').send({
      token: rawToken,
      newPassword: 'PasswordBaru99!'
    });
    expect(okReset.status).toBe(200);

    // Password lama gagal, password baru berhasil
    const oldLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'PasswordBaru99!'
    });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.token).toBeTruthy();

    // Pakai ulang token yang sama harus ditolak
    const reuseRes = await request(app).post('/api/v1/auth/reset-password').send({
      token: rawToken,
      newPassword: 'PasswordBaru100!'
    });
    expect(reuseRes.status).toBe(400);
  });

  it('FR-03: endpoint /api/v1/ai/status dan /api/v1/ai/cache menyimpan serta mengambil cache resep', async () => {
    const statusRes = await request(app).get('/api/v1/ai/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.success).toBe(true);

    const cachePayload = {
      cacheKey: 'bawang|telur',
      ingredientsKey: 'bawang, telur',
      modelUsed: 'BEMAS Local AI',
      recipes: [
        {
          id: 'rec-cache-1',
          title: 'Orak Arik Telur Bawang',
          description: 'Cepat dan gurih',
          matchedIngredients: ['telur', 'bawang'],
          additionalIngredients: ['garam'],
          prepTime: '10 Menit',
          difficulty: 'Mudah',
          servings: 2,
          steps: ['Tumis bawang dan orak-arik telur.'],
          source: 'AI-Generated'
        }
      ]
    };

    const unauthCache = await request(app).post('/api/v1/ai/cache').send(cachePayload);
    expect(unauthCache.status).toBe(401);

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const userToken = loginRes.body.token as string;

    const saveCache = await request(app)
      .post('/api/v1/ai/cache')
      .set('Authorization', `Bearer ${userToken}`)
      .send(cachePayload);
    expect(saveCache.status).toBe(201);

    const getCache = await request(app).get('/api/v1/ai/cache/bawang%7Ctelur');
    expect(getCache.status).toBe(200);
    expect(getCache.body.entry.recipes[0].title).toBe('Orak Arik Telur Bawang');
  });

  it('SRS 1.3: pengguna dapat memperbarui nama profil dan mengubah kata sandi akun', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const token = login.body.token;

    const updProfile = await request(app)
      .patch('/api/v1/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Giva Asilah Updated' });
    expect(updProfile.status).toBe(200);
    expect(updProfile.body.user.name).toBe('Giva Asilah Updated');

    const badPass = await request(app)
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'SalahPassword1!', newPassword: 'NewPassword123!' });
    expect(badPass.status).toBe(401);

    const okPass = await request(app)
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'Password123!', newPassword: 'NewPassword123!' });
    expect(okPass.status).toBe(200);

    const loginNew = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'NewPassword123!'
    });
    expect(loginNew.status).toBe(200);
  });

  it('Admin OSM Importer: memetakan elemen OpenStreetMap, mendeteksi duplikat, menegakkan RBAC, dan mendukung impor 1-klik', async () => {
    const cafeCandidate = mapOsmElementToCandidate(
      {
        type: 'node',
        id: 1001,
        lat: -1.151,
        lon: 116.862,
        tags: {
          name: 'Kopi Senja Karang Joang',
          amenity: 'cafe',
          cuisine: 'coffee_shop',
          'addr:street': 'Jl. Soekarno Hatta Km 14',
          opening_hours: '08:00 - 22:00'
        }
      },
      -1.1525,
      116.863,
      INITIAL_PLACES
    );
    expect(cafeCandidate).not.toBeNull();
    expect(cafeCandidate!.category).toBe('Cafe');
    expect(cafeCandidate!.alreadyExists).toBe(false);
    expect(cafeCandidate!.menuList.length).toBeGreaterThanOrEqual(1);

    const baksoCandidate = mapOsmElementToCandidate(
      {
        type: 'way',
        id: 1002,
        center: { lat: -1.153, lon: 116.864 },
        tags: {
          name: 'Bakso Solo Mas Budi',
          amenity: 'restaurant'
        }
      },
      -1.1525,
      116.863,
      INITIAL_PLACES
    );
    expect(baksoCandidate).not.toBeNull();
    expect(baksoCandidate!.category).toBe('Bakso & Mie');

    const unnamed = mapOsmElementToCandidate(
      {
        type: 'node',
        id: 1003,
        lat: -1.15,
        lon: 116.86,
        tags: { amenity: 'restaurant' }
      },
      -1.1525,
      116.863,
      INITIAL_PLACES
    );
    expect(unnamed).toBeNull();

    const genericName = mapOsmElementToCandidate(
      {
        type: 'node',
        id: 1005,
        lat: -1.15,
        lon: 116.86,
        tags: { name: 'Restoran', amenity: 'restaurant' }
      },
      -1.1525,
      116.863,
      INITIAL_PLACES
    );
    expect(genericName).toBeNull();

    const duplicateCandidate = mapOsmElementToCandidate(
      {
        type: 'node',
        id: 1004,
        lat: -1.152,
        lon: 116.8635,
        tags: {
          name: 'Ayam Bakar Salwa',
          amenity: 'restaurant'
        }
      },
      -1.1525,
      116.863,
      INITIAL_PLACES
    );
    expect(duplicateCandidate?.alreadyExists).toBe(true);

    const seededStore = await InMemoryDataStore.createSeeded('Password123!');
    const mockOsmFetcher: OsmFetcher = async ({ lat, lng, radiusMeters, existingPlaces }) => {
      const mapped = mapOsmElementToCandidate(
        {
          type: 'node',
          id: 2001,
          lat: -1.1518,
          lon: 116.8628,
          tags: {
            name: 'Warung Kopi Kampus ITK',
            amenity: 'cafe',
            'addr:street': 'Jl. Sei Wain',
            'addr:city': 'Balikpapan'
          }
        },
        lat,
        lng,
        existingPlaces
      );
      return {
        candidates: mapped ? [mapped] : [],
        source: `mock-overpass:${radiusMeters}`
      };
    };
    const osmApp = createApp(seededStore, { enableRateLimit: false, osmFetcher: mockOsmFetcher });

    const userLogin = await request(osmApp).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const forbiddenOsm = await request(osmApp)
      .get('/api/v1/admin/osm/nearby')
      .set('Authorization', `Bearer ${userLogin.body.token}`);
    expect(forbiddenOsm.status).toBe(403);

    const adminLogin = await request(osmApp).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const adminToken = adminLogin.body.token;

    const badCoords = await request(osmApp)
      .get('/api/v1/admin/osm/nearby?lat=999&lng=116.863')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(badCoords.status).toBe(400);

    const osmRes = await request(osmApp)
      .get('/api/v1/admin/osm/nearby?lat=-1.1525&lng=116.863&radius=3000')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(osmRes.status).toBe(200);
    expect(osmRes.body.success).toBe(true);
    expect(osmRes.body.candidates).toHaveLength(1);
    const candidate = osmRes.body.candidates[0];
    expect(candidate.name).toBe('Warung Kopi Kampus ITK');

    const imported = await request(osmApp)
      .post('/api/v1/admin/places')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: candidate.name,
        category: candidate.category,
        address: candidate.address,
        lat: candidate.lat,
        lng: candidate.lng,
        operatingHours: candidate.operatingHours,
        phone: candidate.phone,
        featuredMenu: candidate.featuredMenu,
        priceRange: candidate.priceRange,
        imageUrl: candidate.imageUrl,
        isVerified: true,
        menuList: candidate.menuList
      });
    expect(imported.status).toBe(201);
    expect(imported.body.place.name).toBe('Warung Kopi Kampus ITK');
  });

  it('FR-03 AI Proxy: mengembalikan 503 NO_API_KEY tanpa kunci, dan meneruskan format direct contents melalui header x-goog-api-key', async () => {
    const noKeyRes = await request(app).post('/api/v1/ai/generate').send({
      model: 'gemini-2.5-flash',
      contents: [{ parts: [{ text: 'Halo' }] }]
    });
    expect(noKeyRes.status).toBe(503);
    expect(noKeyRes.body.code).toBe('NO_API_KEY');

    const badPayloadRes = await request(app)
      .post('/api/v1/ai/generate')
      .set('x-goog-api-key', 'AIzaSyTestHeaderKey')
      .send({ model: 'gemini-2.5-flash' });
    expect(badPayloadRes.status).toBe(400);
  });

  it('Fase 3 Hardening: fail-fast JWT_SECRET produksi, isolasi body 256kb (413), JSON rusak (400), password >128 char, TTL AI cache, & rate limiter (429)', async () => {
    // 1. loadConfig fail-fast di NODE_ENV=production
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
    expect(() =>
      loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'pendek123' })
    ).toThrow(/JWT_SECRET/);
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'bemas-dev-jwt-secret-change-in-production-2026'
      })
    ).toThrow(/JWT_SECRET/);
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'bemas-docker-local-jwt-secret-key-2026-secure'
      })
    ).toThrow(/JWT_SECRET/);
    const validProdCfg = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: 'prod-secret-key-99887766554433221100-super-aman'
    });
    expect(validProdCfg.nodeEnv).toBe('production');
    expect(validProdCfg.seedDemoData).toBe(false);
    expect(validProdCfg.enablePaymentSandbox).toBe(false);

    // 2. Payload > 256kb pada endpoint non-AI mengembalikan 413, dan JSON rusak mengembalikan 400
    const largeBody = { email: 'giva@student.itk.ac.id', password: 'A'.repeat(300 * 1024) };
    const tooLargeRes = await request(app).post('/api/v1/auth/login').send(largeBody);
    expect(tooLargeRes.status).toBe(413);

    const malformedRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(malformedRes.status).toBe(400);

    // 3. Password > 128 karakter ditolak (anti-DoS bcrypt)
    const longRegRes = await request(app).post('/api/v1/auth/register').send({
      name: 'User Panjang',
      email: 'panjang@itk.ac.id',
      password: `Aa1${'x'.repeat(130)}`
    });
    expect(longRegRes.status).toBe(400);

    const longLoginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: `Aa1${'x'.repeat(130)}`
    });
    expect(longLoginRes.status).toBe(401);

    // 4. TTL AI Cache kedaluwarsa mengembalikan 404
    const loginForCache = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const cacheToken = loginForCache.body.token as string;
    const expiredSave = await request(app)
      .post('/api/v1/ai/cache')
      .set('Authorization', `Bearer ${cacheToken}`)
      .send({
        cacheKey: 'recipes:expired-test',
        ingredientsKey: 'telur',
        recipes: [{ id: 'r-exp', title: 'Resep Kedaluwarsa', steps: ['Masak'] }],
        modelUsed: 'gemini-2.5-flash',
        expiresAt: Date.now() - 1000
      });
    expect(expiredSave.status).toBe(201);
    const expiredRead = await request(app).get('/api/v1/ai/cache/recipes:expired-test');
    expect(expiredRead.status).toBe(404);

    // 5. Rate limiter mengembalikan 429 saat batas dilampaui
    const seeded = await InMemoryDataStore.createSeeded('Password123!');
    const limitedApp = createApp(seeded, { enableRateLimit: true });
    let hit429 = false;
    for (let i = 0; i < 25; i++) {
      const r = await request(limitedApp).get('/api/v1/ai/models');
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });

  it('Bug Hunt Regresi: tolak koordinat kosong/null (bukan 0,0), dukung partial PATCH koordinat, sanitasi cache/favorit, CORS trailing slash, & failover email Resend->Brevo', async () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'ganti_dengan_secret_acak_minimal_32_karakter_unik_vps'
      })
    ).toThrow(/JWT_SECRET/);

    const corsCfg = loadConfig({
      NODE_ENV: 'development',
      CORS_ORIGIN: 'HTTPS://Bemas.Vercel.App/ , http://localhost:3000/'
    });
    expect(corsCfg.corsOrigins).toEqual(['https://bemas.vercel.app', 'http://localhost:3000']);

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const adminToken = adminLogin.body.token;

    const emptyCoordRes = await request(app)
      .post('/api/v1/admin/places')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Warung Koordinat Kosong',
        category: 'Warung Makan',
        address: 'Jl. Soekarno Hatta Km 15',
        lat: '',
        lng: '',
        operatingHours: '08:00 - 20:00 WITA',
        featuredMenu: 'Nasi Campur',
        priceRange: 'Murah',
        menuList: [{ name: 'Nasi Campur', price: 15000 }]
      });
    expect(emptyCoordRes.status).toBe(400);

    const nullCoordRes = await request(app)
      .post('/api/v1/admin/places')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Warung Koordinat Null',
        category: 'Warung Makan',
        address: 'Jl. Soekarno Hatta Km 15',
        lat: null,
        lng: null,
        operatingHours: '08:00 - 20:00 WITA',
        featuredMenu: 'Nasi Campur',
        priceRange: 'Murah',
        menuList: [{ name: 'Nasi Campur', price: 15000 }]
      });
    expect(nullCoordRes.status).toBe(400);

    const partialLatOk = await request(app)
      .patch('/api/v1/admin/places/place-salwa')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ lat: -1.1605 });
    expect(partialLatOk.status).toBe(200);
    expect(partialLatOk.body.place.lat).toBe(-1.1605);

    const partialLatBad = await request(app)
      .patch('/api/v1/admin/places/place-salwa')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ lat: 999 });
    expect(partialLatBad.status).toBe(400);

    const tooLongFav = await request(app)
      .post('/api/v1/favorites/recipes/toggle')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        recipe: {
          id: `rec-${'x'.repeat(130)}`,
          title: 'Resep ID Terlalu Panjang',
          steps: ['Langkah 1']
        }
      });
    expect(tooLongFav.status).toBe(400);

    const xssCacheSave = await request(app)
      .post('/api/v1/ai/cache')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cacheKey: 'recipes:xss-check',
        ingredientsKey: 'telur',
        modelUsed: 'gemini-2.5-flash',
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
        recipes: [
          {
            id: 'rec-xss-1',
            title: '<script>alert(1)</script>Telur Dadar Aman',
            description: '<img src=x onerror=alert(1)>Gurih',
            imageUrl: 'javascript:alert(1)',
            steps: ['<b>Kocok</b> telur'],
            extraDangerousProp: 'should-be-stripped'
          },
          {
            id: 'rec-svg-1',
            title: 'Resep SVG Ditolak',
            imageUrl: 'data:image/svg+xml,<svg onload=alert(1)>',
            steps: ['Masak']
          }
        ]
      });
    expect(xssCacheSave.status).toBe(201);
    const xssCacheRead = await request(app).get('/api/v1/ai/cache/recipes:xss-check');
    expect(xssCacheRead.status).toBe(200);
    expect(xssCacheRead.body.entry.recipes[0].title).toBe('alert(1)Telur Dadar Aman');
    expect(xssCacheRead.body.entry.recipes[0].imageUrl).toMatch(/^https:\/\//);
    expect(xssCacheRead.body.entry.recipes[0].extraDangerousProp).toBeUndefined();
    expect(xssCacheRead.body.entry.recipes[1].imageUrl).toMatch(/^https:\/\//);
    expect(xssCacheRead.body.entry.recipes[1].imageUrl).not.toContain('data:image/svg+xml');
    expect(xssCacheRead.body.entry.expiresAt).toBeLessThanOrEqual(
      Date.now() + 7 * 24 * 60 * 60 * 1000 + 5000
    );

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('sandbox domain restriction', { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ messageId: 'brevo-ok-1' }), { status: 201 }));

    const failoverCfg = loadConfig({
      NODE_ENV: 'test',
      EMAIL_PROVIDER: 'auto',
      RESEND_API_KEY: 're_dummy_key',
      BREVO_API_KEY: 'xkeysib_dummy_key',
      MAIL_FROM: 'BEMAS Support <no-reply@bemas.id>'
    });
    const sender = createDefaultMailSender(failoverCfg);
    const mailRes = await sender.sendIssueReplyEmail({
      to: 'giva@student.itk.ac.id',
      reporterName: 'Giva',
      reportId: 'rep-1',
      subject: 'Uji Failover',
      status: 'Selesai',
      adminReply: 'Sudah ditangani.'
    });
    expect(mailRes.sent).toBe(true);
    expect(mailRes.provider).toBe('brevo');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockRestore();
  });

  it('BEMAS Pro (F1-F14 + QRIS Sandbox + Admin Pro): onboarding, gating, meal plan, pantry, replan, receipt confirm, & admin toggle', async () => {
    const userLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'giva@student.itk.ac.id', password: 'Password123!' });
    expect(userLogin.status).toBe(200);
    const userToken = userLogin.body.token as string;
    const authUser = userLogin.body.user as { id: string };

    // Initial Free state
    const initRes = await request(app)
      .get('/api/v1/pro/state')
      .set('Authorization', `Bearer ${userToken}`);
    expect(initRes.status).toBe(200);
    expect(initRes.body.state.planTier).toBe('free');
    expect(initRes.body.state.pantry).toEqual([]);
    expect(initRes.body.state.mealPlans).toHaveLength(7);
    expect(initRes.body.state.preferences.reminderChannels).toEqual({
      webPush: true,
      email: false,
      telegram: false
    });
    expect(initRes.body.limits.dailyAiLimit).toBe(5);
    expect(initRes.body.limits.monthlyPhotoLimit).toBe(0);
    expect(initRes.body.limits.mealPlanVisibleDays).toBe(1);

    // F1: Onboarding (±1 Menit)
    const onboardRes = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        weeklyBudgetIdr: 180000,
        dineOutBudgetIdr: 60000,
        defaultServings: 2,
        maxCookMinutes: 20,
        cookingTools: ['Satu Kompor', 'Wajan / Teflon'],
        dietaryRestrictions: ['Tanpa Babi/Alkohol'],
        initialIngredientsText: 'Telur Ayam, Tempe, Bawang Putih'
      });
    expect(onboardRes.status).toBe(200);
    expect(onboardRes.body.state.preferences.onboardingCompleted).toBe(true);
    expect(onboardRes.body.state.mealPlans.length).toBe(7);
    const uniqueTitles = new Set(onboardRes.body.state.mealPlans.map((p: { recipe: { title: string } }) => p.recipe.title));
    expect(uniqueTitles.size).toBe(7);
    expect(onboardRes.body.state.pantry.length).toBeGreaterThanOrEqual(3);

    // Free gating: Day 2 locked
    const day2Id = onboardRes.body.state.mealPlans[1].id as string;
    const lockedRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${day2Id}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'cooked' });
    expect(lockedRes.status).toBe(403);
    expect(lockedRes.body.code).toBe('PRO_REQUIRED');

    // F13: Trial 7 hari gratis
    const trialRes = await request(app)
      .post('/api/v1/pro/trial/start')
      .set('Authorization', `Bearer ${userToken}`);
    expect(trialRes.status).toBe(200);
    expect(trialRes.body.state.planTier).toBe('trial');
    expect(trialRes.body.limits.dailyAiLimit).toBe(20);
    expect(trialRes.body.limits.monthlyPhotoLimit).toBe(30);
    expect(trialRes.body.limits.mealPlanVisibleDays).toBe(7);

    // F2 + F4 + F11: Masak hari pertama -> update laporan estimasi
    const day1Id = onboardRes.body.state.mealPlans[0].id as string;
    const cookRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${day1Id}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'cooked' });
    expect(cookRes.status).toBe(200);
    expect(cookRes.body.weeklyReport.isEstimate).toBe(true);
    expect(cookRes.body.weeklyReport.cookedCount).toBe(1);

    // F5: Makan di luar hari kedua -> triggers replan otomatis
    const dineRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${day2Id}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'dined_out', dineOutCostIdr: 18000, placeName: 'Warung Mas Eko' });
    expect(dineRes.status).toBe(200);
    expect(dineRes.body.replanTriggered).toBe(true);
    expect(dineRes.body.weeklyReport.dinedOutCount).toBe(1);

    // F3: Buy all shopping list -> pantry
    const buyAllRes = await request(app)
      .post('/api/v1/pro/shopping-list/toggle')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ mode: 'buy_all' });
    expect(buyAllRes.status).toBe(200);

    // F4 + F10 + Swap Menu: Pantry adjust otomatis replan hari pending, dan Swap ganti menu 1 hari
    const day3Before = dineRes.body.state.mealPlans[2] as { id: string; recipe: { title: string } };
    const swapRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${day3Before.id}/swap`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(swapRes.status).toBe(200);
    expect(swapRes.body.state.mealPlans[2].recipe.title).not.toBe(day3Before.recipe.title);

    const adjustRes = await request(app)
      .post('/api/v1/pro/pantry/adjust')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ addName: 'Bayam Hijau', quantityLevel: 'full' });
    expect(adjustRes.status).toBe(200);
    expect(adjustRes.body.state.pantry.some((p: { name: string }) => p.name.includes('Bayam'))).toBe(true);
    // Pastikan meal plan pending menyesuaikan stok baru yang ditambahkan (masih 7 hari & bervariasi)
    const pendingPlansAfter = adjustRes.body.state.mealPlans.filter((p: { status: string }) => p.status === 'pending');
    expect(pendingPlansAfter.length).toBeGreaterThan(0);

    const syncRes = await request(app)
      .post('/api/v1/pro/pantry/weekly-sync')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ detectedIngredients: ['Telur Ayam', 'Wortel', 'Tahu Putih'] });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.weeklySyncDue).toBe(false);

    // F7 + F8: Dine-out log & Mode Hari Capek
    const dineLogRes = await request(app)
      .post('/api/v1/pro/dine-out/log')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ placeId: 'place-1', placeName: 'Warung Kampus ITK', menuName: 'Nasi Ayam Geprek', estimatedCostIdr: 15000 });
    expect(dineLogRes.status).toBe(200);
    expect(dineLogRes.body.tiredMode.fastRecipe).toBeDefined();
    expect(Array.isArray(dineLogRes.body.tiredMode.affordablePlaces)).toBe(true);

    // F9: Receipt parse -> mandatory confirmation -> confirm into pantry
    const parseRes = await request(app)
      .post('/api/v1/pro/receipts/parse')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ mode: 'traditional_market', marketItemsText: 'Ikan Tongkol, Tomat', totalSpentIdr: 25000 });
    expect(parseRes.status).toBe(200);
    expect(parseRes.body.requiresConfirmation).toBe(true);
    expect(parseRes.body.draftItems.length).toBe(2);

    const confirmReceiptRes = await request(app)
      .post('/api/v1/pro/receipts/confirm')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ items: parseRes.body.draftItems });
    expect(confirmReceiptRes.status).toBe(200);
    expect(confirmReceiptRes.body.state.pantry.some((p: { name: string }) => p.name.includes('Ikan Tongkol'))).toBe(true);

    // F6: Reminders preferences (max 2/hari) & test send
    const remPrefRes = await request(app)
      .post('/api/v1/pro/reminders/preferences')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ reminderChannels: { webPush: true, email: true, telegram: false } });
    expect(remPrefRes.status).toBe(200);
    expect(remPrefRes.body.reminders.length).toBeLessThanOrEqual(2);

    const remTestRes = await request(app)
      .post('/api/v1/pro/reminders/test')
      .set('Authorization', `Bearer ${userToken}`);
    expect(remTestRes.status).toBe(200);

    // F13: Checkout QRIS (anti-duplikat tagihan pending, user tidak bisa self-confirm, validasi nominal & idempotensi webhook, expiry 15 menit)
    const checkout59First = await request(app)
      .post('/api/v1/pro/subscriptions/checkout')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ packageId: 'semester_59k' });
    expect(checkout59First.status).toBe(201);

    // Checkout ulang paket sama me-reuse invoice pending yang masih aktif
    const checkout59Reuse = await request(app)
      .post('/api/v1/pro/subscriptions/checkout')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ packageId: 'semester_59k' });
    expect(checkout59Reuse.status).toBe(200);
    expect(checkout59Reuse.body.reused).toBe(true);
    expect(checkout59Reuse.body.transaction.id).toBe(checkout59First.body.transaction.id);

    // Pindah ke paket berbeda (monthly_15k) otomatis membatalkan tagihan 59k yang pending
    const checkout15Res = await request(app)
      .post('/api/v1/pro/subscriptions/checkout')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ packageId: 'monthly_15k' });
    expect(checkout15Res.status).toBe(201);
    expect(checkout15Res.body.transaction.amountIdr).toBe(15000);
    expect(checkout15Res.body.transaction.method).toBe('QRIS');
    expect(checkout15Res.body.transaction.qrisCode).not.toContain('SANDBOX');

    const old59Poll = await request(app)
      .get(`/api/v1/pro/subscriptions/transactions/${checkout59First.body.transaction.id}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(old59Poll.body.transaction.status).toBe('cancelled');

    // User tidak boleh mengonfirmasi pembayaran sendiri
    const selfConfirmBlocked = await request(app)
      .post('/api/v1/pro/subscriptions/confirm-sandbox')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ transactionId: checkout15Res.body.transaction.id });
    expect(selfConfirmBlocked.status).toBe(403);

    // Polling awal tetap pending
    const pollBefore = await request(app)
      .get(`/api/v1/pro/subscriptions/transactions/${checkout15Res.body.transaction.id}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(pollBefore.status).toBe(200);
    expect(pollBefore.body.transaction.status).toBe('pending');

    // Webhook dengan secret salah ditolak 401
    const badWebhook = await request(app)
      .post('/api/v1/pro/subscriptions/webhook')
      .set('x-webhook-secret', 'wrong-secret')
      .send({ transactionId: checkout15Res.body.transaction.id, status: 'paid' });
    expect(badWebhook.status).toBe(401);

    // Webhook dengan nominal berbeda dari tagihan ditolak 400
    const mismatchAmountWebhook = await request(app)
      .post('/api/v1/pro/subscriptions/webhook')
      .set('x-webhook-secret', config.paymentWebhookSecret)
      .send({ transactionId: checkout15Res.body.transaction.id, status: 'paid', amountIdr: 1000 });
    expect(mismatchAmountWebhook.status).toBe(400);

    // Webhook resmi memproses settlement secara atomik & idempoten (race condition hanya memperpanjang 1x)
    const [webhookA, webhookB] = await Promise.all([
      request(app)
        .post('/api/v1/pro/subscriptions/webhook')
        .set('x-webhook-secret', config.paymentWebhookSecret)
        .send({ transactionId: checkout15Res.body.transaction.id, status: 'paid', amountIdr: 15000 }),
      request(app)
        .post('/api/v1/pro/subscriptions/webhook')
        .set('x-webhook-secret', config.paymentWebhookSecret)
        .send({ transactionId: checkout15Res.body.transaction.id, status: 'paid', amountIdr: 15000 })
    ]);
    expect([webhookA.status, webhookB.status]).toEqual([200, 200]);
    const primaryRes = webhookA.body.overview ? webhookA : webhookB;
    const retryRes = webhookA.body.overview ? webhookB : webhookA;
    expect(retryRes.body.idempotent).toBe(true);
    expect(primaryRes.body.overview.state.planTier).toBe('pro');
    expect(primaryRes.body.overview.state.activePackage).toBe('monthly_15k');
    // Masa aktif hanya bertambah ~30 hari (1x), bukan 60 hari (2x)
    expect(primaryRes.body.overview.state.subscriptionEndsAt - Date.now()).toBeLessThan(35 * 24 * 60 * 60 * 1000);

    // Polling setelah dibayar otomatis menerima status paid + overview Pro
    const pollAfter = await request(app)
      .get(`/api/v1/pro/subscriptions/transactions/${checkout15Res.body.transaction.id}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(pollAfter.status).toBe(200);
    expect(pollAfter.body.transaction.status).toBe('paid');
    expect(pollAfter.body.overview.state.planTier).toBe('pro');

    const stateAfterConfirm = await request(app)
      .get('/api/v1/pro/state')
      .set('Authorization', `Bearer ${userToken}`);
    expect(stateAfterConfirm.body.state.subscriptionEndsAt).toBe(
      primaryRes.body.overview.state.subscriptionEndsAt
    );

    // Tagihan yang sudah lewat 15 menit otomatis berubah menjadi expired dan ditolak saat webhook paid
    await store.createPaymentTransaction({
      id: 'tx-qris-expired-test',
      userId: authUser.id,
      userName: 'Giva',
      userEmail: 'giva@student.itk.ac.id',
      packageId: 'monthly_15k',
      amountIdr: 15000,
      method: 'QRIS',
      status: 'pending',
      qrisCode: 'BEMAS-QRIS|monthly_15k|RP15000|tx-qris-expired-test',
      createdAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      paidAt: null
    });
    const expiredWebhookRes = await request(app)
      .post('/api/v1/pro/subscriptions/webhook')
      .set('x-webhook-secret', config.paymentWebhookSecret)
      .send({ transactionId: 'tx-qris-expired-test', status: 'paid' });
    expect(expiredWebhookRes.status).toBe(409);
    const expiredPollRes = await request(app)
      .get('/api/v1/pro/subscriptions/transactions/tx-qris-expired-test')
      .set('Authorization', `Bearer ${userToken}`);
    expect(expiredPollRes.body.transaction.status).toBe('expired');

    // Konektor webhook Xendit (x-callback-token)
    const prevXenditToken = config.xenditCallbackToken;
    config.xenditCallbackToken = 'test-xendit-callback-token';
    try {
      const badXendit = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/xendit')
        .set('x-callback-token', 'wrong-token')
        .send({ data: { reference_id: checkout15Res.body.transaction.id, status: 'SUCCEEDED' } });
      expect(badXendit.status).toBe(401);

      const okXendit = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/xendit')
        .set('x-callback-token', 'test-xendit-callback-token')
        .send({ data: { reference_id: checkout15Res.body.transaction.id, status: 'SUCCEEDED' } });
      expect(okXendit.status).toBe(200);
      expect(okXendit.body.idempotent).toBe(true);
    } finally {
      config.xenditCallbackToken = prevXenditToken;
    }

    // Konektor webhook Midtrans (verifikasi signature SHA-512 & settlement -> paid + idempoten)
    const prevMidtransKey = config.midtransServerKey;
    config.midtransServerKey = 'SB-Mid-server-TestKey123';
    try {
      await store.createPaymentTransaction({
        id: 'tx-qris-midtrans-test',
        userId: authUser.id,
        userName: 'Giva',
        userEmail: 'giva@student.itk.ac.id',
        packageId: 'monthly_15k',
        amountIdr: 15000,
        method: 'QRIS',
        status: 'pending',
        qrisCode: 'https://api.sandbox.midtrans.com/v2/qris/tx-qris-midtrans-test/qr-code',
        createdAt: new Date().toISOString(),
        paidAt: null
      });

      const badMidtrans = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/midtrans')
        .send({
          order_id: 'tx-qris-midtrans-test',
          status_code: '200',
          gross_amount: '15000.00',
          transaction_status: 'settlement',
          signature_key: '0'.repeat(128)
        });
      expect(badMidtrans.status).toBe(401);

      const validSig = crypto
        .createHash('sha512')
        .update('tx-qris-midtrans-test20015000.00SB-Mid-server-TestKey123')
        .digest('hex');

      const okMidtrans = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/midtrans')
        .send({
          order_id: 'tx-qris-midtrans-test',
          status_code: '200',
          gross_amount: '15000.00',
          transaction_status: 'settlement',
          signature_key: validSig
        });
      expect(okMidtrans.status).toBe(200);
      expect(okMidtrans.body.transaction.status).toBe('paid');

      const retryMidtrans = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/midtrans')
        .send({
          order_id: 'tx-qris-midtrans-test',
          status_code: '200',
          gross_amount: '15000.00',
          transaction_status: 'settlement',
          signature_key: validSig
        });
      expect(retryMidtrans.status).toBe(200);
      expect(retryMidtrans.body.idempotent).toBe(true);
    } finally {
      config.midtransServerKey = prevMidtransKey;
    }

    const cancelRes = await request(app)
      .post('/api/v1/pro/subscriptions/cancel')
      .set('Authorization', `Bearer ${userToken}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.state.planTier).toBe('free');
    expect(cancelRes.body.state.subscriptionStatus).toBe('cancelled');

    // F14: Admin Pro overview + manual package activation
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@bemas.id', password: 'Password123!' });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.token as string;

    const overviewRes = await request(app)
      .get('/api/v1/admin/pro/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.totalRevenueIdr).toBe(30000);
    expect(overviewRes.body.transactions.length).toBe(4);

    const toggleRes = await request(app)
      .patch(`/api/v1/admin/pro/users/${authUser.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'activate_semester' });
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.state.planTier).toBe('pro');
    expect(toggleRes.body.state.activePackage).toBe('semester_59k');
  });

  it('Security & Kitchen Regresi: Bayam != Ayam, AI quota & error sanitization, IDOR reports/my, dan replan kadaluwarsa', async () => {
    // 1. Word-boundary ingredient matching: Bayam tidak cocok dengan Ayam
    expect(ingredientsMatch('Bayam', 'Ayam')).toBe(false);
    expect(ingredientsMatch('Bayam Hijau', 'ayam')).toBe(false);
    expect(ingredientsMatch('Telur Ayam', 'ayam')).toBe(true);

    const baseState = createInitialProState('usr-test-match');
    baseState.pantry = [
      {
        id: 'pan-bayam',
        name: 'Bayam',
        quantityLevel: 'full',
        estimatedExpiryAt: Date.now() + 3 * 24 * 60 * 60 * 1000,
        source: 'manual',
        updatedAt: new Date().toISOString()
      }
    ];
    const ayamRecipePlan = {
      ...baseState.mealPlans[0],
      id: 'plan-ayam-check',
      status: 'pending' as const,
      recipe: {
        ...baseState.mealPlans[0].recipe,
        id: 'pro-cat-ayam-kecap-1',
        title: 'Ayam Tumis Bawang Kecap',
        matchedIngredients: ['ayam', 'bawang putih'],
        additionalIngredients: ['kecap manis']
      }
    };
    const shoppingFromBayam = recomputeShoppingList([ayamRecipePlan], baseState.pantry, []);
    expect(shoppingFromBayam.some(item => item.name.toLowerCase() === 'ayam')).toBe(true);

    // 2. Meal plan yang seluruhnya sudah lewat tanggal hari ini diregenerasi oleh reconcileProStateOnLoad
    const staleState = createInitialProState('usr-stale');
    staleState.preferences.lastActiveDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    staleState.mealPlans = staleState.mealPlans.map((p, i) => ({
      ...p,
      date: new Date(Date.now() - (i + 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    }));
    const reconciled = reconcileProStateOnLoad(staleState);
    const todayIso = new Date().toISOString().slice(0, 10);
    expect(reconciled.mealPlans.some(p => p.date >= todayIso)).toBe(true);
    const replanned = replanUpcomingDays(reconciled, todayIso);
    expect(replanned.every(p => p.date >= todayIso)).toBe(true);
    expect(replanned.length).toBeLessThanOrEqual(7);

    // 3. GET /api/v1/reports/my tidak membocorkan laporan anonim berdasarkan kecocokan email saja (IDOR)
    await request(app).post('/api/v1/reports').send({
      name: 'Anonim Spoof',
      email: 'giva@student.itk.ac.id',
      category: 'Bug / Error Aplikasi',
      subject: 'Laporan Anonim Email Sama',
      description: 'Laporan ini dikirim tanpa autentikasi dengan email user lain.'
    });
    const givaLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const givaToken = givaLogin.body.token as string;
    const myReportsRes = await request(app)
      .get('/api/v1/reports/my')
      .set('Authorization', `Bearer ${givaToken}`);
    expect(myReportsRes.status).toBe(200);
    expect(
      myReportsRes.body.reports.some((r: { subject: string }) => r.subject === 'Laporan Anonim Email Sama')
    ).toBe(false);

    // 4. AI Proxy quota enforcement (5/hari untuk Free) & sanitasi error upstream
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('<html><body>Secret stack trace</body></html>', { status: 502 }))
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 })
      );
    try {
      const sanitizedErrRes = await request(app)
        .post('/api/v1/ai/generate')
        .set('Authorization', `Bearer ${givaToken}`)
        .set('x-goog-api-key', 'AIzaSyTestHeaderKey')
        .send({ model: 'gemini-2.5-flash', contents: [{ parts: [{ text: 'Halo' }] }] });
      expect(sanitizedErrRes.status).toBe(502);
      expect(sanitizedErrRes.body.success).toBe(false);
      expect(JSON.stringify(sanitizedErrRes.body)).not.toContain('Secret stack trace');

      for (let i = 0; i < 5; i++) {
        const okAiRes = await request(app)
          .post('/api/v1/ai/generate')
          .set('Authorization', `Bearer ${givaToken}`)
          .set('x-goog-api-key', 'AIzaSyTestHeaderKey')
          .send({ model: 'gemini-2.5-flash', contents: [{ parts: [{ text: `Resep ${i}` }] }] });
        expect(okAiRes.status).toBe(200);
      }

      const quotaExceededRes = await request(app)
        .post('/api/v1/ai/generate')
        .set('Authorization', `Bearer ${givaToken}`)
        .set('x-goog-api-key', 'AIzaSyTestHeaderKey')
        .send({ model: 'gemini-2.5-flash', contents: [{ parts: [{ text: 'Resep ke-6' }] }] });
      expect(quotaExceededRes.status).toBe(429);
      expect(quotaExceededRes.body.code).toBe('AI_QUOTA_EXCEEDED');
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('Workstream 1 Fixes: JWT revocation setelah ubah sandi, ?lat=&lng= kosong bukan (0,0), idempotensi cooked/dined_out, dineOutCostIdr=0, & reminder hardening', async () => {
    // 1. TRUST_PROXY parsing
    expect(loadConfig({ NODE_ENV: 'test' }).trustProxy).toBe(1);
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '0' }).trustProxy).toBe(0);
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '2' }).trustProxy).toBe(2);

    // 2. Password change revokes old JWT while new login token works
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    expect(loginRes.status).toBe(200);
    const oldToken = loginRes.body.token as string;

    const preChangeMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(preChangeMe.status).toBe(200);

    const changePassRes = await request(app)
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'Password123!', newPassword: 'PasswordBaru77!' });
    expect(changePassRes.status).toBe(200);

    const revokedMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(revokedMe.status).toBe(401);

    const revokedFav = await request(app)
      .get('/api/v1/favorites/recipes')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(revokedFav.status).toBe(401);

    const newLoginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'PasswordBaru77!'
    });
    expect(newLoginRes.status).toBe(200);
    const newToken = newLoginRes.body.token as string;

    const newMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${newToken}`);
    expect(newMe.status).toBe(200);

    const newFav = await request(app)
      .get('/api/v1/favorites/recipes')
      .set('Authorization', `Bearer ${newToken}`);
    expect(newFav.status).toBe(200);

    // 3. Empty ?lat=&lng= query strings do NOT return (0, 0) distances
    const emptyQueryPlaces = await request(app).get('/api/v1/places?lat=&lng=');
    expect(emptyQueryPlaces.status).toBe(200);
    expect(emptyQueryPlaces.body.places.length).toBeGreaterThan(0);
    expect(
      emptyQueryPlaces.body.places.every((p: { distanceKm?: number }) => p.distanceKm === undefined)
    ).toBe(true);

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const emptyOsmCoords = await request(app)
      .get('/api/v1/admin/osm/nearby?lat=&lng=')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(emptyOsmCoords.status).toBe(400);

    // 4. Reminder gating (403 on free), telegramChatId preservation, & honest email dispatch status
    const freeRemTest = await request(app)
      .post('/api/v1/pro/reminders/test')
      .set('Authorization', `Bearer ${newToken}`);
    expect(freeRemTest.status).toBe(403);

    const trialRes = await request(app)
      .post('/api/v1/pro/trial/start')
      .set('Authorization', `Bearer ${newToken}`);
    expect(trialRes.status).toBe(200);

    const setChatRes = await request(app)
      .put('/api/v1/pro/reminders/preferences')
      .set('Authorization', `Bearer ${newToken}`)
      .send({ reminderChannels: { webPush: true, email: true, telegram: true, telegramChatId: '123456789' } });
    expect(setChatRes.status).toBe(200);
    expect(setChatRes.body.reminderChannels.telegramChatId).toBe('123456789');

    const keepChatRes = await request(app)
      .put('/api/v1/pro/reminders/preferences')
      .set('Authorization', `Bearer ${newToken}`)
      .send({ reminderChannels: { webPush: false, email: true, telegram: true } });
    expect(keepChatRes.status).toBe(200);
    expect(keepChatRes.body.reminderChannels.telegramChatId).toBe('123456789');

    const okRemTest = await request(app)
      .post('/api/v1/pro/reminders/test')
      .set('Authorization', `Bearer ${newToken}`);
    expect(okRemTest.status).toBe(200);
    expect(okRemTest.body.dispatched.email).toBe(true);
    expect(sentEmails.some(e => e.kind === 'reminder')).toBe(true);

    // Honest email dispatch failure check
    const failingStore = await InMemoryDataStore.createSeeded('Password123!');
    const failingMailApp = createApp(failingStore, {
      enableRateLimit: false,
      mailSender: {
        async sendPasswordResetEmail() {
          return { sent: false, provider: 'log' };
        },
        async sendIssueReplyEmail() {
          return { sent: false, provider: 'log' };
        },
        async sendKitchenReminderEmail() {
          return { sent: false, provider: 'log', error: 'No provider' };
        }
      }
    });
    const fLogin = await request(failingMailApp).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    await request(failingMailApp)
      .post('/api/v1/pro/trial/start')
      .set('Authorization', `Bearer ${fLogin.body.token}`);
    const honestFailRes = await request(failingMailApp)
      .post('/api/v1/pro/reminders/test')
      .set('Authorization', `Bearer ${fLogin.body.token}`);
    expect(honestFailRes.status).toBe(200);
    expect(honestFailRes.body.dispatched.email).toBe(false);

    // 5. Idempotent cooked & dined_out actions + dineOutCostIdr=0 preservation
    const onboardRes = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${newToken}`)
      .send({
        weeklyBudgetIdr: 200000,
        dineOutBudgetIdr: 50000,
        defaultServings: 1,
        maxCookMinutes: 25,
        cookingTools: ['Satu Kompor', 'Wajan / Teflon'],
        initialIngredientsText: 'Telur Ayam, Tahu Putih, Bayam'
      });
    expect(onboardRes.status).toBe(200);
    const day1Id = onboardRes.body.state.mealPlans[0].id as string;
    const day2Id = onboardRes.body.state.mealPlans[1].id as string;

    const firstCook = await request(app)
      .post(`/api/v1/pro/meal-plans/${day1Id}/action`)
      .set('Authorization', `Bearer ${newToken}`)
      .send({ action: 'cooked' });
    expect(firstCook.status).toBe(200);
    const pantryAfterFirstCook = firstCook.body.state.pantry;

    const secondCook = await request(app)
      .post(`/api/v1/pro/meal-plans/${day1Id}/action`)
      .set('Authorization', `Bearer ${newToken}`)
      .send({ action: 'cooked' });
    expect(secondCook.status).toBe(200);
    expect(secondCook.body.replanTriggered).toBe(false);
    expect(secondCook.body.weeklyReport.cookedCount).toBe(1);
    expect(secondCook.body.state.pantry).toEqual(pantryAfterFirstCook);

    const firstDineZero = await request(app)
      .post(`/api/v1/pro/meal-plans/${day2Id}/action`)
      .set('Authorization', `Bearer ${newToken}`)
      .send({ action: 'dined_out', dineOutCostIdr: 0, placeName: 'Traktiran' });
    expect(firstDineZero.status).toBe(200);
    expect(firstDineZero.body.state.dineOutLogs).toHaveLength(1);
    expect(firstDineZero.body.state.dineOutLogs[0].estimatedCostIdr).toBe(0);
    expect(firstDineZero.body.weeklyReport.estimatedDineOutSpendIdr).toBe(0);

    const secondDineZero = await request(app)
      .post(`/api/v1/pro/meal-plans/${day2Id}/action`)
      .set('Authorization', `Bearer ${newToken}`)
      .send({ action: 'dined_out', dineOutCostIdr: 0, placeName: 'Traktiran' });
    expect(secondDineZero.status).toBe(200);
    expect(secondDineZero.body.replanTriggered).toBe(false);
    expect(secondDineZero.body.state.dineOutLogs).toHaveLength(1);
    expect(secondDineZero.body.weeklyReport.dinedOutCount).toBe(1);

    const zeroDineLogRes = await request(app)
      .post('/api/v1/pro/dine-out/log')
      .set('Authorization', `Bearer ${newToken}`)
      .send({ placeId: 'place-salwa', placeName: 'Salwa', menuName: 'Gratis', estimatedCostIdr: 0 });
    expect(zeroDineLogRes.status).toBe(200);
    expect(zeroDineLogRes.body.state.dineOutLogs[0].estimatedCostIdr).toBe(0);

    // 6. WITA dates, 7-day dineOutLogs filter, & market receipt >12 items total accuracy
    const utcLateMs = Date.parse('2026-05-31T17:30:00.000Z'); // 2026-06-01 01:30 WITA
    expect(getTodayIsoDate(utcLateMs)).toBe('2026-06-01');
    expect(getMonthKey(utcLateMs)).toBe('2026-06');

    const marketDrafts = parseReceiptTextOrMarketPhoto({
      mode: 'traditional_market',
      marketItemsText: Array.from({ length: 15 }, (_, i) => `Bahan ${i + 1}`).join(', '),
      totalSpentIdr: 50000
    });
    expect(marketDrafts).toHaveLength(12);
    const totalDraftSum = marketDrafts.reduce((sum, item) => sum + item.priceIdr, 0);
    expect(totalDraftSum).toBe(50000);

    const reportState = createInitialProState('usr-wita-report', utcLateMs);
    reportState.dineOutLogs = [
      {
        id: 'log-in-window',
        placeId: 'p1',
        placeName: 'Warung Dekat',
        menuName: 'Soto',
        estimatedCostIdr: 15000,
        loggedAt: new Date(utcLateMs).toISOString()
      },
      {
        id: 'log-too-old',
        placeId: 'p2',
        placeName: 'Warung Lama',
        menuName: 'Bakso',
        estimatedCostIdr: 25000,
        loggedAt: new Date(utcLateMs - 8 * 24 * 60 * 60 * 1000).toISOString()
      }
    ];
    const weekly = computeWeeklyReport(reportState, utcLateMs);
    expect(weekly.estimatedDineOutSpendIdr).toBe(15000);
    expect(weekly.dinedOutCount).toBe(1);
  });

  it('Workstream 1 Enhancements: pantry kosong awal, validasi budget & weekly-sync, savings breakdown 7 hari, admin place empty menuList & geocode Nominatim', async () => {
    const userLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    expect(userLogin.status).toBe(200);
    const userToken = userLogin.body.token as string;

    // 1. Initial Pro state starts with empty pantry & default webPush=true, email=false, telegram=false
    const initPro = createInitialProState('usr-empty-pantry-check');
    expect(initPro.pantry).toEqual([]);
    expect(initPro.mealPlans).toHaveLength(7);
    expect(initPro.preferences.reminderChannels).toEqual({
      webPush: true,
      email: false,
      telegram: false
    });

    // 2. Onboarding budget validation rejects unrealistic budgets & invalid dineOutBudgetIdr
    const lowBudgetRes = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        weeklyBudgetIdr: 50000,
        dineOutBudgetIdr: 10000,
        defaultServings: 2,
        maxCookMinutes: 25
      });
    expect(lowBudgetRes.status).toBe(400);
    expect(lowBudgetRes.body.error).toContain('minimal');

    const dineOutTooHighRes = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        weeklyBudgetIdr: 150000,
        dineOutBudgetIdr: 150000,
        defaultServings: 1,
        maxCookMinutes: 25
      });
    expect(dineOutTooHighRes.status).toBe(400);
    expect(dineOutTooHighRes.body.error).toContain('lebih kecil');

    const cookRemainderTooLowRes = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        weeklyBudgetIdr: 150000,
        dineOutBudgetIdr: 135000,
        defaultServings: 1,
        maxCookMinutes: 25
      });
    expect(cookRemainderTooLowRes.status).toBe(400);
    expect(cookRemainderTooLowRes.body.error).toContain('sisa budget masak sendiri');

    const badServingsRes = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        weeklyBudgetIdr: 150000,
        dineOutBudgetIdr: 50000,
        defaultServings: 20,
        maxCookMinutes: 25
      });
    expect(badServingsRes.status).toBe(400);

    // Budget-aware meal planner favors affordable recipes on tight budget
    const tightBudgetState = createInitialProState('usr-tight-budget');
    tightBudgetState.preferences.weeklyBudgetIdr = 65000;
    tightBudgetState.preferences.dineOutBudgetIdr = 10000;
    tightBudgetState.preferences.defaultServings = 1;
    const tightPlans = generateSevenDayMealPlans(tightBudgetState, getTodayIsoDate());
    expect(tightPlans[0].estimatedCookCostIdr).toBeLessThanOrEqual(8500);

    // 3. Weekly sync rejects empty detectedIngredients instead of falling back to defaults
    await request(app)
      .post('/api/v1/pro/trial/start')
      .set('Authorization', `Bearer ${userToken}`);

    const emptySyncRes = await request(app)
      .post('/api/v1/pro/pantry/weekly-sync')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ detectedIngredients: [] });
    expect(emptySyncRes.status).toBe(400);
    expect(emptySyncRes.body.error).toContain('minimal satu bahan');

    // 4. Transparent savings breakdown & 7-day window filtering
    const nowMs = Date.now();
    const todayIso = getTodayIsoDate(nowMs);
    const oldDateIso = new Date(nowMs - 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const reportCheckState = createInitialProState('usr-savings-check', nowMs);
    reportCheckState.preferences.defaultServings = 2;
    reportCheckState.mealPlans[0] = {
      ...reportCheckState.mealPlans[0],
      date: todayIso,
      status: 'cooked',
      estimatedCookCostIdr: 16000,
      urgentIngredientsUsed: ['Bayam']
    };
    reportCheckState.mealPlans.push({
      ...reportCheckState.mealPlans[1],
      id: 'plan-stale-month-old',
      date: oldDateIso,
      status: 'cooked',
      estimatedCookCostIdr: 20000,
      urgentIngredientsUsed: ['Ayam', 'Tahu']
    });
    const report = computeWeeklyReport(reportCheckState, nowMs);
    expect(report.cookedCount).toBe(1);
    expect(report.avgWarungPricePerServingIdr).toBe(19000);
    expect(report.savedFoodUnitValueIdr).toBe(7500);
    expect(report.urgentSavedCount).toBe(1);
    expect(report.cookSavingsVsWarungIdr).toBe(19000 * 2 - 16000);
    expect(report.estimatedSavedFoodValueIdr).toBe(7500);
    expect(report.estimatedTotalSavingsIdr).toBe(19000 * 2 - 16000 + 7500);

    // 5. Admin add place with empty menuList auto-synthesizes 1 menu item & places newest first
    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@bemas.id',
      password: 'Password123!'
    });
    const adminToken = adminLogin.body.token as string;

    const badImgPlace = await request(app)
      .post('/api/v1/admin/places')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Warung Foto Tidak Valid',
        category: 'Warung Makan',
        address: 'Jl. Soekarno Hatta Km 15, Balikpapan',
        lat: -1.152,
        lng: 116.863,
        operatingHours: '08:00 - 21:00 WITA',
        featuredMenu: 'Nasi Campur',
        priceRange: 'Murah',
        imageUrl: 'ftp://invalid.local/foto.jpg',
        menuList: []
      });
    expect(badImgPlace.status).toBe(400);
    expect(badImgPlace.body.error).toContain('http:// atau https://');

    const emptyMenuPlace = await request(app)
      .post('/api/v1/admin/places')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Warung Paling Baru KM 15',
        category: 'Warung Makan',
        address: 'Jl. Soekarno Hatta Km 15, Balikpapan',
        lat: -1.1522,
        lng: 116.8632,
        operatingHours: '09:00 - 22:00 WITA',
        featuredMenu: 'Ayam Penyet Sambal Ijo',
        priceRange: 'Sedang',
        imageUrl: '',
        menuList: []
      });
    expect(emptyMenuPlace.status).toBe(201);
    expect(emptyMenuPlace.body.place.menuList).toHaveLength(1);
    expect(emptyMenuPlace.body.place.menuList[0]).toMatchObject({
      name: 'Ayam Penyet Sambal Ijo',
      price: 28000,
      description: 'Menu unggulan',
      isPopular: true
    });

    const publicPlacesAfterCreate = await request(app).get('/api/v1/places');
    expect(publicPlacesAfterCreate.status).toBe(200);
    expect(publicPlacesAfterCreate.body.places[0].id).toBe(emptyMenuPlace.body.place.id);

    // 6. Admin Nominatim Geocode Search & Reverse endpoints (RBAC + structured responses)
    const forbiddenGeo = await request(app)
      .get('/api/v1/admin/geocode/search?q=Karang%20Joang')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenGeo.status).toBe(403);

    const geoSearchBad = await request(app)
      .get('/api/v1/admin/geocode/search?q=a')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(geoSearchBad.status).toBe(400);

    const geoSearchOk = await request(app)
      .get('/api/v1/admin/geocode/search?q=Karang%20Joang')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(geoSearchOk.status).toBe(200);
    expect(geoSearchOk.body.success).toBe(true);
    expect(Array.isArray(geoSearchOk.body.results)).toBe(true);
    expect(geoSearchOk.body.results.length).toBeGreaterThan(0);
    expect(geoSearchOk.body.results[0]).toEqual(
      expect.objectContaining({
        displayName: expect.any(String),
        lat: expect.any(Number),
        lng: expect.any(Number)
      })
    );

    const geoReverseBad = await request(app)
      .get('/api/v1/admin/geocode/reverse?lat=999&lng=116.863')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(geoReverseBad.status).toBe(400);

    const geoReverseOk = await request(app)
      .get('/api/v1/admin/geocode/reverse?lat=-1.1525&lng=116.863')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(geoReverseOk.status).toBe(200);
    expect(geoReverseOk.body.success).toBe(true);
    expect(typeof geoReverseOk.body.address).toBe('string');
    expect(geoReverseOk.body.address.length).toBeGreaterThan(0);
  });

  it('Env Validation: loadConfig berjalan di NODE_ENV=test tanpa API key aktif & membaca seluruh env secret dari objek env', () => {
    const testCfg = loadConfig({ NODE_ENV: 'test' });
    expect(testCfg.nodeEnv).toBe('test');
    expect(testCfg.geminiApiKey).toBe('');
    expect(testCfg.resendApiKey).toBe('');
    expect(testCfg.brevoApiKey).toBe('');
    expect(testCfg.midtransServerKey).toBe('');
    expect(testCfg.xenditSecretKey).toBe('');
    expect(testCfg.databaseUrl).toBeUndefined();
    expect(testCfg.jwtSecret.length).toBeGreaterThanOrEqual(16);

    const customCfg = loadConfig({
      NODE_ENV: 'test',
      GEMINI_API_KEY: 'dummy-gemini-key',
      RESEND_API_KEY: 'dummy-resend-key',
      BREVO_API_KEY: 'dummy-brevo-key',
      DATABASE_URL: 'mysql://user:pass@localhost:3306/bemas_test',
      JWT_SECRET: 'custom-test-jwt-secret-key-at-least-32-chars',
      PAYMENT_WEBHOOK_SECRET: 'dummy-webhook-secret',
      MIDTRANS_SERVER_KEY: 'dummy-midtrans-key',
      XENDIT_SECRET_KEY: 'dummy-xendit-key',
      XENDIT_CALLBACK_TOKEN: 'dummy-xendit-callback'
    });
    expect(customCfg.geminiApiKey).toBe('dummy-gemini-key');
    expect(customCfg.resendApiKey).toBe('dummy-resend-key');
    expect(customCfg.brevoApiKey).toBe('dummy-brevo-key');
    expect(customCfg.databaseUrl).toBe('mysql://user:pass@localhost:3306/bemas_test');
    expect(customCfg.jwtSecret).toBe('custom-test-jwt-secret-key-at-least-32-chars');
    expect(customCfg.paymentWebhookSecret).toBe('dummy-webhook-secret');
    expect(customCfg.midtransServerKey).toBe('dummy-midtrans-key');
    expect(customCfg.xenditSecretKey).toBe('dummy-xendit-key');
    expect(customCfg.xenditCallbackToken).toBe('dummy-xendit-callback');
  });

  it('Fase 1 Security & Bug Fixes: AI proxy auth+TOCTOU, password refresh token, CORS *, Xendit amount+expiry, meal action transitions, & structured mail log', async () => {
    // 1. sanitizeText menjaga simbol perbandingan sekaligus menghapus tag HTML, dan tag-only ditolak
    expect(sanitizeText('<10 menit atau >5 menit')).toBe('<10 menit atau >5 menit');
    expect(sanitizeText('<b></b>')).toBe('');

    const tagOnlyReport = await request(app).post('/api/v1/reports').send({
      name: '<b></b>',
      email: 'budi@itk.ac.id',
      category: 'Bug / Error Aplikasi',
      subject: '<i></i>',
      description: '<script>x</script>'
    });
    expect(tagOnlyReport.status).toBe(400);

    // 2. CORS_ORIGIN=* tidak memblokir origin browser
    const prevCors = [...config.corsOrigins];
    config.corsOrigins = ['*'];
    try {
      const corsRes = await request(app)
        .get('/api/v1/health')
        .set('Origin', 'https://bemas-frontend.vercel.app');
      expect(corsRes.status).toBe(200);
      expect(corsRes.headers['access-control-allow-origin']).toBe('https://bemas-frontend.vercel.app');
    } finally {
      config.corsOrigins = prevCors;
    }

    // 3. Open Gemini AI proxy ditutup (401 tanpa auth & tanpa personal key), & TOCTOU race ditahan
    const prevGeminiKey = config.geminiApiKey;
    config.geminiApiKey = 'AQ.ServerTestKey12345';
    const aiFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 25));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
        status: 200
      });
    });
    try {
      const unauthAiRes = await request(app).post('/api/v1/ai/generate').send({
        model: 'gemini-2.5-flash',
        contents: [{ parts: [{ text: 'Halo' }] }]
      });
      expect(unauthAiRes.status).toBe(401);
      expect(unauthAiRes.body.code).toBe('AUTH_REQUIRED');

      const loginUser = await request(app).post('/api/v1/auth/login').send({
        email: 'giva@student.itk.ac.id',
        password: 'Password123!'
      });
      const token = loginUser.body.token as string;

      // 7 permintaan paralel untuk akun Free (limit 5/hari) -> tepat 5 sukses (200) & 2 ditolak (429)
      const parallelResults = await Promise.all(
        Array.from({ length: 7 }, (_, i) =>
          request(app)
            .post('/api/v1/ai/generate')
            .set('Authorization', `Bearer ${token}`)
            .send({ model: 'gemini-2.5-flash', contents: [{ parts: [{ text: `Prompt ${i}` }] }] })
        )
      );
      const okCount = parallelResults.filter(r => r.status === 200).length;
      const quotaCount = parallelResults.filter(r => r.status === 429).length;
      expect(okCount).toBe(5);
      expect(quotaCount).toBe(2);
    } finally {
      config.geminiApiKey = prevGeminiKey;
      aiFetchSpy.mockRestore();
    }

    // 4. PATCH /auth/password menerbitkan JWT baru, menolak currentPassword > 128 char, & mencabut JWT lama
    const passLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'giva@student.itk.ac.id',
      password: 'Password123!'
    });
    const oldToken = passLogin.body.token as string;

    const tooLongCurrent = await request(app)
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'A'.repeat(129), newPassword: 'PasswordBaru88!' });
    expect(tooLongCurrent.status).toBe(401);

    const changedPass = await request(app)
      .patch('/api/v1/auth/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'Password123!', newPassword: 'PasswordBaru88!' });
    expect(changedPass.status).toBe(200);
    expect(changedPass.body.token).toBeTruthy();

    const oldTokenCheck = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldTokenCheck.status).toBe(401);

    const newTokenCheck = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${changedPass.body.token}`);
    expect(newTokenCheck.status).toBe(200);

    // 5. AI cache poisoning dicegah (user non-admin tidak bisa menimpa entri aktif)
    const userToken = changedPass.body.token as string;
    const firstWrite = await request(app)
      .post('/api/v1/ai/cache')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        cacheKey: 'tahu|kecap',
        ingredientsKey: 'tahu, kecap',
        modelUsed: 'gemini-2.5-flash',
        recipes: [{ id: 'r-orig', title: 'Tahu Kecap Asli', steps: ['Goreng tahu dan beri kecap.'] }]
      });
    expect(firstWrite.status).toBe(201);

    const overwriteAttempt = await request(app)
      .post('/api/v1/ai/cache')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        cacheKey: 'tahu|kecap',
        ingredientsKey: 'tahu, kecap',
        modelUsed: 'evil',
        recipes: [{ id: 'r-evil', title: 'Resep Palsu', steps: ['Spam'] }]
      });
    expect(overwriteAttempt.status).toBe(200);
    const cachedAfter = await request(app).get('/api/v1/ai/cache/tahu%7Ckecap');
    expect(cachedAfter.body.entry.recipes[0].title).toBe('Tahu Kecap Asli');

    // 6. Payment Sandbox gating di production + Xendit amount validation + late webhook settlement + cancel resets expiry
    const prevSandbox = config.enablePaymentSandbox;
    const prevXenditKey = config.xenditSecretKey;
    const prevXenditCb = config.xenditCallbackToken;
    config.enablePaymentSandbox = false;
    config.xenditSecretKey = '';
    try {
      const blockedCheckout = await request(app)
        .post('/api/v1/pro/subscriptions/checkout')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ packageId: 'monthly_15k' });
      expect(blockedCheckout.status).toBe(503);
      expect(blockedCheckout.body.code).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
    } finally {
      config.enablePaymentSandbox = prevSandbox;
      config.xenditSecretKey = prevXenditKey;
    }

    config.xenditSecretKey = 'xnd_development_test_key';
    config.xenditCallbackToken = 'xendit-cb-test-token';
    try {
      await store.createPaymentTransaction({
        id: 'tx-xendit-late-ok',
        userId: newTokenCheck.body.user.id,
        userName: 'Giva',
        userEmail: 'giva@student.itk.ac.id',
        packageId: 'monthly_15k',
        amountIdr: 15000,
        method: 'QRIS',
        status: 'pending',
        qrisCode: '0'.repeat(320),
        createdAt: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
        paidAt: null
      });

      const wrongXenditAmt = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/xendit')
        .set('x-callback-token', 'xendit-cb-test-token')
        .send({
          data: { reference_id: 'tx-xendit-late-ok', status: 'SUCCEEDED', amount: 100, currency: 'IDR' }
        });
      expect(wrongXenditAmt.status).toBe(400);

      const okXenditLate = await request(app)
        .post('/api/v1/pro/subscriptions/webhook/xendit')
        .set('x-callback-token', 'xendit-cb-test-token')
        .send({
          data: { reference_id: 'tx-xendit-late-ok', status: 'SUCCEEDED', amount: 15000, currency: 'IDR' }
        });
      expect(okXenditLate.status).toBe(200);
      expect(okXenditLate.body.transaction.status).toBe('paid');
    } finally {
      config.xenditSecretKey = prevXenditKey;
      config.xenditCallbackToken = prevXenditCb;
    }

    const cancelSub = await request(app)
      .post('/api/v1/pro/subscriptions/cancel')
      .set('Authorization', `Bearer ${userToken}`);
    expect(cancelSub.status).toBe(200);
    expect(cancelSub.body.state.subscriptionEndsAt).toBeNull();
    expect(cancelSub.body.state.activePackage).toBeNull();

    // 7. Meal action transisi (cooked -> skipped -> cooked tidak dobel kurangi stok; dined_out -> skipped -> dined_out tidak dobel log)
    await request(app).post('/api/v1/pro/trial/start').set('Authorization', `Bearer ${userToken}`);
    const onboard = await request(app)
      .post('/api/v1/pro/onboarding')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        weeklyBudgetIdr: 200000,
        dineOutBudgetIdr: 50000,
        defaultServings: 1,
        maxCookMinutes: 25,
        dietaryRestrictions: ['Alergi Telur'],
        initialIngredientsText: 'Tempe, Tahu, Kangkung'
      });
    expect(onboard.status).toBe(200);
    expect(
      onboard.body.state.mealPlans.every(
        (p: { recipe: { title: string } }) => !p.recipe.title.toLowerCase().includes('telur')
      )
    ).toBe(true);

    const planId = onboard.body.state.mealPlans[0].id as string;
    await request(app)
      .post(`/api/v1/pro/meal-plans/${planId}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'cooked' });
    const skippedRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${planId}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'skipped' });
    const pantryAfterSkip = skippedRes.body.state.pantry;
    const recookRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${planId}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'cooked' });
    expect(recookRes.body.state.pantry).toEqual(pantryAfterSkip);

    const plan2Id = recookRes.body.state.mealPlans[1].id as string;
    await request(app)
      .post(`/api/v1/pro/meal-plans/${plan2Id}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'dined_out', dineOutCostIdr: 15000 });
    await request(app)
      .post(`/api/v1/pro/meal-plans/${plan2Id}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'skipped' });
    const reDineRes = await request(app)
      .post(`/api/v1/pro/meal-plans/${plan2Id}/action`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'dined_out', dineOutCostIdr: 12000 });
    expect(reDineRes.body.state.dineOutLogs).toHaveLength(1);
    expect(reDineRes.body.state.dineOutLogs[0].estimatedCostIdr).toBe(12000);

    // 8. Structured fallback log saat produksi tanpa env email tidak crash
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const prodMailCfg = loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'prod-secret-key-99887766554433221100-super-aman'
      });
      const prodSender = createDefaultMailSender(prodMailCfg);
      const resMail = await prodSender.sendPasswordResetEmail({
        to: 'giva@student.itk.ac.id',
        name: 'Giva',
        resetUrl: 'https://bemas.vercel.app/#reset-password?token=abc',
        expiresMinutes: 30
      });
      expect(resMail).toEqual({ sent: false, provider: 'log' });
      expect(infoSpy).toHaveBeenCalledTimes(1);
      const loggedJson = JSON.parse(String(infoSpy.mock.calls[0]?.[0]));
      expect(loggedJson.event).toBe('bemas_mail_fallback_log');
      expect(loggedJson.reason).toBe('no_email_provider_configured');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('Fase 4 Parity InMemoryDataStore: updatePlace dedup menu ID, listUsers/listReports shape & sort, AI cache clone, & ER_DUP_ENTRY', async () => {
    const parityStore = await InMemoryDataStore.createSeeded('Password123!');

    // 1. updatePlace menulis ulang ID menu duplikat/asing & menghapus phone kosong
    const createdPlace = await parityStore.createPlace({
      id: 'place-parity-1',
      name: 'Warung Parity',
      category: 'Warung Makan',
      address: 'Jl. Soekarno Hatta Km 15',
      lat: -1.15,
      lng: 116.86,
      operatingHours: '08:00 - 21:00',
      phone: '08123456789',
      featuredMenu: 'Nasi Goreng',
      priceRange: 'Murah',
      isVerified: true,
      menuList: [{ id: 'place-parity-1-m-0', name: 'Nasi Goreng', price: 15000 }]
    });
    const updatedPlace = await parityStore.updatePlace(createdPlace.id, {
      phone: '',
      menuList: [
        { id: 'place-parity-1-m-0', name: 'Nasi Goreng', price: 16000 },
        { id: 'place-parity-1-m-0', name: 'Duplikat ID Menu', price: 12000 },
        { id: 'foreign-other-place-menu', name: 'Menu Asing', price: 14000 }
      ]
    });
    expect(updatedPlace).not.toBeNull();
    expect(updatedPlace!.phone).toBeUndefined();
    const updatedMenuIds = updatedPlace!.menuList.map(m => m.id);
    expect(new Set(updatedMenuIds).size).toBe(3);
    expect(updatedMenuIds[1]).toContain('place-parity-1-m-');
    expect(updatedMenuIds[2]).toContain('place-parity-1-m-');

    // 2. listUsers mengurutkan createdAt DESC dan tidak menyertakan tokenVersion
    const listedUsers = await parityStore.listUsers();
    expect(listedUsers.length).toBeGreaterThanOrEqual(2);
    expect(listedUsers[0].createdAt >= listedUsers[1].createdAt).toBe(true);
    expect('tokenVersion' in listedUsers[0]).toBe(false);

    // 3. listReports menyertakan repliedBy/repliedAt null dan urutan createdAt DESC
    await parityStore.createReport({
      id: 'rep-old',
      userId: null,
      name: 'Budi',
      email: 'budi@example.com',
      category: 'Saran & Lainnya',
      subject: 'Laporan Lama',
      description: 'Deskripsi laporan lama sekali.',
      createdAt: '2026-09-01T10:00:00.000Z'
    });
    await parityStore.createReport({
      id: 'rep-new',
      userId: null,
      name: 'Siti',
      email: 'siti@example.com',
      category: 'Saran & Lainnya',
      subject: 'Laporan Baru',
      description: 'Deskripsi laporan baru masuk.',
      createdAt: '2026-10-01T10:00:00.000Z'
    });
    const listedReports = await parityStore.listReports();
    expect(listedReports.map(r => r.id)).toEqual(['rep-new', 'rep-old']);
    expect(listedReports[0].repliedBy).toBeNull();
    expect(listedReports[0].repliedAt).toBeNull();

    // 4. getAiCache mengembalikan deep clone & createUser/createPaymentTransaction menolak duplikat
    await parityStore.setAiCache({
      cacheKey: 'k-parity',
      ingredientsKey: 'telur',
      recipes: [
        {
          id: 'r-1',
          title: 'Telur Dadar',
          description: 'Cepat',
          matchedIngredients: ['Telur'],
          additionalIngredients: [],
          prepTime: '5 Menit',
          difficulty: 'Mudah',
          servings: 1,
          steps: ['Kocok dan goreng']
          ,
          source: 'Curated'
        }
      ],
      modelUsed: 'Curated',
      createdAt: new Date().toISOString()
    });
    const cachedA = await parityStore.getAiCache('k-parity');
    cachedA!.recipes[0].title = 'DIMUTASI';
    const cachedB = await parityStore.getAiCache('k-parity');
    expect(cachedB!.recipes[0].title).toBe('Telur Dadar');

    await expect(
      parityStore.createUser({
        id: 'usr-dup',
        name: 'Dup',
        email: 'GIVA@student.itk.ac.id',
        role: 'user',
        passwordHash: 'hash',
        createdAt: '2026-10-10'
      })
    ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  });

  it('Vercel Reset Password Guard: menolak forgot-password (503) jika produksi tanpa provider email, dan fallback CORS Origin untuk resetUrl', async () => {
    const prevEnv = config.nodeEnv;
    const prevCors = [...config.corsOrigins];
    const prevAppUrlEnv = process.env.APP_PUBLIC_URL;
    try {
      // 1. Produksi tanpa email provider (tidak pakai custom mailSender) -> 503 EMAIL_NOT_CONFIGURED
      config.nodeEnv = 'production';
      const unconfiguredApp = createApp(await InMemoryDataStore.createSeeded('Password123!'), {
        enableRateLimit: false
      });
      const res503 = await request(unconfiguredApp).post('/api/v1/auth/forgot-password').send({
        email: 'giva@student.itk.ac.id'
      });
      expect(res503.status).toBe(503);
      expect(res503.body.code).toBe('EMAIL_NOT_CONFIGURED');

      // 2. Jika APP_PUBLIC_URL kosong tetapi Origin masuk whitelist CORS_ORIGIN, resetUrl memakai Origin tsb
      delete process.env.APP_PUBLIC_URL;
      config.nodeEnv = 'test';
      config.corsOrigins = ['https://bemas-frontend.vercel.app'];
      sentEmails.length = 0;

      const withAllowedOrigin = await request(app)
        .post('/api/v1/auth/forgot-password')
        .set('Origin', 'https://bemas-frontend.vercel.app')
        .send({ email: 'giva@student.itk.ac.id' });
      expect(withAllowedOrigin.status).toBe(200);
      expect(sentEmails[0]?.resetUrl).toContain('https://bemas-frontend.vercel.app/#reset-password?token=');
    } finally {
      config.nodeEnv = prevEnv;
      config.corsOrigins = prevCors;
      if (prevAppUrlEnv !== undefined) {
        process.env.APP_PUBLIC_URL = prevAppUrlEnv;
      } else {
        delete process.env.APP_PUBLIC_URL;
      }
    }
  });

  it('Midtrans QRIS Checkout: mengirim acquirer gopay & memilih URL generate-qr-code-v2 alih-alih some-random-qr-string', async () => {
    const prevMidtransKey = config.midtransServerKey;
    const prevMidtransProd = config.midtransIsProduction;
    const origFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | null = null;
    try {
      config.midtransServerKey = 'SB-Mid-server-TestKey123';
      config.midtransIsProduction = false;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'https://api.sandbox.midtrans.com/v2/charge') {
          capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              status_code: '201',
              transaction_id: 'mid-tx-abc-123',
              qr_string: 'some-random-qr-string',
              actions: [
                {
                  name: 'generate-qr-code-v2',
                  method: 'GET',
                  url: 'https://api.sandbox.midtrans.com/v2/qris/mid-tx-abc-123/qr-code-v2'
                }
              ]
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const login = await request(app).post('/api/v1/auth/login').send({
        email: 'giva@student.itk.ac.id',
        password: 'Password123!'
      });
      const res = await request(app)
        .post('/api/v1/pro/subscriptions/checkout')
        .set('Authorization', `Bearer ${login.body.token}`)
        .send({ packageId: 'monthly_15k' });

      expect(res.status).toBe(201);
      expect(capturedBody?.qris).toEqual({ acquirer: 'gopay' });
      expect(res.body.transaction.qrisCode).toBe(
        'https://api.sandbox.midtrans.com/v2/qris/mid-tx-abc-123/qr-code-v2'
      );
    } finally {
      globalThis.fetch = origFetch;
      config.midtransServerKey = prevMidtransKey;
      config.midtransIsProduction = prevMidtransProd;
    }
  });
});
