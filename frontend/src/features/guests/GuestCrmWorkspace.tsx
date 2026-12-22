import React, { useCallback, useEffect, useState } from 'react';
import {
  Gift,
  Hotel,
  Users,
} from 'lucide-react';
import type {
  DuplicateCandidateCluster,
  Guest,
  GuestCrmSummary,
  GuestCrmTab,
  PropertyLoyaltySettings,
} from './guestTypes';
import { GuestCrmSummaryPanel } from './GuestCrmSummaryPanel';
import { GuestDatabaseTable } from './GuestDatabaseTable';
import { GuestProfileModal } from './GuestProfileModal';
import { GuestEditModal } from './GuestEditModal';
import { GuestDuplicateModal } from './GuestDuplicateModal';
import { GuestLoyaltyPanel } from './GuestLoyaltyPanel';
import { GuestImportModal } from './GuestImportModal';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

interface GuestCrmWorkspaceProps {
  propertyId: number | null;
}

const DEFAULT_WA_MESSAGES = {
  birthday:
    'Selamat ulang tahun ke-{umur} {nama}! 🎉 Semoga sehat, bahagia, dan sukses selalu. Ada hadiah spesial dari {toko} untuk Anda.',
  followup:
    'Halo {nama}, apa kabar? Kami dari {toko} merindukan kunjungan Anda sejak {terakhir}. Dapatkan promo spesial untuk kunjungan berikutnya!',
  database:
    'Halo {nama}, terima kasih telah menjadi pelanggan setia {toko}. Hubungi kami untuk reservasi kamar atau promo terbaru!',
  review_ota:
    'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang melalui {nama_ota}! 🙏😊\n\nJika berkenan, bantu kami untuk terus bertumbuh dengan memberikan ulasan positif Kakak di {nama_ota} yuk. Masukan dari Kak {nama} sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!',
  review_direct:
    'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang! 🙏😊\n\nSemoga pengalaman menginap Kakak menyenangkan. Jika berkenan, bantu kami dengan memberikan ulasan bintang 5 di Google Maps yuk:\n{google_review_link}\n\nUlasan Kakak sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!',
  checkin_reminder:
    'Halo Kak {nama}, kami menantikan kedatangan Kakak di {hotel} pada tanggal {tanggal_checkin}. Bila membutuhkan bantuan petunjuk arah atau waktu check-in, jangan ragu untuk menghubungi kami. Selamat menikmati perjalanan! 😊',
  natal:
    'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Natal 🎄✨ Semoga damai, sukacita, dan kebahagiaan senantiasa menyertai Kakak beserta keluarga. Rayakan liburan akhir tahun bersama keluarga di {hotel} dengan promo spesial kami! Hubungi kami untuk reservasi kamar ya 😊',
  lebaran:
    'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Idul Fitri, Mohon Maaf Lahir dan Batin 🌙🙏 Semoga berkah dan kebahagiaan menyertai Kakak sekeluarga. Nikmati promo spesial libur Lebaran di {hotel}! Hubungi kami untuk info & reservasi kamar ya 😊',
  nyepi:
    'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Nyepi, Tahun Baru Saka 🕉️🙏 Semoga kedamaian dan ketenteraman senantiasa menyertai Kakak sekeluarga. Dapatkan promo spesial menginap di {hotel} untuk liburan berikutnya!',
  waisak:
    'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Tri Suci Waisak ☸️🙏 Semoga semua makhluk hidup berbahagia dan damai sejahtera. Kami menantikan kunjungan Kakak berikutnya di {hotel} dengan promo spesial!',
  imlek:
    'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Tahun Baru Imlek — Gong Xi Fa Cai! 🏮✨ Semoga tahun baru membawa keberuntungan, kesehatan, dan kemakmuran bagi Kakak sekeluarga. Nikmati promo spesial Imlek di {hotel}!',
};

interface GuestCrmCacheEntry {
  guests: Guest[];
  crmSummary: GuestCrmSummary | null;
  duplicateClusters: DuplicateCandidateCluster[];
  loyaltySettings: PropertyLoyaltySettings | null;
}

const crmWorkspaceCache = new Map<number, GuestCrmCacheEntry>();

export const GuestCrmWorkspace: React.FC<GuestCrmWorkspaceProps> = ({ propertyId }) => {
  const cached = propertyId ? crmWorkspaceCache.get(propertyId) : undefined;
  const [activeTab, setActiveTab] = useState<GuestCrmTab>('summary');
  const [guests, setGuests] = useState<Guest[]>(() => cached?.guests || []);
  const [crmSummary, setCrmSummary] = useState<GuestCrmSummary | null>(() => cached?.crmSummary || null);
  const [totalGuests, setTotalGuests] = useState<number>(0);
  const [duplicateClusters, setDuplicateClusters] = useState<DuplicateCandidateCluster[]>(
    () => cached?.duplicateClusters || []
  );
  const [loyaltySettings, setLoyaltySettings] = useState<PropertyLoyaltySettings | null>(
    () => cached?.loyaltySettings || null
  );
  const [guestsLoading, setGuestsLoading] = useState<boolean>(() => !cached?.guests?.length);
  const [summaryLoading, setSummaryLoading] = useState<boolean>(() => !cached?.crmSummary);
  const [duplicatesLoading, setDuplicatesLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Authoritative Jakarta hotel date
  const hotelDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

  // Modals state
  const [selectedGuestId, setSelectedGuestId] = useState<number | null>(null);
  const [editingGuest, setEditingGuest] = useState<Guest | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState<boolean>(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [demographicsMonth, setDemographicsMonth] = useState<string>(() => hotelDate.slice(0, 7));

  // Quick WA Message Template Modal (Ref. Gambar 3)
  const [waModalTarget, setWaModalTarget] = useState<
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
    | null
  >(null);
  const [waMessageDraft, setWaMessageDraft] = useState<string>('');
  const [savingWaTemplate, setSavingWaTemplate] = useState<boolean>(false);
  const [quickDatabaseFilter, setQuickDatabaseFilter] = useState<{
    query: string;
    religion: string;
    version: number;
  }>({ query: '', religion: 'SEMUA', version: 0 });

  const updateCache = useCallback(
    (patch: Partial<GuestCrmCacheEntry>) => {
      if (!propertyId) return;
      const prev = crmWorkspaceCache.get(propertyId) || {
        guests: [],
        crmSummary: null,
        duplicateClusters: [],
        loyaltySettings: null,
      };
      crmWorkspaceCache.set(propertyId, { ...prev, ...patch });
    },
    [propertyId]
  );

  const loadData = useCallback(async () => {
    if (!propertyId) return;

    const existingCache = crmWorkspaceCache.get(propertyId);
    if (!existingCache?.guests?.length) {
      setGuestsLoading(true);
    }
    if (!existingCache?.crmSummary) {
      setSummaryLoading(true);
    }
    setDuplicatesLoading(true);
    setError(null);

    // 1. Load Guests list (initial 30 records per page)
    const guestsPromise = authenticatedFetch(`/api/guests?property_id=${propertyId}&limit=30`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Gagal memuat daftar tamu dari server.');
        const json = await res.json();
        const list = json.data || [];
        setGuests(list);
        if (json.meta?.total !== undefined) {
          setTotalGuests(Number(json.meta.total));
        }
        updateCache({ guests: list });
      })
      .finally(() => {
        setGuestsLoading(false);
      });

    // 2. Load CRM Summary (non-blocking for guest table)
    const summaryPromise = authenticatedFetch(
      `/api/guests/crm-summary?property_id=${propertyId}&hotel_date=${hotelDate}&demographics_month=${encodeURIComponent(demographicsMonth)}`
    )
      .then(async (res) => {
        if (!res.ok) throw new Error('Gagal memuat ringkasan CRM dari server.');
        const json = await res.json();
        const summaryData = json.data || null;
        setCrmSummary(summaryData);
        updateCache({ crmSummary: summaryData });
      })
      .finally(() => {
        setSummaryLoading(false);
      });

    // 3. Load Loyalty Settings & Duplicate Candidates in background
    authenticatedFetch(`/api/guests/loyalty-settings?property_id=${propertyId}`)
      .then(async (res) => {
        if (res.ok) {
          const json = await res.json();
          if (json?.data) {
            setLoyaltySettings(json.data);
            updateCache({ loyaltySettings: json.data });
          }
        }
      })
      .catch(() => {});

    authenticatedFetch(`/api/guests/duplicate-candidates?property_id=${propertyId}`)
      .then(async (res) => {
        if (res.ok) {
          const json = await res.json();
          const clusters = json.data || [];
          setDuplicateClusters(clusters);
          updateCache({ duplicateClusters: clusters });
        }
      })
      .catch(() => {})
      .finally(() => {
        setDuplicatesLoading(false);
      });

    try {
      await Promise.all([guestsPromise, summaryPromise]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan sistem saat memuat CRM';
      setError(msg);
    }
  }, [propertyId, hotelDate, demographicsMonth, updateCache]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleOpenProfile = (guestId: number) => {
    setSelectedGuestId(guestId);
  };

  const handleCreateNew = () => {
    setEditingGuest(null);
    setIsEditModalOpen(true);
  };

  const handleEditGuest = (guest: Guest) => {
    setEditingGuest(guest);
    setIsEditModalOpen(true);
  };

  const handleGuestSaved = (_savedGuest: Guest) => {
    loadData();
  };

  const handleOpenWaTemplateModal = (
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
  ) => {
    setWaModalTarget(target);
    if (target === 'birthday') {
      setWaMessageDraft(loyaltySettings?.wa_birthday_message || DEFAULT_WA_MESSAGES.birthday);
    } else if (target === 'followup') {
      setWaMessageDraft(loyaltySettings?.wa_followup_message || DEFAULT_WA_MESSAGES.followup);
    } else if (target === 'database') {
      setWaMessageDraft(loyaltySettings?.wa_database_message || DEFAULT_WA_MESSAGES.database);
    } else if (target === 'review_ota') {
      setWaMessageDraft(loyaltySettings?.wa_ota_review_message || DEFAULT_WA_MESSAGES.review_ota);
    } else if (target === 'review_direct') {
      setWaMessageDraft(loyaltySettings?.wa_direct_review_message || DEFAULT_WA_MESSAGES.review_direct);
    } else if (target === 'checkin_reminder') {
      setWaMessageDraft(loyaltySettings?.wa_checkin_reminder_message || DEFAULT_WA_MESSAGES.checkin_reminder);
    } else if (target === 'natal') {
      setWaMessageDraft(loyaltySettings?.wa_natal_message || DEFAULT_WA_MESSAGES.natal);
    } else if (target === 'lebaran') {
      setWaMessageDraft(loyaltySettings?.wa_lebaran_message || DEFAULT_WA_MESSAGES.lebaran);
    } else if (target === 'nyepi') {
      setWaMessageDraft(loyaltySettings?.wa_nyepi_message || DEFAULT_WA_MESSAGES.nyepi);
    } else if (target === 'waisak') {
      setWaMessageDraft(loyaltySettings?.wa_waisak_message || DEFAULT_WA_MESSAGES.waisak);
    } else if (target === 'imlek') {
      setWaMessageDraft(loyaltySettings?.wa_imlek_message || DEFAULT_WA_MESSAGES.imlek);
    }
  };

  const handleSaveWaTemplate = async () => {
    if (!propertyId || !waModalTarget) return;
    setSavingWaTemplate(true);
    try {
      const payload: Record<string, unknown> = { property_id: propertyId };
      if (waModalTarget === 'birthday') payload.wa_birthday_message = waMessageDraft;
      if (waModalTarget === 'followup') payload.wa_followup_message = waMessageDraft;
      if (waModalTarget === 'database') payload.wa_database_message = waMessageDraft;
      if (waModalTarget === 'review_ota') payload.wa_ota_review_message = waMessageDraft;
      if (waModalTarget === 'review_direct') payload.wa_direct_review_message = waMessageDraft;
      if (waModalTarget === 'checkin_reminder') payload.wa_checkin_reminder_message = waMessageDraft;
      if (waModalTarget === 'natal') payload.wa_natal_message = waMessageDraft;
      if (waModalTarget === 'lebaran') payload.wa_lebaran_message = waMessageDraft;
      if (waModalTarget === 'nyepi') payload.wa_nyepi_message = waMessageDraft;
      if (waModalTarget === 'waisak') payload.wa_waisak_message = waMessageDraft;
      if (waModalTarget === 'imlek') payload.wa_imlek_message = waMessageDraft;

      const res = await authenticatedFetch('/api/guests/loyalty-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        alert(json?.message || 'Gagal menyimpan template WhatsApp. Pastikan Anda memiliki izin akses.');
        return;
      }
      if (json?.data) {
        setLoyaltySettings(json.data);
        updateCache({ loyaltySettings: json.data });
      }
      setWaModalTarget(null);
    } finally {
      setSavingWaTemplate(false);
    }
  };

  if (!propertyId) {
    return (
      <div className="bg-white border border-stone-200 rounded-2xl p-12 text-center text-stone-500 shadow-xs">
        <Hotel className="w-8 h-8 mx-auto mb-2 text-stone-400" />
        <p className="font-semibold text-stone-700 text-sm">Pilih properti terlebih dahulu</p>
        <p className="text-xs text-stone-400 mt-1">
          Data CRM tamu disesuaikan dan diisolasi secara ketat per properti aktif.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header & Navigation Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-stone-200">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-900/10 text-[#123524] flex items-center justify-center shrink-0 mt-0.5">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 leading-tight">
              CRM
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Database profil tamu terpadu, reaktivasi pelanggan, merger duplikat, dan program loyalitas.
            </p>
          </div>
        </div>

        {/* Clean 2-Tab Switcher with Lucide Icons */}
        <div className="flex items-center space-x-1 bg-stone-100 p-1 rounded-xl border border-stone-200">
          <button
            type="button"
            onClick={() => setActiveTab('summary')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'summary' || activeTab === 'database'
                ? 'bg-white text-[#1E392A] shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>CRM & Database Pelanggan ({crmSummary?.total_guests ?? (totalGuests || guests.length)})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('loyalty')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'loyalty'
                ? 'bg-white text-[#1E392A] shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Gift className="w-3.5 h-3.5" />
            <span>Program Loyalitas & Poin</span>
          </button>
        </div>
      </div>

      {/* Global Error Banner */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-center justify-between">
          <span>{error}</span>
          <button
            onClick={loadData}
            className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-800 rounded font-semibold transition-colors cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Unified CRM Summary + Database Pelanggan (Ref. Gambar 4) */}
      {(activeTab === 'summary' || activeTab === 'database') && (
        <div className="space-y-6">
          <GuestCrmSummaryPanel
            summary={crmSummary}
            loading={summaryLoading}
            loyaltySettings={loyaltySettings}
            demographicsMonth={demographicsMonth}
            onChangeDemographicsMonth={setDemographicsMonth}
            onSelectGuest={handleOpenProfile}
            onOpenDuplicateReview={() => setIsDuplicateModalOpen(true)}
            duplicateCount={duplicateClusters.length}
            onOpenWaTemplateModal={handleOpenWaTemplateModal}
            onQuickFilterDatabase={(q) =>
              setQuickDatabaseFilter((prev) => ({
                query: q,
                religion: 'SEMUA',
                version: prev.version + 1,
              }))
            }
            onQuickFilterReligion={(rel) =>
              setQuickDatabaseFilter((prev) => ({
                query: '',
                religion: rel,
                version: prev.version + 1,
              }))
            }
          />

          <GuestDatabaseTable
            propertyId={propertyId}
            guests={guests}
            loading={guestsLoading}
            hotelDate={hotelDate}
            loyaltySettings={loyaltySettings}
            externalSearchQuery={quickDatabaseFilter.query}
            externalReligionFilter={quickDatabaseFilter.religion}
            externalFilterVersion={quickDatabaseFilter.version}
            onSelectGuest={handleOpenProfile}
            onEditGuest={handleEditGuest}
            onCreateGuest={handleCreateNew}
            onOpenImportModal={() => setIsImportModalOpen(true)}
            onMerged={loadData}
            onOpenWaTemplateModal={handleOpenWaTemplateModal}
          />
        </div>
      )}

      {activeTab === 'loyalty' && (
        <GuestLoyaltyPanel
          propertyId={propertyId}
          guests={guests}
          loyaltySettings={loyaltySettings}
          onRefreshGuests={loadData}
          onSelectGuest={handleOpenProfile}
        />
      )}

      {/* Modals */}
      <GuestProfileModal
        guestId={selectedGuestId}
        propertyId={propertyId}
        isOpen={Boolean(selectedGuestId)}
        onClose={() => setSelectedGuestId(null)}
        onEditGuest={(g) => {
          setSelectedGuestId(null);
          handleEditGuest(g);
        }}
        onGuestUpdated={loadData}
      />

      <GuestEditModal
        isOpen={isEditModalOpen}
        guest={editingGuest}
        propertyId={propertyId}
        onClose={() => {
          setIsEditModalOpen(false);
          setEditingGuest(null);
        }}
        onSaved={handleGuestSaved}
      />

      <GuestDuplicateModal
        isOpen={isDuplicateModalOpen}
        propertyId={propertyId}
        clusters={duplicateClusters}
        loading={duplicatesLoading}
        onClose={() => setIsDuplicateModalOpen(false)}
        onSelectGuest={handleOpenProfile}
        onMerged={loadData}
      />

      <GuestImportModal
        propertyId={propertyId}
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImported={loadData}
      />

      {/* WhatsApp Template Editor Modal (Ref. Gambar 3) */}
      {waModalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          onClick={() => setWaModalTarget(null)}
        >
          <div
            className="bg-[#FAF8F3] rounded-3xl shadow-2xl border border-[#E6DFC8] w-full max-w-lg p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-base font-bold text-stone-900">
                {waModalTarget === 'birthday'
                  ? 'Pesan Ucapan Ulang Tahun'
                  : waModalTarget === 'followup'
                  ? 'Pesan Follow Up & Reaktivasi'
                  : waModalTarget === 'review_ota'
                  ? 'Pesan Minta Ulasan Tamu OTA'
                  : waModalTarget === 'review_direct'
                  ? 'Pesan Minta Ulasan Tamu Direct (Google Maps)'
                  : waModalTarget === 'checkin_reminder'
                  ? 'Pesan Pengingat Check-in (Pre-Arrival)'
                  : waModalTarget === 'natal'
                  ? '🎄 Pesan Ucapan Hari Natal & Promo Akhir Tahun'
                  : waModalTarget === 'lebaran'
                  ? '🌙 Pesan Ucapan Idul Fitri / Lebaran & Promo'
                  : waModalTarget === 'nyepi'
                  ? '🕉️ Pesan Ucapan Hari Raya Nyepi & Promo'
                  : waModalTarget === 'waisak'
                  ? '☸️ Pesan Ucapan Hari Raya Waisak & Promo'
                  : waModalTarget === 'imlek'
                  ? '🏮 Pesan Ucapan Tahun Baru Imlek & Promo'
                  : 'Pesan WhatsApp Database Pelanggan'}
              </h3>
              <p className="text-xs text-stone-500 mt-1">
                {waModalTarget === 'birthday'
                  ? 'Pesan WhatsApp untuk pelanggan yang berulang tahun.'
                  : waModalTarget === 'followup'
                  ? 'Pesan WhatsApp untuk menyapa kembali pelanggan yang sudah lama tidak menginap.'
                  : waModalTarget === 'review_ota'
                  ? 'Pesan WhatsApp wajib untuk meminta review positif ke channel OTA (Trip.com, Agoda, dll).'
                  : waModalTarget === 'review_direct'
                  ? 'Pesan WhatsApp untuk meminta ulasan bintang 5 Google Maps bagi tamu Walk-in / Direct.'
                  : waModalTarget === 'checkin_reminder'
                  ? 'Pesan WhatsApp pengingat pra-kedatangan tamu sebelum tanggal check-in.'
                  : waModalTarget === 'natal'
                  ? 'Pesan WhatsApp ucapan Selamat Hari Natal dan info promo akhir tahun untuk tamu Kristen & Katolik.'
                  : waModalTarget === 'lebaran'
                  ? 'Pesan WhatsApp ucapan Selamat Hari Raya Idul Fitri dan info promo Lebaran untuk tamu Islam.'
                  : waModalTarget === 'nyepi'
                  ? 'Pesan WhatsApp ucapan Selamat Hari Raya Nyepi dan info promo untuk tamu Hindu.'
                  : waModalTarget === 'waisak'
                  ? 'Pesan WhatsApp ucapan Selamat Hari Raya Waisak dan info promo untuk tamu Buddha.'
                  : waModalTarget === 'imlek'
                  ? 'Pesan WhatsApp ucapan Selamat Tahun Baru Imlek dan info promo untuk tamu Konghucu.'
                  : 'Pesan WhatsApp cepat saat menghubungi tamu dari tabel Database Pelanggan.'}
              </p>
            </div>

            <div>
              <textarea
                rows={5}
                data-no-uppercase="true"
                value={waMessageDraft}
                onChange={(e) => setWaMessageDraft(e.target.value)}
                className="w-full p-3.5 text-sm text-stone-800 bg-[#FAF8F3] border-2 border-blue-600 rounded-2xl focus:outline-hidden focus:ring-2 focus:ring-blue-600/20"
              />
              <p className="text-xs text-stone-500 mt-2 font-mono">
                {waModalTarget === 'review_ota'
                  ? 'Variabel: {nama}, {nama_ota}, {hotel}'
                  : waModalTarget === 'review_direct'
                  ? 'Variabel: {nama}, {google_review_link}, {hotel}'
                  : waModalTarget === 'checkin_reminder'
                  ? 'Variabel: {nama}, {tanggal_checkin}, {tipe_kamar}, {hotel}'
                  : 'Variabel: {nama}, {hotel}, {kota}, {agama}, {terakhir}, {total}'}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setWaMessageDraft(DEFAULT_WA_MESSAGES[waModalTarget])}
                className="px-4 py-2.5 rounded-xl border border-[#E6DFC8] bg-white hover:bg-stone-50 text-xs font-bold text-stone-800 transition-colors cursor-pointer"
              >
                Reset Default
              </button>
              <button
                type="button"
                disabled={savingWaTemplate}
                onClick={handleSaveWaTemplate}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {savingWaTemplate ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
