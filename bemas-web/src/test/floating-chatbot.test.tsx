import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FloatingChatbot } from '../components/FloatingChatbot';
import { getLocalAgentResponse, sendAgentMessage } from '../services/agentChat';
import { storage } from '../services/storage';

describe('Floating Action Button (FAB) & Dedicated Chat Window Tests', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe('1. Floating Action Button (FAB) Rendering & Toggle', () => {
    it('merender tombol FAB obrolan tetap (fixed) di layar dengan ikon obrolan', () => {
      render(<FloatingChatbot />);

      const fabBtn = screen.getByRole('button', { name: /Buka Chat Asisten BEMAS/i });
      expect(fabBtn).toBeInTheDocument();

      // Memastikan jendela chat overlay belum terbuka saat awal
      expect(
        screen.queryByRole('region', { name: /Jendela Chat Asisten AI BEMAS/i })
      ).not.toBeInTheDocument();
    });

    it('membuka panel overlay jendela chat saat FAB diklik', () => {
      render(<FloatingChatbot />);

      const fabBtn = screen.getByRole('button', { name: /Buka Chat Asisten BEMAS/i });
      fireEvent.click(fabBtn);

      // Jendela chat overlay muncul
      const chatWindow = screen.getByRole('region', { name: /Jendela Chat Asisten AI BEMAS/i });
      expect(chatWindow).toBeInTheDocument();

      // Memastikan properti overlay fixed dan z-index tinggi
      expect(chatWindow.className).toContain('fixed');
      expect(chatWindow.className).toContain('z-50');
    });
  });

  describe('2. Header Jendela Chat & Tombol Tutup', () => {
    it('menampilkan identitas agen Chef AI BEMAS dan tombol Tutup (X)', () => {
      render(<FloatingChatbot defaultOpen={true} />);

      // Identitas agen
      expect(screen.getByRole('heading', { name: /Chef AI BEMAS/i })).toBeInTheDocument();
      expect(screen.getByText(/Asisten Kuliner Pribadi • Siap Membantu/i)).toBeInTheDocument();

      // Tombol Tutup
      const closeBtn = screen.getByRole('button', { name: /Tutup Chat/i });
      expect(closeBtn).toBeInTheDocument();

      // Klik tombol tutup
      fireEvent.click(closeBtn);

      // Jendela chat tertutup
      expect(
        screen.queryByRole('region', { name: /Jendela Chat Asisten AI BEMAS/i })
      ).not.toBeInTheDocument();
    });
  });

  describe('3. Area Percakapan & Gelembung Pesan (Chat Bubbles)', () => {
    it('menampilkan riwayat pesan sambutan dan saran pertanyaan cepat', () => {
      render(
        <FloatingChatbot
          defaultOpen={true}
          currentUser={{
            id: 'u-1',
            name: 'Giva Asilah',
            email: 'giva@bemas.com',
            role: 'user',
            createdAt: '2026-10-31'
          }}
        />
      );

      // Pesan sambutan menyebut nama pengguna
      expect(screen.getByText(/Halo Giva Asilah!/i)).toBeInTheDocument();
      expect(screen.getByText(/asisten kuliner pribadi Anda/i)).toBeInTheDocument();

      // Tombol saran pertanyaan cepat
      expect(
        screen.getByRole('button', { name: /Ide resep dari bahan telur & tahu/i })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Lebih hemat beli atau masak\?/i })
      ).toBeInTheDocument();
    });

    it('dapat mengirim pesan lewat klik saran pertanyaan dan menampilkan balasan koki', async () => {
      render(<FloatingChatbot defaultOpen={true} />);

      const suggestionBtn = screen.getByRole('button', {
        name: /Ide resep dari bahan telur & tahu/i
      });
      fireEvent.click(suggestionBtn);

      // Pesan user muncul di bubble obrolan (tombol saran + bubble user = >= 2)
      await waitFor(() => {
        expect(
          screen.getAllByText(/Ide resep dari bahan telur & tahu/i).length
        ).toBeGreaterThanOrEqual(2);
      });

      // Balasan dari agen muncul
      await waitFor(() => {
        expect(
          screen.getByText(/Rekomendasi Resep Spesial/i)
        ).toBeInTheDocument();
      });
    });
  });

  describe('4. Area Input & Tombol Kirim', () => {
    it('terletak di bagian paling bawah dengan input teks dan tombol kirim', async () => {
      render(<FloatingChatbot defaultOpen={true} />);

      const input = screen.getByPlaceholderText(/Tanyakan resep, bahan, gizi, atau tips koki/i);
      const sendBtn = screen.getByRole('button', { name: /Kirim Pesan/i });

      expect(input).toBeInTheDocument();
      expect(sendBtn).toBeInTheDocument();
      // Tombol kirim non-aktif jika input kosong
      expect(sendBtn).toBeDisabled();

      // Ketik pesan
      fireEvent.change(input, {
        target: { value: 'Bagaimana tips menyimpan tahu agar tidak cepat asam?' }
      });
      expect(sendBtn).not.toBeDisabled();

      // Klik tombol Kirim
      fireEvent.click(sendBtn);

      // Input kembali bersih
      expect(input).toHaveValue('');

      // Pesan pertanyaan tampil dalam bubble
      expect(
        screen.getByText('Bagaimana tips menyimpan tahu agar tidak cepat asam?')
      ).toBeInTheDocument();

      // Jawaban agen muncul
      await waitFor(() => {
        expect(
          screen.getByText(/Tips Dapur Praktis dari Chef AI/i)
        ).toBeInTheDocument();
      });
    });

    it('mendukung pengiriman pesan dengan menekan tombol Enter pada keyboard', async () => {
      render(<FloatingChatbot defaultOpen={true} />);

      const input = screen.getByPlaceholderText(/Tanyakan resep, bahan, gizi, atau tips koki/i);

      fireEvent.change(input, {
        target: { value: 'beli atau masak' }
      });

      fireEvent.submit(input.closest('form')!);

      await waitFor(() => {
        expect(screen.getByText('beli atau masak')).toBeInTheDocument();
        expect(screen.getByText(/Analisis Dilema BEMAS/i)).toBeInTheDocument();
      });
    });
  });

  describe('5. Tombol Reset Percakapan', () => {
    it('mengembalikan riwayat percakapan ke kondisi awal saat tombol reset diklik', async () => {
      render(<FloatingChatbot defaultOpen={true} />);

      const input = screen.getByPlaceholderText(/Tanyakan resep, bahan, gizi, atau tips koki/i);
      fireEvent.change(input, { target: { value: 'Halo koki' } });
      fireEvent.submit(input.closest('form')!);

      await waitFor(() => {
        expect(screen.getByText('Halo koki')).toBeInTheDocument();
      });

      // Klik tombol reset obrolan
      const resetBtn = screen.getByRole('button', { name: /Mulai Ulang Obrolan/i });
      fireEvent.click(resetBtn);

      // Pesan user terhapus, hanya menyisakan pesan sambutan awal
      expect(screen.queryByText('Halo koki')).not.toBeInTheDocument();
      expect(screen.getByText(/asisten kuliner pribadi Anda/i)).toBeInTheDocument();
    });
  });

  describe('6. Layanan Agent Chat Unit Testing', () => {
    it('mengembalikan panduan kalori saat ditanya tentang kalori nasi goreng', () => {
      const response = getLocalAgentResponse('berapa kalori nasi goreng?');
      expect(response).toContain('Estimasi Nilai Gizi');
      expect(response).toContain('Nasi Goreng');
      expect(response).toContain('kkal');
    });

    it('mengembalikan pesan penolakan yang sopan jika prompt kosong', async () => {
      const response = await sendAgentMessage('   ');
      expect(response).toContain('Silakan ketik pertanyaan');
    });

    it('menolak benda non-pangan secara sopan pada mode lokal (Culinary Guardrail)', () => {
      const response = getLocalAgentResponse('resep mio karbu goreng');
      expect(response).toContain('bukan merupakan bahan makanan');

      const response2 = getLocalAgentResponse('cara masak gerinda');
      expect(response2).toContain('bukan merupakan bahan makanan');

      const response3 = getLocalAgentResponse('Bagaimana cara memasak motor?');
      expect(response3).toContain('bukan merupakan bahan makanan');

      const response4 = getLocalAgentResponse('cara masak kulkas goreng');
      expect(response4).toContain('bukan merupakan bahan makanan');

      const response5 = getLocalAgentResponse('resep goreng plastik');
      expect(response5).toContain('bukan merupakan bahan makanan');
    });

    it('mengizinkan pertanyaan kuliner sah yang menyebut konteks kulkas, rumah, zat besi, kertas tisu, atau wadah plastik', () => {
      const kulkasResp = getLocalAgentResponse('Resep dari bahan di kulkas saya');
      expect(kulkasResp).not.toContain('bukan merupakan bahan makanan');

      const rumahResp = getLocalAgentResponse('Lebih hemat masak di rumah atau beli?');
      expect(rumahResp).not.toContain('bukan merupakan bahan makanan');
      expect(rumahResp).toContain('Analisis Dilema BEMAS');

      const simpanResp = getLocalAgentResponse('Cara simpan sayur pakai kertas tisu dan wadah plastik');
      expect(simpanResp).not.toContain('bukan merupakan bahan makanan');
      expect(simpanResp).toContain('Tips Dapur Praktis');

      const besiResp = getLocalAgentResponse('Makanan tinggi zat besi');
      expect(besiResp).not.toContain('bukan merupakan bahan makanan');
    });

    it('Paket 2 Regresi: saran 15 menit menghasilkan resep cepat nyata & sapaan tidak membajak pertanyaan resep makan malam', () => {
      const fastResp = getLocalAgentResponse('⏱️ Resep praktis bawah 15 menit');
      expect(fastResp).toContain('Rekomendasi Resep Praktis');
      expect(fastResp).toContain('Tumis Tahu Telur Gurih Manis');
      expect(fastResp).toContain('15 Menit');

      const dinnerResp = getLocalAgentResponse('Resep makan malam telur tahu');
      expect(dinnerResp).toContain('Tumis Tahu Telur');
      expect(dinnerResp).not.toContain('Apa yang ingin Anda masak atau ketahui hari ini?');
    });

    it('Paket 2 Regresi: mengirim riwayat percakapan saat mode online & mereset chat saat user logout', async () => {
      storage.setGeminiApiKey('AIzaSyDummyChatKey');
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: 'Tentu, ini variasi lanjutannya dengan kecap manis!' }]
              }
            }
          ]
        })
      } as Response);

      const reply = await sendAgentMessage('Tambahkan kecap ya', [
        { id: 'msg-welcome-0', sender: 'agent', text: 'Halo', timestamp: '10:00' },
        { id: 'u-1', sender: 'user', text: 'Resep telur dadar', timestamp: '10:01' },
        { id: 'a-1', sender: 'agent', text: 'Kocok 2 butir telur.', timestamp: '10:01' }
      ]);

      expect(reply).toContain('kecap manis');
      const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
      expect(body.contents).toHaveLength(3);
      expect(body.contents[0].parts[0].text).toBe('Resep telur dadar');
      expect(body.contents[1].role).toBe('model');
      expect(body.contents[2].parts[0].text).toBe('Tambahkan kecap ya');

      // Uji reset pesan saat user berubah (logout)
      localStorage.removeItem('bemas_gemini_api_key');
      const { rerender } = render(
        <FloatingChatbot
          defaultOpen={true}
          currentUser={{
            id: 'u-1',
            name: 'Giva Asilah',
            email: 'giva@bemas.com',
            role: 'user',
            createdAt: '2026-10-31'
          }}
        />
      );
      expect(screen.getByText(/Halo Giva Asilah!/i)).toBeInTheDocument();

      const input = screen.getByPlaceholderText(/Tanyakan resep, bahan, gizi, atau tips koki/i);
      fireEvent.change(input, { target: { value: 'beli atau masak' } });
      fireEvent.submit(input.closest('form')!);
      await waitFor(() => {
        expect(screen.getByText('beli atau masak')).toBeInTheDocument();
      });

      // Logout -> currentUser menjadi null -> riwayat lama dan nama user hilang
      rerender(<FloatingChatbot defaultOpen={true} currentUser={null} />);
      expect(screen.queryByText('beli atau masak')).not.toBeInTheDocument();
      expect(screen.queryByText(/Halo Giva Asilah!/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Halo Sobat Dapur!/i)).toBeInTheDocument();
    });
  });
});
