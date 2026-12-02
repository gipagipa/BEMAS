# BEMAS (Beli atau Masak) — Frontend SPA (`bemas-web`)

**Sistem Informasi Rekomendasi Olahan Makanan dan Lokasi Kuliner Berbasis AI & GIS**  
Disusun oleh: **Giva Asilah Hasna’a Putri (11241034)** — Institut Teknologi Kalimantan (ITK)

---

## 1. Validasi Cakupan Fitur (Progress 11/11 Fitur SRS = 100%)

Berdasarkan dokumen spesifikasi [SRS_11241034_B.md](../sdd%20srs/SRS_11241034_B.md) dan [SDD_11241034_B.md](../sdd%20srs/SDD_11241034_B.md), sistem BEMAS memiliki total **11 Kebutuhan Fungsional / Use Case (`FR-01` s.d. `FR-11` / `UC-01` s.d. `UC-11`)** untuk **2 aktor aktif (`User` dan `Admin`)**.

Seluruh **11 dari 11 Fitur SRS (`FR-01` s.d. `FR-11`)** beserta **Floating Chef AI Chatbot**, **Culinary Safety Guardrail**, dan **AI Visual Studio** (*Generate* Gambar Bahan Masakan & Deteksi Foto ke Resep) telah selesai dan teruji dengan **118 pengujian otomatis lulus di 9 suite**:

$$\text{Progress Fitur} = \frac{11\text{ Fitur Selesai}}{11\text{ Total Fitur SRS/SDD}} \times 100\% = \mathbf{100\%}$$

| ID | Use Case | Kategori | Status |
|---|---|---|---|
| **FR-01** | **UC-01: Registrasi Akun Baru** | Esensial (Autentikasi) | ✅ **Selesai & Teruji** |
| **FR-02** | **UC-02: Login, Ubah Sandi & Lupa/Reset Password** | Esensial (Autentikasi) | ✅ **Selesai & Teruji** |
| **FR-03** | **UC-03: Mencari Resep AI & AI Visual Studio** | Esensial Utama ("Masak") | ✅ **Selesai & Teruji** |
| **FR-04** | **UC-04: Mencari Lokasi Kuliner (GIS)** | Esensial Utama ("Beli") | ✅ **Selesai & Teruji** |
| **FR-05** | **UC-05: Menyimpan Resep Favorit** | Interaktif Pengguna | ✅ **Selesai & Teruji** |
| **FR-06** | **UC-06: Menyimpan Lokasi Favorit** | Interaktif Pengguna | ✅ **Selesai & Teruji** |
| **FR-07** | **UC-07: Mengirim Laporan Kendala** | Sekunder (Umpan Balik) | ✅ **Selesai & Teruji** |
| **FR-08** | **UC-08: Menambahkan Data Kuliner & Impor OSM Overpass** | Administrasi (GIS CRUD) | ✅ **Selesai & Teruji** |
| **FR-09** | **UC-09: Memperbarui Data Kuliner & Menu** | Administrasi (GIS CRUD) | ✅ **Selesai & Teruji** |
| **FR-10** | **UC-10: Menghapus Data Kuliner (Soft Delete & Restore)** | Administrasi (GIS CRUD) | ✅ **Selesai & Teruji** |
| **FR-11** | **UC-11: Membalas Laporan Kendala & Notifikasi Email** | Administrasi | ✅ **Selesai & Teruji** |

---

## 2. Arsitektur Klien & Kepatuhan Spesifikasi (Spec-Driven)

- **Terhubung Penuh ke REST API (`bemas-api`)**: Seluruh autentikasi, master data tempat kuliner, favorit akun, laporan kendala, dan manajemen admin berkomunikasi melalui `apiClient` (`/api/v1/*`) dengan timeout 20 detik serta pembersihan sesi otomatis pada status `401`.
- **FR-01 & FR-02 (`UC-01`, `UC-02`, `NFR-03`–`NFR-05`)**:
  - Pendaftaran publik dikunci ke peran `'user'`; validasi email & kekuatan sandi di sisi klien serta server (`bcryptjs`).
  - Token JWT `HS256` disimpan selektif (`localStorage` vs `sessionStorage` via opsi *"Ingat saya"*), proteksi *lockout* 15 menit setelah 5x gagal login, serta alur lengkap **Lupa & Reset Kata Sandi** (`#reset-password?token=...`).
- **FR-03 (`UC-03`)**:
  - Seluruh panggilan model & generasi resep/visi/chatbot *Google Gemini* diarahkan aman melalui *server-side proxy* `/api/v1/ai/models` dan `/api/v1/ai/generate` (tidak ada pemanggilan langsung dari browser ke `googleapis.com`).
  - Foto unggahan pengguna dikompresi otomatis di sisi klien (*max 1024px*, kualitas `0.82`) sebelum dikirim ke proxy *AI Vision*, dilengkapi *Culinary Safety Guardrail* dan *caching* MySQL ber-TTL 7 hari.
- **FR-04, FR-05, FR-06, FR-07**:
  - Peta interaktif *Leaflet.js + OpenStreetMap* dengan perhitungan jarak *Haversine*, fallback koordinat Balikpapan bila GPS ditolak, bookmark resep & tempat tersinkron ke MySQL, dan formulir laporan kendala (`#bantuan`) yang menampilkan status serta balasan Admin.
- **FR-08 – FR-11 (Panel Admin `AdminDashboardPage`)**:
  - Dimuat *on-demand* (`React.lazy` + pemisahan chunk `vendor-leaflet`, `vendor-icons`, `vendor-react`), mendukung tambah/edit/*soft-delete*/*restore* tempat kuliner, **impor kandidat nyata 1-klik dari OpenStreetMap Overpass API**, serta balasan laporan kendala dengan indikator pengiriman email multi-tier (**118 pengujian otomatis lulus**).

---

## 3. Menjalankan Aplikasi & Pengujian

```bash
# Menjalankan seluruh suite pengujian otomatis (Vitest + React Testing Library)
npm test

# Memeriksa kualitas kode & tipe TypeScript (tanpa unused locals/parameters)
npm run lint

# Membangun bundel produksi
npm run build

# Menjalankan server pengembangan lokal (pastikan bemas-api aktif di port 4000)
npm run dev
```
