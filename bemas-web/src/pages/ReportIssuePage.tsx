import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileWarning,
  LifeBuoy,
  Send
} from 'lucide-react';
import { IssueReport, IssueReportCategory, User } from '../types';
import { apiRequest } from '../services/apiClient';

interface ReportIssuePageProps {
  currentUser: User | null;
  onGoHome: () => void;
}

const REPORT_CATEGORIES: IssueReportCategory[] = [
  'Bug / Error Aplikasi',
  'Data Kuliner Tidak Akurat',
  'Kendala Resep AI',
  'Kendala Peta / GPS',
  'Saran & Lainnya'
];

function formatReportDate(isoString: string): string {
  try {
    return new Date(isoString).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoString;
  }
}

export const ReportIssuePage: React.FC<ReportIssuePageProps> = ({ currentUser, onGoHome }) => {
  const [name, setName] = useState(currentUser?.name || '');
  const [email, setEmail] = useState(currentUser?.email || '');
  const [category, setCategory] = useState<IssueReportCategory>('Bug / Error Aplikasi');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<IssueReport | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [myReports, setMyReports] = useState<IssueReport[]>([]);
  const prevUserIdRef = useRef<string | null>(currentUser?.id ?? null);

  useEffect(() => {
    const nextUserId = currentUser?.id ?? null;
    if (prevUserIdRef.current !== nextUserId) {
      prevUserIdRef.current = nextUserId;
      setName(currentUser?.name || '');
      setEmail(currentUser?.email || '');
      setSuccessNotice(null);
      setErrorMessage(null);
    }

    if (!currentUser) {
      setMyReports([]);
      return;
    }

    let cancelled = false;
    apiRequest<{ success: boolean; reports?: IssueReport[] }>('/api/v1/reports/my').then(res => {
      if (!cancelled && res.ok && Array.isArray(res.data?.reports)) {
        setMyReports(res.data.reports);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessNotice(null);
    setIsSubmitting(true);

    try {
      const res = await apiRequest<{ success: boolean; report?: IssueReport }>('/api/v1/reports', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          category,
          subject,
          description
        })
      });

      if (!res.ok || !res.data?.report) {
        setErrorMessage(res.error || 'Gagal mengirim laporan kendala');
        return;
      }

      const createdReport = res.data.report;
      setSuccessNotice(createdReport);
      setSubject('');
      setDescription('');
      setMyReports(prev => [createdReport, ...prev.filter(r => r.id !== createdReport.id)]);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-16 max-w-5xl mx-auto animate-bemas-up">
      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 px-6 sm:px-9 text-xs text-[#63564F] font-medium">
        <button
          type="button"
          onClick={onGoHome}
          className="hover:text-[#D64018] transition-colors cursor-pointer font-medium"
        >
          Beranda
        </button>
        <ChevronRight className="w-3.5 h-3.5 text-[#63564F]/70" />
        <span className="text-[#D64018] font-semibold">Bantuan &amp; Laporan Kendala</span>
      </nav>

      {/* Header Banner */}
      <div className="bemas-card bemas-editorial-grid rounded-[2rem] p-6 sm:p-9 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] text-xs font-bold w-fit">
            <LifeBuoy className="w-3.5 h-3.5" />
            <span>Pusat Bantuan BEMAS</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#1B1411] tracking-tight">
            Laporkan Kendala Aplikasi
          </h1>
          <p className="text-xs sm:text-sm text-[#63564F] max-w-2xl leading-relaxed">
            Menemukan data tempat kuliner kurang tepat, kendala peta GIS, atau bug saat meracik resep? Kirim laporan Anda langsung ke tim Admin BEMAS.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Laporan Kendala */}
        <div className="lg:col-span-7 bemas-card rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="pb-3 border-b border-[#E8DDD2]">
            <h2 className="font-display text-xl font-bold text-[#1B1411] tracking-tight">
              Formulir Laporan Kendala
            </h2>
            <p className="text-xs text-[#63564F] mt-1">
              Seluruh input disanitasi otomatis dan tersimpan dengan status awal &quot;Baru&quot;.
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#B91C1C] text-xs font-semibold flex items-center gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-[#B91C1C]" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successNotice && (
            <div
              role="status"
              className="p-4 rounded-2xl bg-[#EAF4EE] border border-[#CFE3D6] text-[#1B1411] text-xs space-y-1"
            >
              <div className="flex items-center gap-2 font-bold text-[#1B5E43]">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1B5E43]" />
                <span>Laporan Anda berhasil dikirim!</span>
              </div>
              <p className="pl-6 text-[11px] text-[#1B5E43]">
                Tiket <span className="font-mono font-bold text-[#1B1411]">{successNotice.id}</span> berstatus{' '}
                <span className="font-bold uppercase">{successNotice.status}</span> telah masuk ke kotak pesan Admin.
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="report-name" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                  Nama Lengkap <span className="text-[#D64018]">*</span>
                </label>
                <input
                  id="report-name"
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Contoh: Giva Asilah"
                  className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] placeholder-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                />
              </div>

              <div>
                <label htmlFor="report-email" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                  Alamat Email <span className="text-[#D64018]">*</span>
                </label>
                <input
                  id="report-email"
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] placeholder-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="report-category" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                  Jenis Kendala <span className="text-[#D64018]">*</span>
                </label>
                <select
                  id="report-category"
                  value={category}
                  onChange={e => setCategory(e.target.value as IssueReportCategory)}
                  className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] focus:outline-hidden focus:border-[#D64018] focus:bg-white font-semibold transition-colors"
                >
                  {REPORT_CATEGORIES.map(cat => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="report-subject" className="block text-xs font-bold text-[#1B1411] mb-1.5">
                  Subjek Kendala <span className="text-[#D64018]">*</span>
                </label>
                <input
                  id="report-subject"
                  type="text"
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  placeholder="Ringkasan singkat masalah..."
                  className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-2.5 text-xs text-[#1B1411] placeholder-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium transition-colors"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="report-description" className="text-xs font-bold text-[#1B1411]">
                  Deskripsi Masalah <span className="text-[#D64018]">*</span>
                </label>
                <span className="text-[11px] text-[#63564F] font-medium">
                  {description.length}/2000
                </span>
              </div>
              <textarea
                id="report-description"
                rows={5}
                maxLength={2000}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Ceritakan kronologi kendala, halaman yang dibuka, atau koreksi data kuliner..."
                className="w-full bg-[#FAF6F0] border border-[#E8DDD2] rounded-2xl px-4 py-3 text-xs text-[#1B1411] placeholder-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:bg-white font-medium resize-y transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full sm:w-auto px-6 py-3 bg-[#D64018] hover:bg-[#B83210] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-full text-xs sm:text-sm font-bold shadow-sm transition-all active:scale-95 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{isSubmitting ? 'Mengirim...' : 'Kirim Laporan'}</span>
            </button>
          </form>
        </div>

        {/* Riwayat Laporan Terkirim */}
        <div className="lg:col-span-5 bemas-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-[#E8DDD2]">
            <div>
              <h2 className="font-display text-lg font-bold text-[#1B1411] tracking-tight">
                Riwayat Laporan Anda
              </h2>
              <p className="text-xs text-[#63564F] mt-0.5">
                Pantau tiket kendala yang telah Anda kirimkan
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-xs font-bold text-[#1B1411]">
              {myReports.length}
            </span>
          </div>

          {myReports.length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-[#FDF0EB] border border-[#F2D2C7] text-[#D64018] flex items-center justify-center mx-auto">
                <FileWarning className="w-6 h-6" />
              </div>
              <p className="text-xs font-bold text-[#1B1411]">Belum ada laporan dikirim</p>
              <p className="text-[11px] text-[#63564F] max-w-xs mx-auto leading-relaxed">
                Laporan yang Anda kirim lewat formulir akan muncul di sini beserta status penanganannya.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E8DDD2] max-h-[480px] overflow-y-auto pr-1 bemas-scroll">
              {myReports.map(rep => (
                <div key={rep.id} className="py-4 first:pt-1 last:pb-1 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDD2] text-[#63564F]">
                      {rep.category}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                        rep.status === 'Selesai'
                          ? 'bg-[#EAF4EE] text-[#1B5E43] border-[#CFE3D6]'
                          : rep.status === 'Diproses'
                          ? 'bg-[#FEF7EA] text-[#9A5B13] border-[#E9CFA0]'
                          : 'bg-[#FDF0EB] text-[#D64018] border-[#F2D2C7]'
                      }`}
                    >
                      {rep.status}
                    </span>
                  </div>
                  <h3 className="text-xs font-bold text-[#1B1411]">{rep.subject}</h3>
                  <p className="text-[11px] text-[#63564F] leading-relaxed">{rep.description}</p>
                  {rep.adminReply && (
                    <div className="pl-3 border-l-2 border-[#1B5E43] bg-[#EAF4EE]/60 rounded-r-xl py-2 pr-3 space-y-1">
                      <p className="text-[10px] font-extrabold text-[#1B5E43] uppercase tracking-wide">
                        Balasan Admin BEMAS
                      </p>
                      <p className="text-[11px] text-[#1B1411] leading-relaxed">{rep.adminReply}</p>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[10px] text-[#63564F] pt-1">
                    <span className="font-mono">{rep.id}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>{formatReportDate(rep.createdAt)}</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ReportIssuePage;
