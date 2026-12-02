import React, { useEffect, useState } from 'react';
import { Camera, MapPin, Scale, CheckCircle2, Flame, Store } from 'lucide-react';

interface SlideItem {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  duelMode?: boolean;
  rows: Array<{ label: string; tag: string; tone: 'emerald' | 'orange' | 'amber' }>;
}

const SHOWCASE_SLIDES: SlideItem[] = [
  {
    id: 'compare',
    title: 'Masak Sendiri atau Beli di Luar?',
    subtitle:
      'Bandingkan langsung estimasi biaya bahan dapur dengan harga menu kuliner terdekat dari lokasi Anda.',
    badge: 'Duel Masak vs Beli',
    duelMode: true,
    rows: [
      { label: 'Masak Sendiri • Tumis Tahu Telur (2 Porsi)', tag: 'Est. Rp 8.000', tone: 'emerald' },
      { label: 'Beli di Luar • Warung Terdekat (0.6 km)', tag: 'Mulai Rp 18.000', tone: 'orange' },
      { label: 'Kesimpulan BEMAS: Lebih Hemat Masak', tag: 'Hemat Rp 10rb', tone: 'emerald' }
    ]
  },
  {
    id: 'scan',
    title: 'Scan Foto Bahan Dapur',
    subtitle:
      'Deteksi bahan makanan dari foto kulkas, estimasi daya tahan, dan dapatkan ide resep siap masak.',
    badge: 'AI Vision Dapur',
    rows: [
      { label: 'Bayam Segar • Bertahan 2-3 hari', tag: 'Segar', tone: 'emerald' },
      { label: 'Telur Ayam • Bertahan 14-21 hari', tag: 'Baik', tone: 'emerald' },
      { label: 'Tahu Putih • Prioritas olah hari ini', tag: 'Prioritas', tone: 'amber' }
    ]
  },
  {
    id: 'gis',
    title: 'Jelajah Kuliner Balikpapan',
    subtitle:
      'Temukan warung makan, kafe, dan restoran terdekat lengkap dengan daftar menu, jam buka, dan rute peta.',
    badge: 'Peta GIS Lokal',
    rows: [
      { label: 'Waroeng Rahmad • Balikpapan Utara', tag: 'Mulai Rp 15rb', tone: 'orange' },
      { label: 'Pawon Bu Fatim • Kuliner Rumahan', tag: 'Mulai Rp 18rb', tone: 'orange' },
      { label: 'Rumah Makan Torani • Balikpapan', tag: 'Terverifikasi', tone: 'emerald' }
    ]
  }
];

export const AuthShowcasePanel: React.FC = () => {
  const [activeSlide, setActiveSlide] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveSlide(prev => (prev + 1) % SHOWCASE_SLIDES.length);
    }, 4500);
    return () => clearInterval(timer);
  }, []);

  const current = SHOWCASE_SLIDES[activeSlide];

  return (
    <div className="hidden lg:flex relative overflow-hidden bg-[#1B1411] text-[#FAF6F0] p-10 flex-col justify-between min-h-[560px]">
      {/* Subtle radial glow & editorial grid */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none opacity-40"
        style={{
          backgroundImage:
            'radial-gradient(circle at 85% 15%, rgba(214,64,24,0.35), transparent 45%), radial-gradient(circle at 15% 85%, rgba(27,94,67,0.35), transparent 45%)'
        }}
      />

      {/* Top Tag */}
      <div className="relative z-10 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#E8DDD2]/70">
          Asisten Keputusan Makan
        </span>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold tracking-wide text-[#FAF6F0]">
          {activeSlide === 0 && <Scale className="w-3.5 h-3.5 text-[#FDBA74]" />}
          {activeSlide === 1 && <Camera className="w-3.5 h-3.5 text-[#6EE7B7]" />}
          {activeSlide === 2 && <MapPin className="w-3.5 h-3.5 text-[#FDBA74]" />}
          <span>{current.badge}</span>
        </span>
      </div>

      {/* Center Editorial Duel / Feature Card */}
      <div className="relative z-10 my-auto py-8">
        <div className="bg-[#FAF6F0] text-[#1B1411] rounded-3xl p-5 shadow-2xl border border-[#E8DDD2] space-y-3">
          {current.duelMode ? (
            <div className="grid grid-cols-2 gap-2 pb-2 border-b border-[#E8DDD2]">
              <div className="rounded-xl bg-[#EAF4EE] border border-[#CFE3D6] px-3 py-2 flex items-center gap-2">
                <Flame className="w-4 h-4 text-[#1B5E43] shrink-0" />
                <div>
                  <p className="text-[10px] font-bold uppercase text-[#1B5E43]">Masak</p>
                  <p className="text-xs font-extrabold text-[#1B1411]">Rp 8.000</p>
                </div>
              </div>
              <div className="rounded-xl bg-[#FDF0EB] border border-[#F5D3C8] px-3 py-2 flex items-center gap-2">
                <Store className="w-4 h-4 text-[#D64018] shrink-0" />
                <div>
                  <p className="text-[10px] font-bold uppercase text-[#D64018]">Beli</p>
                  <p className="text-xs font-extrabold text-[#1B1411]">Rp 18.000</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between pb-2.5 border-b border-[#E8DDD2]">
              <span className="text-[11px] font-extrabold text-[#1B1411] tracking-wide uppercase">
                BEMAS Smart Insight
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#1B5E43]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Real-time</span>
              </span>
            </div>
          )}

          <div className="space-y-2">
            {current.rows.map(row => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2.5 border border-[#E8DDD2]"
              >
                <span className="text-xs font-semibold text-[#1B1411] truncate">{row.label}</span>
                <span
                  className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                    row.tone === 'emerald'
                      ? 'bg-[#EAF4EE] text-[#1B5E43]'
                      : row.tone === 'amber'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-[#FDF0EB] text-[#D64018]'
                  }`}
                >
                  {row.tag}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Copy & Slide Dots */}
      <div className="relative z-10 space-y-4">
        <div className="space-y-2">
          <h2 className="font-display text-2xl font-bold tracking-tight text-white leading-snug">
            {current.title}
          </h2>
          <p className="text-xs text-[#E8DDD2]/80 leading-relaxed max-w-sm">
            {current.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 pt-1">
          {SHOWCASE_SLIDES.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              onClick={() => setActiveSlide(idx)}
              aria-label={`Lihat slide ${slide.title}`}
              className={`h-1.5 rounded-full transition-all cursor-pointer ${
                idx === activeSlide ? 'w-8 bg-[#D64018]' : 'w-2 bg-white/30 hover:bg-white/60'
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
