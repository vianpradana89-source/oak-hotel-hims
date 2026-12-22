import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Cake,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Filter,
  Globe2,
  MapPin,
  MessageCircle,
  Repeat,
  SlidersHorizontal,
  Star,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  GuestCrmSummary,
  GuestCrmBirthdayItem,
  GuestCrmFollowUpItem,
  GuestCrmRecentCheckoutReviewItem,
  PropertyLoyaltySettings,
} from './guestTypes';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

interface GuestCrmSummaryPanelProps {
  summary: GuestCrmSummary | null;
  loading: boolean;
  loyaltySettings: PropertyLoyaltySettings | null;
  propertyName?: string;
  demographicsMonth?: string;
  onChangeDemographicsMonth?: (month: string) => void;
  onSelectGuest: (guestId: number) => void;
  onOpenDuplicateReview: () => void;
  duplicateCount: number;
  onOpenWaTemplateModal: (
    target:
      | 'birthday'
      | 'followup'
      | 'database'
      | 'review_ota'
      | 'review_direct'
      | 'checkin_reminder'
      | 'natal'
      | 'lebaran'
      | 'nyepi'
      | 'waisak'
      | 'imlek'
  ) => void;
  onQuickFilterDatabase?: (query: string) => void;
  onQuickFilterReligion?: (religion: string) => void;
}

function formatIndoMonthYear(ym: string): string {
  if (!ym || ym === 'ALL') return 'Semua Waktu (Kumulatif)';
  const [y, m] = ym.split('-');
  const months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  const idx = Number(m) - 1;
  if (idx >= 0 && idx < 12) {
    return `${months[idx]} ${y}`;
  }
  return ym;
}

function normalizeWaPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length < 8) return null;
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (!digits.startsWith('62') && digits.startsWith('8')) {
    digits = '62' + digits;
  }
  return digits;
}

function formatRupiah(val: number | undefined | null): string {
  const num = Number(val || 0);
  return `Rp ${Math.round(num).toLocaleString('id-ID')}`;
}

function formatIndoShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const mIdx = Number(parts[1]) - 1;
  const yearNum = Number(parts[0]);
  if (!Number.isFinite(yearNum) || yearNum < 1915 || yearNum > 2100) {
    return `${parts[2]} ${months[mIdx] || parts[1]}`;
  }
  return `${parts[2]} ${months[mIdx] || parts[1]} ${parts[0]}`;
}

export function computeGuestTurningAge(
  birthDateStr: string | null | undefined,
  referenceDateStr?: string | null
): number | null {
  if (!birthDateStr) return null;
  const clean = String(birthDateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return null;
  const birthYear = Number(parts[0]);
  const refYear = referenceDateStr
    ? Number(String(referenceDateStr).slice(0, 4))
    : new Date().getFullYear();
  if (!Number.isFinite(birthYear) || !Number.isFinite(refYear)) return null;
  if (birthYear < 1915 || birthYear >= refYear) return null;
  const age = refYear - birthYear;
  if (age < 1 || age > 110) return null;
  return age;
}

export function renderWaTemplate(
  template: string,
  vars: {
    nama: string;
    toko: string;
    terakhir?: string;
    total?: string;
    ulangtahun?: string;
    umur?: string | number | null;
    kota?: string | null;
    agama?: string | null;
  }
): string {
  let out = String(template || '');
  const validAge =
    vars.umur !== undefined && vars.umur !== null && String(vars.umur).trim() !== ''
      ? String(vars.umur).trim()
      : null;

  if (validAge) {
    if (/\{umur\}/i.test(out)) {
      out = out.replace(/\{umur\}/gi, validAge);
    } else if (/selamat ulang tahun/i.test(out)) {
      out = out.replace(/selamat ulang tahun/i, `Selamat ulang tahun ke-${validAge}`);
    }
  } else {
    out = out
      .replace(/\s+yang\s+ke-\{umur\}(\s*tahun|\s*thn)?/gi, '')
      .replace(/\s+ke-\{umur\}(\s*tahun|\s*thn)?/gi, '')
      .replace(/\{umur\}/gi, '');
  }

  return out
    .replace(/\{nama\}/gi, vars.nama || 'Pelanggan')
    .replace(/\{toko\}/gi, vars.toko || 'OAK LAWANG')
    .replace(/\{hotel\}/gi, vars.toko || 'OAK LAWANG')
    .replace(/\{terakhir\}/gi, vars.terakhir || '-')
    .replace(/\{total\}/gi, vars.total || 'Rp 0')
    .replace(/\{ulangtahun\}/gi, vars.ulangtahun || '-')
    .replace(/\{kota\}/gi, vars.kota || '-')
    .replace(/\{agama\}/gi, vars.agama || '-');
}

export const GuestCrmSummaryPanel: React.FC<GuestCrmSummaryPanelProps> = ({
  summary,
  loading,
  loyaltySettings,
  propertyName = 'OAK LAWANG',
  demographicsMonth = 'ALL',
  onChangeDemographicsMonth,
  onSelectGuest,
  onOpenDuplicateReview,
  duplicateCount,
  onOpenWaTemplateModal,
  onQuickFilterDatabase,
  onQuickFilterReligion,
}) => {
  const [followUpDays, setFollowUpDays] = useState<number>(
    loyaltySettings?.followup_threshold_days || 90
  );

  const [reviewsList, setReviewsList] = useState<GuestCrmRecentCheckoutReviewItem[]>([]);
  const [reviewFilterChannel, setReviewFilterChannel] = useState<'ALL' | 'OTA' | 'DIRECT'>('ALL');
  const [reviewFilterStatus, setReviewFilterStatus] = useState<'ALL' | 'PENDING' | 'DONE'>('ALL');
  const [copiedReservationId, setCopiedReservationId] = useState<number | null>(null);

  useEffect(() => {
    if (loyaltySettings?.followup_threshold_days) {
      setFollowUpDays(loyaltySettings.followup_threshold_days);
    }
  }, [loyaltySettings?.followup_threshold_days]);

  useEffect(() => {
    setReviewsList(summary?.recent_checkout_reviews || []);
  }, [summary?.recent_checkout_reviews]);

  if (loading && !summary) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="bg-white border border-stone-200 rounded-xl p-4 h-24 animate-pulse">
              <div className="h-3 bg-stone-200 rounded w-1/2 mb-3"></div>
              <div className="h-6 bg-stone-200 rounded w-1/3"></div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!summary) return null;

  const allFollowUpCandidates = summary.follow_up_candidates || [];
  const filteredFollowUpList = allFollowUpCandidates.filter(
    (item) => Number(item.days_since_last_stay || 0) >= Math.max(1, followUpDays)
  );

  const dormantCountForSelectedWindow = filteredFollowUpList.length;
  const totalRevenue = Number(summary.total_customer_revenue || 0);
  const avgLtv = Number(summary.avg_customer_ltv || 0);

  const handleSendBirthdayWa = (item: GuestCrmBirthdayItem) => {
    const wa = normalizeWaPhone(item.phone);
    if (!wa) return;
    const turningAge = computeGuestTurningAge(item.birth_date, summary.hotel_date);
    const tpl =
      loyaltySettings?.wa_birthday_message ||
      'Selamat ulang tahun ke-{umur} {nama}! 🎉 Semoga sehat, bahagia, dan sukses selalu. Ada hadiah spesial dari {toko} untuk Anda.';
    const text = renderWaTemplate(tpl, {
      nama: item.full_name,
      toko: propertyName,
      ulangtahun: formatIndoShortDate(item.birth_date),
      umur: turningAge,
    });
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const handleSendFollowUpWa = (item: GuestCrmFollowUpItem) => {
    const wa = normalizeWaPhone(item.phone);
    if (!wa) return;
    const tpl =
      loyaltySettings?.wa_followup_message ||
      'Halo {nama}, apa kabar? Kami dari {toko} merindukan kunjungan Anda sejak {terakhir}. Dapatkan promo spesial untuk kunjungan berikutnya!';
    const text = renderWaTemplate(tpl, {
      nama: item.full_name,
      toko: propertyName,
      terakhir: formatIndoShortDate(item.last_stay),
      total: formatRupiah(item.total_spend),
    });
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const otaReviewsCount = reviewsList.filter((r) => r.channel_type === 'OTA').length;
  const directReviewsCount = reviewsList.filter((r) => r.channel_type === 'DIRECT').length;
  const pendingReviewsCount = reviewsList.filter((r) => !r.is_contacted).length;
  const doneReviewsCount = reviewsList.filter((r) => r.is_contacted).length;

  const filteredReviews = reviewsList.filter((item) => {
    if (reviewFilterChannel === 'OTA' && item.channel_type !== 'OTA') return false;
    if (reviewFilterChannel === 'DIRECT' && item.channel_type !== 'DIRECT') return false;
    if (reviewFilterStatus === 'PENDING' && item.is_contacted) return false;
    if (reviewFilterStatus === 'DONE' && !item.is_contacted) return false;
    return true;
  });

  const getReviewMessage = (item: GuestCrmRecentCheckoutReviewItem): string => {
    if (item.channel_type === 'OTA') {
      const tpl =
        loyaltySettings?.wa_ota_review_message ||
        'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang melalui {nama_ota}! 🙏😊\n\nJika berkenan, bantu kami untuk terus bertumbuh dengan memberikan ulasan positif Kakak di {nama_ota} yuk. Masukan dari Kak {nama} sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!';
      return tpl
        .replace(/\{nama\}/gi, item.guest_name || 'Pelanggan')
        .replace(/\{nama_ota\}/gi, item.ota_source_name || 'OTA')
        .replace(/\{hotel\}/gi, propertyName)
        .replace(/\{toko\}/gi, propertyName);
    } else {
      const tpl =
        loyaltySettings?.wa_direct_review_message ||
        'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang! 🙏😊\n\nSemoga pengalaman menginap Kakak menyenangkan. Jika berkenan, bantu kami dengan memberikan ulasan bintang 5 di Google Maps yuk:\n{google_review_link}\n\nUlasan Kakak sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!';
      const gLink =
        loyaltySettings?.google_review_link || 'https://maps.app.goo.gl/oaN1B6rC7dK3x5p66';
      return tpl
        .replace(/\{nama\}/gi, item.guest_name || 'Pelanggan')
        .replace(/\{google_review_link\}/gi, gLink)
        .replace(/\{hotel\}/gi, propertyName)
        .replace(/\{toko\}/gi, propertyName);
    }
  };

  const handleSendReviewWa = async (item: GuestCrmRecentCheckoutReviewItem) => {
    const wa = normalizeWaPhone(item.guest_phone);
    if (!wa) return;
    const text = getReviewMessage(item);

    const nowIso = new Date().toISOString();
    setReviewsList((prev) =>
      prev.map((r) =>
        r.reservation_id === item.reservation_id
          ? { ...r, is_contacted: true, contacted_at: nowIso }
          : r
      )
    );

    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');

    try {
      await authenticatedFetch('/api/guests/communications/log-review-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: loyaltySettings?.property_id || 1,
          reservation_id: item.reservation_id,
          guest_id: item.guest_id,
          guest_name: item.guest_name,
          destination: item.guest_phone,
          channel_type: item.channel_type,
          platform_name: item.review_platform,
          message: text,
          notes: `Chat ulasan ${item.channel_type === 'OTA' ? item.ota_source_name || 'OTA' : 'Google Maps'} dikirim oleh resepsionis`,
        }),
      });
    } catch (e) {
      console.error('Failed to log review chat', e);
    }
  };

  const handleCopyReviewText = (item: GuestCrmRecentCheckoutReviewItem) => {
    const text = getReviewMessage(item);
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setCopiedReservationId(item.reservation_id);
      setTimeout(() => setCopiedReservationId(null), 2500);
    }
  };

  return (
    <div className="space-y-5">
      {/* Duplicate Warning Banner */}
      {duplicateCount > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-3.5 flex items-center justify-between shadow-xs">
          <div className="flex items-center space-x-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <AlertTriangle className="w-4 h-4" />
            </span>
            <div>
              <h4 className="text-xs font-bold text-amber-900">
                Terdeteksi {duplicateCount} Kluster Duplikat Potensial
              </h4>
              <p className="text-[11px] text-amber-700">
                Terdapat profil tamu dengan kesamaan nomor telepon, email, atau nama & tanggal lahir. Gabungkan ke profil Master secara aman.
              </p>
            </div>
          </div>
          <button
            onClick={onOpenDuplicateReview}
            className="px-3.5 py-1.5 bg-amber-800 hover:bg-amber-900 text-white text-xs font-semibold rounded-lg transition-colors shadow-xs cursor-pointer"
          >
            Review & Merger Duplikat
          </button>
        </div>
      )}

      {/* 5 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Card 1: Total Pelanggan */}
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Total Pelanggan
            </p>
            <Users className="w-4 h-4 text-stone-400" />
          </div>
          <p className="text-2xl font-bold text-stone-900 mt-1">
            {summary.total_guests.toLocaleString('id-ID')}
          </p>
          <p className="text-[11px] text-stone-500 mt-1">
            Terhubung dengan properti ini
          </p>
        </div>

        {/* Card 2: Pelanggan Repeat */}
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Pelanggan Repeat
            </p>
            <Repeat className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="flex items-baseline space-x-2 mt-1">
            <p className="text-2xl font-bold text-[#1E392A]">
              {summary.repeat_guests.toLocaleString('id-ID')}
            </p>
          </div>
          <p className="text-[11px] text-emerald-700 font-medium mt-1">
            {summary.repeat_rate}% repeat rate ({summary.guests_with_qualifying_stay} tamu menginap)
          </p>
        </div>

        {/* Card 3: Pelanggan Baru (30 Hari) */}
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Pelanggan Baru (30 Hari)
            </p>
            <UserPlus className="w-4 h-4 text-sky-600" />
          </div>
          <p className="text-2xl font-bold text-sky-800 mt-1">
            {summary.new_guests_last_30d.toLocaleString('id-ID')}
          </p>
          <p className="text-[11px] text-stone-500 mt-1">
            Profil baru dalam 30 hari terakhir
          </p>
        </div>

        {/* Card 4: Perlu Reaktivasi */}
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Perlu Reaktivasi
            </p>
            <UserCheck className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-bold text-amber-700 mt-1">
            {dormantCountForSelectedWindow.toLocaleString('id-ID')}
          </p>
          <p className="text-[11px] text-stone-500 mt-1">
            Tidak menginap &ge; {followUpDays} hari
          </p>
        </div>

        {/* Card 5: Nilai Pelanggan (LTV) */}
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
              Nilai Pelanggan (LTV)
            </p>
            <Wallet className="w-4 h-4 text-[#1E392A]" />
          </div>
          <p className="text-lg font-bold text-[#1E392A] mt-1.5 truncate" title={formatRupiah(totalRevenue)}>
            {formatRupiah(totalRevenue)}
          </p>
          <p className="text-[11px] text-stone-500 mt-1">
            Rata-rata {formatRupiah(avgLtv)} / tamu menginap
          </p>
        </div>
      </div>

      {/* Minta Ulasan Tamu Baru Checkout (OTA & Direct/Google Maps) */}
      <div className="bg-white border border-stone-200 rounded-2xl shadow-xs overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-50/60 via-stone-50/40 to-white border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800 border border-amber-200/80 shadow-2xs shrink-0">
              <Star className="w-4 h-4 fill-amber-500 text-amber-600" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-stone-900">
                  Minta Ulasan Tamu Baru Checkout ({reviewsList.length})
                </h3>
                {pendingReviewsCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 animate-pulse">
                    🟡 {pendingReviewsCount} Perlu Chat
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    🟢 Semua Selesai
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Kirim chat WhatsApp meminta ulasan positif ke OTA masing-masing (Trip.com, Agoda, Tiket.com, Booking.com, Traveloka) atau ulasan bintang 5 Google Maps untuk tamu Walk-in / Direct.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => onOpenWaTemplateModal('review_ota')}
              className="px-3 py-1.5 bg-white hover:bg-stone-50 text-stone-700 border border-stone-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
              title="Atur Template Pesan Ulasan OTA"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-stone-500" />
              <span>Template OTA</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenWaTemplateModal('review_direct')}
              className="px-3 py-1.5 bg-white hover:bg-stone-50 text-stone-700 border border-stone-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
              title="Atur Template Pesan Ulasan Direct / Google Maps"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-stone-500" />
              <span>Template Google</span>
            </button>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="px-5 py-2.5 bg-stone-50/70 border-b border-stone-100 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          {/* Channel Filters */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mr-1 flex items-center gap-1">
              <Filter className="w-3 h-3" />
              Saluran:
            </span>
            <button
              type="button"
              onClick={() => setReviewFilterChannel('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                reviewFilterChannel === 'ALL'
                  ? 'bg-stone-800 text-white shadow-2xs'
                  : 'bg-white text-stone-600 border border-stone-200 hover:bg-stone-100'
              }`}
            >
              Semua ({reviewsList.length})
            </button>
            <button
              type="button"
              onClick={() => setReviewFilterChannel('OTA')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                reviewFilterChannel === 'OTA'
                  ? 'bg-purple-700 text-white shadow-2xs'
                  : 'bg-white text-purple-700 border border-purple-200 hover:bg-purple-50'
              }`}
            >
              Tamu OTA ({otaReviewsCount})
            </button>
            <button
              type="button"
              onClick={() => setReviewFilterChannel('DIRECT')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                reviewFilterChannel === 'DIRECT'
                  ? 'bg-emerald-700 text-white shadow-2xs'
                  : 'bg-white text-emerald-800 border border-emerald-200 hover:bg-emerald-50'
              }`}
            >
              Walk-in / Direct ({directReviewsCount})
            </button>
          </div>

          {/* Status Filters */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mr-1">
              Status:
            </span>
            <button
              type="button"
              onClick={() => setReviewFilterStatus('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                reviewFilterStatus === 'ALL'
                  ? 'bg-stone-700 text-white'
                  : 'bg-white text-stone-600 border border-stone-200 hover:bg-stone-100'
              }`}
            >
              Semua
            </button>
            <button
              type="button"
              onClick={() => setReviewFilterStatus('PENDING')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                reviewFilterStatus === 'PENDING'
                  ? 'bg-amber-600 text-white'
                  : 'bg-white text-amber-700 border border-amber-200 hover:bg-amber-50'
              }`}
            >
              🟡 Belum Chat ({pendingReviewsCount})
            </button>
            <button
              type="button"
              onClick={() => setReviewFilterStatus('DONE')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                reviewFilterStatus === 'DONE'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white text-emerald-700 border border-emerald-200 hover:bg-emerald-50'
              }`}
            >
              🟢 Sudah Chat ({doneReviewsCount})
            </button>
          </div>
        </div>

        {/* List of checkout review items */}
        <div className="divide-y divide-stone-100 max-h-96 overflow-y-auto">
          {filteredReviews.length === 0 ? (
            <div className="p-8 text-center text-stone-400 text-xs">
              Tidak ada data tamu checkout yang cocok dengan filter aktif (14 hari terakhir).
            </div>
          ) : (
            filteredReviews.map((item) => {
              const hasWa = Boolean(normalizeWaPhone(item.guest_phone));
              const isCopied = copiedReservationId === item.reservation_id;
              const isOta = item.channel_type === 'OTA';
              const targetName = isOta ? item.ota_source_name || 'OTA' : 'Google Maps';

              return (
                <div
                  key={item.reservation_id}
                  className={`p-3.5 sm:px-5 hover:bg-stone-50/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    !item.is_contacted ? 'bg-amber-50/20' : ''
                  }`}
                >
                  {/* Guest & Room & Stay Info */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectGuest(item.guest_id)}
                        className="text-xs font-bold text-stone-900 hover:text-[#1E392A] hover:underline cursor-pointer truncate"
                      >
                        {item.guest_name}
                      </button>

                      {/* Channel Badge */}
                      {isOta ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                          <Globe2 className="w-2.5 h-2.5" />
                          <span>{item.ota_source_name || 'OTA'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <MapPin className="w-2.5 h-2.5" />
                          <span>Walk-in / Direct</span>
                        </span>
                      )}

                      {/* Room Badge */}
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-stone-100 text-stone-700 border border-stone-200">
                        {item.room_number ? `Kmr ${item.room_number}` : 'Kamar -'} &middot; {item.room_type_name || 'Standar'}
                      </span>

                      {/* Contacted status */}
                      {item.is_contacted ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100/90 text-emerald-800 border border-emerald-300">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          <span>Sudah Dihubungi</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                          <Clock className="w-3 h-3 text-amber-600" />
                          <span>Wajib Chat Ulasan</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-[11px] text-stone-500 mt-1">
                      <span>
                        Checkout: <strong>{formatIndoShortDate(item.checked_out_at ? item.checked_out_at.slice(0, 10) : item.check_out)}</strong>
                        {item.checked_out_at ? ` · ${String(item.checked_out_at).slice(11, 16)} WIB` : ''}
                      </span>
                      <span>&middot;</span>
                      <span>
                        Target Ulasan:{' '}
                        <strong className={isOta ? 'text-purple-700' : 'text-emerald-700'}>
                          {targetName}
                        </strong>
                      </span>
                      {item.guest_phone && (
                        <>
                          <span>&middot;</span>
                          <span className="font-mono text-stone-600">{item.guest_phone}</span>
                        </>
                      )}
                      {item.contacted_at && (
                        <>
                          <span>&middot;</span>
                          <span className="text-emerald-700 font-medium">
                            Dihubungi {String(item.contacted_at).slice(0, 10) !== String(item.checked_out_at || item.check_out || '').slice(0, 10) ? `${formatIndoShortDate(item.contacted_at.slice(0, 10))} ` : ''}{String(item.contacted_at).slice(11, 16)} WIB
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Actions: WA Chat button & Copy button */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyReviewText(item)}
                      className="p-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-600 hover:text-stone-900 transition-colors cursor-pointer shadow-2xs"
                      title="Salin template teks pesan ulasan"
                    >
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!hasWa}
                      onClick={() => handleSendReviewWa(item)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border flex items-center gap-2 transition-all cursor-pointer shadow-2xs ${
                        !hasWa
                          ? 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed opacity-60'
                          : item.is_contacted
                          ? 'bg-[#FAF8F3] hover:bg-[#F1EDE2] text-stone-700 border-[#E6DFC8]'
                          : 'bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-700 font-bold shadow-xs'
                      }`}
                      title={
                        hasWa
                          ? `Kirim chat WhatsApp meminta ulasan ${targetName} ke ${item.guest_name}`
                          : 'Nomor telepon tidak tersedia'
                      }
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{item.is_contacted ? 'Chat Ulang (WA)' : 'Chat Minta Ulasan'}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Actionable Two-Column Grid: Birthdays & Follow-Up Candidates (Ref. Gambar 2 & 4) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Birthdays This Month */}
        <div className="bg-white border border-stone-200 rounded-2xl shadow-xs flex flex-col">
          <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Cake className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-bold text-stone-900">
                Ulang Tahun Bulan Ini ({summary.birthdays_this_month.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onOpenWaTemplateModal('birthday')}
              className="p-1.5 text-stone-500 hover:text-stone-900 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
              title="Atur Template Pesan Ucapan Ulang Tahun"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>

          <div className="divide-y divide-stone-100 max-h-80 overflow-y-auto px-2">
            {summary.birthdays_this_month.length === 0 ? (
              <div className="p-8 text-center text-stone-400 text-xs">
                Tidak ada tamu yang tercatat berulang tahun pada bulan ini.
              </div>
            ) : (
              summary.birthdays_this_month.map((item) => {
                const hasWa = Boolean(normalizeWaPhone(item.phone));
                const turningAge = computeGuestTurningAge(item.birth_date, summary.hotel_date);
                return (
                  <div
                    key={item.id}
                    className="px-3 py-3 hover:bg-stone-50/80 flex items-center justify-between gap-3 transition-colors rounded-lg"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectGuest(item.id)}
                      className="min-w-0 text-left flex-1 cursor-pointer group"
                    >
                      <div className="flex items-center flex-wrap gap-1.5">
                        <p className="text-xs font-semibold text-stone-900 group-hover:text-[#1E392A] truncate">
                          {item.full_name}
                        </p>
                        {turningAge !== null && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-blue-50 text-blue-700 border border-blue-200/80">
                            Ke-{turningAge} Thn
                          </span>
                        )}
                        {item.vip_status !== 'STANDARD' && (
                          <span className="px-1.5 py-0.2 text-[9px] font-bold rounded bg-amber-100 text-amber-800">
                            {item.vip_status}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        {formatIndoShortDate(item.birth_date)}
                        {turningAge !== null ? ` · Umur ${turningAge} tahun` : ''}
                        {item.phone ? ` · ${item.phone}` : ''}
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={!hasWa}
                      onClick={() => handleSendBirthdayWa(item)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border flex items-center gap-2 transition-all shrink-0 ${
                        hasWa
                          ? 'bg-[#FAF8F3] hover:bg-[#F1EDE2] text-stone-800 border-[#E6DFC8] shadow-2xs cursor-pointer'
                          : 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed opacity-60'
                      }`}
                      title={
                        hasWa
                          ? `Kirim ucapan ulang tahun${turningAge ? ` ke-${turningAge}` : ''} ke ${item.full_name}`
                          : 'Nomor telepon tidak tersedia'
                      }
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-stone-700" />
                      <span>Ucapkan</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Follow-up & Reactivation Candidates */}
        <div className="bg-white border border-stone-200 rounded-2xl shadow-xs flex flex-col">
          <div className="px-5 py-3.5 border-b border-stone-100 flex items-center justify-between gap-2">
            <div className="flex items-center space-x-2">
              <Clock className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-bold text-stone-900">
                Perlu Follow Up (&gt; {followUpDays} hari) &middot; {filteredFollowUpList.length}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={followUpDays}
                  onChange={(e) => setFollowUpDays(Math.max(1, Number(e.target.value || 1)))}
                  className="w-16 px-2.5 py-1 text-xs font-semibold text-stone-800 bg-[#FAF8F3] border border-[#E6DFC8] rounded-lg text-center focus:outline-hidden focus:ring-2 focus:ring-[#1E392A]/20"
                />
                <span className="text-xs text-stone-400">hari</span>
              </div>
              <button
                type="button"
                onClick={() => onOpenWaTemplateModal('followup')}
                className="p-1.5 text-stone-500 hover:text-stone-900 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
                title="Atur Template Pesan Follow Up"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="divide-y divide-stone-100 max-h-80 overflow-y-auto px-2">
            {filteredFollowUpList.length === 0 ? (
              <div className="p-8 text-center text-stone-400 text-xs">
                Tidak ada kandidat follow-up (&gt; {followUpDays} hari sejak checkout terakhir).
              </div>
            ) : (
              filteredFollowUpList.map((item) => {
                const hasWa = Boolean(normalizeWaPhone(item.phone));
                return (
                  <div
                    key={item.id}
                    className="px-3 py-3 hover:bg-stone-50/80 flex items-center justify-between gap-3 transition-colors rounded-lg"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectGuest(item.id)}
                      className="min-w-0 text-left flex-1 cursor-pointer group"
                    >
                      <div className="flex items-center space-x-1.5">
                        <p className="text-xs font-semibold text-stone-900 group-hover:text-[#1E392A] truncate">
                          {item.full_name}
                        </p>
                        {item.vip_status !== 'STANDARD' && (
                          <span className="px-1.5 py-0.2 text-[9px] font-bold rounded bg-amber-100 text-amber-800">
                            {item.vip_status}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        Terakhir: {formatIndoShortDate(item.last_stay)} &middot; {item.days_since_last_stay} hari &middot; {formatRupiah(item.total_spend)}
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={!hasWa}
                      onClick={() => handleSendFollowUpWa(item)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border flex items-center gap-2 transition-all shrink-0 ${
                        hasWa
                          ? 'bg-[#FAF8F3] hover:bg-[#F1EDE2] text-stone-800 border-[#E6DFC8] shadow-2xs cursor-pointer'
                          : 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed opacity-60'
                      }`}
                      title={hasWa ? `Hubungi ${item.full_name} via WhatsApp` : 'Nomor telepon tidak tersedia'}
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-stone-700" />
                      <span>Hubungi</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Demographics Dashboard: Laporan Kota Asal Tamu & WNI vs WNA */}
      {summary.demographics && (
        <div className="space-y-3">
          {/* Shared Month Filter Toolbar */}
          <div className="bg-white border border-stone-200 rounded-2xl shadow-2xs px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-stone-700 font-semibold">
              <Calendar className="w-4 h-4 text-[#1E392A]" />
              <span>Filter Periode Laporan Kewarganegaraan, Asal Kota &amp; Agama:</span>
              <span className="px-2 py-0.5 rounded-full bg-[#FAF8F3] border border-[#E6DFC8] text-[#1E392A] font-bold">
                {formatIndoMonthYear(demographicsMonth)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] font-semibold text-stone-500">Pilih Bulan:</label>
              <select
                value={demographicsMonth}
                onChange={(e) => onChangeDemographicsMonth?.(e.target.value)}
                className="px-3 py-1.5 text-xs font-semibold text-stone-800 bg-[#FAF8F3] border border-[#E6DFC8] rounded-xl focus:outline-hidden focus:ring-2 focus:ring-[#1E392A]/20 cursor-pointer"
              >
                <option value="ALL">Semua Waktu (Kumulatif)</option>
                {(summary.demographics.available_months || []).map((ym) => (
                  <option key={ym} value={ym}>
                    {formatIndoMonthYear(ym)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* 1. WNI vs WNA Breakdown (4 cols) */}
            <div className="lg:col-span-4 bg-white border border-stone-200 rounded-2xl shadow-xs p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center space-x-2">
                    <Globe2 className="w-4 h-4 text-[#1E392A]" />
                    <h3 className="text-sm font-bold text-stone-900">
                      Kewarganegaraan Tamu
                    </h3>
                  </div>
                  <span className="text-[11px] font-medium text-stone-400 shrink-0">
                    Total {(summary.demographics.wni_count + summary.demographics.wna_count).toLocaleString('id-ID')} Tamu
                  </span>
                </div>

                {/* Stacked Progress Bar */}
                <div className="w-full h-3.5 bg-stone-100 rounded-full overflow-hidden flex border border-stone-200/70 mb-4">
                  <div
                    style={{ width: `${Math.max(summary.demographics.wni_pct, summary.demographics.wni_count > 0 ? 4 : 0)}%` }}
                    className="bg-[#1E392A] h-full transition-all"
                    title={`WNI: ${summary.demographics.wni_count} (${summary.demographics.wni_pct}%)`}
                  />
                  <div
                    style={{ width: `${Math.max(summary.demographics.wna_pct, summary.demographics.wna_count > 0 ? 4 : 0)}%` }}
                    className="bg-amber-600 h-full transition-all"
                    title={`WNA: ${summary.demographics.wna_count} (${summary.demographics.wna_pct}%)`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => onQuickFilterDatabase?.('WNI')}
                    className="text-left p-3.5 rounded-xl bg-[#FAF8F3] hover:bg-[#F1EDE2] border border-[#E6DFC8] transition-colors cursor-pointer group"
                    title="Klik untuk memfilter tamu WNI di tabel bawah"
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1E392A]">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#1E392A]" />
                        WNI
                      </span>
                      <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-full">
                        {summary.demographics.wni_pct}%
                      </span>
                    </div>
                    <p className="text-2xl font-bold text-stone-900 mt-1.5">
                      {summary.demographics.wni_count.toLocaleString('id-ID')}
                    </p>
                    <p className="text-[11px] text-stone-500 mt-0.5 group-hover:text-[#1E392A]">
                      Domestik
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onQuickFilterDatabase?.('WNA')}
                    className="text-left p-3.5 rounded-xl bg-[#FAF8F3] hover:bg-[#F1EDE2] border border-[#E6DFC8] transition-colors cursor-pointer group"
                    title="Klik untuk memfilter tamu WNA di tabel bawah"
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-600" />
                        WNA
                      </span>
                      <span className="text-[11px] font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-full">
                        {summary.demographics.wna_pct}%
                      </span>
                    </div>
                    <p className="text-2xl font-bold text-stone-900 mt-1.5">
                      {summary.demographics.wna_count.toLocaleString('id-ID')}
                    </p>
                    <p className="text-[11px] text-stone-500 mt-0.5 group-hover:text-amber-800">
                      Asing
                    </p>
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-stone-400 mt-3 pt-2.5 border-t border-stone-100">
                Klik kartu WNI atau WNA untuk memfilter daftar tamu di tabel Database Pelanggan.
              </p>
            </div>

            {/* 2. Top Cities / Domisili Breakdown (4 cols) */}
            <div className="lg:col-span-4 bg-white border border-stone-200 rounded-2xl shadow-xs p-5 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center space-x-2">
                  <MapPin className="w-4 h-4 text-[#1E392A]" />
                  <h3 className="text-sm font-bold text-stone-900">
                    Laporan Asal Kota / Domisili (KTP)
                  </h3>
                </div>
                <span className="text-[11px] text-stone-500">
                  Teridentifikasi: <strong>{summary.demographics.known_city_guests}</strong>
                  {summary.demographics.unknown_city_guests > 0
                    ? ` · Belum: ${summary.demographics.unknown_city_guests}`
                    : ''}
                </span>
              </div>

              {summary.demographics.top_cities.length === 0 ? (
                <div className="flex-1 flex items-center justify-center py-8 text-center text-xs text-stone-400">
                  Belum ada data kota asal tamu yang tercatat. Isi Kota/Kabupaten saat verifikasi KTP atau edit profil tamu.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-y-2 max-h-56 overflow-y-auto pr-1">
                  {summary.demographics.top_cities.map((c, idx) => {
                    const maxCount = Math.max(1, summary.demographics?.top_cities[0]?.guest_count || 1);
                    const barWidth = Math.max(8, Math.round((c.guest_count / maxCount) * 100));
                    return (
                      <button
                        key={c.city}
                        type="button"
                        onClick={() => onQuickFilterDatabase?.(c.city)}
                        className="text-left p-2 rounded-xl hover:bg-stone-50 border border-transparent hover:border-stone-200 transition-all cursor-pointer group"
                        title={`Klik untuk melihat tamu dari ${c.city} di Database Pelanggan`}
                      >
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-stone-800 group-hover:text-[#1E392A] truncate">
                            {idx + 1}. {c.city}
                          </span>
                          <span className="text-[11px] font-bold text-stone-700 shrink-0 ml-2">
                            {c.guest_count} tamu ({c.pct}%)
                          </span>
                        </div>
                        <div className="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${barWidth}%` }}
                            className="h-full bg-[#1E392A] rounded-full transition-all"
                          />
                        </div>
                        {c.total_spend > 0 && (
                          <p className="text-[10px] text-stone-400 mt-0.5">
                            Kontribusi transaksi: {formatRupiah(c.total_spend)}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3. Religion / Agama & Hari Raya Breakdown (4 cols) */}
            <div className="lg:col-span-4 bg-white border border-stone-200 rounded-2xl shadow-xs p-5 flex flex-col justify-between">
              <div className="flex flex-col flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center space-x-2">
                    <Star className="w-4 h-4 text-amber-600" />
                    <h3 className="text-sm font-bold text-stone-900">
                      Laporan Demografi Agama Tamu
                    </h3>
                  </div>
                  <span className="text-[11px] text-stone-500">
                    Teridentifikasi: <strong>{summary.demographics.known_religion_guests ?? 0}</strong>
                    {(summary.demographics.unknown_religion_guests ?? 0) > 0
                      ? ` · Belum: ${summary.demographics.unknown_religion_guests}`
                      : ''}
                  </span>
                </div>

                {/* Quick Holiday Campaign Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 mb-3">
                  <button
                    type="button"
                    onClick={() => onQuickFilterReligion?.('NATAL')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-bold text-[#1E392A] transition-colors cursor-pointer"
                    title="Filter seluruh tamu Kristen & Katolik untuk Ucapan Natal & Promo Akhir Tahun"
                  >
                    🎄 Momen Natal (Kristen &amp; Katolik)
                  </button>
                  <button
                    type="button"
                    onClick={() => onQuickFilterReligion?.('ISLAM')}
                    className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[11px] font-bold text-amber-900 transition-colors cursor-pointer"
                    title="Filter seluruh tamu Islam untuk Ucapan Idul Fitri / Lebaran & Promo"
                  >
                    🌙 Momen Lebaran (Islam)
                  </button>
                </div>

                {!summary.demographics.religions || summary.demographics.religions.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center py-6 text-center text-xs text-stone-400">
                    Belum ada data agama tamu yang tercatat pada periode ini. Isi kolom Agama saat verifikasi KTP atau edit profil tamu.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-y-2 max-h-48 overflow-y-auto pr-1">
                    {summary.demographics.religions.map((rel, idx) => {
                      const maxRelCount = Math.max(1, summary.demographics?.religions?.[0]?.guest_count || 1);
                      const barWidth = Math.max(8, Math.round((rel.guest_count / maxRelCount) * 100));
                      return (
                        <button
                          key={rel.religion}
                          type="button"
                          onClick={() => onQuickFilterReligion?.(rel.religion.toUpperCase())}
                          className="text-left p-2 rounded-xl hover:bg-stone-50 border border-transparent hover:border-stone-200 transition-all cursor-pointer group"
                          title={`Klik untuk memfilter tamu beragama ${rel.religion} & kirim ucapan hari raya`}
                        >
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="font-semibold text-stone-800 group-hover:text-[#1E392A] truncate">
                              {idx + 1}. {rel.religion}
                            </span>
                            <span className="text-[11px] font-bold text-stone-700 shrink-0 ml-2">
                              {rel.guest_count} tamu ({rel.pct}%)
                            </span>
                          </div>
                          <div className="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
                            <div
                              style={{ width: `${barWidth}%` }}
                              className="h-full bg-amber-600 rounded-full transition-all"
                            />
                          </div>
                          {rel.total_spend > 0 && (
                            <p className="text-[10px] text-stone-400 mt-0.5">
                              Kontribusi transaksi: {formatRupiah(rel.total_spend)}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <p className="text-[11px] text-stone-400 mt-2.5 pt-2 border-t border-stone-100">
                Klik agama atau tombol momen hari raya untuk memfilter tamu &amp; mengirim ucapan/promo WhatsApp.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
