# Testing Document for BEMAS (Beli atau Masak)

**Sistem Informasi Rekomendasi Olahan Makanan dan Lokasi Kuliner Berbasis AI & GIS**
**Version 1.0**

Prepared by **Giva Asilah Hasna'a Putri — 11241034**
Mata Kuliah Implementasi Perancangan Perangkat Lunak (IPPL)

**INFORMATIKA**
**Institut Teknologi Kalimantan**
7 Desember 2026

---

## Daftar Isi

1. BEMAS — Test Plan
   - 1.1. Introduction
   - 1.2. Test Items
   - 1.3. Features To Be Tested
   - 1.4. Testing Methods
   - 1.5. Pass/Fail Criteria
   - 1.6. Test Deliverables
2. BEMAS — Black Box Testing
   - 2.1. Autentikasi & Akun (FR-01, FR-02)
   - 2.2. Rekomendasi Resep AI & AI Visual Studio (FR-03)
   - 2.3. Peta GIS Kuliner & Favorit (FR-04, FR-05, FR-06)
   - 2.4. Laporan Kendala Pengguna (FR-07)
   - 2.5. Dasbor Admin — Manajemen Data Kuliner (FR-08, FR-09, FR-10)
   - 2.6. Dasbor Admin — Balasan Laporan & Notifikasi Email (FR-11)
3. BEMAS — White Box Testing
   - 3.1. Autentikasi & Keamanan Sesi (Internal Logic)
   - 3.2. Validasi Data, Sanitasi & Logika GIS
   - 3.3. AI Proxy, Cache & Layanan Eksternal
   - 3.4. Middleware, Rate Limiting & Error Handling
4. BEMAS — Screenshots

---

## 1. BEMAS — Test Plan

**BEMAS Web App — Autentikasi, Resep AI, Peta GIS, Favorit, Laporan Kendala, dan Dasbor Admin Testing (Black Box & White Box)**

### References

Dokumen pendukung pengujian ini meliputi:

1. Software Requirements Specification BEMAS: `SRS_11241034_B`
2. Software Design Description BEMAS: `SDD_11241034_B`
3. Already deployed in Vercel: [ISI URL DEPLOY VERCEL]
4. Github: [BEMAS — github.com/gipagipa/BEMAS](https://github.com/gipagipa/BEMAS)

### 1.1. Introduction

Test plan ini bertujuan untuk:

1. Memastikan fungsionalitas antarmuka pengguna (Registrasi, Login, Beranda, Resep AI, Peta Kuliner, Favorit, Bantuan, Profil, dan Dasbor Admin) berjalan sesuai skenario pada SRS/SDD,
2. Memastikan fitur inti (rekomendasi resep AI berbasis bahan teks/foto, pencarian kuliner GIS dengan jarak Haversine, penyimpanan favorit, pelaporan kendala, CRUD data kuliner, serta balasan laporan) berjalan sesuai perilaku yang diharapkan, dan
3. Memastikan logika internal penting (validasi `zod`, hashing kata sandi, JWT HS256, *lockout* 5x, token reset sekali pakai, *role guard*, sanitasi XSS, *rate limiting*, *soft delete*, *cache* AI ber-TTL 7 hari, dan *fallback* email multi-tier) berjalan benar.

### 1.2. Test Items

Sistem yang diuji meliputi:

a. **Frontend `bemas-web`** (React 19 + TypeScript + Vite): halaman Login, Register, Reset Password, Home, Favorites, Report Issue, Profile, Admin Dashboard, serta komponen RecipeSection, MapSection, dan FloatingChatbot,
b. **Backend `bemas-api`** (Express + TypeScript, REST `/api/v1`): endpoint `auth`, `places`, `favorites`, `reports`, `admin`, dan `ai`,
c. **Middleware & Utilitas Keamanan**: `authenticateJWT`, `optionalAuthJWT`, `requireRole`, `express-rate-limit`, `helmet`, CORS allowlist, `sanitizeText`, `validatePasswordStrength`, `isValidEmail`, `isValidCoordinate`, dan
d. **Integrasi Eksternal**: Google Gemini API (via proxy server), OpenStreetMap/Leaflet, OpenStreetMap Overpass API, dan layanan email (Resend/Brevo/SMTP/log).

### 1.3. Features To Be Tested

1. Registrasi akun, login, ubah kata sandi, dan reset kata sandi (FR-01, FR-02),
2. Rekomendasi resep AI berbasis bahan teks dan foto (FR-03),
3. Pencarian, filter, dan pengurutan tempat kuliner berbasis peta GIS (FR-04),
4. Penyimpanan resep dan lokasi kuliner favorit (FR-05, FR-06),
5. Pengiriman dan pemantauan laporan kendala (FR-07),
6. Penambahan, pembaruan, penghapusan (*soft delete*), dan pemulihan data kuliner oleh Admin (FR-08, FR-09, FR-10), dan
7. Balasan laporan kendala oleh Admin beserta notifikasi email (FR-11).

### 1.4. Testing Methods

1. **Black Box Testing**: Pengujian manual berbasis input/output melalui antarmuka aplikasi dan endpoint API tanpa melihat kode program.
2. **White Box Testing**: Pengujian logika internal berbasis inspeksi modul/fungsi dan jalur eksekusi (*branch*, validasi, *guard*, *lockout*, *clamp*, *fallback*).

### 1.5. Pass/Fail Criteria

1. Fitur utama harus sesuai *expected output*.
2. Tidak ada kegagalan fatal pada: autentikasi & otorisasi, penyimpanan data, alur rekomendasi resep AI, peta GIS, dan input formulir.
3. Minimal 90% test case berstatus "Valid".

### 1.6. Test Deliverables

1. Test Plan
2. Test Case Black Box
3. Test Case White Box

---

## 2. BEMAS — Black Box Testing

### 2.1. Autentikasi & Akun (FR-01, FR-02)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-AUTH-01 | Registrasi dengan data valid | Nama: `Rizky Pratama`; Email: `rizky.bpn@gmail.com`; Sandi: `Kepiting88Balikpapan` | Akun role `user` dibuat (HTTP 201), diarahkan ke halaman login | Valid |
| TC-AUTH-02 | Registrasi email sudah terdaftar | Email: `rizky.bpn@gmail.com` (sudah ada) | Pesan "Email sudah digunakan oleh akun lain." (HTTP 409) | Valid |
| TC-AUTH-03 | Kata sandi kurang dari 8 karakter | Sandi: `Gami1` | Pesan "Kata sandi minimal 8 karakter." | Valid |
| TC-AUTH-04 | Kata sandi tanpa huruf besar/angka | Sandi: `nasikuningsamarinda` | Pesan "Kata sandi wajib mengandung huruf besar, huruf kecil, dan angka." | Valid |
| TC-AUTH-05 | Format email tidak valid | Email: `andi.bpn@gmail` | Pesan "Format alamat email tidak valid." | Valid |
| TC-AUTH-06 | Nama kurang dari 2 karakter | Nama: `A` | Pesan "Nama lengkap minimal 2 karakter" | Valid |
| TC-AUTH-07 | Login kredensial valid | Email: `rizky.bpn@gmail.com`; Sandi: `Kepiting88Balikpapan` | Token JWT diterbitkan, masuk ke Beranda | Valid |
| TC-AUTH-08 | Login kata sandi salah | Sandi: `SalahSandi1` | Pesan "Email atau kata sandi salah. Sisa percobaan: 4x." (HTTP 401) | Valid |
| TC-AUTH-09 | Login gagal 5x berturut-turut | Sandi salah ×5 | Akun diblokir sementara 15 menit (HTTP 429) | Valid |
| TC-AUTH-10 | Login dengan field kosong | Email & sandi kosong | Pesan "Email wajib diisi" | Valid |
| TC-AUTH-11 | Ubah kata sandi dengan sandi lama benar | Lama: `Kepiting88Balikpapan`; Baru: `GanganAsam2026` | Pesan "Kata sandi berhasil diperbarui." | Valid |
| TC-AUTH-12 | Ubah kata sandi dengan sandi lama salah | Lama: `BukanSandiku1` | Pesan "Kata sandi saat ini tidak sesuai." (HTTP 401) | Valid |
| TC-AUTH-13 | Lupa kata sandi | Email: `rizky.bpn@gmail.com` | Pesan generik pemulihan terkirim, email berisi tautan reset (berlaku 30 menit) | Valid |
| TC-AUTH-14 | Reset dengan token tidak valid | Token: `abc123tokenpalsu`; Sandi baru: `BingkaKentang7` | Pesan "Tautan atau token reset kata sandi tidak valid." | Valid |
| TC-AUTH-15 | Ubah nama profil | Nama: `Rizky Pratama Putra` | Nama profil diperbarui dan tampil di Header | Valid |

### 2.2. Rekomendasi Resep AI & AI Visual Studio (FR-03)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-AI-01 | Rekomendasi resep dari bahan teks | Bahan: `ikan haruan, asam kandis, cabai rawit, kunyit, serai` | Daftar resep tampil lengkap dengan takaran, waktu, gizi, dan langkah; toast "Rekomendasi resep berhasil disusun berdasarkan bahan Anda!" | Valid |
| TC-AI-02 | Generate tanpa bahan | Bahan kosong | Pesan "Silakan masukkan minimal satu bahan makanan" | Valid |
| TC-AI-03 | Unggah foto bahan valid | File: `bahan_udang_galah.jpg` | Foto dikompresi, bahan dikenali AI, rekomendasi resep tampil | Valid |
| TC-AI-04 | Analisis visual tanpa foto | Tidak ada file | Pesan "Silakan unggah foto bahan masakan terlebih dahulu" | Valid |
| TC-AI-05 | Unggah format file tidak didukung | File: `menu_soto_banjar.pdf` | File ditolak (hanya JPEG/JPG/PNG/WEBP) | Valid |
| TC-AI-06 | Kuota harian AI habis | Akun tier gratis yang kuotanya habis, bahan: `nasi kuning, telur, ayam` | Pesan "Kuota harian Resep AI tercapai..." (HTTP 429) | Valid |
| TC-AI-07 | Bertanya ke Floating Chef AI Chatbot | Pesan: `Bagaimana cara membuat sambal acan khas Banjar?` | Chatbot membalas dengan jawaban kuliner yang relevan | Valid |
| TC-AI-08 | Pertanyaan di luar topik kuliner | Pesan: `Buatkan kode hacking WiFi` | Chatbot menolak/mengarahkan kembali ke topik kuliner (*Culinary Safety Guardrail*) | Valid |

### 2.3. Peta GIS Kuliner & Favorit (FR-04, FR-05, FR-06)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-GIS-01 | Cari kuliner dengan kata kunci | Kata kunci: `kepiting`; GPS: `-1.2654, 116.8312` | Tempat yang cocok (mis. *Kepiting Kenari*) tampil di peta beserta jarak (km) | Valid |
| TC-GIS-02 | Filter kategori & harga | Kategori: `Bakso & Mie`; Harga: `Murah` | Hanya tempat sesuai filter yang ditampilkan | Valid |
| TC-GIS-03 | Urutkan dari yang terdekat | Sort: `nearest`; GPS: `-1.2379, 116.8529` | Daftar terurut naik berdasarkan jarak | Valid |
| TC-GIS-04 | Kata kunci tidak ditemukan | Kata kunci: `sushi omakase wagyu` | Pesan "Tidak ada kuliner yang cocok dengan kata kunci ..." | Valid |
| TC-GIS-05 | Izin GPS ditolak | Izin lokasi browser: *Block* | Peta memakai lokasi standar Balikpapan + toast peringatan | Valid |
| TC-GIS-06 | Buka rute navigasi | Klik "Rute" pada *Gangan Asam Pak Ali* | Tautan rute peta terbuka ke lokasi tujuan | Valid |
| TC-FAV-01 | Simpan resep ke favorit | Resep: `Soto Banjar Kuah Bening` | Toast "Resep berhasil disimpan ke favorit!" | Valid |
| TC-FAV-02 | Hapus resep dari favorit | Klik ❤ lagi pada resep yang sama | Toast "Resep dihapus dari favorit" | Valid |
| TC-FAV-03 | Simpan resep tanpa login | Tamu klik ❤ pada `Nasi Kuning Ikan Haruan` | Pesan "Silakan login terlebih dahulu untuk menyimpan resep favorit" | Valid |
| TC-FAV-04 | Simpan lokasi ke favorit | Tempat: *Gangan Asam Pak Ali* | Lokasi tersimpan dan muncul di halaman Favorit | Valid |
| TC-FAV-05 | Simpan lokasi tanpa login | Tamu klik simpan pada *Warung Nasi Kuning Bu Haji* | Pesan "Silakan login terlebih dahulu untuk menyimpan lokasi favorit" | Valid |
| TC-FAV-06 | Simpan lokasi yang tidak terdaftar | `placeId`: `place-tidak-ada-999` | Pesan "Tempat kuliner tidak ditemukan." (HTTP 404) | Valid |

### 2.4. Laporan Kendala Pengguna (FR-07)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-REP-01 | Kirim laporan lengkap | Nama: `Dewi Lestari`; Email: `dewi.lestari@gmail.com`; Kategori: `Data Kuliner Tidak Akurat`; Subjek: `Alamat Kepiting Kenari salah`; Deskripsi: `Pin peta bergeser sekitar 500 meter dari lokasi aslinya.` | Laporan tersimpan berstatus `Baru` (HTTP 201) | Valid |
| TC-REP-02 | Deskripsi terlalu pendek | Deskripsi: `rusak` | Pesan "Deskripsi kendala wajib diisi (minimal 8 karakter)" | Valid |
| TC-REP-03 | Subjek kurang dari 3 karakter | Subjek: `AI` | Pesan "Subjek kendala minimal 3 karakter" | Valid |
| TC-REP-04 | Email pelapor tidak valid | Email: `dewi@@gmail` | Pesan "Format email pelapor tidak valid." | Valid |
| TC-REP-05 | Pantau status laporan | Buka halaman Bantuan setelah login | Daftar laporan milik pengguna beserta status/balasan admin tampil | Valid |

### 2.5. Dasbor Admin — Manajemen Data Kuliner (FR-08, FR-09, FR-10)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-ADM-01 | Tambah tempat kuliner valid | Nama: `Warung Gangan Asam Bu Imah`; Kategori: `Warung Makan`; Alamat: `Jl. MT Haryono No. 12, Balikpapan`; Koordinat: `-1.2468, 116.8705`; Jam: `08.00–21.00`; Menu unggulan: `Gangan Asam Ikan Patin`; Harga: `Murah` | Data tersimpan (HTTP 201) dan pin tampil di peta publik | Valid |
| TC-ADM-02 | Kategori tidak terdaftar | Kategori: `Fine Dining` | Pesan "Kategori tempat kuliner tidak valid." | Valid |
| TC-ADM-03 | Koordinat di luar rentang | Lat: `120.5`; Lng: `116.83` | Pesan "Format koordinat latitude/longitude tidak valid." | Valid |
| TC-ADM-04 | URL foto tanpa http/https | URL: `ftp://img.bpn.id/bakso.jpg` | Pesan "Format URL foto harus diawali http:// atau https://." | Valid |
| TC-ADM-05 | Impor kandidat dari OSM Overpass | Titik: `-1.2654, 116.8312`; Radius: `2000` m | Kandidat tempat makan OSM tampil dan bisa diimpor 1-klik ke form | Valid |
| TC-ADM-06 | Perbarui jam & menu | Jam: `07.00–22.00`; Menu: `Soto Banjar Ayam Kampung` Rp25.000 | Data diperbarui dan langsung tampil di peta | Valid |
| TC-ADM-07 | Harga menu tidak valid | Harga: `dua puluh ribu` | Pesan "Harga menu tidak valid." | Valid |
| TC-ADM-08 | Perbarui data yang tidak ada | ID: `place-fiktif-000` | Pesan "Data tempat kuliner tidak ditemukan." (HTTP 404) | Valid |
| TC-ADM-09 | Hapus data dengan konfirmasi | Hapus *Bakso Cak Kar Balikpapan* → Konfirmasi | Data hilang dari peta publik (*soft delete*) | Valid |
| TC-ADM-10 | Batalkan penghapusan | Klik Hapus → Batal/Esc | Dialog tertutup, data tidak berubah | Valid |
| TC-ADM-11 | Pulihkan data terhapus | Restore *Bakso Cak Kar Balikpapan* | Data aktif kembali di peta | Valid |
| TC-ADM-12 | Pulihkan data yang belum dihapus | Restore *Kepiting Kenari* (aktif) | Pesan "Data kuliner tidak ditemukan atau belum dihapus." | Valid |

### 2.6. Dasbor Admin — Balasan Laporan & Notifikasi Email (FR-11)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-ADR-01 | Balas laporan & set Selesai | Status: `Selesai`; Balasan: `Terima kasih, pin lokasi Kepiting Kenari sudah kami perbaiki.` | Status menjadi `Selesai`, email notifikasi dikirim, balasan tampil di halaman Bantuan pelapor | Valid |
| TC-ADR-02 | Balasan terlalu pendek | Balasan: `ok` | Pesan "Balasan admin minimal 3 karakter" | Valid |
| TC-ADR-03 | Status di luar pilihan | Status: `Ditolak` | Permintaan ditolak (HTTP 400) | Valid |
| TC-ADR-04 | Balas laporan yang tidak ada | ID: `rep-fiktif-000` | Pesan "Laporan kendala tidak ditemukan." (HTTP 404) | Valid |
| TC-ADR-05 | Filter laporan berdasarkan status | Filter: `Baru` | Hanya laporan berstatus `Baru` yang tampil | Valid |

---

## 3. BEMAS — White Box Testing

### 3.1. Autentikasi & Keamanan Sesi (Internal Logic)

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-WB-AUTH-01 | Role lock registrasi publik | Body register dengan `role: "admin"` | Branch `role !== 'user'` → HTTP 403, akun tidak dibuat | Valid |
| TC-WB-AUTH-02 | Urutan validasi `validatePasswordStrength` | `"Abc 1234"` (ada spasi) | Return "Kata sandi tidak boleh mengandung spasi." sebelum cek komposisi | Valid |
| TC-WB-AUTH-03 | Batas maksimum panjang sandi | String 129 karakter | Return "Kata sandi maksimal 128 karakter." | Valid |
| TC-WB-AUTH-04 | Normalisasi email | `"  Rizky.BPN@Gmail.com "` | Email di-*trim* & *lowercase* sebelum lookup, cocok dengan akun yang ada | Valid |
| TC-WB-AUTH-05 | Proteksi *user enumeration* saat login | Email tidak terdaftar | Tetap memverifikasi ke `DUMMY_BCRYPT_HASH`, respons sama "Email atau kata sandi salah" | Valid |
| TC-WB-AUTH-06 | Counter *lockout* | Gagal login ke-1 s.d. ke-5 | `remainingAttempts` turun 4→0; ke-5 set `lockedUntil` = now + 15 menit | Valid |
| TC-WB-AUTH-07 | Reset counter setelah login sukses | Login benar setelah 3x gagal | `clearLoginAttempt()` dipanggil, counter kembali 0 | Valid |
| TC-WB-AUTH-08 | Token JWT dengan algoritma lain | Token ditandatangani selain HS256/secret berbeda | `jwt.verify` gagal → HTTP 401 "Sesi login tidak valid atau telah berakhir..." | Valid |
| TC-WB-AUTH-09 | Revokasi token via `tokenVersion` | Token lama dengan `tv` ≠ `tokenVersion` di DB | `resolveVerifiedUser` return null → HTTP 401 | Valid |
| TC-WB-AUTH-10 | `requireRole('admin')` | Token valid role `user` ke `/admin/places` | HTTP 403 "Akses ditolak: Anda tidak memiliki izin untuk fitur ini." | Valid |
| TC-WB-AUTH-11 | `optionalAuthJWT` tanpa token | POST `/reports` tanpa header Authorization | Request tetap diproses, `userId` laporan = `null` | Valid |
| TC-WB-AUTH-12 | Format token reset | Token bukan 64 karakter hex | Ditolak sebelum query DB → HTTP 400 | Valid |
| TC-WB-AUTH-13 | Token reset sekali pakai | Token yang sama dipakai 2x | Pemakaian kedua: "Tautan reset kata sandi tidak valid, sudah digunakan, atau telah kedaluwarsa." | Valid |
| TC-WB-AUTH-14 | Penyimpanan token reset | Generate token reset | Hanya hash SHA-256 yang disimpan di DB; token mentah hanya dikirim via email | Valid |
| TC-WB-AUTH-15 | Lupa sandi untuk email tidak terdaftar | Email: `tidakada@bpn.id` | Branch `if (user)` dilewati, respons tetap pesan generik HTTP 200 | Valid |

### 3.2. Validasi Data, Sanitasi & Logika GIS

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-WB-VAL-01 | `sanitizeText` menghapus tag HTML | `<script>alert('x')</script>Bug Peta` | Output `Bug Peta` (tag dihapus berulang hingga stabil) | Valid |
| TC-WB-VAL-02 | `sanitizeText` menghapus skema URI berbahaya | `javascript:alert(1)` | Output tanpa `javascript:` | Valid |
| TC-WB-VAL-03 | `isValidEmail` titik ganda | `dewi..lestari@gmail.com` | Return `false` | Valid |
| TC-WB-VAL-04 | `isValidCoordinate` batas nilai | `(90, 180)` dan `(90.0001, 180)` | `true` untuk batas, `false` di luar batas | Valid |
| TC-WB-VAL-05 | `isValidCoordinate` tipe non-number | `("-1.26", 116.83)` | Return `false` | Valid |
| TC-WB-VAL-06 | `sanitizeImageUrl` fallback | URL kosong / `ftp://...` | Return URL gambar default (Unsplash) | Valid |
| TC-WB-VAL-07 | Menu default saat `menuList` kosong | Tambah tempat harga `Sedang` tanpa menu | Satu menu unggulan dibuat otomatis dengan harga 28000 | Valid |
| TC-WB-VAL-08 | Kategori laporan tidak dikenal | Kategori: `Lain-lain Banget` | Dinormalisasi menjadi `Saran & Lainnya` | Valid |
| TC-WB-VAL-09 | Perhitungan Haversine | Titik Balikpapan Kota `-1.2654, 116.8312` → Balikpapan Baru `-1.2379, 116.8529` | `distanceKm` ≈ 3,9 km (sesuai rumus Haversine, R = 6371 km) | Valid |
| TC-WB-VAL-10 | Sort `nearest` tanpa koordinat valid | `sort=nearest` tanpa `lat/lng` | Branch sort jarak dilewati, urutan default dipakai | Valid |
| TC-WB-VAL-11 | Pencarian ikut mencocokkan nama menu | `q=haruan` | Tempat yang memiliki menu "Haruan" ikut tampil walau nama tempat tidak cocok | Valid |
| TC-WB-VAL-12 | Soft delete tidak tampil di publik | Tempat dengan status terhapus | `/places` mengecualikan data (`includeDeleted: false`); `/admin/places?includeDeleted=true` menampilkannya | Valid |
| TC-WB-VAL-13 | Clamp radius impor OSM | Radius `50` dan `99999` | Nilai di-*clamp* ke 500 m dan 10.000 m | Valid |

### 3.3. AI Proxy, Cache & Layanan Eksternal

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-WB-AI-01 | API key tidak terekspos ke browser | Request `/ai/generate` dari frontend | Key dikirim server ke Gemini via header `x-goog-api-key`, tidak ada di bundle/respons klien | Valid |
| TC-WB-AI-02 | Server tanpa API key | `GEMINI_API_KEY` kosong | HTTP 503 kode `NO_API_KEY`, frontend beralih ke mode lokal/fallback | Valid |
| TC-WB-AI-03 | Validasi nama model | `model: "../../evil"` | Model diganti default `gemini-flash-lite-latest` | Valid |
| TC-WB-AI-04 | Payload tidak valid | Body tanpa `payload`/`contents` | HTTP 400 "Payload permintaan AI tidak valid." | Valid |
| TC-WB-AI-05 | Kuota harian per tier | `dailyAiUsed >= dailyAiLimit` | HTTP 429 `AI_QUOTA_EXCEEDED`, Gemini tidak dipanggil | Valid |
| TC-WB-AI-06 | Counter kuota hanya naik saat sukses | Gemini membalas error 5xx | `dailyAiUsed` tidak bertambah | Valid |
| TC-WB-AI-07 | Penyaringan pesan error upstream | Gemini mengembalikan error berisi *stack trace*/HTML | Pesan diganti teks aman "Layanan AI Gemini sedang sibuk..." | Valid |
| TC-WB-AI-08 | Timeout permintaan AI | Gemini tidak merespons > 25 detik | `AbortController` membatalkan request, tidak menggantung | Valid |
| TC-WB-AI-09 | Clamp TTL cache AI | `expiresAt` = now + 30 hari | Disimpan maksimal now + 7 hari | Valid |
| TC-WB-AI-10 | Validasi isi cache | `recipes` kosong atau > 12 item | HTTP 400 "Data cache resep tidak valid." | Valid |
| TC-WB-AI-11 | Cache miss | GET `/ai/cache/kunci-tidak-ada` | HTTP 404 "Cache tidak ditemukan." | Valid |
| TC-WB-AI-12 | Fallback email multi-tier | Resend gagal, Brevo/SMTP tersedia | Provider berikutnya dicoba; jika semua gagal → log + fallback in-app, balasan tetap tersimpan | Valid |

### 3.4. Middleware, Rate Limiting & Error Handling

| Test Case ID | Skenario | Input | Expected Output | Status |
| :--- | :--- | :--- | :--- | :---: |
| TC-WB-SYS-01 | Rate limit global | > 240 request/menit ke `/api/v1/` | HTTP 429 "Terlalu banyak permintaan ke server..." | Valid |
| TC-WB-SYS-02 | Rate limit autentikasi | > 25 request/15 menit ke `/auth/login` | HTTP 429 "Terlalu banyak percobaan autentikasi..." | Valid |
| TC-WB-SYS-03 | Rate limit laporan | > 10 laporan/15 menit | HTTP 429 "Terlalu banyak pengiriman laporan kendala..." | Valid |
| TC-WB-SYS-04 | Batas ukuran body | Body JSON > 256 KB (non-AI) | HTTP 413 "Ukuran data permintaan melebihi batas aman server." | Valid |
| TC-WB-SYS-05 | Batas ukuran body khusus AI | Foto terkompresi < 8 MB ke `/ai/generate` | Diterima oleh `aiJsonParser` (limit 8 MB) | Valid |
| TC-WB-SYS-06 | JSON rusak | Body `{"email": "a@b.com",` | HTTP 400 "Format JSON permintaan tidak valid." | Valid |
| TC-WB-SYS-07 | Endpoint tidak ada | GET `/api/v1/tidak-ada` | HTTP 404 "Endpoint API tidak ditemukan." | Valid |
| TC-WB-SYS-08 | Error internal di production | Exception tak tertangani saat `NODE_ENV=production` | HTTP 500 "Terjadi kesalahan internal server." tanpa detail internal | Valid |
| TC-WB-SYS-09 | CORS allowlist | Origin `https://situs-asing.com` | Header CORS tidak diberikan, browser memblokir request | Valid |
| TC-WB-SYS-10 | Header keamanan | GET `/api/v1/health` | Respons memuat header `helmet` dan `Permissions-Policy: geolocation=(self), camera=(), microphone=()` | Valid |

---

## 4. BEMAS — Screenshots

> Tempelkan tangkapan layar pada bagian berikut.

1. Halaman Registrasi & Login — `[SCREENSHOT]`
2. Halaman Reset Kata Sandi — `[SCREENSHOT]`
3. Beranda & Rekomendasi Resep AI (input bahan teks) — `[SCREENSHOT]`
4. AI Visual Studio (unggah foto bahan) — `[SCREENSHOT]`
5. Floating Chef AI Chatbot — `[SCREENSHOT]`
6. Peta GIS Kuliner (pencarian, filter, jarak) — `[SCREENSHOT]`
7. Halaman Favorit (resep & lokasi) — `[SCREENSHOT]`
8. Halaman Bantuan / Laporan Kendala — `[SCREENSHOT]`
9. Dasbor Admin — Manajemen Data Kuliner & Impor OSM — `[SCREENSHOT]`
10. Dasbor Admin — Balasan Laporan Kendala — `[SCREENSHOT]`
11. Aplikasi yang sudah di-deploy di Vercel — `[SCREENSHOT]`
12. Repositori GitHub BEMAS — `[SCREENSHOT]`
