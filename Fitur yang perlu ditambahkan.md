### 2. Fitur yang perlu ditambahkan

#### Fase 1: Pro dasar (inti nilai)

**F1. Onboarding Pro (±1 menit)**

- Input: budget makan per minggu, jumlah porsi, pantangan, alat masak (rice cooker, satu kompor, dll.), batas waktu masak.
- Isi kulkas awal cukup dengan satu foto (memakai AI Visual Studio yang sudah ada).

**F2. Rencana makan malam harian**

- Sistem membuat rencana 7 hari sesuai budget, bahan yang ada, dan alat masak.
- Tampil sebagai satu kartu harian dengan tiga tombol: ✅ Masak / 🍜 Makan di luar / ⏭️ Lewat.
- Aturan: kalau tidak ada respons, tandai **"belum terkonfirmasi"**, jangan mengurangi stok, tanya sekali besoknya.

**F3. Daftar belanja otomatis**

- Dihitung dari rencana dikurangi stok.
- Tombol "Beli semua" dengan opsi mengecualikan item. Centang "sudah dibeli" otomatis memasukkan ke stok.

**F4. Stok bahan otomatis**

- Masuk dari centang belanja, keluar saat "Masak" sesuai takaran resep.
- Masa simpan diperkirakan AI (tidak diketik user). Item mendekati kedaluwarsa diprioritaskan masuk menu.
- Koreksi manual tersedia satu ketukan, tapi tidak diwajibkan.

**F5. Replan otomatis**

- Saat user memilih "Makan di luar" atau "Lewat", rencana hari berikutnya disusun ulang memakai bahan yang paling mendesak.
- Setelah absen beberapa hari, rencana direset diam-diam tanpa menagih riwayat.

**F6. Pengingat**

- Maksimal dua per hari: sore ("Malam ini masak apa?") dan pagi bila ada bahan hampir kedaluwarsa.
- Saluran: notifikasi web (di iPhone hanya jalan jika dipasang sebagai PWA), dengan bot Telegram sebagai alternatif.

#### Fase 2: Pro lengkap

**F7. Jatah makan di luar**

- Dari budget mingguan, sebagian dialokasikan untuk makan di luar.
- Di peta, warung difilter sesuai sisa jatah. Tombol "Jadi makan di sini" mencatat pengeluaran dari data menu dan harga (estimasi, bisa disesuaikan satu ketukan).
- Syarat: data menu dan harga warung harus ada.

**F8. Mode hari capek**

- Satu tombol: menu ≤10 menit, atau warung terdekat dalam jatah.

**F9. Foto struk/bahan**

- AI membaca item dan harga, user menekan Konfirmasi. Layar edit wajib ada karena pembacaan struk bisa salah.
- Pasar tradisional tanpa struk: cukup foto belanjaan dan satu angka total.

**F10. Sinkron stok mingguan**

- Pengingat satu foto kulkas seminggu sekali untuk mengoreksi stok virtual.

**F11. Laporan mingguan otomatis**

- Isi: sisa budget, jumlah masak vs beli, estimasi nilai bahan yang terselamatkan. Semua berlabel **estimasi**.

**F12. Koreksi harga warung ("harga berbeda?")**

- Satu ketukan untuk melaporkan harga yang tidak sesuai. Ini sebaiknya tersedia juga di paket gratis karena menumbuhkan datamu.

#### Fase 3: Monetisasi

**F13. Langganan dan pembayaran**

- Paket bulanan dan semester, trial 7 hari, pembayaran QRIS/e-wallet lewat payment gateway.
- Status langganan (trial/aktif/berakhir), batasan fitur (*feature gating*), dan pembatalan yang jelas tanpa menyulitkan.

**F14. Sisi admin**

- Daftar pelanggan, transaksi, dan status pembayaran di dashboard admin.

**Jalur B2B warung** (listing unggulan, data permintaan) baru dibuka setelah basis pengguna cukup. Jangan masuk ke build awal.
