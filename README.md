# BEMAS (Beli atau Masak)

> **Sistem Informasi Rekomendasi Olahan Makanan dan Lokasi Kuliner Berbasis AI & GIS**  
> Tugas Besar Mata Kuliah **Implementasi Perancangan Perangkat Lunak (IPPL)**  
> **Program Studi Informatika — Institut Teknologi Kalimantan (ITK)**  
> **Pengembang**: Giva Asilah Hasna’a Putri (NIM: **11241034**)

---

## 📌 1. Gambaran Umum Proyek
**BEMAS** adalah aplikasi web *full-stack* (**Hybrid Cloud-Ready**) yang dirancang untuk menjawab dilema harian masyarakat: *"Hari ini enaknya masak sendiri atau beli makan di luar?"*

* **Fitur Masak (`FR-03` — AI Recipe Engine & AI Visual Studio)**: Pengguna memasukkan daftar bahan makanan (atau mengunggah foto bahan yang dikompresi otomatis di sisi klien) $\rightarrow$ Server proxy backend meneruskan permintaan secara aman ke *Google Gemini API* (dilengkapi cache MySQL ber-TTL 7 hari & fallback deterministik) untuk meracik rekomendasi resep masakan terstruktur lengkap dengan takaran, estimasi waktu, gizi, dan langkah memasak.
* **Fitur Beli (`FR-04` — Peta GIS Kuliner)**: Pengguna mengeksplorasi warung makan & restoran terdekat pada peta interaktif (*Leaflet.js + OpenStreetMap*) dengan GPS perangkat, kalkulasi jarak *Haversine*, filter kategori, dan tautan rute navigasi.
* **Fitur Pendukung (`FR-01`, `FR-02`, `FR-05`–`FR-11`)**:
  * Autentikasi akun `User` & `Admin` dengan `bcryptjs`, JWT `HS256`, proteksi *lockout* 5x gagal, ubah kata sandi, serta pemulihan sandi via token email (`UC-02` Langkah 2a).
  * Simpan resep favorit & lokasi kuliner pilihan terikat akun di MySQL (*Bookmark* `FR-05` & `FR-06`).
  * Asisten kuliner interaktif *Floating Chef AI Chatbot* dengan *Culinary Safety Guardrail*.
  * Pengiriman laporan kendala/bug oleh pengguna (`FR-07`) serta pemantauan balasan di halaman Bantuan.
  * Dasbor Admin terpusat (`FR-08`–`FR-11`) untuk manajemen master tempat kuliner (CRUD, *pin* peta, impor kandidat 1-klik dari *OpenStreetMap Overpass API*, serta *soft delete* & pemulihan) dan tindak lanjut balasan laporan kendala lengkap dengan adaptor notifikasi email multi-tier.

---

## 🚀 2. Matriks Progres Fitur (11/11 Fitur SRS/SDD = 100%)

Berdasarkan dokumen spesifikasi formal [SRS_11241034_B.md](sdd%20srs/SRS_11241034_B.md) dan [SDD_11241034_B.md](sdd%20srs/SDD_11241034_B.md) (**2 Aktor Aktif: `User` & `Admin`**), seluruh **11 Kebutuhan Fungsional (`FR-01` s.d. `FR-11`)** telah selesai diimplementasikan dan teruji:

$$\text{Progress Fitur} = \frac{11\text{ Fitur Selesai}}{11\text{ Total Use Case SRS/SDD}} \times 100\% = \mathbf{100\%}$$

| No | Kode SRS | Nama Fitur / Modul | Aktor | Status |
| :---: | :---: | :--- | :---: | :---: |
| 1 | **FR-01 (UC-01)** | **Registrasi Akun Baru** (Validasi, Enkripsi `bcryptjs`, Role Lock `user`) | User | ✅ **Selesai & Teruji** |
| 2 | **FR-02 (UC-02)** | **Login, Ubah Sandi, & Reset Password** (JWT `HS256`, Lockout 5x, Token TTL 30m) | User & Admin | ✅ **Selesai & Teruji** |
| 3 | **FR-03 (UC-03)** | **Rekomendasi Resep AI & AI Visual Studio** (Server Proxy Gemini, Vision, Cache MySQL) | User | ✅ **Selesai & Teruji** |
| 4 | **FR-04 (UC-04)** | **Pencarian Kuliner GIS** (Leaflet OSM, Jarak Haversine, Pencarian & Filter) | User | ✅ **Selesai & Teruji** |
| 5 | **FR-05 (UC-05)** | **Menyimpan Resep ke Daftar Favorit** (Bookmark Resep di MySQL) | User | ✅ **Selesai & Teruji** |
| 6 | **FR-06 (UC-06)** | **Menyimpan Lokasi Kuliner ke Favorit** (Bookmark Tempat di MySQL) | User | ✅ **Selesai & Teruji** |
| 7 | **FR-07 (UC-07)** | **Mengirim Formulir Laporan Kendala / Bug** (Sanitasi & Pelacakan Status) | User | ✅ **Selesai & Teruji** |
| 8 | **FR-08 (UC-08)** | **Menambahkan Data Kuliner Baru** (Form, Pin Peta & Impor OSM Overpass 1-Klik) | Admin | ✅ **Selesai & Teruji** |
| 9 | **FR-09 (UC-09)** | **Memperbarui Informasi & Menu Data Kuliner** | Admin | ✅ **Selesai & Teruji** |
| 10 | **FR-10 (UC-10)** | **Menghapus Data Kuliner** (*Soft Delete* & Pulihkan Data) | Admin | ✅ **Selesai & Teruji** |
| 11 | **FR-11 (UC-11)** | **Membalas Laporan Kendala & Notifikasi Email Multi-Tier** | Admin | ✅ **Selesai & Teruji** |

> **Catatan Pengujian Terakhir**:
> - **Frontend (`bemas-web`)**: **118/118** tes otomatis lulus di **9 suite** (Vitest + React Testing Library).
> - **Backend (`bemas-api`)**: **15/15** tes integrasi API & keamanan lulus (Vitest + Supertest).

---

## 🛠️ 3. Teknologi & Arsitektur (Hybrid Cloud-Ready)

* **Frontend (`bemas-web`)**: React 19, TypeScript, Tailwind CSS v4, Vite 6 (*code splitting* `manualChunks` + `React.lazy`), Leaflet.js + OpenStreetMap Tiles.
* **Backend (`bemas-api`)**: Node.js 20, Express (TypeScript) REST API (`/api/v1`), `helmet`, *CORS allowlist*, `express-rate-limit`, `mysql2/promise` (TLSv1.2+ *ready*).
* **Database**: MySQL 8.0 (**9 tabel ternormalisasi**: `users`, `login_attempts`, `culinary_places`, `culinary_menus`, `favorite_places`, `favorite_recipes`, `issue_reports`, `ai_recipe_cache`, `password_reset_tokens`) dengan migrasi idempoten & seeder opsional.
* **AI Culinary Proxy & Guardrail**: Seluruh panggilan *Google Gemini API* (`models` & `generate`) melewati backend proxy `/api/v1/ai/*` menggunakan header `x-goog-api-key` sehingga API key tidak pernah terekspos ke browser, dilengkapi *cache* ber-TTL 7 hari di MySQL dan *Culinary Safety Guardrail*.
* **Email Service Multi-Tier (`FR-02` & `FR-11`)**: Adaptor berjenjang *Resend HTTP API / Brevo HTTP API $\rightarrow$ Nodemailer SMTP $\rightarrow$ Log terstruktur + fallback in-app*.

---

## 💻 4. Panduan Menjalankan Lokal & Pengujian

### Prasyarat:
* Node.js v20+ & NPM
* MySQL 8.0 (opsional jika menjalankan tes backend dengan `InMemoryDataStore`, wajib untuk mode server persisten/Docker)

### A. Menjalankan Pengujian & Build
```bash
# 1. Backend API (bemas-api)
cd bemas-api
npm install
npm run lint
npm test
npm run build

# 2. Frontend SPA (bemas-web)
cd ../bemas-web
npm install
npm run lint
npm test
npm run build
```

### B. Menjalankan Development Server Lokal
```bash
# Terminal 1 — Backend API (port 4000)
cd bemas-api
cp .env.example .env   # Sesuaikan kredensial MySQL, JWT_SECRET, dan GEMINI_API_KEY
npm run dev

# Terminal 2 — Frontend SPA (port 5173, otomatis proxy /api ke port 4000)
cd bemas-web
npm run dev
```

---

## ☁️ 5. Panduan Deploy (Docker Compose & Cloud PaaS)

### Jalur A — Docker Compose (Single VPS / Lokal Full-Stack)
1. Salin `.env.example` menjadi `.env` di root proyek dan isi `DB_ROOT_PASSWORD`, `DB_PASSWORD`, `JWT_SECRET` (minimal 32 karakter acak), dan `GEMINI_API_KEY`.
2. Jalankan kontainer produksi (`bemas-mysql`, `bemas-api`, `bemas-web` pada port `3000`):
   ```bash
   docker compose up -d --build
   # Opsional untuk pengujian tangkap email lokal via Mailpit (UI di http://localhost:8025):
   docker compose --profile dev up -d --build
   ```
3. Jalankan pencadangan harian database (`NFR-07`) via cron host VPS menggunakan [`scripts/backup-mysql.sh`](scripts/backup-mysql.sh).

### Jalur B — Cloud PaaS Hemat/Gratis (Vercel + Render/Railway/Koyeb + TiDB/Aiven)
1. **Database**: Buat cluster MySQL 8.0 di **TiDB Cloud Serverless** atau **Aiven**, salin `DATABASE_URL` dan aktifkan `DB_SSL=true`.
2. **Backend API (`bemas-api`)**: Deploy root directory `bemas-api` (build: `npm ci && npm run build`, start: `npm start`, health check: `/api/v1/health`) dengan konfigurasi env dari [`bemas-api/.env.example`](bemas-api/.env.example).
3. **Frontend SPA (`bemas-web`)**: Deploy ke **Vercel** atau **Cloudflare Pages** (sudah dilengkapi [`bemas-web/vercel.json`](bemas-web/vercel.json)) dengan mengatur `VITE_API_BASE_URL` ke URL backend produksi dan menyesuaikan `CORS_ORIGIN` + `APP_PUBLIC_URL` di backend.

---

## 📂 6. Struktur Direktori Proyek

```
ippl/
├── Diagram/                        # Diagram Perancangan (Use Case, Activity, Sequence, DFD)
├── sdd srs/                        # Dokumen Formal SRS & SDD (Zero-Drift v1.0)
├── scripts/
│   └── backup-mysql.sh             # Skrip backup otomatis MySQL terkompresi + rotasi 14 hari (NFR-07)
├── bemas-api/                      # Backend REST API (Node.js 20 + Express TypeScript + MySQL 8.0)
│   ├── src/
│   │   ├── config/                 # Validasi environment fail-fast
│   │   ├── db/                     # Pool TLS, migrasi idempoten 9 tabel, DataStore MySQL/Memory, seeder
│   │   ├── middlewares/            # Auth JWT HS256 & role guard
│   │   ├── services/               # Layanan email multi-tier, OSM Overpass importer
│   │   ├── utils/                  # Keamanan password (bcryptjs), sanitasi, TTL
│   │   ├── test/                   # 15 tes integrasi API & hardening (Vitest + Supertest)
│   │   └── app.ts                  # Router /api/v1/*, Gemini proxy, & rate limiters
│   ├── .env.example
│   ├── Dockerfile
│   └── package.json
├── bemas-web/                      # Frontend SPA (React 19 + TypeScript + Tailwind v4 + Vite 6)
│   ├── src/
│   │   ├── components/             # RecipeSection, MapSection, Header, Sidebar, ApiKeyModal, dll.
│   │   ├── pages/                  # HomePage, FavoritesPage, LoginPage, RegisterPage, ResetPasswordPage, ReportIssuePage, ProfilePage, AdminDashboardPage
│   │   ├── data/                   # Seed data awal & daftar bahan dapur
│   │   ├── services/               # apiClient, gemini proxy client, agentChat, aiPreferences, storage compat
│   │   ├── test/                   # 9 Suite Pengujian Otomatis (118 Tests Vitest + mockApiServer)
│   │   ├── types/                  # TypeScript Domain Models
│   │   └── App.tsx                 # Main application router, lazy pages & state
│   ├── .env.example
│   ├── vercel.json                 # Rewrite SPA & header keamanan Cloud CDN
│   ├── Dockerfile                  # Multi-stage Docker build (Node.js 20 + Nginx Alpine)
│   ├── nginx.conf                  # Konfigurasi Nginx (CSP ketat, proxy /api, SPA fallback, gzip)
│   └── package.json
├── docker-compose.yml              # Orkestrasi 3 kontainer produksi (+ Mailpit di profile dev)
├── .env.example                    # Template env root Docker Compose
├── PLAN_ARSITEKTUR_DAN_BISNIS_BEMAS.md
└── README.md
```
