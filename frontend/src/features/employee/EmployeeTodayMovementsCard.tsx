import React, { useState, useMemo } from 'react';
import {
  BedDouble,
  DoorOpen,
  LogIn,
  UserCheck,
  LogOut,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Zap,
  BellRing,
  RefreshCw,
  Calendar,
  ArrowRight,
  Users,
} from 'lucide-react';

export interface TodayMovementItem {
  reservation_id: number;
  booking_id: number;
  bid: string | null;
  guest_name: string;
  room_id: number | null;
  room_number: string | null;
  room_type_id: number | null;
  room_type_name: string;
  room_status: string | null;
  reservation_status: string;
  stay_type: string;
  check_in: string | null;
  check_out: string | null;
  nights: number;
  checked_in_at: string | null;
  checked_out_at: string | null;
  urgent_fo_ping?: boolean;
  checkout_state?: 'DUE_OUT' | 'PRE_CHECKOUT_CHECK' | 'CHECKED_OUT';
}

export interface ReadyRoomTypeGroup {
  room_type_id: number | null;
  room_type_name: string;
  ready_count: number;
  rooms: Array<{
    room_id: number;
    room_number: string;
    room_status: string;
  }>;
}

export interface TodayMovementsData {
  property_id: number;
  business_date: string;
  timezone: string;
  counts: {
    pending_checkin: number;
    checked_in_today: number;
    checkout_today: number;
    checkout_due_out: number;
    checkout_completed: number;
    total_ready_rooms?: number;
  };
  pending_checkin: TodayMovementItem[];
  checked_in_today: TodayMovementItem[];
  checkout_today: TodayMovementItem[];
  ready_rooms_by_type?: ReadyRoomTypeGroup[];
}

interface EmployeeTodayMovementsCardProps {
  data: TodayMovementsData | null;
  loading: boolean;
  onOpenTasksTab?: () => void;
  onRefresh?: () => void;
}

type MovementTab = 'PENDING_CHECKIN' | 'CHECKED_IN' | 'CHECKOUT';

function formatTimeWib(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return (
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d) + ' WIB'
    );
  } catch {
    return '';
  }
}

function formatShortDate(dateStr: string | null): string {
  if (!dateStr) return '—';
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(dt);
  } catch {
    return dateStr;
  }
}

export const EmployeeTodayMovementsCard: React.FC<EmployeeTodayMovementsCardProps> = ({
  data,
  loading,
  onOpenTasksTab,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<MovementTab>('PENDING_CHECKIN');

  const pendingList = data?.pending_checkin || [];
  const checkedInList = data?.checked_in_today || [];
  const checkoutList = data?.checkout_today || [];
  const readyGroups = data?.ready_rooms_by_type || [];
  const totalReadyRooms =
    data?.counts?.total_ready_rooms ??
    readyGroups.reduce((acc, g) => acc + g.ready_count, 0);

  const currentItems = useMemo(() => {
    if (activeTab === 'PENDING_CHECKIN') return pendingList;
    if (activeTab === 'CHECKED_IN') return checkedInList;
    return checkoutList;
  }, [activeTab, pendingList, checkedInList, checkoutList]);

  // Ringkasan jumlah per Tipe Kamar pada tab yang sedang aktif
  const roomTypeBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of currentItems) {
      const rt = item.room_type_name || 'Kamar Standard';
      map.set(rt, (map.get(rt) || 0) + 1);
    }
    return Array.from(map.entries());
  }, [currentItems]);

  const dirtyPendingCount = useMemo(() => {
    return pendingList.filter(
      (i) =>
        i.room_id != null &&
        ['VACANT_DIRTY', 'OCCUPIED_DIRTY'].includes(String(i.room_status || '').toUpperCase())
    ).length;
  }, [pendingList]);

  return (
    <div className="space-y-3">
      {/* KARTU 1: PERGERAKAN TAMU HARI INI */}
      <div className="bg-white border border-neutral-200/90 rounded-2xl p-3.5 shadow-xs space-y-3">
        {/* Header Kartu */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#1b4332]" />
              <h4 className="text-[11px] font-extrabold text-neutral-800 uppercase tracking-wider">
                Pergerakan Tamu Hari Ini
              </h4>
            </div>
            <p className="text-[10px] text-neutral-500 mt-0.5">
              Pantau rencana kedatangan, kamar masuk, & tamu check-out
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {data?.business_date && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-[#1b4332] bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-md">
                <Calendar className="w-3 h-3" />
                <span>{formatShortDate(data.business_date)}</span>
              </span>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="p-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-600 transition cursor-pointer"
                title="Segarkan data tamu & kamar"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Alert Peringatan jika ada kamar rencana check-in hari ini yang masih kotor */}
        {dirtyPendingCount > 0 && (
          <div
            onClick={onOpenTasksTab}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] cursor-pointer hover:bg-amber-100/70 transition"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="font-semibold leading-snug">
                <strong>{dirtyPendingCount} kamar</strong> tamu rencana masuk hari ini masih berstatus <strong>Kotor</strong>.
              </span>
            </div>
            {onOpenTasksTab && (
              <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-extrabold underline text-amber-800">
                <span>Cek Tugas</span>
                <ArrowRight className="w-3 h-3" />
              </span>
            )}
          </div>
        )}

        {/* Segmented 3-Tab Selector */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-stone-100 rounded-xl border border-neutral-200/80">
          <button
            type="button"
            onClick={() => setActiveTab('PENDING_CHECKIN')}
            className={`py-2 px-1.5 rounded-lg text-center transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
              activeTab === 'PENDING_CHECKIN'
                ? 'bg-[#1b4332] text-white shadow-xs'
                : 'text-neutral-600 hover:text-neutral-900 hover:bg-white/60'
            }`}
          >
            <div className="flex items-center gap-1">
              <LogIn className="w-3 h-3" />
              <span className="text-[10px] font-bold leading-none">Belum Check-in</span>
            </div>
            <span
              className={`text-xs font-extrabold px-1.5 py-0.2 rounded-full mt-0.5 ${
                activeTab === 'PENDING_CHECKIN'
                  ? 'bg-[#d4af37] text-neutral-950'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {pendingList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CHECKED_IN')}
            className={`py-2 px-1.5 rounded-lg text-center transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
              activeTab === 'CHECKED_IN'
                ? 'bg-[#1b4332] text-white shadow-xs'
                : 'text-neutral-600 hover:text-neutral-900 hover:bg-white/60'
            }`}
          >
            <div className="flex items-center gap-1">
              <UserCheck className="w-3 h-3" />
              <span className="text-[10px] font-bold leading-none">Sudah Check-in</span>
            </div>
            <span
              className={`text-xs font-extrabold px-1.5 py-0.2 rounded-full mt-0.5 ${
                activeTab === 'CHECKED_IN'
                  ? 'bg-[#d4af37] text-neutral-950'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {checkedInList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CHECKOUT')}
            className={`py-2 px-1.5 rounded-lg text-center transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
              activeTab === 'CHECKOUT'
                ? 'bg-[#1b4332] text-white shadow-xs'
                : 'text-neutral-600 hover:text-neutral-900 hover:bg-white/60'
            }`}
          >
            <div className="flex items-center gap-1">
              <LogOut className="w-3 h-3" />
              <span className="text-[10px] font-bold leading-none">Check-out</span>
            </div>
            <span
              className={`text-xs font-extrabold px-1.5 py-0.2 rounded-full mt-0.5 ${
                activeTab === 'CHECKOUT'
                  ? 'bg-[#d4af37] text-neutral-950'
                  : 'bg-sky-100 text-sky-800'
              }`}
            >
              {checkoutList.length}
            </span>
          </button>
        </div>

        {/* Ringkasan Tipe Kamar pada Tab Aktif */}
        {roomTypeBreakdown.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            <span className="text-[10px] font-bold text-neutral-400 uppercase">Tipe:</span>
            {roomTypeBreakdown.map(([rtName, count]) => (
              <span
                key={rtName}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-stone-100 border border-neutral-200 text-[10px] font-semibold text-neutral-700"
              >
                <span>{rtName}:</span>
                <strong className="text-[#1b4332]">{count}</strong>
              </span>
            ))}
          </div>
        )}

        {/* Daftar Tamu & Kamar */}
        {loading && !data ? (
          <div className="py-8 text-center text-xs text-neutral-400">
            Memuat data pergerakan tamu hari ini...
          </div>
        ) : currentItems.length === 0 ? (
          <div className="py-6 px-4 text-center rounded-xl bg-stone-50 border border-dashed border-neutral-200">
            <p className="text-xs font-semibold text-neutral-600">
              {activeTab === 'PENDING_CHECKIN'
                ? 'Tidak ada antrean tamu yang belum check-in hari ini.'
                : activeTab === 'CHECKED_IN'
                ? 'Belum ada tamu yang tercatat check-in hari ini.'
                : 'Tidak ada jadwal tamu check-out untuk hari ini.'}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">
              Data otomatis disinkronkan dengan resepsionis Front Office.
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
            {currentItems.map((item) => {
              const roomStatusUpper = String(item.room_status || '').toUpperCase();
              const isRoomDirty =
                roomStatusUpper === 'VACANT_DIRTY' || roomStatusUpper === 'OCCUPIED_DIRTY';
              const isRoomReady =
                roomStatusUpper === 'VACANT_CLEAN' ||
                roomStatusUpper === 'INSPECTED' ||
                roomStatusUpper === 'OCCUPIED_CLEAN';
              const isDayUse = String(item.stay_type || '').toUpperCase() === 'DAY_USE';

              return (
                <div
                  key={item.reservation_id}
                  className={`p-2.5 rounded-xl border transition flex flex-col gap-1.5 ${
                    item.urgent_fo_ping || item.checkout_state === 'PRE_CHECKOUT_CHECK'
                      ? 'bg-rose-50/70 border-rose-300'
                      : 'bg-stone-50/70 border-neutral-200/90'
                  }`}
                >
                  {/* Baris 1: Nomor Kamar + Tipe Kamar + Status Kesiapan/Checkout */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {item.room_number ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1b4332] text-[#d4af37] font-mono font-extrabold text-[11px] shrink-0 shadow-2xs">
                          <DoorOpen className="w-3 h-3" />
                          <span>Kamar {item.room_number}</span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[10px] shrink-0">
                          Belum Pilih Kamar
                        </span>
                      )}
                      <span className="text-xs font-bold text-neutral-800 truncate">
                        {item.room_type_name}
                      </span>
                    </div>

                    {/* Badge Kanan sesuai Tab */}
                    <div className="shrink-0">
                      {activeTab === 'PENDING_CHECKIN' && (
                        <>
                          {item.urgent_fo_ping ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse">
                              <Zap className="w-3 h-3" />
                              <span>FO Tunggu Check-in</span>
                            </span>
                          ) : !item.room_id ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-200 text-neutral-700 text-[10px] font-semibold">
                              <Clock className="w-3 h-3" />
                              <span>Menunggu Assign FO</span>
                            </span>
                          ) : isRoomDirty ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-bold">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Kamar Kotor</span>
                            </span>
                          ) : isRoomReady ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Kamar Siap</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 text-[10px] font-semibold">
                              {item.room_status || 'Terjadwal'}
                            </span>
                          )}
                        </>
                      )}

                      {activeTab === 'CHECKED_IN' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Masuk {formatTimeWib(item.checked_in_at) || 'Hari Ini'}</span>
                        </span>
                      )}

                      {activeTab === 'CHECKOUT' && (
                        <>
                          {item.checkout_state === 'PRE_CHECKOUT_CHECK' ? (
                            <button
                              type="button"
                              onClick={onOpenTasksTab}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold animate-pulse cursor-pointer"
                            >
                              <BellRing className="w-3 h-3" />
                              <span>Periksa Kamar Sekarang</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          ) : item.checkout_state === 'DUE_OUT' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                              <Clock className="w-3 h-3" />
                              <span>Rencana Keluar Hari Ini</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 text-[10px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Checkout {formatTimeWib(item.checked_out_at)}</span>
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Baris 2: Nama Tamu & Info Menginap */}
                  <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-600">
                    <div className="font-semibold text-neutral-900 truncate">
                      {item.guest_name}
                      {item.bid && (
                        <span className="ml-1.5 font-mono text-[10px] font-normal text-neutral-400">
                          #{item.bid}
                        </span>
                      )}
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5 text-[10px] text-neutral-500 font-medium">
                      {isDayUse ? (
                        <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 font-bold">
                          Day Use
                        </span>
                      ) : (
                        <span>{item.nights} Malam</span>
                      )}
                      <span>•</span>
                      <span>
                        {formatShortDate(item.check_in)} – {formatShortDate(item.check_out)}
                      </span>
                    </div>
                  </div>

                  {/* Baris 3 Opsional: Status Kebersihan Pasca-Checkout pada Tab Checkout */}
                  {activeTab === 'CHECKOUT' && item.checkout_state === 'CHECKED_OUT' && item.room_id && (
                    <div className="flex items-center justify-between pt-1 border-t border-neutral-200/70 text-[10px]">
                      <span className="text-neutral-500">Status Kamar Pasca-Checkout:</span>
                      {isRoomDirty ? (
                        <button
                          type="button"
                          onClick={onOpenTasksTab}
                          className="font-bold text-rose-700 hover:underline cursor-pointer inline-flex items-center gap-1"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          <span>Kotor (Perlu Dibersihkan)</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      ) : (
                        <span className="font-bold text-emerald-700 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Sudah Bersih / Siap</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* KARTU 2: KETERSEDIAAN KAMAR HARI INI (SIAP JUAL / READY SAJA) */}
      <div className="bg-white border border-neutral-200/90 rounded-2xl p-3.5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <BedDouble className="w-3.5 h-3.5 text-[#1b4332]" />
              <h4 className="text-[11px] font-extrabold text-neutral-800 uppercase tracking-wider">
                Ketersediaan Kamar Hari Ini
              </h4>
            </div>
            <p className="text-[10px] text-neutral-500 mt-0.5">
              Kamar bersih siap jual / ready (di luar kamar kotor & OO)
            </p>
          </div>

          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{totalReadyRooms} Kamar Ready</span>
          </span>
        </div>

        {loading && !data ? (
          <div className="py-6 text-center text-xs text-neutral-400">
            Memuat daftar kamar siap jual...
          </div>
        ) : readyGroups.length === 0 ? (
          <div className="py-5 px-4 text-center rounded-xl bg-stone-50 border border-dashed border-neutral-200">
            <p className="text-xs font-semibold text-neutral-600">
              Belum ada kamar berstatus Ready / Siap Jual saat ini.
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">
              Kamar yang selesai dibersihkan (Vacant Clean) akan otomatis tampil di sini.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {readyGroups.map((grp) => (
              <div
                key={`${grp.room_type_id ?? 'null'}-${grp.room_type_name}`}
                className="p-2.5 rounded-xl bg-stone-50/80 border border-neutral-200/80 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-900">
                    {grp.room_type_name}
                  </span>
                  <span className="text-[10px] font-extrabold text-[#1b4332] bg-emerald-100/80 border border-emerald-200 px-2 py-0.5 rounded-md">
                    {grp.ready_count} Ready
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {grp.rooms.map((rm) => (
                    <span
                      key={rm.room_id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1b4332] text-white font-mono text-[11px] font-bold shadow-2xs border border-[#d4af37]/30"
                      title={`${grp.room_type_name} - Kamar ${rm.room_number} (Siap Jual)`}
                    >
                      <DoorOpen className="w-3 h-3 text-[#d4af37]" />
                      <span>{rm.room_number}</span>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
