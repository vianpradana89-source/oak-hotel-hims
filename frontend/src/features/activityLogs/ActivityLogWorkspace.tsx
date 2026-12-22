import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  Download,
  RefreshCw,
  Calendar,
  X,
  ChevronLeft,
  ChevronRight,
  History,
  FileText,
} from 'lucide-react';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

export interface ActivityLogItem {
  id: string;
  property_id: number;
  user_id: number | null;
  user_name: string;
  user_role: string;
  action_type: 'CREATE' | 'UPDATE' | 'DELETE' | 'APPROVAL' | 'STATUS_CHANGE' | 'AUTH';
  action_label: string;
  entity_type: string;
  reference_no: string | null;
  description: string;
  before_data: Record<string, any> | null;
  after_data: Record<string, any> | null;
  metadata: Record<string, any> | null;
  created_at: string;
  formatted_time: string;
}

interface ActivityLogWorkspaceProps {
  propertyId: number;
  propertyName?: string;
  currentUserName?: string;
  currentUserRole?: string;
}

const ACTION_FILTER_OPTIONS = [
  { value: 'ALL', label: 'Semua Aksi' },
  { value: 'CREATE', label: 'Dibuat' },
  { value: 'UPDATE', label: 'Diubah' },
  { value: 'DELETE', label: 'Dihapus' },
  { value: 'APPROVAL', label: 'Disetujui / Ditolak' },
  { value: 'STATUS_CHANGE', label: 'Check-in / Check-out / Status' },
  { value: 'AUTH', label: 'Login & Absensi' },
];

const ENTITY_FILTER_OPTIONS = [
  { value: 'ALL', label: 'Semua Entitas' },
  { value: 'Booking', label: 'Booking (Kalender & Kamar)' },
  { value: 'Transaksi & Folio', label: 'Transaksi & Folio' },
  { value: 'Purchase Order', label: 'Purchase Order (PO)' },
  { value: 'Persediaan & Stok', label: 'Persediaan & Stok' },
  { value: 'POS & Minibar', label: 'POS & Minibar' },
  { value: 'Akuntansi', label: 'Akuntansi' },
  { value: 'Housekeeping', label: 'Housekeeping' },
  { value: 'HRD & Absensi', label: 'HRD & Absensi' },
  { value: 'Master Kamar', label: 'Master Kamar' },
  { value: 'Pengaturan', label: 'Pengaturan' },
];

function getActionBadgeStyle(actionType: string, actionLabel: string): string {
  const lbl = (actionLabel || '').toLowerCase();
  if (actionType === 'DELETE' || lbl.includes('hapus') || lbl.includes('batal')) {
    return 'bg-rose-100 text-rose-700 border-rose-200';
  }
  if (actionType === 'CREATE' || lbl.includes('buat')) {
    return 'bg-emerald-100 text-emerald-700 border-emerald-200';
  }
  if (lbl.includes('tolak')) {
    return 'bg-amber-100 text-amber-800 border-amber-200';
  }
  if (actionType === 'APPROVAL' || lbl.includes('setuju')) {
    return 'bg-purple-100 text-purple-700 border-purple-200';
  }
  if (actionType === 'STATUS_CHANGE' || lbl.includes('check-in') || lbl.includes('check-out')) {
    return 'bg-teal-100 text-teal-700 border-teal-200';
  }
  if (actionType === 'AUTH') {
    return 'bg-slate-100 text-slate-700 border-slate-200';
  }
  return 'bg-blue-100 text-blue-700 border-blue-200';
}

export const ActivityLogWorkspace: React.FC<ActivityLogWorkspaceProps> = ({
  propertyId,
}) => {
  const [items, setItems] = useState<ActivityLogItem[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [search, setSearch] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [entityFilter, setEntityFilter] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const limit = 50;

  const [selectedLog, setSelectedLog] = useState<ActivityLogItem | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({
        property_id: String(propertyId || 1),
        page: String(page),
        limit: String(limit),
      });
      if (debouncedSearch) qs.set('search', debouncedSearch);
      if (actionFilter !== 'ALL') qs.set('action_type', actionFilter);
      if (entityFilter !== 'ALL') qs.set('entity_type', entityFilter);
      if (startDate) qs.set('start_date', startDate);
      if (endDate) qs.set('end_date', endDate);

      const res = await authenticatedFetch(`/api/activity-logs?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        throw new Error(json.message || json.error || 'Gagal memuat Log Aktivitas');
      }
      setItems(Array.isArray(json.items) ? json.items : []);
      setTotal(Number(json.total || 0));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat data Log Aktivitas');
    } finally {
      setLoading(false);
    }
  }, [propertyId, page, limit, debouncedSearch, actionFilter, entityFilter, startDate, endDate]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleExportExcel = async () => {
    try {
      setExporting(true);
      const qs = new URLSearchParams({
        property_id: String(propertyId || 1),
        page: '1',
        limit: '1500',
      });
      if (debouncedSearch) qs.set('search', debouncedSearch);
      if (actionFilter !== 'ALL') qs.set('action_type', actionFilter);
      if (entityFilter !== 'ALL') qs.set('entity_type', entityFilter);
      if (startDate) qs.set('start_date', startDate);
      if (endDate) qs.set('end_date', endDate);

      const res = await authenticatedFetch(`/api/activity-logs?${qs.toString()}`);
      const json = await res.json();
      const rows: ActivityLogItem[] = Array.isArray(json.items) ? json.items : items;

      const escapeCsv = (val: any) => {
        const s = String(val ?? '').replace(/"/g, '""');
        return `"${s}"`;
      };

      const headers = ['Pengguna', 'Role', 'Jenis Aksi', 'Entitas', 'No. Referensi', 'Deskripsi', 'Waktu'];
      const csvLines = [
        headers.map(escapeCsv).join(','),
        ...rows.map((r) =>
          [
            r.user_name,
            r.user_role,
            r.action_label,
            r.entity_type,
            r.reference_no || '-',
            r.description,
            r.formatted_time,
          ]
            .map(escapeCsv)
            .join(',')
        ),
      ];

      const csvContent = '\uFEFF' + csvLines.join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `Log-Aktivitas-OAK-HIMS-${dateStamp}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      alert('Gagal mengekspor data Log Aktivitas');
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const hasActiveFilter =
    Boolean(search.trim()) ||
    actionFilter !== 'ALL' ||
    entityFilter !== 'ALL' ||
    Boolean(startDate) ||
    Boolean(endDate);

  return (
    <div className="laporan-workspace space-y-4 min-w-0">
      {/* Top Page Header (Matching Gambar 3 & Gambar 4 Reference) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-900/10 text-[#123524] flex items-center justify-center shrink-0 mt-0.5">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 leading-tight">
              Log Aktivitas
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Jejak audit terpadu seluruh aktivitas pengguna di setiap modul operasional OAK HIMS.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={exporting || items.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1b4332] hover:bg-[#123524] text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>{exporting ? 'Mengekspor...' : 'Export Excel'}</span>
          </button>
        </div>
      </div>

      {/* Main Card Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Filter Bar (1-Row Responsive Grid Matching Gambar 1) */}
        <div className="p-4 border-b border-slate-100 bg-slate-50/40">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* 1. Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari pengguna, tamu, BID, PO..."
                className="w-full pl-9 pr-8 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* 2. Semua Aksi Dropdown */}
            <div>
              <select
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 cursor-pointer"
              >
                {ACTION_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Semua Entitas Dropdown */}
            <div>
              <select
                value={entityFilter}
                onChange={(e) => {
                  setEntityFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 cursor-pointer"
              >
                {ENTITY_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 4. Start Date */}
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                title="Dari Tanggal"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            {/* 5. End Date */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setPage(1);
                  }}
                  title="Sampai Tanggal"
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setActionFilter('ALL');
                    setEntityFilter('ALL');
                    setStartDate('');
                    setEndDate('');
                    setPage(1);
                  }}
                  title="Reset Filter"
                  className="px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition cursor-pointer shrink-0"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="px-5 py-3 bg-rose-50 border-b border-rose-200 text-rose-700 text-xs font-medium flex items-center justify-between">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => void loadLogs()}
              className="underline font-bold cursor-pointer"
            >
              Muat ulang
            </button>
          </div>
        )}

        {/* Activity Log Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3.5 px-4 whitespace-nowrap">Pengguna</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Role</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Jenis Aksi</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Entitas</th>
                <th className="py-3.5 px-4">Deskripsi</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Waktu</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    Memuat riwayat Log Aktivitas...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    Tidak ada riwayat aktivitas yang sesuai dengan filter pencarian.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelectedLog(item)}
                    className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                  >
                    {/* 1. Pengguna */}
                    <td className="py-3.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                      {item.user_name}
                    </td>

                    {/* 2. Role Badge */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200/80">
                        {item.user_role}
                      </span>
                    </td>

                    {/* 3. Jenis Aksi Badge */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getActionBadgeStyle(
                          item.action_type,
                          item.action_label
                        )}`}
                      >
                        {item.action_label}
                      </span>
                    </td>

                    {/* 4. Entitas */}
                    <td className="py-3.5 px-3 font-medium text-slate-700 whitespace-nowrap">
                      {item.entity_type}
                    </td>

                    {/* 5. Deskripsi */}
                    <td className="py-3.5 px-4 text-slate-700 max-w-xl">
                      <div className="line-clamp-1" title={item.description}>
                        {item.description}
                      </div>
                    </td>

                    {/* 6. Waktu */}
                    <td className="py-3.5 px-4 text-right text-slate-600 font-medium whitespace-nowrap">
                      {item.formatted_time}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 bg-slate-50/60 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <div>
            Menampilkan{' '}
            <span className="font-bold text-slate-700">
              {items.length > 0 ? (page - 1) * limit + 1 : 0}
            </span>{' '}
            –{' '}
            <span className="font-bold text-slate-700">
              {Math.min(page * limit, total)}
            </span>{' '}
            dari <span className="font-bold text-slate-700">{total}</span> aktivitas
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Sebelumnya</span>
              </button>
              <span className="px-2 font-semibold text-slate-700">
                Hal {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <span>Berikutnya</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Activity Detail Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#123524] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#E6C786]" />
                <h3 className="text-sm font-bold">Rincian Log Aktivitas</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Pengguna</div>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedLog.user_name}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Role / Jabatan</div>
                  <div className="mt-0.5">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                      {selectedLog.user_role}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Jenis Aksi</div>
                  <div className="mt-0.5">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getActionBadgeStyle(
                        selectedLog.action_type,
                        selectedLog.action_label
                      )}`}
                    >
                      {selectedLog.action_label}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Entitas / Modul</div>
                  <div className="font-bold text-slate-800 mt-0.5">{selectedLog.entity_type}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400">No. Referensi</div>
                  <div className="font-mono font-bold text-emerald-800 mt-0.5">
                    {selectedLog.reference_no || '-'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Waktu (WIB)</div>
                  <div className="font-semibold text-slate-700 mt-0.5">
                    {selectedLog.formatted_time}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Deskripsi Aktivitas Lengkap
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 font-medium leading-relaxed">
                  {selectedLog.description}
                </div>
              </div>

              {selectedLog.after_data && Object.keys(selectedLog.after_data).length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Rincian Data Tercatat
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-900 text-emerald-300 text-[11px] font-mono overflow-x-auto max-h-48">
                    {JSON.stringify(selectedLog.after_data, null, 2)}
                  </pre>
                </div>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="px-4 py-1.5 rounded-xl bg-[#1b4332] text-white text-xs font-bold hover:bg-[#123524] cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
