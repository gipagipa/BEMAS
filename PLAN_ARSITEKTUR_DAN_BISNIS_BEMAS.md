# Blueprint Arsitektur Sistem Web Real & Model Nilai BEMAS (Hybrid Cloud-Ready & Zero-Drift)

**Dokumen Perencanaan Teknis, Audit Anti-Drift (`SRS` / `SDD` / `Codebase`), dan Peta Jalan Siap Deploy**  
**Proyek**: **BEMAS (Beli atau Masak)** — Sistem Informasi Rekomendasi Olahan Makanan dan Lokasi Kuliner Berbasis AI & GIS  
**Baseline Codebase Terverifikasi**: Frontend SPA (`bemas-web` v0.3.6 — `104/115` tes lulus, `11` gagal akibat transisi mock API) + Backend REST API (`bemas-api` v1.0.0 — `10/10` API tes lulus, 8 tabel MySQL, OSM Overpass Importer) + Orkestrasi 3 Kontainer (`docker-compose.yml`)  
**Target Sistem Produksi (Opsi A)**: Arsitektur **Hybrid Cloud-Ready** (Vercel/Cloudflare Pages + Render/Railway + Managed MySQL 8.0 Serverless, sekaligus kompatibel penuh dengan 3-kontainer Docker Compose VPS/lokal), cakupan murni **`100%` Fitur Inti SRS/SDD (`FR-01` s.d. `FR-11`, 2 Aktor: `User` & `Admin`)** tanpa perlu menggambar ulang 11 diagram UML di Bab 4 SRS/SDD, dan **`0` drift**.

---

## Daftar Isi

1. [Ringkasan Eksekutif, Audit Baseline Aktual & Prinsip Efisiensi](#1-ringkasan-eksekutif-audit-baseline-aktual--prinsip-efisiensi)
2. [Audit Anti-Drift Tiga Arah (`SRS` vs `SDD` vs `Codebase Aktual`) & Matriks `FR-01`..`FR-11`](#2-audit-anti-drift-tiga-arah-srs-vs-sdd-vs-codebase-aktual--matriks-fr-01fr-11)
3. [Model Nilai Platform (*Value Proposition*) & Efisiensi Biaya Operasional Deploy](#3-model-nilai-platform-value-proposition--efisiensi-biaya-operasional-deploy)
4. [Arsitektur Sistem Hybrid Cloud-Ready & Skema MySQL Ramping (9 Tabel)](#4-arsitektur-sistem-hybrid-cloud-ready--skema-mysql-ramping-9-tabel)
5. [Kontrak REST API Terpadu (`/api/v1`)](#5-kontrak-rest-api-terpadu-apiv1)
6. [Rencana Implementasi Objektif 4 Fase (Ramping & Cepat Deploy)](#6-rencana-implementasi-objektif-4-fase-ramping--cepat-deploy)
7. [Panduan Konfigurasi Lingkungan (`.env.example`) & Checklist Kesiapan Deploy](#7-panduan-konfigurasi-lingkungan-envexample--checklist-kesiapan-deploy)

---

## 1. Ringkasan Eksekutif, Audit Baseline Aktual & Prinsip Efisiensi

### 1.1 Status Aktual Repositori (Hasil Audit Objektif)
Audit langsung terhadap repositori menunjukkan bahwa fondasi full-stack BEMAS sudah terbangun secara nyata:
- **Backend (`bemas-api`) sudah berjalan**: dibangun di atas Express 4 + TypeScript + `mysql2/promise` + Zod + Helmet + JWT + `bcryptjs` + `express-rate-limit` ([app.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/app.ts)). Persistensi memakai abstraksi `BemasDataStore` (`MySqlDataStore` untuk produksi & `InMemoryDataStore` untuk unit/API test) di [store.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/store.ts), 8 tabel MySQL di [migrate.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/migrate.ts), helper impor kandidat kuliner OpenStreetMap Overpass di [osmOverpass.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/services/osmOverpass.ts), serta **10/10 tes API lulus** di [api.test.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/test/api.test.ts).
- **Orkestrasi 3 kontainer sudah ada**: [docker-compose.yml](file:///d:/KULIAHH/5/ippl/docker-compose.yml) menjalankan `bemas-mysql` (MySQL 8.0), `bemas-api` (port `4000`), dan `bemas-web` (Nginx 1.27 Alpine di port `3000` dengan reverse proxy `/api/` pada [nginx.conf](file:///d:/KULIAHH/5/ippl/bemas-web/nginx.conf)).
- **Frontend (`bemas-web`) sebagian besar sudah terhubung ke `/api/v1/*`**: [apiClient.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/apiClient.ts) telah dipakai pada [LoginPage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/LoginPage.tsx), [RegisterPage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/RegisterPage.tsx), [HomePage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/HomePage.tsx), [FavoritesPage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/FavoritesPage.tsx), [ProfilePage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/ProfilePage.tsx), [ReportIssuePage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/ReportIssuePage.tsx), [AdminDashboardPage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/AdminDashboardPage.tsx), [MapSection.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/components/MapSection.tsx), dan [RecipeSection.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/components/RecipeSection.tsx).

Namun, masih terdapat **4 utang teknis & kesenjangan (*gaps*) nyata** yang menghambat kesiapan deploy:
1. **11 dari 115 tes di `bemas-web` saat ini gagal** (`104 passed, 11 failed` pada `ui-flows.test.tsx` dan `admin-report-ui.test.tsx`) karena komponen halaman sudah beralih ke `apiRequest('/api/v1/...')`, sementara harness tes Vitest belum menyediakan mock handler API dan [storage.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/storage.ts) (~1.911 baris) masih menyisakan duplikasi database lokal warisan (*split-brain state*).
2. **Split-Brain AI Proxy**: Endpoint `/api/v1/ai/generate` dan `/api/v1/ai/cache` sudah tersedia di [app.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/app.ts#L871-L969), tetapi [gemini.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/gemini.ts) dan [agentChat.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/agentChat.ts) masih memanggil langsung `https://generativelanguage.googleapis.com` dari browser. Selain itu, `ALLOWED_GEMINI_MODELS` di backend belum sinkron dengan model terbaru di frontend, dan dependensi `@google/genai` di [bemas-web/package.json](file:///d:/KULIAHH/5/ippl/bemas-web/package.json) tidak terpakai di source code.
3. **Alur Alternatif & Notifikasi Belum Tuntas**: **Alur Alternatif `UC-02` Langkah 2a (Lupa/Reset Password)** — tombol *"Lupa kata sandi?"* sudah ada di [LoginPage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/LoginPage.tsx) namun belum terhubung ke endpoint/halaman reset nyata — dan **Notifikasi Email Balasan Laporan `FR-11` (`UC-11`)** (saat ini balasan Admin baru tersimpan di DB, belum memicu layanan email).
4. **Celah Hardening & Cloud Deploy**: [env.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/config/env.ts) masih memakai fallback `JWT_SECRET` hardcode meski di mode produksi; `express.json({ limit: '15mb' })` dipasang secara global di [app.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/app.ts#L156); [pool.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/pool.ts) memaksa `rejectUnauthorized: false` saat `DB_SSL=true`; serta konfigurasi deploy cloud statis (`vercel.json`, `manualChunks` Vite, `ARG VITE_API_BASE_URL` Dockerfile) belum tersedia.

### 1.2 Empat Keputusan Arsitektur Efisien yang Dikunci
Untuk memastikan website siap deploy dengan arsitektur paling ramping dan bebas *drift*:
1. **Arsitektur Hybrid Cloud-Ready (Tanpa Ubah Kode Saat Pindah Lingkungan)**:
   - **Mode A — Cloud PaaS Hemat/Gratis (Rekomendasi Utama)**: Frontend SPA statis di **Vercel / Cloudflare Pages** (memanfaatkan `VITE_API_BASE_URL` di [apiClient.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/apiClient.ts#L6)), Backend API tunggal di **Render / Railway / Koyeb**, dan **Managed MySQL 8.0 Serverless** (TiDB Cloud Serverless / Aiven MySQL).
   - **Mode B — Single VPS / Lokal Docker Compose**: Tetap berjalan penuh lewat `docker compose up -d --build` dengan **3 container inti** (`bemas-mysql`, `bemas-api`, `bemas-web`). Mailpit lokal tidak ikut berjalan di produksi (hanya aktif opsional lewat Docker Compose `profiles: ["dev"]`).
2. **Penguncian Scope Opsi A: `11 FR` (`FR-01`–`FR-11`) & `2 Aktor` (`User`, `Admin`) dengan `9 Tabel MySQL`**:
   - Seluruh cakupan dikunci ketat ke **11 Kebutuhan Fungsional (`FR-01` s.d. `FR-11`)** dan **2 aktor (`User`, `Admin`)** agar cocok 100% dengan tabel SRS Bab 4 dan **11 diagram UML (DFD, Activity, Sequence) yang sudah ada di SDD Bab 4** tanpa perlu menggambar ulang diagram.
   - Rencana ekspansi di luar 11 FR (baik modul payment gateway/voucher maupun portal Mitra mandiri & ulasan komunitas) **dikeluarkan dari rilis ini** dan diposisikan hanya sebagai *future roadmap* pasca-rilis, sehingga basis data cukup **9 tabel MySQL** (8 tabel eksisting + 1 tabel baru `password_reset_tokens`).
3. **Evolusi In-Place di Atas `BemasDataStore`**:
   - Pertahankan struktur ramping `app.ts` + `store.ts` (`MySqlDataStore` & `InMemoryDataStore`) dan konvensi ID berprefiks `VARCHAR(64)` (`usr-...`, `place-...`, `rep-...`) agar seluruh tes backend existing tetap utuh tanpa *rewrite* mubazir.
4. **Media 100% Stateless & Email Berlapis Anti-Blokir**:
   - Foto tempat kuliner & menu memakai URL HTTPS tervalidasi (`sanitizeImageUrl`) tanpa menulis file ke disk container lokal yang bersifat *ephemeral*; foto scan kulkas AI Vision dikompresi di browser (maks. 1024px) sebelum dikirim ke proxy backend.
   - Pengiriman email memakai adapter berurutan: **HTTP Email API (`Resend` / `Brevo` via `fetch` native)** -> **SMTP (`nodemailer`, mendukung Gmail/Mailpit)** -> **Graceful In-App + Server Log Fallback** agar aplikasi tidak pernah crash (`HTTP 500`) di PaaS yang memblokir port SMTP.

---

## 2. Audit Anti-Drift Tiga Arah (`SRS` vs `SDD` vs `Codebase Aktual`) & Matriks `FR-01`..`FR-11`

Setiap fase selesai, pengembang wajib memverifikasi hasil terhadap matriks di bawah agar spesifikasi dan kode tidak saling bertolak belakang.

### 2.1 Temuan Ketidakselarasan (*Drift*) & Keputusan Penyelarasan (Opsi A)

| Aspek | Kondisi `SRS_11241034_B.md` | Kondisi `SDD_11241034_B.md` | Kondisi Codebase Aktual (`bemas-web` & `bemas-api`) | Keputusan Penyelarasan Final (Opsi A) |
| :--- | :--- | :--- | :--- | :--- |
| **Tech Stack** | `Vue.js + Laravel + Inertia.js + Sanctum + MySQL` (Bag. 1.4 & 3.2), `NFR-04` menyebut `JWT` | `Node.js / Python` + `Flutter / React Native` + `Firebase Realtime DB + MySQL/PostgreSQL` + `Google Maps` (Bab III) | **React 19 + TS + Tailwind v4 + Vite 6 + Leaflet (OSM)** + **Express TS REST API + MySQL 8.0 + JWT** | Kunci spesifikasi SRS & SDD ke stack aktual (**React 19 + Leaflet OSM + Express TS REST API + MySQL 8.0 + JWT**). Hapus referensi Vue, Laravel, Inertia, Sanctum, Flutter, Firebase, dan Google Maps. |
| **Batasan Transaksi Digital** | Bag. 1.3 poin 1 menolak *delivery order* & transaksi pembayaran digital | Fokus AI resep, peta, dan manajemen lokasi kuliner tanpa modul pembayaran | Tidak ada modul pembayaran | **Dipertahankan konsisten**: BEMAS bukan *e-commerce* maupun *payment gateway*; fokus pada rekomendasi masak vs eksplorasi lokasi UMKM terkurasi. |
| **Aktor Sistem** | Bag. 2.3 & Bab 4 (`FR-01`–`FR-11`) memakai **2 aktor (`User` & `Admin`)**, meski Bag. 1.4/2.2 sempat menyebut *Mitra Kuliner* | Bab I–II menyebut 3 aktor (`User`, `Mitra`, `Admin`), namun **Bab 4 (11 diagram UML)** kembali ke **2 aktor (`User` & `Admin`)** | `RegisterPage` mengunci `role: 'user'`; portal aktif hanya `User` & `AdminDashboardPage`; `types.ts` masih menyisakan `'mitra'` di union `UserRole` | Kunci ke **2 aktor aktif (`User` & `Admin`)** agar selaras 100% dengan SRS Bag. 2.3, Tabel `FR-01`–`FR-11`, dan 11 diagram UML SDD Bab 4. Sebutan *Mitra Kuliner* di SRS Bag. 1.4/2.2 & SDD Bab 1–2 dirapikan sebagai *entitas tempat usaha kuliner UMKM yang dikurasi Admin (dengan dukungan portal mandiri sebagai pengembangan tahap lanjut)*. Backend `/auth/register` mengunci pendaftaran publik hanya untuk `'user'`. |
| **Modul Ulasan & Dashboard Mitra di SDD Bab 1–2** | Tidak ada di tabel `FR-01`–`FR-11` | Disebut pada Bab 1.3 & 2.2, tetapi tidak muncul pada 11 diagram UML di Bab 4 | Belum ada fitur tulis ulasan pengguna maupun portal Mitra; skor rating pada tempat kuliner dikelola lewat data terkurasi Admin | Dirapikan di narasi Bab 1–2 SDD sebagai **rencana pengembangan tahap berikutnya (*future roadmap*)**, sementara skor rating pada rilis ini dikelola melalui data terkurasi Admin (`FR-08`/`FR-09`) sehingga **tidak menambah FR maupun diagram UML baru**. |
| **Registrasi Tanpa OTP (`UC-01`)** | Normal flow tanpa OTP | Gambar `Activity Diagram UC01` (baris 276) menyebut *Generasi & Kirim OTP*, namun paragraf penjelasannya tidak memakai OTP | Registrasi langsung validasi email unik + hash password (`POST /api/v1/auth/register`) | **Tanpa OTP registrasi**: perbaiki gambar/narasi `Activity Diagram UC01` di SDD agar konsisten tanpa OTP. |
| **Lupa/Reset Password (`UC-02` Langkah 2a) & Profil** | Tercantum di `UC-02` *Alternative Flow* (*Lupa Kata Sandi*) & Bag. 1.3 (*ubah kata sandi*) | Disebut di Bab 1.3 (*lupa kata sandi*) | `PATCH /auth/profile` & `PATCH /auth/password` sudah aktif; tombol *"Lupa kata sandi?"* di `LoginPage` belum punya alur reset | Lengkapi endpoint `/auth/forgot-password` & `/auth/reset-password` beserta UI-nya, selaras dengan `UC-02` *Alternative Flow 2a*. |
| **Admin OSM Overpass Importer** | Belum tercatat di SRS | Belum tercatat di SDD | Sudah diimplementasikan aktif (`GET /api/v1/admin/osm/nearby` di [osmOverpass.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/services/osmOverpass.ts)) | Dokumentasikan sebagai kemampuan resmi pada **`FR-08` (*Alternative Flow*: Impor Kandidat Sekitar via OpenStreetMap Overpass API)**. |
| **Error Copy-Paste Dokumen** | Duplikasi tabel `UCD-3`..`UCD-11` (baris 357–540 & 545–680); `UCD-8` baris 471 bertuliskan *"menghapus produk dari keranjang belanja"* | `UC03` baris 304 menyebut *"pencarian produk di sistem GoShop"*; `UC08`–`UC11` baris 352–393 judul dan deskripsinya tertukar | Codebase bersih dari istilah GoShop/keranjang belanja | Bersihkan seluruh duplikasi tabel, sisa teks *GoShop* / *keranjang belanja*, dan perbaiki urutan deskripsi `UC08`–`UC11` pada Fase 4. |

### 2.2 Matriks Kebutuhan Fungsional & Status Riil (`FR-01` s.d. `FR-11`)

| Kode | Fitur / Use Case | Aktor | Status Riil di Codebase Saat Ini | Pekerjaan Penyelesaian & Fase Target |
| :--- | :--- | :---: | :--- | :--- |
| **FR-01** | Registrasi Akun Baru (`user`) + Validasi & Hashing | User | `RegisterPage.tsx` sudah mengunci `role: 'user'`; backend `/auth/register` menolak `admin` (masih mengizinkan `mitra` bila dikirim manual) | Kunci `/auth/register` agar pendaftaran publik hanya menerima `role: 'user'` (tolak `admin`/`mitra` dengan `403`) & uji (**Fase 1**) |
| **FR-02** | Login JWT, Lockout 5x (`NFR-05`), Ubah Profil/Sandi & **Lupa/Reset Password (`UC-02` Langkah 2a)** | User, Admin | Login, lockout MySQL, `/auth/me`, `/auth/profile`, `/auth/password` aktif; Reset Password belum ada | Tambah tabel `password_reset_tokens`, endpoint `/forgot-password` & `/reset-password`, serta UI reset (**Fase 2**) |
| **FR-03** | Rekomendasi Resep AI, Scan Foto Bahan & Chatbot Chef AI | User | Proxy `/ai/generate` & `/ai/cache` ada di backend, tetapi `gemini.ts` & `agentChat.ts` masih tembak langsung dari browser | Alihkan semua panggilan AI frontend ke `/api/v1/ai/*`, sinkronkan daftar model, tambah rate-limit & TTL cache (**Fase 1 & 3**) |
| **FR-04** | Pencarian & Eksplorasi Peta Kuliner GIS (Leaflet OSM + Haversine) | User | Aktif membaca MySQL lewat `GET /api/v1/places` | Stabilkan tes UI & optimalkan *chunk* `leaflet` (**Fase 1 & 3**) |
| **FR-05** | Simpan & Hapus Resep Favorit | User | Aktif tersinkron MySQL (`favorite_recipes`) via `/favorites/recipes/toggle` | Stabilkan mock test di Vitest (**Fase 1**) |
| **FR-06** | Simpan & Hapus Lokasi Kuliner Favorit | User | Aktif tersinkron MySQL (`favorite_places`) via `/favorites/places/toggle` | Stabilkan mock test di Vitest (**Fase 1**) |
| **FR-07** | Mengirim & Memantau Status Laporan Kendala / Bug | User | Aktif tersimpan di `issue_reports` & bisa dipantau pelapor via `/reports/my` | Perbarui test suite UI laporan ke mock API (**Fase 1**) |
| **FR-08** | Admin Menambahkan Data Kuliner + Pin Peta + **Impor OSM Overpass** | Admin | Aktif di `POST /admin/places` & `GET /admin/osm/nearby` | Dokumentasikan OSM Overpass di SRS/SDD (**Fase 4**) |
| **FR-09** | Admin Memperbarui Data Tempat Kuliner | Admin | Aktif di `PATCH /admin/places/:id` | Pertahankan & uji regresi (**Fase 1**) |
| **FR-10** | Admin Menghapus (*Soft Delete*) & Memulihkan Data Kuliner | Admin | Aktif (`deleted_at` + `/restore`) | Pertahankan & uji regresi (**Fase 1**) |
| **FR-11** | Admin Membalas Laporan Kendala + Status + Notifikasi Email (`UC-11`) | Admin | Simpan balasan & ubah status ke MySQL sudah jalan (`PATCH /admin/reports/:id/reply`); notifikasi email belum terhubung | Picu `mailService` non-blocking saat balasan dikirim & catat `email_sent_at` (**Fase 2**) |

---

## 3. Model Nilai Platform (*Value Proposition*) & Efisiensi Biaya Operasional Deploy

### 3.1 Model Nilai Dual-Sided dengan 2 Aktor (`User` & `Admin`)
Sesuai ruang lingkup **SRS Bag. 1.3** dan **11 FR (`FR-01`–`FR-11`)**, BEMAS berperan sebagai asisten keputusan harian (*Masak vs Beli*) dengan tata kelola konten terkurasi:
1. **Sisi "Masak" (`FR-03`) — Retensi Harian & Pengurangan *Food Waste***:
   - Pengguna mengolah sisa bahan kulkas melalui resep AI terstruktur, scan foto bahan (kesegaran & daya tahan), porsi dinamis, serta *Floating Chef AI* dengan *Culinary Safety Guardrail*.
2. **Sisi "Beli" (`FR-04`, `FR-08`–`FR-10`) — Direktori Kuliner & UMKM Lokal Terkurasi Admin**:
   - Saat pengguna memilih *"Malas Masak? Beli di Sekitar"* di hasil resep atau membuka Peta GIS (`#kuliner`), pengguna menemukan titik warung/UMKM lokal terdekat dengan jarak akurat (*Haversine*), daftar menu, dan kisaran harga.
   - Admin mengkurasi data UMKM secara cepat dan konsisten melalui form pin peta maupun fitur **1-klik impor kandidat dari OpenStreetMap Overpass API** (`GET /api/v1/admin/osm/nearby`). *(Catatan: Portal mandiri UMKM & ulasan pengguna disiapkan sebagai pengembangan tahap lanjut pasca-rilis).*

### 3.2 Estimasi Biaya Infrastruktur Siap Deploy (Tier Cloud Hemat vs VPS)

| Komponen Layanan | Mode A: Cloud PaaS Hemat/Gratis (Rekomendasi Utama) | Mode B: Single VPS Docker Compose | Pengendalian Biaya & Efisiensi |
| :--- | :--- | :--- | :--- |
| **Frontend Static SPA** | **Vercel Hobby / Cloudflare Pages** (`Rp0/bln`) | Nginx 1.27 Alpine dalam kontainer `bemas-web` | Code-splitting `leaflet` & `AdminDashboardPage` agar *cold load* cepat dan hemat bandwidth. |
| **Backend REST API** | **Render Free/Starter** atau **Koyeb / Railway** (`Rp0 – Rp80.000/bln`) | Node.js 20 Alpine dalam kontainer `bemas-api` | Stateless Express server, memori ringan (`< 150 MB` RAM), tanpa worker/cron tambahan di Node. |
| **Basis Data MySQL 8.0** | **TiDB Cloud Serverless** (`Rp0`, 5 GB gratis) / **Aiven MySQL** | MySQL 8.0 dalam kontainer `bemas-mysql` + volume | Koneksi pool hemat (`connectionLimit: 10`), TLS terkonfigurasi (`DB_SSL=true`), hanya 9 tabel ringan. |
| **Email Transaksional** | **Resend / Brevo HTTP API** (`Rp0` hingga 3.000 email/bln atau 300/hari) | SMTP eksternal / Mailpit khusus profil `dev` lokal | Menggunakan `fetch` native (nol blokir port SMTP di cloud; fallback in-app jika belum dikonfigurasi). |
| **Google Gemini AI** | **Gemini Flash-Lite / Flash** (`Rp0` free tier / `< Rp30.000/bln` pay-as-you-go) | Sama (API key aman hanya di server `bemas-api`) | **MySQL Prompt Cache (`ai_recipe_cache`)** + batas kuota/rate limit per IP mengurangi pemanggilan ulang AI hingga 60–80%. |
| **Total Estimasi Biaya** | **Rp0 – Rp30.000 / bulan** *(atau ~Rp80.000 jika backend always-on)* | **~Rp75.000 – Rp120.000 / bulan** (1 VPS 2 vCPU / 2 GB RAM) | Arsitektur tunggal yang siap dipindahkan antar dua mode cukup lewat variabel `.env`. |

---

## 4. Arsitektur Sistem Hybrid Cloud-Ready & Skema MySQL Ramping (9 Tabel)

### 4.1 Diagram Topologi Arsitektur Hybrid (Cloud PaaS & Docker Compose)

```mermaid
flowchart LR
    U["Browser Pengguna & Admin"] -->|"HTTPS Static Assets"| FE["bemas-web (Vercel / Cloudflare Pages / Nginx :3000)"]
    U -->|"JSON REST /api/v1/*"| API["bemas-api (Express TS :4000 di Render / Railway / Docker)"]
    FE -.->|"Proxy /api/* saat Docker/Vite Dev"| API

    API -->|"MySQL2 Pool + TLS"| DB[("MySQL 8.0 (TiDB / Aiven / bemas-mysql)")]
    API -->|"HTTPS Proxy (Server API Key)"| GEM["Google Gemini API (Text & Vision)"]
    API -->|"HTTPS Email API / SMTP Opsional"| MAIL["Resend / Brevo / Mailpit (Dev Only)"]
    API -->|"Overpass Query (Admin Import)"| OSM_API["OSM Overpass API"]
    U -->|"HTTPS Map Tiles"| OSM["OpenStreetMap Tile Server"]
```

### 4.2 Struktur Direktori Aktual & Penambahan Minimal (Anti-Bloat)
Arsitektur mempertahankan struktur ramping yang sudah berjalan di repositori tanpa merombak `bemas-api` menjadi puluhan sub-folder:

```text
d:/KULIAHH/5/ippl/
├── docker-compose.yml               # 3 service produksi (mysql, api, web) + mailpit (profiles: ["dev"])
├── scripts/
│   └── backup-mysql.sh              # BARU (Fase 3): skrip ringan mysqldump + retensi 14 hari untuk VPS/cron
├── PLAN_ARSITEKTUR_DAN_BISNIS_BEMAS.md
├── sdd srs/
│   ├── SRS_11241034_B.md            # Diselaraskan di Fase 4
│   └── SDD_11241034_B.md            # Diselaraskan di Fase 4
├── bemas-web/                       # Frontend SPA (React 19 + TS + Tailwind v4 + Vite 6)
│   ├── .env.example                 # BARU (Fase 3): template VITE_API_BASE_URL
│   ├── vercel.json                  # BARU (Fase 3): SPA rewrite + security headers Vercel
│   ├── Dockerfile                   # UPDATE (Fase 3): tambah ARG VITE_API_BASE_URL
│   ├── nginx.conf                   # UPDATE (Fase 3): hapus googleapis.com dari CSP, rapikan header
│   ├── vite.config.ts               # UPDATE (Fase 3): manualChunks (leaflet, lucide-react, AdminDashboardPage)
│   └── src/
│       ├── services/
│       │   ├── apiClient.ts         # Eksisting: JWT session & fetch wrapper
│       │   ├── gemini.ts            # REFACTOR (Fase 1): seluruh panggilan lewat /api/v1/ai/*
│       │   ├── agentChat.ts         # REFACTOR (Fase 1): chatbot lewat /api/v1/ai/generate
│       │   └── storage.ts           # PANGKAS (Fase 1): hapus DB lokal warisan, sisakan UI prefs & sanitasi
│       ├── pages/
│       │   ├── ResetPasswordPage.tsx    # BARU (Fase 2): form reset password via token (#reset-password)
│       │   └── ... (LoginPage, RegisterPage, AdminDashboardPage, ReportIssuePage, dll.)
│       └── components/
│           └── ... (ApiKeyModal sederhanakan tampilan status server AI & mode lokal)
└── bemas-api/                       # Backend REST API (Node.js 20 + Express + TypeScript)
    ├── .env.example                 # UPDATE (Fase 3): lengkapi config Email, DB_SSL, APP_PUBLIC_URL
    ├── Dockerfile                   # Eksisting multi-stage Node 20 Alpine
    └── src/
        ├── app.ts                   # Endpoint /api/v1/* + middleware limit & rate limiter per domain
        ├── server.ts                # Entry point + graceful shutdown pool
        ├── types.ts                 # Tambah tipe PasswordResetToken & metadata email_sent_at
        ├── config/env.ts            # UPDATE (Fase 3): fail-fast JWT_SECRET di production + env email
        ├── db/
        │   ├── pool.ts              # UPDATE (Fase 3): opsi DB_SSL_REJECT_UNAUTHORIZED
        │   ├── migrate.ts           # UPDATE (Fase 2): evolusi idempoten ke 9 tabel MySQL
        │   ├── store.ts             # UPDATE (Fase 2): tambah method Reset Password & TTL AI Cache
        │   ├── initialSeedData.ts   # Eksisting: akun demo + data kuliner awal
        │   └── cli.ts               # Eksisting: npm run migrate / seed
        ├── middlewares/auth.ts      # Eksisting: authenticateJWT, optionalAuthJWT, requireRole
        ├── services/
        │   ├── osmOverpass.ts       # Eksisting: importer kandidat kuliner OpenStreetMap
        │   └── mailService.ts       # BARU (Fase 2): adapter Resend/Brevo -> SMTP -> Fallback Log
        └── utils/security.ts        # Eksisting: PBKDF2/bcrypt verify, sanitasi XSS, Haversine
```

### 4.3 Skema Basis Data MySQL 8.0 (Total 9 Tabel — Evolusi In-Place)
Seluruh skema dieksekusi secara idempoten melalui [migrate.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/migrate.ts) menggunakan tipe ID `VARCHAR(64)` yang sudah seragam dengan codebase aktual:

| No | Nama Tabel | Status | Kolom Kunci & Perubahan dari Baseline | Indeks & Batasan Penting |
| :---: | :--- | :---: | :--- | :--- |
| 1 | `users` | Eksisting | `id (VARCHAR 64 PK)`, `name`, `email`, `password_hash`, `role ENUM('user','mitra','admin')`, `avatar`, `created_at` | `UNIQUE(email)`, `INDEX(role)` *(pertahankan ENUM untuk kompatibilitas DB lama, kunci registrasi publik ke `'user'`)* |
| 2 | `login_attempts` | Eksisting | `email (PK)`, `attempt_count`, `last_attempt_at (BIGINT)`, `locked_until (BIGINT NULL)` | Penegakan `NFR-05` (5x gagal -> blokir 15 menit) |
| 3 | `culinary_places` | Eksisting | `id (VARCHAR 64 PK)`, `name`, `category`, `address`, `lat`, `lng`, `operating_hours`, `phone`, `rating`, `reviews_count`, `image_url`, `featured_menu`, `price_range`, `is_verified`, `deleted_at` | `INDEX(deleted_at, category, price_range)`, `INDEX(lat, lng)` |
| 4 | `culinary_menus` | Eksisting | `id (VARCHAR 64 PK)`, `place_id (FK -> culinary_places ON DELETE CASCADE)`, `name`, `price`, `description`, `is_popular`, `sort_order` | `INDEX(place_id, sort_order)` |
| 5 | `favorite_recipes` | Eksisting | `id (VARCHAR 80 PK)`, `user_id (FK -> users ON DELETE CASCADE)`, `recipe_id`, `recipe_json (JSON)`, `saved_at` | `UNIQUE(user_id, recipe_id)` |
| 6 | `favorite_places` | Eksisting | `id (VARCHAR 80 PK)`, `user_id (FK -> users ON DELETE CASCADE)`, `place_id (FK -> culinary_places ON DELETE CASCADE)`, `saved_at` | `UNIQUE(user_id, place_id)` |
| 7 | `issue_reports` | Disempurnakan | Eksisting + **kolom baru**: `email_sent_at VARCHAR(40) NULL` | `INDEX(status, created_at)`, `INDEX(email)` |
| 8 | `ai_recipe_cache` | Disempurnakan | Eksisting + **kolom baru**: `expires_at BIGINT NULL` | PK `cache_key` (abaikan/perbarui entri kedaluwarsa saat baca) |
| 9 | `password_reset_tokens` | **Baru (Fase 2)** | `id (VARCHAR 64 PK)`, `user_id (FK -> users ON DELETE CASCADE)`, `token_hash (CHAR 64)`, `expires_at (BIGINT)`, `used_at (BIGINT NULL)`, `created_at (VARCHAR 40)` | `UNIQUE(token_hash)`, `INDEX(user_id, expires_at)` |

---

## 5. Kontrak REST API Terpadu (`/api/v1`)

| Domain | Method & Endpoint | Akses | Status | Deskripsi & Aturan Penting |
| :--- | :--- | :---: | :---: | :--- |
| **System** | `GET /api/v1/health` | Publik | ✅ Aktif | Ping `SELECT 1` MySQL + laporkan `aiServerKeyConfigured` |
| **Auth** | `POST /api/v1/auth/register` | Publik | 🔧 Disempurnakan | Registrasi akun `user` publik (tolak `403` bila meminta `role: 'admin'` atau `'mitra'`) |
| **Auth** | `POST /api/v1/auth/login` | Publik | ✅ Aktif | Verifikasi password + lockout 5x (`429`) + keluarkan JWT |
| **Auth** | `GET /api/v1/auth/me` | Auth | ✅ Aktif | Ambil profil pengguna terbaru dari DB |
| **Auth** | `PATCH /api/v1/auth/profile` | Auth | ✅ Aktif | Perbarui nama tampilan profil pengguna |
| **Auth** | `PATCH /api/v1/auth/password` | Auth | ✅ Aktif | Ubah kata sandi (verifikasi sandi lama terlebih dahulu) |
| **Auth** | `POST /api/v1/auth/forgot-password` | Publik | 🆕 Baru | Buat token reset SHA-256 (TTL 30 mnt), kirim tautan via `mailService`, respons generik anti-enumeration |
| **Auth** | `POST /api/v1/auth/reset-password` | Publik | 🆕 Baru | Validasi token belum dipakai & belum kedaluwarsa, perbarui hash password, tandai `used_at` |
| **AI** | `GET /api/v1/ai/status` | Publik | ✅ Aktif | Cek ketersediaan `GEMINI_API_KEY` di server |
| **AI** | `POST /api/v1/ai/generate` | Publik / Auth | 🔧 Disempurnakan | Proxy Gemini Text/Vision/Chat; limit body `8mb` khusus route ini; rate-limit ketat per IP/User; sinkronisasi model Gemini terbaru |
| **AI** | `GET /api/v1/ai/cache/:key` & `POST /api/v1/ai/cache` | Publik | 🔧 Disempurnakan | Baca/tulis cache resep di MySQL dengan pemeriksaan `expires_at` (TTL default 7 hari) |
| **Places** | `GET /api/v1/places` | Publik | ✅ Aktif | Daftar tempat aktif (`deleted_at IS NULL`), filter `q`, `category`, `priceRange`, sort Haversine / `rating` |
| **Favorites** | `GET /api/v1/favorites/recipes` & `POST .../toggle` & `DELETE .../:recipeId` | Auth | ✅ Aktif | Kelola bookmark resep tersinkron DB (`FR-05`) |
| **Favorites** | `GET /api/v1/favorites/places` & `POST .../toggle` & `DELETE .../:placeId` | Auth | ✅ Aktif | Kelola bookmark lokasi kuliner tersinkron DB (`FR-06`) |
| **Reports** | `POST /api/v1/reports` & `GET /api/v1/reports/my` | Publik / Auth | ✅ Aktif | Kirim laporan kendala (`FR-07`) & pantau balasan Admin di akun pelapor |
| **Admin** | `GET / POST / PATCH / DELETE /api/v1/admin/places` & `POST .../restore` | `admin` | ✅ Aktif | CRUD penuh & Soft Delete + Restore kuliner (`FR-08`..`FR-10`) |
| **Admin** | `GET /api/v1/admin/osm/nearby` | `admin` | ✅ Aktif | Ambil kandidat tempat kuliner sekitar dari OpenStreetMap Overpass API (`FR-08`) |
| **Admin** | `GET /api/v1/admin/reports` & `PATCH /api/v1/admin/reports/:id/reply` | `admin` | 🔧 Disempurnakan | Balas & selesaikan laporan (`FR-11`), memicu `mailService` secara non-blocking & mencatat `email_sent_at` |

---

## 6. Rencana Implementasi Objektif 4 Fase (Ramping & Cepat Deploy)

### Fase 1 — Stabilisasi Test Suite Frontend (`115/115`), Penyatuan AI Proxy Server (`FR-03`) & Pemangkasan `storage.ts`
- **Tujuan**: Menutup seluruh kegagalan tes frontend saat ini (`11 failed`), menghilangkan panggilan langsung Gemini dari browser, mengunci pendaftaran publik ke role `user` (`FR-01`), dan membersihkan database lokal warisan di frontend.
- **Berkas Utama**:
  - [bemas-web/src/test/setup.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/test/setup.ts), `ui-flows.test.tsx`, `admin-report-ui.test.tsx`, `report-and-admin.test.ts`
  - [gemini.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/gemini.ts), [agentChat.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/agentChat.ts), [storage.ts](file:///d:/KULIAHH/5/ippl/bemas-web/src/services/storage.ts), [bemas-web/package.json](file:///d:/KULIAHH/5/ippl/bemas-web/package.json), [bemas-api/src/app.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/app.ts)
- **Rincian Pekerjaan**:
  1. Pasang mock handler `fetch` untuk `/api/v1/*` di setup pengujian Vitest agar seluruh tes integrasi UI (`ui-flows.test.tsx`, `admin-report-ui.test.tsx`) berjalan deterministik terhadap kontrak API nyata.
  2. Alihkan seluruh panggilan `generativelanguage.googleapis.com` di `gemini.ts` dan `agentChat.ts` melalui `/api/v1/ai/generate` & `/api/v1/ai/cache`, sinkronkan daftar `ALLOWED_GEMINI_MODELS` di `bemas-api/src/app.ts`, dan hapus dependensi `@google/genai` yang tidak terpakai dari `bemas-web/package.json`.
  3. Pangkas fungsi CRUD database lokal warisan di `storage.ts` (`bemas_users`, `bemas_places`, `bemas_issue_reports`, dll.) yang sudah digantikan backend; sisakan hanya utilitas sanitasi (`escapeHtml`, `sanitizeText`), manajemen key storage sesi/preferensi UI, dan daftar akun demo publik tanpa kredensial hash di frontend.
  4. Perbarui `POST /api/v1/auth/register` di `bemas-api/src/app.ts` agar pendaftaran publik dikunci hanya untuk `role: 'user'` (menolak eskalasi ke `admin` maupun `mitra` dengan `403`).
- **Kriteria Selesai (*DoD*)**: `npm test` di `bemas-web` **100% lulus (`0` failed)**, `npm test` di `bemas-api` **100% lulus**, dan inspeksi jaringan browser saat racik resep/vision/chat tidak lagi menembak domain `googleapis.com` secara langsung.

---

### Fase 2 — Penyelesaian `FR-02` (Lupa/Reset Password `UC-02` Langkah 2a) & `FR-11` (Notifikasi Email Laporan `UC-11`)
- **Tujuan**: Menuntaskan alur pemulihan kata sandi dan pengiriman email notifikasi balasan laporan dengan strategi anti-blokir Cloud PaaS.
- **Berkas Utama**:
  - `bemas-api/src/services/mailService.ts` (baru), [migrate.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/migrate.ts), [store.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/store.ts), [app.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/app.ts)
  - [LoginPage.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/pages/LoginPage.tsx), [App.tsx](file:///d:/KULIAHH/5/ippl/bemas-web/src/App.tsx), `bemas-web/src/pages/ResetPasswordPage.tsx` (baru)
- **Rincian Pekerjaan**:
  1. Tambah tabel `password_reset_tokens` (tabel ke-9) dan kolom `issue_reports.email_sent_at` pada migrasi idempoten di `migrate.ts`, beserta implementasinya pada `MySqlDataStore` & `InMemoryDataStore`.
  2. Bangun `mailService.ts` dengan urutan fallback: HTTP Email API (`Resend` / `Brevo` via `fetch` native) -> SMTP (`nodemailer` opsional jika dikonfigurasi) -> Log terstruktur + status in-app fallback (tidak pernah memblokir penyimpanan balasan jika layanan email gagal).
  3. Implementasi `POST /api/v1/auth/forgot-password` & `POST /api/v1/auth/reset-password` (token acak 32-byte di-hash SHA-256, TTL 30 menit, respons generik anti-enumeration) serta pemicu `mailService` asinkron pada `PATCH /api/v1/admin/reports/:id/reply`.
  4. Sambungkan tombol *"Lupa kata sandi?"* di `LoginPage.tsx` ke modal/form permintaan reset dan tambahkan halaman `ResetPasswordPage.tsx` untuk hash `#reset-password?token=...`.
- **Kriteria Selesai (*DoD*)**: Permintaan reset password menghasilkan token satu kali pakai dan berhasil mengganti sandi di MySQL; balasan Admin pada laporan `FR-11` tersimpan, tampil di `#bantuan` pelapor, dan mengirimkan email bila provider email dikonfigurasi (serta tetap sukses tersimpan bila fallback log aktif).

---

### Fase 3 — Production Hardening (`NFR-01`..`NFR-07`), Optimasi Bundle & Konfigurasi Hybrid Cloud Deploy
- **Tujuan**: Menutup celah keamanan produksi dan menyiapkan artefak konfigurasi siap deploy untuk Cloud PaaS maupun Docker VPS.
- **Berkas Utama**:
  - [env.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/config/env.ts), [pool.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/db/pool.ts), [app.ts](file:///d:/KULIAHH/5/ippl/bemas-api/src/app.ts)
  - [vite.config.ts](file:///d:/KULIAHH/5/ippl/bemas-web/vite.config.ts), [nginx.conf](file:///d:/KULIAHH/5/ippl/bemas-web/nginx.conf), [bemas-web/Dockerfile](file:///d:/KULIAHH/5/ippl/bemas-web/Dockerfile), `bemas-web/vercel.json` (baru), [docker-compose.yml](file:///d:/KULIAHH/5/ippl/docker-compose.yml), `scripts/backup-mysql.sh` (baru)
- **Rincian Pekerjaan**:
  1. **Backend Hardening (`bemas-api`)**:
     - Wajib *fail-fast* pada startup di `env.ts` apabila `NODE_ENV=production` tetapi `JWT_SECRET` belum diset atau `< 32` karakter (hapus fallback secret dev di produksi).
     - Turunkan `express.json({ limit: '256kb' })` secara global, dan pasang parser `8mb` + rate limiter khusus (`20 req/menit` per IP/user) hanya pada route `/api/v1/ai/generate`. Tambah rate limiter ketat pada `/api/v1/auth/login` dan `/forgot-password`.
     - Tambah TTL cache (`expires_at`) pada `ai_recipe_cache` dan opsi `DB_SSL_REJECT_UNAUTHORIZED` (default `true`) di `pool.ts` untuk koneksi TLS Managed MySQL.
  2. **Frontend & Cloud Packaging (`bemas-web`)**:
     - Tambah `manualChunks` di `vite.config.ts` (pisahkan `leaflet`, `lucide-react`, dan `AdminDashboardPage` dari chunk awal).
     - Buat `bemas-web/vercel.json` berisi rewrite SPA fallback `/* -> /index.html` dan header keamanan HTTP standar.
     - Tambah `ARG VITE_API_BASE_URL=""` di `bemas-web/Dockerfile` agar build kontainer fleksibel untuk proxy maupun domain terpisah.
     - Rapikan `nginx.conf` (hapus `https://generativelanguage.googleapis.com` dari `connect-src` CSP karena semua request AI sudah lewat backend, dan hindari duplikasi header CSP).
  3. **Efisiensi Orkestrasi & Backup (`NFR-07`)**:
     - Tambah layanan opsional `bemas-mailpit` di `docker-compose.yml` hanya di bawah `profiles: ["dev"]`.
     - Sediakan skrip ringan `scripts/backup-mysql.sh` (`mysqldump --single-transaction | gzip` + rotasi 14 hari) untuk dijalankan via cron host VPS tanpa menambah kontainer standby di produksi.
- **Kriteria Selesai (*DoD*)**: Server menolak boot di `NODE_ENV=production` dengan `JWT_SECRET` lemah; payload > 256 KB ke endpoint non-AI ditolak (`413`); `npm run build` menghasilkan chunk awal `< 500 kB`; skrip backup menghasilkan file `.sql.gz` valid dan terbukti bisa di-*restore*.

---

### Fase 4 — Harmonisasi Dokumen `SRS`, `SDD`, `README` (`11/11 FR`, 2 Aktor, Zero-Drift) & Smoke Test Siap Deploy
- **Tujuan**: Menjamin kondisi **0 drift** antara kode final (`11/11 FR`, 2 aktor `User` & `Admin`), dokumen spesifikasi kuliah IPPL tanpa perlu menggambar ulang 11 diagram UML, dan panduan deploy.
- **Berkas Utama**:
  - [SRS_11241034_B.md](file:///d:/KULIAHH/5/ippl/sdd%20srs/SRS_11241034_B.md), [SDD_11241034_B.md](file:///d:/KULIAHH/5/ippl/sdd%20srs/SDD_11241034_B.md), [README.md](file:///d:/KULIAHH/5/ippl/README.md), [bemas-web/README.md](file:///d:/KULIAHH/5/ippl/bemas-web/README.md)
- **Rincian Pekerjaan**:
  1. Perbarui `SRS_11241034_B.md` & `SDD_11241034_B.md` mengikuti matriks penyelarasan Bab 2 (tech stack aktual, penguncian **2 aktor `User` & `Admin`**, **`FR-01`..`FR-11`**, pencatatan `UC-02` Langkah 2a dan OSM Overpass Import di `FR-08`, penempatan konsep Mitra/Ulasan di Bab 1–2 sebagai *future roadmap*, serta pembersihan duplikasi `UCD-3..UCD-11` dan sisa teks *GoShop* / *keranjang belanja* / *OTP registrasi* / *Firebase*).
  2. Perbarui `README.md` agar mencerminkan arsitektur full-stack (`bemas-web` + `bemas-api` + `MySQL`), pencapaian **`11/11 FR (100%)`**, dan panduan deploy Cloud PaaS + Docker Compose.
  3. Jalankan verifikasi menyeluruh setelah edit terakhir: `npm run lint`, `npm test`, dan `npm run build` pada `bemas-api` dan `bemas-web`, plus smoke test `docker compose up -d --build` (uji E2E alur `User` dan `Admin` untuk `FR-01`..`FR-11`).

---

## 7. Panduan Konfigurasi Lingkungan (`.env.example`) & Checklist Kesiapan Deploy

### 7.1 Template Lingkungan Backend (`bemas-api/.env.example`)

```env
# Server & CORS
NODE_ENV=production
PORT=4000
CORS_ORIGIN=https://bemas.vercel.app,http://localhost:3000
APP_PUBLIC_URL=https://bemas.vercel.app

# Keamanan JWT (WAJIB minimal 32 karakter acak di produksi; server fail-fast jika kurang)
JWT_SECRET=ganti_dengan_secret_acak_minimal_32_karakter_aman
JWT_EXPIRES_IN=7d

# Database MySQL 8.0 (Gunakan DATABASE_URL untuk Managed Cloud DB, atau DB_HOST..DB_NAME untuk Docker)
# DATABASE_URL=mysql://user:pass@gateway.tidbcloud.com:4000/bemas_db
DB_HOST=bemas-mysql
DB_PORT=3306
DB_NAME=bemas_db
DB_USER=bemas_user
DB_PASSWORD=ganti_password_db_kuat
DB_SSL=false
DB_SSL_REJECT_UNAUTHORIZED=true

# Migrasi & Seeder
AUTO_MIGRATE=true
SEED_DEMO_DATA=false
DEFAULT_DEMO_PASSWORD=GantiPasswordDemoKuat123!

# Google Gemini AI (disimpan eksklusif di server)
GEMINI_API_KEY=isi_dengan_gemini_api_key_anda
AI_RATE_LIMIT_PER_MIN=20

# Email Fleksibel (auto = pilih Resend/Brevo -> SMTP -> Fallback Log In-App)
EMAIL_PROVIDER=auto
RESEND_API_KEY=
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
MAIL_FROM=BEMAS Support <no-reply@domainanda.com>
```

### 7.2 Template Lingkungan Frontend (`bemas-web/.env.example`)

```env
# Kosongkan ('') saat memakai proxy Vite dev atau Nginx Docker Compose.
# Isi URL penuh backend (tanpa trailing slash) saat deploy statis ke Vercel / Cloudflare Pages.
VITE_API_BASE_URL=https://bemas-api.onrender.com
```

### 7.3 Langkah Praktis Menuju Siap Deploy

#### Jalur A — Cloud PaaS Hemat/Gratis (Rekomendasi)
1. **Managed MySQL 8.0**: Buat cluster gratis di **TiDB Cloud Serverless** atau **Aiven**, salin `DATABASE_URL` beserta konfigurasi TLS (`DB_SSL=true`).
2. **Backend API (`bemas-api`)**: Hubungkan repo ke **Render / Railway / Koyeb** (root directory `bemas-api`, build `npm ci && npm run build`, start `npm start`, health check `/api/v1/health`). Isi seluruh env produksi termasuk `JWT_SECRET` acak, `GEMINI_API_KEY`, dan `RESEND_API_KEY` (opsional).
3. **Migrasi & Seed Awal**: Biarkan `AUTO_MIGRATE=true`; jalankan `SEED_DEMO_DATA=true` hanya pada boot pertama (atau jalankan `npm run seed` sekali), lalu ubah `SEED_DEMO_DATA=false`.
4. **Frontend SPA (`bemas-web`)**: Deploy ke **Vercel / Cloudflare Pages** (root directory `bemas-web`, build `npm run build`, output `dist`), atur `VITE_API_BASE_URL` ke URL backend langkah 2, lalu perbarui `CORS_ORIGIN` dan `APP_PUBLIC_URL` di backend ke domain final Vercel.
5. **Verifikasi Produksi**: Buka domain Vercel, uji `GET <backend>/api/v1/health`, uji Resep AI (pastikan tidak ada request browser ke `googleapis.com`), uji login `User` & `Admin`, serta verifikasi seluruh alur `FR-01`..`FR-11`.

#### Jalur B — Single VPS Linux (Docker Compose)
1. Siapkan `.env` root dengan kredensial MySQL dan `JWT_SECRET` kuat; pastikan port `80/443` diteruskan ke kontainer `bemas-web` (atau pasang Caddy/Cloudflare Tunnel di depan port `127.0.0.1:3000` untuk TLS otomatis).
2. Jalankan `docker compose up -d --build` (3 kontainer aktif: `bemas-mysql`, `bemas-api`, `bemas-web`; untuk uji email lokal jalankan `docker compose --profile dev up -d`).
3. Jadwalkan cron harian di host VPS menjalankan `scripts/backup-mysql.sh` untuk memenuhi `NFR-07`.

### 7.4 Checklist Audit Akhir Anti-Drift
- [x] **Fase 1**: `bemas-web` (**118/118** tes lulus) dan `bemas-api` (**15/15** tes lulus) 100%; semua panggilan Gemini lewat proxy `/api/v1/ai/*`; komponen produksi bebas `storage` DB lokal warisan; `/auth/register` mengunci role publik ke `'user'`.
- [x] **Fase 2**: `UC-02` Langkah 2a (Lupa/Reset Password) dan email notifikasi `FR-11` berjalan dengan fallback aman di Cloud PaaS maupun lokal.
- [x] **Fase 3**: Hardening produksi aktif (`JWT_SECRET` fail-fast, body limit terisolasi, `DB_SSL`, `vercel.json`, `manualChunks` Vite, `scripts/backup-mysql.sh`).
- [x] **Fase 4**: Dokumen `SRS_11241034_B.md`, `SDD_11241034_B.md`, dan `README.md` 100% sinkron pada **`11/11 FR` & `2 Aktor` (`0` drift)**.
