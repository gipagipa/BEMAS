import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import { RecipeSection } from '../components/RecipeSection';
import { MapSection } from '../components/MapSection';

describe('SDD & TDD Suite 4: Integrasi Antarmuka & Edge Case Flow (UC-01 s.d. UC-04)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('Flow End-to-End UC-01 -> UC-02: Registrasi akun baru -> diarahkan ke Login -> Login berhasil -> Logout bersih', async () => {
    render(<App />);

    // 1. Klik tombol Daftar di Header
    const registerBtn = screen.getByRole('button', { name: /^Daftar$/i });
    fireEvent.click(registerBtn);

    expect(
      screen.getByRole('heading', { name: /Buat Akun/i })
    ).toBeInTheDocument();

    // 2. Uji validasi form kosong pada Registrasi (Exceptional Flow 4b)
    const submitRegisterBtn = screen.getByRole('button', { name: /Daftar Akun Dapur BEMAS/i });
    fireEvent.click(submitRegisterBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Nama lengkap wajib diisi/i);

    // 3. Isi data registrasi valid sebagai Pengguna Umum (Opsi A)
    fireEvent.change(screen.getByLabelText(/Nama Lengkap/i), {
      target: { value: 'Farhan Pratama' }
    });
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'farhan@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'RahasiaFarhan123' }
    });
    fireEvent.change(screen.getByLabelText(/Ulangi Sandi/i), {
      target: { value: 'RahasiaFarhan123' }
    });

    fireEvent.click(submitRegisterBtn);

    // 4. Sesuai UC-01 Langkah 6: Diarahkan ke halaman Login dengan notifikasi pendaftaran berhasil & email terisi
    expect(
      await screen.findByRole('heading', { name: /Masuk Akun/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Pendaftaran berhasil!/i);
    expect(screen.getByLabelText(/^Email$/i)).toHaveValue('farhan@student.itk.ac.id');

    // 5. Uji password salah terlebih dahulu (UC-02 Exceptional Flow 4a)
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'PasswordSalah123' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Email atau kata sandi salah/i);

    // 6. Masukkan password yang benar (UC-02 Normal Flow)
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'RahasiaFarhan123' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    // 7. Berhasil masuk ke halaman utama dengan nama pengguna tampil di Header & Sidebar
    await waitFor(() => {
      expect(screen.getAllByText('Farhan Pratama')[0]).toBeInTheDocument();
    });

    // 8. Uji Logout bersih (tidak ada sesi bocor)
    fireEvent.click(screen.getByRole('button', { name: /^Keluar$/i }));
    expect(screen.queryByText('Farhan Pratama')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Masuk/i }).length).toBeGreaterThan(0);
  }, 15000);

  it('Flow NFR-05 pada LoginPage: memblokir akun di UI setelah 5 kali gagal login berturut-turut', async () => {
    render(<App />);

    // Buka halaman Login
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);

    const emailInput = screen.getByLabelText(/^Email$/i);
    const passInput = screen.getByLabelText(/^Kata Sandi$/i);
    const submitBtn = screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i });

    fireEvent.change(emailInput, { target: { value: 'giva@student.itk.ac.id' } });

    for (let i = 1; i <= 4; i++) {
      fireEvent.change(passInput, { target: { value: `SalahTerus-${i}` } });
      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          `Sisa percobaan: ${5 - i}x`
        );
      });
    }

    // Percobaan ke-5 memicu pesan blokir NFR-05 di UI
    fireEvent.change(passInput, { target: { value: 'SalahTerus-5' } });
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Akun diblokir sementara selama 15 menit/i
      );
    });
  });

  it('Flow Pencarian Lokasi di Peta Kuliner GIS (UC-04) & Header bersih tanpa search bar', () => {
    render(<App />);

    // Search bar duplikat di Header atas sudah dihapus
    expect(screen.queryByLabelText(/Pencarian cepat kuliner/i)).not.toBeInTheDocument();

    // Pindah ke tab Kuliner GIS lalu cari 'Torani' melalui pencarian peta
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner/i })[0]);
    const mapSearch = screen.getByLabelText(/Cari lokasi atau menu kuliner/i);
    fireEvent.change(mapSearch, { target: { value: 'Torani' } });

    expect(screen.getByText(/Rumah Makan Torani Balikpapan/i)).toBeInTheDocument();
    expect(screen.getByText('1 Tempat Terpetakan')).toBeInTheDocument();
  });

  it('Flow UC-03 (RecipeSection): menangani input bahan kosong, penolakan duplikat, racik resep AI, dan filter kategori', async () => {
    const onGoToMap = vi.fn();
    render(<RecipeSection onGoToMap={onGoToMap} />);

    // 1. Kondisi awal kosong: tampilkan empty state dan klik Racik Resep AI -> alert Exceptional Flow 1a
    expect(
      screen.getByRole('heading', { name: /Tambahkan bahan makanan untuk membuat resep/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Silakan masukkan minimal satu bahan makanan'
    );

    // 2. Tambahkan bahan baru melalui input -> resep belum diracik (tampil status menunggu)
    const input = screen.getByLabelText(/Input bahan makanan/i);
    fireEvent.change(input, { target: { value: 'Telur Ayam, Wortel' } });
    fireEvent.click(screen.getByRole('button', { name: /\+ Tambah/i }));

    expect(screen.getAllByText('Telur Ayam')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Wortel')[0]).toBeInTheDocument();
    expect(screen.getByText(/2 bahan siap diracik menjadi resep/i)).toBeInTheDocument();

    // 3. Coba tambahkan bahan duplikat (case-insensitive) -> Harus ditolak dengan alert
    fireEvent.change(input, { target: { value: 'telur ayam' } });
    fireEvent.click(screen.getByRole('button', { name: /\+ Tambah/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Bahan makanan tersebut sudah ada di dalam daftar'
    );

    // 4. Klik Racik Resep AI -> resep tampil
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Rekomendasi resep berhasil disusun/i
      );
    });

    // 5. Uji perpindahan tab kategori resep (tanpa emoji)
    fireEvent.click(screen.getByRole('button', { name: /Sehat & Sayur/i }));
    expect(screen.getByText(/Sup Bening Segar Telur Wortel/i)).toBeInTheDocument();

    // 6. Uji penskalaan porsi kustom (misal 10 porsi, penolakan desimal, clamp 500) & klik checklist bahan interaktif
    const portionInput = screen.getByLabelText(/Input jumlah porsi/i) as HTMLInputElement;
    fireEvent.change(portionInput, { target: { value: '10' } });
    fireEvent.blur(portionInput);
    expect(portionInput.value).toBe('10');
    expect(screen.getByText(/Protein \(10 porsi\)/i)).toBeInTheDocument();

    // Karakter desimal ditolak secara bersih tanpa menggabungkan digit ('2.5' tidak menjadi '25')
    fireEvent.change(portionInput, { target: { value: '2.5' } });
    expect(portionInput.value).toBe('10');

    // Batas atas 500 porsi terjaga
    fireEvent.change(portionInput, { target: { value: '999' } });
    expect(portionInput.value).toBe('500');
    fireEvent.change(portionInput, { target: { value: '10' } });
    expect(portionInput.value).toBe('10');

    const firstIngredientCheckbox = screen.getAllByRole('checkbox')[0];
    expect(firstIngredientCheckbox).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(firstIngredientCheckbox);
    expect(firstIngredientCheckbox).toHaveAttribute('aria-checked', 'true');

    // 7. Verifikasi elemen utama: Takaran Pasti, Nilai Gizi, dan Rekomendasi Resep Lainnya
    expect(screen.getByRole('heading', { name: /Detail Bahan Masakan & Takaran Pasti/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Informasi Nilai Gizi/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Rekomendasi Resep Lainnya dari Bahan Ini/i })).toBeInTheDocument();

    // 8. Klik Hapus Semua -> kembali ke empty state
    fireEvent.click(screen.getByRole('button', { name: /Hapus Semua/i }));
    expect(
      screen.getByRole('heading', { name: /Tambahkan bahan makanan untuk membuat resep/i })
    ).toBeInTheDocument();
  });

  it('Flow UC-04 (MapSection): mencegah kebocoran selectedPlace saat filter berubah & menangani penolakan izin GPS (Exceptional Flow 3a)', () => {
    const onGoToRecipe = vi.fn();
    render(<MapSection onGoToRecipe={onGoToRecipe} />);

    // 1. Pilih salah satu tempat kuliner (Ayam Bakar Salwa)
    fireEvent.click(screen.getByText('Ayam Bakar Salwa'));
    expect(screen.getByTestId('selected-place-detail')).toHaveTextContent('Ayam Bakar Salwa');

    // 2. Ubah filter kategori ke "Cafe" di mana Ayam Bakar Salwa tidak termasuk di dalamnya
    fireEvent.click(screen.getByRole('button', { name: 'Cafe' }));

    // Pastikan kartu detail Ayam Bakar Salwa tidak bocor (otomatis tertutup)
    expect(screen.queryByTestId('selected-place-detail')).not.toBeInTheDocument();
    expect(screen.getByText(/Kopi & Teman Nongkrong Km 11/i)).toBeInTheDocument();

    // 3. Uji pencarian yang tidak ditemukan dan tombol Reset Pencarian
    const searchInput = screen.getByLabelText(/Cari lokasi atau menu kuliner/i);
    fireEvent.change(searchInput, { target: { value: 'KulinerTidakAda999' } });
    expect(screen.getByText(/Tidak ada kuliner yang cocok/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reset Pencarian/i }));
    expect(screen.getByText('Ayam Bakar Salwa')).toBeInTheDocument();

    // 4. Uji Exceptional Flow 3a: Pengguna menolak izin GPS
    const originalGeoDescriptor = Object.getOwnPropertyDescriptor(
      globalThis.navigator,
      'geolocation'
    );
    const mockGeolocation = {
      getCurrentPosition: vi.fn((_success, error) => {
        if (error) error(new Error('Permission denied'));
      })
    };
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      value: mockGeolocation,
      configurable: true
    });

    try {
      fireEvent.click(screen.getByRole('button', { name: /Gunakan GPS Saya/i }));
      expect(screen.getByRole('status')).toHaveTextContent(
        /Izin lokasi GPS ditolak, menggunakan lokasi standar kota Balikpapan/i
      );
    } finally {
      if (originalGeoDescriptor) {
        Object.defineProperty(globalThis.navigator, 'geolocation', originalGeoDescriptor);
      } else {
        delete (globalThis.navigator as unknown as Record<string, unknown>).geolocation;
      }
    }
  });

  it('Flow UC-05 & UC-06: Pengguna belum login mencoba favorit -> muncul notifikasi / prompt login', async () => {
    render(<App />);

    // Buka tab Resep AI (gunakan elemen sidebar pertama) dan racik resep dari bahan
    fireEvent.click(screen.getAllByRole('button', { name: /Resep AI/i })[0]);
    fireEvent.change(screen.getByLabelText(/Input bahan makanan/i), {
      target: { value: 'Telur Ayam' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));

    // Coba klik tombol simpan favorit pada resep utama
    const favRecipeBtns = await screen.findAllByTitle(/Simpan Resep Favorit/i);
    fireEvent.click(favRecipeBtns[0]);

    // Harus dialihkan ke halaman Login sesuai flow autentikasi dan menampilkan notice
    expect(
      screen.getByRole('heading', { name: /Masuk Akun/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      /Silakan login terlebih dahulu untuk menyimpan resep olahan favorit/i
    );
  });

  it('Flow UC-05 & UC-06: Pengguna login -> Simpan resep favorit -> Buka tab Favorit Saya -> Item tampil & dapat dihapus', async () => {
    render(<App />);

    // 1. Login dulu dengan kredensial default
    const loginHeaderBtn = screen.getAllByRole('button', { name: /^Masuk$/i })[0];
    fireEvent.click(loginHeaderBtn);

    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'Password123!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    // 2. Ke tab Resep AI, racik resep dari bahan, lalu simpan resep utama ke favorit (UC-05)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getAllByRole('button', { name: /Resep AI/i })[0]);
    fireEvent.change(screen.getByLabelText(/Input bahan makanan/i), {
      target: { value: 'Tahu Putih, Telur Ayam' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));
    const favRecipeBtns = await screen.findAllByTitle(/Simpan Resep Favorit/i);
    fireEvent.click(favRecipeBtns[0]);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Resep berhasil disimpan ke favorit!/i);
    });

    // Uji persistensi Resep AI saat pindah ke Kuliner lalu kembali ke Resep AI
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner/i })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /Resep AI/i })[0]);
    expect(screen.getAllByText('Tahu Putih')[0]).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Tumis Tahu Telur Gurih Manis/i })).toBeInTheDocument();

    // 3. Ke tab Kuliner GIS dan simpan tempat kuliner ke favorit (UC-06)
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner/i })[0]);
    const favPlaceBtn = screen.getAllByTitle(/Simpan Lokasi Favorit/i)[0];
    fireEvent.click(favPlaceBtn);
    expect(await screen.findByRole('status')).toHaveTextContent(/berhasil disimpan ke favorit!/i);

    // 4. Buka tab Favorit Saya di sidebar
    fireEvent.click(screen.getAllByRole('button', { name: /Favorit/i })[0]);

    // Tab Resep Favorit aktif dan menampilkan resep tersimpan
    expect(await screen.findByText(/Koleksi Favorit Pribadi/i)).toBeInTheDocument();
    expect(await screen.findByText(/Tumis Tahu Telur Gurih Manis/i)).toBeInTheDocument();

    // 5. Berpindah ke tab Kuliner Favorit
    fireEvent.click(screen.getByRole('button', { name: /Kuliner Favorit/i }));
    expect(await screen.findByText(/Ayam Bakar Salwa/i)).toBeInTheDocument();

    // 6. Hapus dari favorit di FavoritesPage
    const removeFavBtn = await screen.findByTitle(/Hapus dari Favorit/i);
    fireEvent.click(removeFavBtn);
    expect(await screen.findByRole('status')).toHaveTextContent(/dihapus dari favorit/i);
  }, 15000);

  it('Flow Upload Multi-Foto & Analisis Kesegaran (RecipeSection): unggah banyak foto bahan lalu deteksi kesegaran, daya tahan, ide olahan & racik resep AI', async () => {
    const onGoToMap = vi.fn();
    render(<RecipeSection onGoToMap={onGoToMap} />);

    // 1. Unggah dua foto bahan sekaligus dari galeri
    const fileInput = screen.getByLabelText(/Unggah foto bahan masakan/i) as HTMLInputElement;
    const file1 = new File(['dummy1'], 'tempe_cabai.png', { type: 'image/png' });
    const file2 = new File(['dummy2'], 'kecap_manis.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file1, file2] } });

    await waitFor(() => {
      expect(screen.getByTestId('generated-ingredient-image')).toBeInTheDocument();
      expect(screen.getByText(/2\/6 foto/i)).toBeInTheDocument();
      expect(screen.getByTestId('ingredient-image-gallery')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Pilih foto 1/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Pilih foto 2/i })).toBeInTheDocument();
    });

    // 2. Klik Deteksi Foto untuk menganalisis kesegaran, lama tahan, dan meracik resep
    fireEvent.click(screen.getByRole('button', { name: /Deteksi Foto dan Buatkan Resep AI/i }));

    const detectionBox = await screen.findByTestId('ai-vision-detection-result');
    expect(detectionBox).toHaveTextContent(/Deteksi Selesai/i);
    expect(detectionBox).toHaveTextContent(/Tempe/);
    expect(detectionBox).toHaveTextContent(/Kecap Manis/);
    expect(detectionBox).toHaveTextContent(/Tingkat Kesegaran/i);
    expect(detectionBox).toHaveTextContent(/Estimasi Daya Tahan/i);
    expect(detectionBox).toHaveTextContent(/hari/i);
    expect(detectionBox).toHaveTextContent(/Dapat Diolah Menjadi/i);

    // 3. Verifikasi resep otomatis terbuat untuk gabungan bahan dari semua foto
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Orek Tempe Basah Manis Gurih/i })).toBeInTheDocument();
    });
  });

  it('Flow Multi-Upload Foto (RecipeSection): mendukung upload beberapa file sekaligus dan fallback nama file generik kamera', async () => {
    const onGoToMap = vi.fn();
    render(<RecipeSection onGoToMap={onGoToMap} />);

    // RecipeSection sudah dimulai dalam kondisi kosong bahan untuk menguji edge case fallback nama file kamera generik
    const fileInput = screen.getByLabelText(/Unggah foto bahan masakan/i) as HTMLInputElement;
    expect(fileInput.multiple).toBe(true);

    const file1 = new File(['dummy1'], 'bayam_segar.png', { type: 'image/png' });
    const file2 = new File(['dummy2'], 'IMG_20261116.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [file1, file2] } });

    await waitFor(() => {
      expect(screen.getByText(/2\/6 foto/i)).toBeInTheDocument();
      expect(screen.getByTestId('ingredient-image-gallery')).toBeInTheDocument();
      // Foto dengan nama generik kamera memunculkan pengingat & tombol Ganti Foto
      const reminder = screen.getByTestId('photo-guardrail-reminder');
      expect(reminder).toHaveTextContent(/Periksa kembali foto yang diunggah/i);
      expect(screen.getByRole('button', { name: /Ganti Foto/i })).toBeInTheDocument();
    });

    // Uji guardrail pada file dengan nama benda non-pangan
    const badFile = new File(['bad'], 'desain_masjid.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    await waitFor(() => {
      const reminder = screen.getByTestId('photo-guardrail-reminder');
      expect(reminder).toHaveTextContent(/Foto bukan bahan masakan/i);
      expect(reminder).toHaveTextContent(/Silakan ganti dengan foto bahan masakan/i);
      expect(screen.getByRole('button', { name: /Ganti Foto/i })).toBeInTheDocument();
    });
  });

  it('Flow Masak Resep Ini dari FavoritesPage: membuka resep favorit terpilih di RecipeSection', async () => {
    render(<App />);

    // 1. Login dulu dengan kredensial default
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'Password123!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });

    // 2. Buka tab Resep AI, racik resep dari bahan Telur Ayam + Wortel, pilih Sup Bening Segar Telur Wortel, lalu simpan favorit
    fireEvent.click(screen.getAllByRole('button', { name: /Resep AI/i })[0]);
    fireEvent.change(screen.getByLabelText(/Input bahan makanan/i), {
      target: { value: 'Telur Ayam, Wortel' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));
    const supBtn = await screen.findByRole('button', { name: /Sup Bening Segar Telur Wortel/i });
    fireEvent.click(supBtn);
    expect(screen.getByRole('heading', { name: /Sup Bening Segar Telur Wortel/i })).toBeInTheDocument();

    const favRecipeBtn = screen.getAllByTitle(/Simpan Resep Favorit/i)[0];
    fireEvent.click(favRecipeBtn);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Resep berhasil disimpan ke favorit!/i);
    });

    // 3. Buka Favorit Saya lalu klik "Masak Resep Ini"
    fireEvent.click(screen.getAllByRole('button', { name: /Favorit/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: /Masak Resep Ini/i }));

    // 4. Verifikasi resep yang terbuka di RecipeSection adalah Sup Bening Segar Telur Wortel
    expect(screen.getByRole('heading', { name: /Sup Bening Segar Telur Wortel/i })).toBeInTheDocument();
  }, 15000);

  it('Paket 1 UI Regresi: klik avatar Header membuka halaman Profil, tersedia Lapor Kendala & Keluar Akun bersih', async () => {
    render(<App />);

    // Login dulu dengan kredensial default
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'Password123!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });

    // Pastikan tombol API Key & tab Akun bawah sudah dipindah/dihapus dari Header & mobile bar
    expect(screen.queryByRole('button', { name: /Atur Google Gemini API Key/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Akun$/i })).not.toBeInTheDocument();

    // Klik tombol avatar Profil di Header atas -> menuju halaman Profil & Langganan
    const profileBtn = screen.getByTitle(/Buka profil Giva Asilah/i);
    fireEvent.click(profileBtn);

    expect(screen.queryByRole('heading', { name: /Masuk Akun/i })).not.toBeInTheDocument();
    expect(await screen.findByText(/Paket Langganan BEMAS Pro/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Buka Laporan Kendala/i })).toBeInTheDocument();

    // Klik "Keluar Akun" di halaman Profil untuk logout bersih
    fireEvent.click(screen.getAllByRole('button', { name: /Keluar Akun/i })[0]);
    await waitFor(() => {
      expect(screen.queryByText(/Giva Asilah \(Mahasiswa\)/i)).not.toBeInTheDocument();
    });
  });

  it('Paket 1 UI Regresi: upload nama file WhatsApp memicu pengingat foto generik & toast pakai top-20 tanpa tabrak chatbot', async () => {
    render(<App />);

    // Login dan cek toast posisi top-20 di RecipeSection, MapSection, dan FavoritesPage
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'Password123!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });

    // 1. RecipeSection toast + upload WhatsApp
    fireEvent.click(screen.getAllByRole('button', { name: /Resep AI/i })[0]);
    fireEvent.change(screen.getByLabelText(/Input bahan makanan/i), {
      target: { value: 'Telur Ayam' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));
    const favRecipeBtns = await screen.findAllByTitle(/Simpan Resep Favorit/i);
    fireEvent.click(favRecipeBtns[0]);
    await waitFor(() => {
      const recipeToast = screen.getByRole('status');
      expect(recipeToast).toHaveTextContent(/Resep berhasil disimpan ke favorit!/i);
      expect(recipeToast.className).toContain('top-20');
      expect(recipeToast.className).not.toContain('bottom-6');
    });

    fireEvent.click(screen.getByRole('button', { name: /Hapus Semua/i }));
    const fileInput = screen.getByLabelText(/Unggah foto bahan masakan/i) as HTMLInputElement;
    const waFile = new File(['dummy-wa'], 'IMG-20261120-WA0001.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [waFile] } });

    await waitFor(() => {
      const reminder = screen.getByTestId('photo-guardrail-reminder');
      expect(reminder).toHaveTextContent(/Periksa kembali foto yang diunggah/i);
    });

    // 2. MapSection toast
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner/i })[0]);
    fireEvent.click(screen.getAllByTitle(/Simpan Lokasi Favorit/i)[0]);
    const mapToast = await screen.findByRole('status');
    expect(mapToast.className).toContain('top-20');
    expect(mapToast.className).not.toContain('bottom-6');

    // 3. FavoritesPage toast
    fireEvent.click(screen.getAllByRole('button', { name: /Favorit/i })[0]);
    fireEvent.click((await screen.findAllByTitle(/Hapus dari Favorit/i))[0]);
    const favToast = await screen.findByRole('status');
    expect(favToast.className).toContain('top-20');
    expect(favToast.className).not.toContain('bottom-6');
  });

  it('Paket 2 UX Regresi: klik kartu Resep #2 & Tempat Kuliner di HomePage langsung membuka target spesifik beserta daftar menu Rp', () => {
    render(<App />);

    // 1. Klik kartu Resep #2 di HomePage ("Sup Bening Segar Telur Wortel") -> langsung terbuka di RecipeSection
    fireEvent.click(screen.getByRole('button', { name: /Sup Bening Segar Telur Wortel/i }));
    expect(
      screen.getByRole('heading', { name: /Sup Bening Segar Telur Wortel/i })
    ).toBeInTheDocument();

    // 2. Kembali ke HomePage lalu klik kartu tempat kuliner (Ayam Bakar Salwa) -> langsung buka MapSection + detail + menu Rp
    fireEvent.click(screen.getAllByRole('button', { name: /Beranda/i })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /Ayam Bakar Salwa/i })[0]);

    const detailCard = screen.getByTestId('selected-place-detail');
    expect(detailCard).toHaveTextContent('Ayam Bakar Salwa');
    expect(detailCard).toHaveTextContent(/Rp\s*22\.000/i);
  });

  it('Paket 2 UX Regresi: mengetik bahan lalu langsung klik Racik Resep AI otomatis menambahkan bahan, serta filter harga/sortir Map & Undo Favorit', async () => {
    render(<App />);

    // Login dulu
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'Password123!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });

    // 1. Auto-commit bahan yang baru diketik saat langsung klik Racik Resep AI
    fireEvent.click(screen.getAllByRole('button', { name: /Resep AI/i })[0]);
    const input = screen.getByLabelText(/Input bahan makanan/i);
    fireEvent.change(input, { target: { value: 'Kangkung' } });
    fireEvent.click(screen.getByRole('button', { name: /Racik Resep AI/i }));

    await waitFor(() => {
      expect(screen.getAllByText('Kangkung')[0]).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent(/Rekomendasi resep berhasil disusun/i);
    });

    // Simpan resep ke favorit lalu uji Undo di FavoritesPage
    fireEvent.click(screen.getAllByTitle(/Simpan Resep Favorit/i)[0]);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Resep berhasil disimpan ke favorit!/i);
    });
    fireEvent.click(screen.getAllByRole('button', { name: /Favorit/i })[0]);
    fireEvent.click((await screen.findAllByTitle(/Hapus dari Favorit/i))[0]);
    const undoBtn = await screen.findByRole('button', { name: /Urungkan/i });
    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(screen.getAllByTitle(/Hapus dari Favorit/i).length).toBeGreaterThanOrEqual(1);
    });

    // 2. Filter harga & sortir pada MapSection
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner/i })[0]);
    const sortSelect = screen.getByLabelText(/Urutkan tempat kuliner/i);
    fireEvent.change(sortSelect, { target: { value: 'rating' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mahal' }));
    expect(screen.getByText(/Rumah Makan Torani Balikpapan/i)).toBeInTheDocument();
    expect(screen.getByText('1 Tempat Terpetakan')).toBeInTheDocument();

    // 3. Simulasi Browser Back (popstate / hashchange kembali ke URL tanpa hash) kembali ke HomePage
    window.history.replaceState(null, '', '/');
    fireEvent(window, new PopStateEvent('popstate'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });
  });
});
