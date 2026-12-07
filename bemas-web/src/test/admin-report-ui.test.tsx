import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import { ApiKeyModal } from '../components/ApiKeyModal';
import { RecipeSection } from '../components/RecipeSection';
import {
  isGeminiLocalMode,
  isServerGeminiConfigured,
  setServerGeminiConfigured
} from '../services/aiPreferences';
import { resetGeminiModelCache, normalizePantryIngredientForRecipe } from '../services/gemini';
import { DEFAULT_DEMO_PASSWORD, storage } from '../services/storage';
import { getLastMockResetToken } from './mockApiServer';

describe('FR-07 s.d. FR-10 UI Integration & Regression Tests', () => {
  it('FR-07 (ReportIssuePage): memvalidasi input kosong dan menyimpan laporan dengan status Baru', async () => {
    render(<App />);

    const reportNavBtn = screen.getAllByRole('button', { name: /Lapor Kendala/i })[0];
    fireEvent.click(reportNavBtn);

    expect(
      await screen.findByRole('heading', { name: /Laporkan Kendala Aplikasi/i })
    ).toBeInTheDocument();

    // Submit kosong harus menampilkan alert validasi
    fireEvent.click(screen.getByRole('button', { name: /Kirim Laporan/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    // Isi laporan valid
    fireEvent.change(screen.getByLabelText(/Nama Lengkap/i), {
      target: { value: 'Nadia Mahasiswi' },
    });
    fireEvent.change(screen.getByLabelText(/Alamat Email/i), {
      target: { value: 'nadia@student.itk.ac.id' },
    });
    fireEvent.change(screen.getByLabelText(/Jenis Kendala/i), {
      target: { value: 'Kendala Peta / GPS' },
    });
    fireEvent.change(screen.getByLabelText(/Subjek Kendala/i), {
      target: { value: 'Pin Warung Berubah' },
    });
    fireEvent.change(screen.getByLabelText(/Deskripsi Masalah/i), {
      target: { value: 'Lokasi titik GPS agak geser 50 meter dari jalan utama.' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Kirim Laporan/i }));

    const statusBanner = await screen.findByRole('status');
    expect(statusBanner).toHaveTextContent(/Laporan Anda berhasil dikirim!/i);
    expect(screen.getByRole('heading', { name: /Riwayat Laporan Anda/i })).toBeInTheDocument();
    expect(screen.getByText('Pin Warung Berubah')).toBeInTheDocument();
    expect(screen.getAllByText('Baru').length).toBeGreaterThanOrEqual(2);
  });

  it('FR-08 s.d. FR-10 (AdminDashboardPage + MapSection): membatasi akses non-admin, auto-redirect Admin, CRUD + sinkronisasi Peta + Soft Delete & Restore', async () => {
    // Uji proteksi rute #admin oleh pengguna non-admin
    window.location.hash = '#admin';
    const { unmount } = render(<App />);
    expect(await screen.findByText(/Akses Terbatas Panel Admin/i, {}, { timeout: 4000 })).toBeInTheDocument();
    unmount();

    // Reset hash dan mulai sesi baru untuk login Admin
    window.location.hash = '';
    render(<App />);

    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'admin@bemas.id' },
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: DEFAULT_DEMO_PASSWORD },
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    // Admin login otomatis diarahkan ke Panel Admin
    expect(
      await screen.findByText(/Manajemen Data Kuliner & Pemantauan Sistem/i)
    ).toBeInTheDocument();

    // FR-08: Tambah Tempat Kuliner Baru
    fireEvent.click(screen.getByRole('button', { name: /Tambah Tempat Kuliner/i }));
    fireEvent.change(screen.getByLabelText(/Nama Usaha \/ Tempat/i), {
      target: { value: 'Warung Uji Integrasi ITK' },
    });
    fireEvent.change(screen.getByLabelText(/^Kategori/i), {
      target: { value: 'Warung Makan' },
    });
    fireEvent.change(screen.getByLabelText(/Rentang Harga/i), {
      target: { value: 'Murah' },
    });
    fireEvent.change(screen.getByLabelText(/Alamat Lengkap/i), {
      target: { value: 'Jl. Soekarno Hatta Km 15, Balikpapan' },
    });
    fireEvent.change(screen.getByLabelText(/Jam Operasional/i), {
      target: { value: '08:00 - 22:00 WITA' },
    });
    fireEvent.change(screen.getByLabelText(/Menu Unggulan/i), {
      target: { value: 'Ayam Penyet Sambal Terasi' },
    });
    fireEvent.change(screen.getByLabelText(/Latitude/i), {
      target: { value: '-1.1501' },
    });
    fireEvent.change(screen.getByLabelText(/Longitude/i), {
      target: { value: '116.8615' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Simpan Data/i }));

    expect(await screen.findByText('Warung Uji Integrasi ITK')).toBeInTheDocument();

    // Verifikasi live sync ke tab Peta Kuliner (#kuliner)
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner GIS/i })[0]);
    expect((await screen.findAllByText('Warung Uji Integrasi ITK')).length).toBeGreaterThanOrEqual(1);

    // Kembali ke Panel Admin untuk FR-09 (Edit)
    fireEvent.click(screen.getAllByRole('button', { name: /Panel Admin/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Warung Uji Integrasi ITK' }));
    fireEvent.change(screen.getByLabelText(/Nama Usaha \/ Tempat/i), {
      target: { value: 'Warung Uji Integrasi Updated' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Perbarui/i }));
    expect((await screen.findAllByText('Warung Uji Integrasi Updated')).length).toBeGreaterThanOrEqual(1);

    // FR-10: Konfirmasi Hapus -> Batal mempertahankan data
    fireEvent.click(screen.getByRole('button', { name: 'Hapus Warung Uji Integrasi Updated' }));
    expect(screen.getByText(/Apakah Anda yakin ingin menghapus data ini\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Batal$/i }));
    expect(screen.getAllByText('Warung Uji Integrasi Updated').length).toBeGreaterThanOrEqual(1);

    // FR-10: Konfirmasi Hapus -> Ya, Hapus memindahkan ke arsip & menghapus dari Peta
    fireEvent.click(screen.getByRole('button', { name: 'Hapus Warung Uji Integrasi Updated' }));
    fireEvent.click(screen.getByRole('button', { name: /Ya, Hapus/i }));
    await waitFor(() => {
      expect(screen.queryByText('Warung Uji Integrasi Updated')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner GIS/i })[0]);
    expect(screen.queryByText('Warung Uji Integrasi Updated')).not.toBeInTheDocument();

    // Restore dari arsip terhapus
    fireEvent.click(screen.getAllByRole('button', { name: /Panel Admin/i })[0]);
    const showArchiveCheckbox = await screen.findByLabelText(/Tampilkan Arsip Terhapus/i);
    fireEvent.click(showArchiveCheckbox);
    expect((await screen.findAllByText('Warung Uji Integrasi Updated')).length).toBeGreaterThanOrEqual(1);

    const restoreBtns = screen.getAllByRole('button', { name: /Pulihkan/i });
    fireEvent.click(restoreBtns[0]);
    fireEvent.click(showArchiveCheckbox);
    expect((await screen.findAllByText('Warung Uji Integrasi Updated')).length).toBeGreaterThanOrEqual(1);
  }, 20000);

  it('ApiKeyModal: mendukung Pakai Mode Lokal tanpa membocorkan kunci dan mencegah race condition validasi cepat', async () => {
    let resolveSlowFetch: ((value: Response) => void) | undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveSlowFetch = resolve;
        })
    );

    const onClose = vi.fn();
    render(<ApiKeyModal isOpen={true} onClose={onClose} />);

    const apiInput = screen.getByPlaceholderText(/AIzaSy/i) as HTMLInputElement;
    expect(apiInput.value).toBe('');

    // Picu validasi kunci lama yang lambat, lalu segera ubah input sebelum fetch selesai
    fireEvent.change(apiInput, { target: { value: 'AIzaSyKunciLama123456789' } });
    fireEvent.click(screen.getByRole('button', { name: /Uji Validitas Kunci/i }));

    fireEvent.change(apiInput, { target: { value: 'AIzaSyKunciBaru987654321' } });

    if (resolveSlowFetch) {
      resolveSlowFetch(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'OK' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    }

    // Respons validasi kunci lama yang kedaluwarsa tidak boleh menutup modal atau mengganti state
    await new Promise((r) => setTimeout(r, 30));
    expect(onClose).not.toHaveBeenCalled();

    // Klik Pakai Mode Lokal mengaktifkan mode lokal di storage
    fireEvent.click(screen.getByRole('button', { name: /Pakai Mode Lokal/i }));
    expect(storage.isGeminiLocalMode()).toBe(true);
    expect(storage.getGeminiApiKey()).toBe('');
    fetchSpy.mockRestore();
  });

  it('RecipeSection regresi: penolakan desain_masjid.png tidak menghapus bayam_segar.png & format file tidak valid menampilkan error MIME (bukan guardrail)', async () => {
    const { container } = render(
      <RecipeSection
        currentUser={null}
        onGoToMap={vi.fn()}
        onRequireLogin={vi.fn()}
      />
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const validBayam = new File(['dummy-image'], 'bayam_segar.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [validBayam] } });
    expect(await screen.findByRole('button', { name: 'Pilih foto 1' })).toBeInTheDocument();

    // Unggah foto bukan bahan makanan -> harus muncul pengingat tanpa menghapus foto valid sebelumnya
    const masjidFile = new File(['dummy-image'], 'desain_masjid.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [masjidFile] } });

    const guardrailReminder = await screen.findByTestId('photo-guardrail-reminder');
    expect(guardrailReminder).toHaveTextContent(/Foto bukan bahan masakan/i);
    fireEvent.click(screen.getByRole('button', { name: /^Tutup$/i }));
    expect(screen.getByRole('button', { name: 'Pilih foto 1' })).toBeInTheDocument();

    // Unggah format file tidak valid (text/plain) -> error format file, bukan guardrail
    const invalidTxt = new File(['bukan gambar'], 'catatan.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [invalidTxt] } });

    await waitFor(async () => {
      const mimeReminder = await screen.findByTestId('photo-guardrail-reminder');
      expect(mimeReminder).toHaveTextContent(/Format Foto Tidak Didukung/i);
      expect(mimeReminder).not.toHaveTextContent(/Foto bukan bahan masakan/i);
    });
  });

  it('UC-02 Langkah 2a (LoginPage & ResetPasswordPage): lupa password mengirim instruksi dan reset password memperbarui kredensial login', async () => {
    render(<App />);

    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Lupa kata sandi\?/i }));
    expect(
      screen.getByRole('heading', { name: /Pemulihan Kata Sandi/i })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Email Pemulihan/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Kirim Tautan Reset/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/instruksi pemulihan kata sandi/i);
    const token = getLastMockResetToken();
    expect(token).toBeTruthy();

    window.location.hash = `#reset-password?token=${token}`;
    fireEvent(window, new HashChangeEvent('hashchange'));

    expect(
      await screen.findByRole('heading', { name: /Atur Ulang Kata Sandi/i })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Kata Sandi Baru$/i), {
      target: { value: 'SandiBaru2026!' }
    });
    fireEvent.change(screen.getByLabelText(/Ulangi Kata Sandi Baru/i), {
      target: { value: 'SandiBaru2026!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Simpan Kata Sandi Baru/i }));

    expect(await screen.findByRole('heading', { name: /Masuk Akun/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Kata sandi berhasil diperbarui/i);

    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: 'SandiBaru2026!' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Masak vs Beli/i })).toBeInTheDocument();
    });
  });

  it('FR-11 (AdminDashboardPage): admin membalas laporan kendala dan status berubah menjadi Selesai', async () => {
    render(<App />);

    // 1. Kirim laporan kendala sebagai pengguna umum
    fireEvent.click(screen.getAllByRole('button', { name: /Lapor Kendala/i })[0]);
    fireEvent.change(await screen.findByLabelText(/Nama Lengkap/i), {
      target: { value: 'Rani Uji' }
    });
    fireEvent.change(screen.getByLabelText(/Alamat Email/i), {
      target: { value: 'rani@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/Subjek Kendala/i), {
      target: { value: 'Menu Warung Perlu Update' }
    });
    fireEvent.change(screen.getByLabelText(/Deskripsi Masalah/i), {
      target: { value: 'Daftar harga menu di Warung Salwa berubah.' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Kirim Laporan/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Laporan Anda berhasil dikirim!/i);

    // 2. Login Admin & balas laporan
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'admin@bemas.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: DEFAULT_DEMO_PASSWORD }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));

    expect(
      await screen.findByText(/Manajemen Data Kuliner & Pemantauan Sistem/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Laporan Kendala/i }));
    expect(await screen.findByText('Menu Warung Perlu Update')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Balas Laporan/i }));
    fireEvent.change(screen.getByPlaceholderText(/Tulis tanggapan atau solusi untuk pelapor/i), {
      target: { value: 'Harga menu telah kami perbarui di basis data.' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Kirim Balasan/i }));

    expect(
      await screen.findByText(/Harga menu telah kami perbarui di basis data\./i)
    ).toBeInTheDocument();
    expect(screen.getAllByText('Selesai').length).toBeGreaterThanOrEqual(1);
  });

  it('Bug Hunt Regresi: validasi koordinat kosong di Admin, pembersihan riwayat laporan saat Logout, & preservasi server AI key di ApiKeyModal', async () => {
    setServerGeminiConfigured(true);
    resetGeminiModelCache();
    expect(isServerGeminiConfigured()).toBe(true);

    const onCloseModal = vi.fn();
    const { rerender, unmount: unmountModal } = render(
      <ApiKeyModal isOpen={true} onClose={onCloseModal} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Pakai Mode Lokal/i }));
    expect(isGeminiLocalMode()).toBe(true);
    expect(isServerGeminiConfigured()).toBe(true);

    rerender(<ApiKeyModal isOpen={true} onClose={onCloseModal} />);
    fireEvent.click(screen.getByRole('button', { name: /Aktifkan Kembali Live Gemini AI/i }));
    expect(isGeminiLocalMode()).toBe(false);
    unmountModal();

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: DEFAULT_DEMO_PASSWORD }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));
    await screen.findByRole('heading', { name: /Masak vs Beli/i });

    fireEvent.click(screen.getAllByRole('button', { name: /Lapor Kendala/i })[0]);
    const nameInput = (await screen.findByLabelText(/Nama Lengkap/i)) as HTMLInputElement;
    expect(nameInput.value).toContain('Giva');

    fireEvent.change(screen.getByLabelText(/Subjek Kendala/i), {
      target: { value: 'Tiket Pribadi Giva' }
    });
    fireEvent.change(screen.getByLabelText(/Deskripsi Masalah/i), {
      target: { value: 'Detail laporan pribadi yang tidak boleh bocor saat logout.' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Kirim Laporan/i }));
    expect(await screen.findByText('Tiket Pribadi Giva')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Keluar$/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /Lapor Kendala/i })[0]);
    expect(await screen.findByText(/Belum ada laporan dikirim/i)).toBeInTheDocument();
    expect(screen.queryByText('Tiket Pribadi Giva')).not.toBeInTheDocument();
    expect((screen.getByLabelText(/Nama Lengkap/i) as HTMLInputElement).value).toBe('');

    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'admin@bemas.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: DEFAULT_DEMO_PASSWORD }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));
    await screen.findByText(/Manajemen Data Kuliner & Pemantauan Sistem/i);

    fireEvent.click(screen.getByRole('button', { name: /Tambah Tempat Kuliner/i }));
    fireEvent.change(screen.getByLabelText(/Nama Usaha \/ Tempat/i), {
      target: { value: 'Warung Tanpa Koordinat' }
    });
    fireEvent.change(screen.getByLabelText(/Alamat Lengkap/i), {
      target: { value: 'Jl. Karang Joang Km 15' }
    });
    fireEvent.change(screen.getByLabelText(/Menu Unggulan/i), {
      target: { value: 'Nasi Kuning' }
    });
    fireEvent.change(screen.getByLabelText(/Latitude/i), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText(/Longitude/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Simpan Data/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Format koordinat latitude\/longitude tidak valid/i
    );
  }, 20000);

  it('BEMAS Pro UI (F1-F14): Trial 7 hari, Onboarding F1, Mode Hari Capek, Foto Struk + Konfirmasi Wajib, QRIS Sandbox, F12 Peta & F14 Admin Pro', async () => {
    render(<App />);

    // 1. Login sebagai user reguler
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'giva@student.itk.ac.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: DEFAULT_DEMO_PASSWORD }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));
    await screen.findByRole('heading', { name: /Masak vs Beli/i });

    // 2. Navigasi ke Rencana -> diarahkan ke Langganan di Profil
    fireEvent.click(screen.getAllByRole('button', { name: /^Rencana$/i })[0]);
    expect(await screen.findByText(/Dapur Hemat & Rencana Makan/i)).toBeInTheDocument();
    const toProfileSubBtn = await screen.findByRole('button', {
      name: /Lihat Paket & Trial 7 Hari di Profil/i
    });
    fireEvent.click(toProfileSubBtn);

    // 3. Aktifkan Trial 7 Hari Gratis di halaman Profil -> lalu buka Rencana Makan
    const trialBtn = await screen.findByRole('button', { name: /Coba Gratis 7 Hari/i });
    fireEvent.click(trialBtn);
    expect(await screen.findByText(/Trial Pro \(7 hari tersisa\)/i)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Mulai Gunakan Fitur Pro/i }));

    // 4. Validasi Budget yang terlalu kecil ditolak jelas, lalu Simpan Onboarding valid
    const weeklyInput = await screen.findByLabelText(/Budget Makan \/ Minggu/i);
    const dineOutInput = screen.getByLabelText(/Jatah Makan di Luar/i);
    fireEvent.change(weeklyInput, { target: { value: '50000' } });
    fireEvent.change(dineOutInput, { target: { value: '60000' } });
    const saveOnboardBtn = await screen.findByRole('button', { name: /Simpan & Susun Rencana 7 Hari/i });
    fireEvent.submit(saveOnboardBtn.closest('form')!);
    expect((await screen.findAllByText(/lebih kecil dari total budget mingguan/i)).length).toBeGreaterThanOrEqual(1);

    fireEvent.change(weeklyInput, { target: { value: '150000' } });
    fireEvent.change(dineOutInput, { target: { value: '50000' } });
    fireEvent.submit(saveOnboardBtn.closest('form')!);
    expect(await screen.findByText(/Ubah Budget & Preferensi/i)).toBeInTheDocument();

    // 5. Mode Hari Capek + Ganti Menu + Masak -> diarahkan ke Resep AI
    const swapBtns = await screen.findAllByRole('button', { name: /Ganti Menu/i });
    expect(swapBtns.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(swapBtns[0]);
    expect(await screen.findByText(/Menu berhasil diganti ke/i)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: /Lagi Capek\? Klik Sini/i }));
    expect(await screen.findByText(/Nasi Telur Dadar Kecap 7 Menit/i)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /^Masak$/i })[0]);
    expect(await screen.findByRole('heading', { name: /Langkah Memasak/i })).toBeInTheDocument();

    // Kembali ke Rencana -> pastikan stok awal kosong lalu uji Foto Struk + Konfirmasi Wajib
    fireEvent.click(screen.getAllByRole('button', { name: /^Rencana$/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: /Belanja, Stok & Foto Struk/i }));
    expect(await screen.findByText(/Stok kulkas masih kosong/i)).toBeInTheDocument();
    const receiptTextarea = await screen.findByLabelText(/Ketik Daftar Item & Harga Manual/i);
    fireEvent.change(receiptTextarea, { target: { value: 'Telur Ayam 1kg Rp 28.000' } });
    const parseReceiptBtn = await screen.findByRole('button', { name: /Analisis ke Draft Konfirmasi/i });
    fireEvent.submit(parseReceiptBtn.closest('form')!);
    expect(await screen.findByText(/Layar Konfirmasi Wajib/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Konfirmasi & Simpan ke Stok Kulkas/i }));
    expect(await screen.findByText(/Bahan terkonfirmasi masuk ke stok kulkas/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Dipakai di:|Belum terjadwal/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /Racik Semua ke Resep AI/i })).toBeInTheDocument();
    expect(normalizePantryIngredientForRecipe('R.BREAD TW.KPS PAND')).toBe('Roti Tawar Pandan');
    expect(normalizePantryIngredientForRecipe('ROMA BISC.KELAPA 300')).toBe('Biskuit Kelapa');

    // 7. Tab Laporan Penghematan (kotak Pengingat Dapur Harian sudah dihapus) + rincian hemat, lalu QRIS di Profil & notifikasi Pro di Lonceng
    fireEvent.click(screen.getByRole('button', { name: /Laporan Penghematan/i }));
    expect(await screen.findByText(/Rincian Perhitungan Hemat/i)).toBeInTheDocument();
    expect(screen.queryByText(/Pengingat Dapur Harian/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /Kelola Langganan di Profil/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: /Langganan via QRIS · Rp 15\.000/i }));
    expect(await screen.findByText(/Tagihan Pembayaran QRIS/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Kode QR Pembayaran QRIS/i })).toBeInTheDocument();
    expect(screen.getByText(/Menunggu Pembayaran/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Konfirmasi Pembayaran/i })).not.toBeInTheDocument();

    // Payment gateway webhook menandai tagihan lunas -> UI merespon otomatis tanpa tombol konfirmasi user
    const txIdEl = screen.getByText(/^tx-qris-/i);
    const txId = txIdEl.textContent?.trim() || '';
    expect(txId).toMatch(/^tx-qris-/);
    await fetch('/api/v1/pro/subscriptions/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-secret': 'bemas-dev-webhook-secret'
      },
      body: JSON.stringify({ transactionId: txId, status: 'paid', amountIdr: 15000 })
    });

    expect((await screen.findAllByText(/BEMAS Pro Aktif/i, {}, { timeout: 6000 })).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Selamat! Akun BEMAS Pro Anda Sudah Aktif/i)).toBeInTheDocument();

    // Cek notifikasi aktivasi Pro di Lonceng Header
    const bellBtn = screen.getByRole('button', { name: /^Notifikasi/i });
    fireEvent.click(bellBtn);
    expect(await screen.findByRole('dialog', { name: /Daftar Notifikasi/i })).toBeInTheDocument();
    expect(screen.getAllByText(/BEMAS Pro Resmi Aktif!/i).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(bellBtn);

    // 8. Peta Kuliner: F12 "Harga berbeda?" 1-klik
    fireEvent.click(screen.getAllByRole('button', { name: /Kuliner GIS/i })[0]);
    const placeImgs = await screen.findAllByRole('img');
    const firstPlaceCard = placeImgs.find(img => img.closest('[role="button"]'))?.closest('[role="button"]');
    expect(firstPlaceCard).toBeTruthy();
    fireEvent.click(firstPlaceCard!);
    const flagBtn = await screen.findByRole('button', { name: /Harga berbeda\?/i });
    fireEvent.click(flagBtn);
    expect(await screen.findByText(/Laporan "Harga berbeda\?"/i)).toBeInTheDocument();

    // 9. Logout -> Login Admin -> cek tombol API Key Gemini di Admin & Tab Pelanggan & Transaksi Pro
    fireEvent.click(screen.getByRole('button', { name: /^Keluar$/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /^Masuk$/i })[0]);
    fireEvent.change(screen.getByLabelText(/^Email$/i), {
      target: { value: 'admin@bemas.id' }
    });
    fireEvent.change(screen.getByLabelText(/^Kata Sandi$/i), {
      target: { value: DEFAULT_DEMO_PASSWORD }
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke Dapur BEMAS/i }));
    await screen.findByText(/Manajemen Data Kuliner & Pemantauan Sistem/i);
    expect(screen.getByRole('button', { name: /Atur API Key Gemini/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Pelanggan & Transaksi Pro/i }));
    expect(await screen.findByText(/Manajemen Pelanggan & Transaksi Pro/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Rp 15\.000/).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getAllByRole('button', { name: /Aktifkan 59rb/i })[0]);
    expect(await screen.findByText(/Paket BEMAS Pro pengguna berhasil diaktifkan/i)).toBeInTheDocument();
  }, 30000);
});
