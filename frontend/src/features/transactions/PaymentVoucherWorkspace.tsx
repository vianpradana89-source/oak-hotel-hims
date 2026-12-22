import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { authenticatedFetch } from '../../lib/authenticatedFetch';
import { useAuth } from '../auth/AuthContext';
import { addHotelDays, hotelDateFromInstant } from '../calendar/calendarDates';
import { buildTransactionAttachmentFilePath } from '../common/securePrivateMedia';
import { AttachmentMiniThumb } from '../common/AttachmentMiniThumb';
import { CopyCodeButton } from '../common/CopyCodeButton';
import {
  AddPayableOrReceivableModal,
  ConfirmDeleteModal,
  SettlePaymentModal,
} from '../reports/laporan/akuntansiModals';
import { downloadExportXml } from '../reports/laporan/exportLaporan';
import { IconCreditCard, IconSearch } from '../reports/laporan/LaporanIcons';
import type { AccountingPayableItem } from '../reports/laporan/laporanTypes';
import { formatIdr } from '../reports/laporan/laporanUi';
import { clearLaporanWorkspaceCache } from '../reports/laporan/useLaporanWorkspace';
import { PaymentProofModal } from './PaymentProofModal';
import { PurchaseItemsSummaryModal } from './PurchaseItemsSummaryModal';

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function formatMediumDateId(ymd: string | null | undefined): string {
  if (!ymd) return '-';
  const parts = String(ymd).slice(0, 10).split('-');
  if (parts.length !== 3) return String(ymd);
  const day = parseInt(parts[2], 10);
  const monthIdx = parseInt(parts[1], 10) - 1;
  return `${day} ${MONTH_SHORT_ID[monthIdx] || parts[1]} ${parts[0]}`;
}

function firstOfMonth(hotelDate: string): string {
  const [y, m] = hotelDate.split('-');
  return `${y}-${m}-01`;
}

type VoucherFilterColKey = 'supplier' | 'jenis' | 'lokasi';
type VoucherDatePreset = 'all' | 'today' | 'last7' | 'this_month' | 'last_month' | 'custom';
type VoucherStatusFilter = 'UNPAID' | 'PARTIAL' | 'PAID';

function getPayableJenisLabel(item: AccountingPayableItem): string {
  if (item.source === 'HIMS_PURCHASE' && item.tx_type === 'EXPENSE') return 'Pengeluaran';
  if (item.source === 'HIMS_PURCHASE') return 'Pembelian';
  return 'Hutang Manual';
}

function getPayableLokasiLabel(item: AccountingPayableItem): string {
  const code = String(item.warehouse_code || '—').trim();
  return code || '—';
}

// Fast in-memory cache per propertyId so switching back and forth is 0ms
const voucherPayablesCache = new Map<
  number,
  {
    items: AccountingPayableItem[];
    total_amount: number;
    paid_total: number;
    unpaid_total: number;
    unpaid_count: number;
  }
>();

export function clearPaymentVoucherCache(): void {
  voucherPayablesCache.clear();
}

interface VoucherColumnFilterThProps {
  label: string;
  colKey: VoucherFilterColKey;
  allValues: string[];
  selectedValues: Set<string> | null;
  onApply: (colKey: VoucherFilterColKey, next: Set<string> | null) => void;
  sortDir?: 'asc' | 'desc' | null;
  onSortChange?: (colKey: VoucherFilterColKey, dir: 'asc' | 'desc' | null) => void;
  align?: 'left' | 'center';
}

const VoucherColumnFilterTh: React.FC<VoucherColumnFilterThProps> = ({
  label,
  colKey,
  allValues,
  selectedValues,
  onApply,
  sortDir,
  onSortChange,
  align = 'left',
}) => {
  const [open, setOpen] = useState(false);
  const [fixedPos, setFixedPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [searchText, setSearchText] = useState('');
  const [draft, setDraft] = useState<Set<string>>(() => new Set(allValues));
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const isFiltered = selectedValues !== null && selectedValues.size < allValues.length;

  useEffect(() => {
    if (open) {
      setSearchText('');
      setDraft(selectedValues === null ? new Set(allValues) : new Set(selectedValues));
    }
  }, [open, selectedValues, allValues]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const visibleOptions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return allValues;
    return allValues.filter((v) => v.toLowerCase().includes(q));
  }, [allValues, searchText]);

  const toggleOption = (val: string) => {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(val)) next.delete(val);
      else next.add(val);
      return next;
    });
  };

  const selectAllVisible = () => {
    setDraft((prev) => {
      const next = new Set(prev);
      for (const v of visibleOptions) next.add(v);
      return next;
    });
  };

  const clearAllVisible = () => {
    setDraft((prev) => {
      const next = new Set(prev);
      for (const v of visibleOptions) next.delete(v);
      return next;
    });
  };

  const handleConfirm = () => {
    if (draft.size >= allValues.length) {
      onApply(colKey, null);
    } else {
      onApply(colKey, new Set(draft));
    }
    setOpen(false);
  };

  return (
    <th
      className={`py-3 px-3.5 font-semibold bg-[#123524] relative select-none ${
        align === 'center' ? 'text-center' : 'text-left'
      }`}
    >
      <div
        ref={popoverRef}
        className={`inline-flex items-center gap-1.5 ${align === 'center' ? 'justify-center' : ''}`}
      >
        <span>{label}</span>
        <button
          type="button"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const popW = 256;
            const nextLeft = Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12));
            setFixedPos({ top: rect.bottom + 6, left: nextLeft });
            setOpen((o) => !o);
          }}
          title={`Filter / Urutkan ${label}`}
          className={`inline-flex items-center justify-center w-5 h-5 rounded transition cursor-pointer ${
            isFiltered || sortDir
              ? 'bg-[#E6C786] text-[#123524] shadow-2xs'
              : 'text-emerald-200/80 hover:bg-emerald-900 hover:text-white'
          }`}
        >
          <svg
            className="w-3 h-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
          >
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
        </button>

        {open && (
          <div
            style={{ top: fixedPos.top, left: fixedPos.left }}
            className="fixed z-50 w-64 rounded-xl bg-white border border-slate-200 shadow-xl p-3 text-left font-normal normal-case tracking-normal text-slate-700"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
              <button
                type="button"
                onClick={selectAllVisible}
                className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
              >
                Pilih semua ({allValues.length} opsi)
              </button>
              <button
                type="button"
                onClick={clearAllVisible}
                className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
              >
                Kosongkan
              </button>
            </div>

            <div className="relative mb-2">
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={`Cari ${label.toLowerCase()}...`}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-emerald-700 bg-slate-50/60 text-slate-800"
              />
            </div>

            <div className="max-h-48 overflow-y-auto divide-y divide-slate-50 border border-slate-100 rounded-lg p-1 bg-slate-50/30">
              {visibleOptions.length === 0 ? (
                <div className="py-4 text-center text-[11px] text-slate-400">Tidak ada hasil</div>
              ) : (
                visibleOptions.map((val) => {
                  const checked = draft.has(val);
                  return (
                    <label
                      key={val}
                      className="flex items-center gap-2 px-2 py-1.5 text-xs text-slate-700 hover:bg-emerald-50/60 rounded cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOption(val)}
                        className="rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                      />
                      <span className="truncate font-medium" title={val}>
                        {val || '—'}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            {onSortChange && (
              <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Urutkan:
                </span>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSortChange(colKey, sortDir === 'asc' ? null : 'asc')}
                    className={`px-2 py-1 rounded text-[11px] font-semibold border transition cursor-pointer ${
                      sortDir === 'asc'
                        ? 'bg-[#123524] text-white border-[#123524]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    ↑ A-Z
                  </button>
                  <button
                    type="button"
                    onClick={() => onSortChange(colKey, sortDir === 'desc' ? null : 'desc')}
                    className={`px-2 py-1 rounded text-[11px] font-semibold border transition cursor-pointer ${
                      sortDir === 'desc'
                        ? 'bg-[#123524] text-white border-[#123524]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    ↓ Z-A
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 mt-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="px-3 py-1 rounded-lg text-xs font-semibold bg-[#123524] text-white hover:bg-emerald-900 cursor-pointer"
              >
                Oke
              </button>
            </div>
          </div>
        )}
      </div>
    </th>
  );
};

async function printPaymentVoucherDocument(
  item: AccountingPayableItem,
  propertyName = 'OAK LAWANG HIMS'
) {
  let detailLines: Array<{
    item_name: string;
    quantity: number;
    unit: string;
    unit_price: number;
    line_total: number;
  }> = [];

  try {
    const res = await authenticatedFetch(
      `/api/reports/accounting/payables/${encodeURIComponent(item.id)}/items`
    );
    const json = await res.json().catch(() => null);
    if (res.ok && json?.status === 'SUCCESS' && Array.isArray(json.data?.items)) {
      detailLines = json.data.items;
    }
  } catch {
    // fallback if items endpoint fails
  }

  if (detailLines.length === 0) {
    detailLines = [
      {
        item_name: item.notes || getPayableJenisLabel(item),
        quantity: 1,
        unit: 'PAKET',
        unit_price: item.total_amount,
        line_total: item.total_amount,
      },
    ];
  }

  const effApproval = item.status === 'PAID' ? 'APPROVED' : item.approval_status || 'APPROVED';
  const approvalLabel =
    effApproval === 'APPROVED'
      ? 'DISETUJUI (APPROVED)'
      : effApproval === 'REJECTED'
      ? 'DITOLAK (REJECTED)'
      : 'MENUNGGU PERSETUJUAN';
  const statusLabel =
    item.status === 'PAID'
      ? 'LUNAS (PAID)'
      : item.status === 'PARTIAL'
      ? 'DIBAYAR SEBAGIAN (PARTIAL)'
      : 'BELUM DIBAYAR (UNPAID)';

  const escapeHtml = (str: string) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const rowsHtml = detailLines
    .map(
      (line, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td>${escapeHtml(line.item_name)}</td>
        <td style="text-align:center;">${line.quantity} ${escapeHtml(line.unit)}</td>
        <td style="text-align:right;">${escapeHtml(formatIdr(line.unit_price))}</td>
        <td style="text-align:right;font-weight:700;">${escapeHtml(formatIdr(line.line_total))}</td>
      </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Voucher Pembayaran — ${escapeHtml(item.transaction_no)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Arial, sans-serif;
      color: #1e293b;
      margin: 0;
      padding: 24px;
      font-size: 12px;
    }
    .voucher-box {
      max-width: 820px;
      margin: 0 auto;
      border: 2px solid #123524;
      border-radius: 10px;
      padding: 24px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #123524;
      padding-bottom: 14px;
      margin-bottom: 16px;
    }
    .brand {
      font-size: 18px;
      font-weight: 800;
      color: #123524;
      letter-spacing: 0.5px;
    }
    .doc-title {
      font-size: 16px;
      font-weight: 800;
      color: #123524;
      text-align: right;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-bottom: 16px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 16px;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      padding: 3px 0;
    }
    .meta-label { color: #64748b; font-weight: 600; }
    .meta-val { font-weight: 700; color: #0f172a; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
    }
    th {
      background: #123524;
      color: #ffffff;
      padding: 8px 10px;
      font-size: 11px;
      text-transform: uppercase;
      text-align: left;
    }
    td {
      padding: 8px 10px;
      border-bottom: 1px solid #e2e8f0;
    }
    .totals {
      width: 320px;
      margin-left: auto;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 14px;
      background: #fdfbf7;
      margin-bottom: 24px;
    }
    .sign-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      margin-top: 28px;
      text-align: center;
    }
    .sign-box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 8px;
    }
    .sign-role {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      color: #475569;
      margin-bottom: 48px;
    }
    .sign-line {
      border-top: 1px solid #94a3b8;
      padding-top: 4px;
      font-weight: 700;
      font-size: 11px;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="max-width:820px;margin:0 auto 12px auto;text-align:right;">
    <button onclick="window.print()" style="background:#123524;color:#E6C786;border:none;padding:8px 16px;border-radius:6px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:6px;">
      <svg style="width:14px;height:14px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/></svg>
      <span>Cetak Voucher Pembayaran</span>
    </button>
  </div>
  <div class="voucher-box">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(propertyName)}</div>
        <div style="color:#64748b;font-size:11px;margin-top:2px;">Dokumen Resmi Pengeluaran Kas / Bank Hotel</div>
      </div>
      <div>
        <div class="doc-title">VOUCHER PEMBAYARAN</div>
        <div style="text-align:right;font-family:monospace;font-weight:700;font-size:13px;margin-top:2px;">
          No: ${escapeHtml(item.transaction_no)}
        </div>
      </div>
    </div>

    <div class="meta-grid">
      <div>
        <div class="meta-row"><span class="meta-label">Dibayarkan Kepada:</span><span class="meta-val">${escapeHtml(item.supplier_name)}</span></div>
        <div class="meta-row"><span class="meta-label">Jenis Voucher:</span><span class="meta-val">${escapeHtml(getPayableJenisLabel(item))}</span></div>
        <div class="meta-row"><span class="meta-label">Lokasi / Departemen:</span><span class="meta-val">${escapeHtml(getPayableLokasiLabel(item))}</span></div>
        <div class="meta-row"><span class="meta-label">Diajukan Oleh:</span><span class="meta-val">${escapeHtml(item.requested_by || 'Staff')}</span></div>
      </div>
      <div>
        <div class="meta-row"><span class="meta-label">Tanggal Transaksi:</span><span class="meta-val">${escapeHtml(formatMediumDateId(item.tx_date))}</span></div>
        <div class="meta-row"><span class="meta-label">Jatuh Tempo:</span><span class="meta-val">${escapeHtml(formatMediumDateId(item.due_date))}</span></div>
        <div class="meta-row"><span class="meta-label">Rekening Penerima:</span><span class="meta-val">${escapeHtml(
          item.bank_name || item.bank_account
            ? `${item.bank_name || ''} ${item.bank_account || ''} ${item.bank_holder ? `a.n ${item.bank_holder}` : ''}`.trim()
            : '-'
        )}</span></div>
        <div class="meta-row"><span class="meta-label">Status Persetujuan:</span><span class="meta-val">${escapeHtml(approvalLabel)}</span></div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:40px;text-align:center;">No</th>
          <th>Uraian Item / Keterangan Pembayaran</th>
          <th style="width:110px;text-align:center;">Qty</th>
          <th style="width:140px;text-align:right;">Harga Satuan</th>
          <th style="width:150px;text-align:right;">Subtotal</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="totals">
      <div class="meta-row"><span class="meta-label">Total Nilai Voucher:</span><span class="meta-val">${escapeHtml(formatIdr(item.total_amount))}</span></div>
      <div class="meta-row"><span class="meta-label">Sudah Dibayar:</span><span class="meta-val" style="color:#047857;">${escapeHtml(formatIdr(item.paid_amount))}</span></div>
      <div class="meta-row" style="border-top:1px solid #cbd5e1;margin-top:4px;padding-top:6px;">
        <span class="meta-label">Sisa Tagihan:</span>
        <span class="meta-val" style="color:#be123c;font-size:13px;">${escapeHtml(formatIdr(item.remaining_amount))}</span>
      </div>
      <div class="meta-row"><span class="meta-label">Status Pembayaran:</span><span class="meta-val">${escapeHtml(statusLabel)}</span></div>
    </div>

    <div class="sign-grid">
      <div class="sign-box">
        <div class="sign-role">Diajukan Oleh</div>
        <div class="sign-line">${escapeHtml(item.requested_by || 'Purchasing / Staff')}</div>
      </div>
      <div class="sign-box">
        <div class="sign-role">Diperiksa Oleh</div>
        <div class="sign-line">Accounting / AP</div>
      </div>
      <div class="sign-box">
        <div class="sign-role">Disetujui Oleh</div>
        <div class="sign-line">GM / Manajemen</div>
      </div>
      <div class="sign-box">
        <div class="sign-role">Dibayar / Diterima</div>
        <div class="sign-line">${escapeHtml(item.supplier_name)}</div>
      </div>
    </div>
  </div>
  <script>
    window.onload = function() { setTimeout(function() { window.print(); }, 200); };
  </script>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=900,height=720');
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
  }
}

export interface PaymentVoucherWorkspaceProps {
  propertyId: number | null;
  propertyName?: string;
  onNavigateToAkuntansi?: () => void;
  embedded?: boolean;
}

export const PaymentVoucherWorkspace: React.FC<PaymentVoucherWorkspaceProps> = ({
  propertyId,
  propertyName = 'OAK LAWANG HIMS',
  onNavigateToAkuntansi,
  embedded = false,
}) => {
  const { effectiveAccess } = useAuth();
  const effectivePropId = propertyId ?? 1;
  const todayHotelDate = hotelDateFromInstant(new Date());

  // Granular permissions for 'Voucher Pembayaran'
  const voucherPerms = useMemo(() => {
    if (effectiveAccess?.is_platform_super_admin) {
      return { canCreate: true, canEdit: true, canDelete: true, canExport: true };
    }
    const resPerms = effectiveAccess?.effective?.['Voucher Pembayaran'];
    const akuntansiPerms = effectiveAccess?.effective?.['Akuntansi'];
    return {
      canCreate:
        resPerms?.create?.allowed === true || akuntansiPerms?.create?.allowed === true,
      canEdit:
        resPerms?.edit?.allowed === true ||
        resPerms?.approve?.allowed === true ||
        akuntansiPerms?.edit?.allowed === true,
      canDelete:
        resPerms?.delete?.allowed === true || akuntansiPerms?.delete?.allowed === true,
      canExport:
        resPerms?.export?.allowed === true ||
        resPerms?.view?.allowed === true ||
        akuntansiPerms?.export?.allowed === true,
    };
  }, [effectiveAccess]);

  const initialCached = voucherPayablesCache.get(effectivePropId);
  const [items, setItems] = useState<AccountingPayableItem[]>(initialCached?.items || []);
  const [loading, setLoading] = useState<boolean>(!initialCached);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<VoucherStatusFilter>('UNPAID');
  const [datePreset, setDatePreset] = useState<VoucherDatePreset>('all');
  const [customStart, setCustomStart] = useState<string>(() => firstOfMonth(todayHotelDate));
  const [customEnd, setCustomEnd] = useState<string>(todayHotelDate);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pageSize, setPageSize] = useState<'30' | '50' | '100' | 'semua'>('30');
  const [page, setPage] = useState<number>(1);
  const [colFilters, setColFilters] = useState<
    Partial<Record<VoucherFilterColKey, Set<string> | null>>
  >({});
  const [sortSpec, setSortSpec] = useState<{
    colKey: VoucherFilterColKey;
    dir: 'asc' | 'desc';
  } | null>(null);

  // Interactive states & modals
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [showAddPayableModal, setShowAddPayableModal] = useState<boolean>(false);
  const [settleModalItem, setSettleModalItem] = useState<AccountingPayableItem | null>(null);
  const [selectedSummaryPayable, setSelectedSummaryPayable] =
    useState<AccountingPayableItem | null>(null);
  const [selectedProofModal, setSelectedProofModal] = useState<{
    filePath: string | null;
    title: string;
    uploadId?: string | number | null;
  } | null>(null);
  const [confirmDeleteState, setConfirmDeleteState] = useState<{
    title: string;
    description: string;
    endpoint: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState<boolean>(false);

  // Bank popover state
  const [activeBankPopoverPayable, setActiveBankPopoverPayable] =
    useState<AccountingPayableItem | null>(null);
  const [bankPopoverPos, setBankPopoverPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const [bankCopiedField, setBankCopiedField] = useState<string | null>(null);

  const loadPayables = useCallback(
    async (isBackground = false) => {
      if (!isBackground && !voucherPayablesCache.has(effectivePropId)) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);
      try {
        const res = await authenticatedFetch(
          `/api/reports/accounting/payables?property_id=${effectivePropId}`,
          { cache: 'no-store' }
        );
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.status === 'ERROR' || !json?.data) {
          throw new Error(json?.message || 'Gagal memuat daftar Voucher Pembayaran');
        }
        voucherPayablesCache.set(effectivePropId, json.data);
        setItems(json.data.items || []);
      } catch (err: any) {
        setError(err?.message || 'Gagal memuat daftar Voucher Pembayaran');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [effectivePropId]
  );

  useEffect(() => {
    const cached = voucherPayablesCache.get(effectivePropId);
    if (cached) {
      setItems(cached.items);
      setLoading(false);
      void loadPayables(true);
    } else {
      void loadPayables(false);
    }
  }, [effectivePropId, loadPayables]);

  const handleAfterMutation = useCallback(() => {
    clearLaporanWorkspaceCache();
    void loadPayables(true);
  }, [loadPayables]);

  const resolvedDateRange = useMemo((): { start: string; end: string } | null => {
    switch (datePreset) {
      case 'all':
        return null;
      case 'today':
        return { start: todayHotelDate, end: todayHotelDate };
      case 'last7':
        return { start: addHotelDays(todayHotelDate, -6), end: todayHotelDate };
      case 'this_month':
        return { start: firstOfMonth(todayHotelDate), end: todayHotelDate };
      case 'last_month': {
        const lastPrev = addHotelDays(firstOfMonth(todayHotelDate), -1);
        return { start: firstOfMonth(lastPrev), end: lastPrev };
      }
      case 'custom':
        if (!customStart || !customEnd || customStart > customEnd) return null;
        return { start: customStart, end: customEnd };
      default:
        return null;
    }
  }, [datePreset, customStart, customEnd, todayHotelDate]);

  // Date-scoped items (used for KPI cards & status counts)
  const dateScopedItems = useMemo(() => {
    if (!resolvedDateRange) return items;
    const { start, end } = resolvedDateRange;
    return items.filter((it) => {
      const txDate = String(it.tx_date || '').slice(0, 10);
      if (!txDate) return true;
      return txDate >= start && txDate <= end;
    });
  }, [items, resolvedDateRange]);

  // KPI metrics
  const kpiStats = useMemo(() => {
    let pendingApprovalCount = 0;
    let pendingApprovalAmount = 0;
    let unpaidCount = 0;
    let unpaidRemainingAmount = 0;
    let partialCount = 0;
    let paidCount = 0;
    let paidTotalAmount = 0;

    for (const it of dateScopedItems) {
      const effApp = it.status === 'PAID' ? 'APPROVED' : it.approval_status || 'APPROVED';
      if (effApp === 'PENDING_APPROVAL') {
        pendingApprovalCount += 1;
        pendingApprovalAmount += it.remaining_amount;
      }
      if (it.status === 'UNPAID') {
        unpaidCount += 1;
        unpaidRemainingAmount += it.remaining_amount;
      } else if (it.status === 'PARTIAL') {
        partialCount += 1;
        unpaidRemainingAmount += it.remaining_amount;
      } else if (it.status === 'PAID') {
        paidCount += 1;
        paidTotalAmount += it.paid_amount;
      }
    }

    return {
      pendingApprovalCount,
      pendingApprovalAmount,
      unpaidCount,
      partialCount,
      unpaidRemainingAmount,
      paidCount,
      paidTotalAmount,
      allCount: dateScopedItems.length,
    };
  }, [dateScopedItems]);

  // Status + search filtered items (before column checkbox filters)
  const statusAndSearchScoped = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dateScopedItems.filter((it) => {
      if (it.status !== statusFilter) return false;

      if (!q) return true;
      return (
        it.supplier_name.toLowerCase().includes(q) ||
        it.transaction_no.toLowerCase().includes(q) ||
        (it.notes || '').toLowerCase().includes(q) ||
        (it.requested_by || '').toLowerCase().includes(q)
      );
    });
  }, [dateScopedItems, statusFilter, searchQuery]);

  const uniqueColOptions = useMemo(() => {
    const suppliers = new Set<string>();
    const jenisSet = new Set<string>();
    const lokasiSet = new Set<string>();
    for (const it of statusAndSearchScoped) {
      suppliers.add((it.supplier_name || '—').trim() || '—');
      jenisSet.add(getPayableJenisLabel(it));
      lokasiSet.add(getPayableLokasiLabel(it));
    }
    const sortAlpha = (arr: string[]) =>
      arr.sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
    return {
      supplier: sortAlpha(Array.from(suppliers)),
      jenis: sortAlpha(Array.from(jenisSet)),
      lokasi: sortAlpha(Array.from(lokasiSet)),
    };
  }, [statusAndSearchScoped]);

  const filteredPayables = useMemo(() => {
    const supSet = colFilters.supplier ?? null;
    const jenSet = colFilters.jenis ?? null;
    const lokSet = colFilters.lokasi ?? null;

    const list = statusAndSearchScoped.filter((it) => {
      const supVal = (it.supplier_name || '—').trim() || '—';
      const jenVal = getPayableJenisLabel(it);
      const lokVal = getPayableLokasiLabel(it);
      if (supSet !== null && !supSet.has(supVal)) return false;
      if (jenSet !== null && !jenSet.has(jenVal)) return false;
      if (lokSet !== null && !lokSet.has(lokVal)) return false;
      return true;
    });

    if (!sortSpec) return list;
    const { colKey, dir } = sortSpec;
    const mult = dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const getVal = (row: AccountingPayableItem) => {
        if (colKey === 'supplier') return (row.supplier_name || '—').trim() || '—';
        if (colKey === 'jenis') return getPayableJenisLabel(row);
        return getPayableLokasiLabel(row);
      };
      return getVal(a).localeCompare(getVal(b), 'id', { sensitivity: 'base' }) * mult;
    });
  }, [statusAndSearchScoped, colFilters, sortSpec]);

  const handleApplyColFilter = (colKey: VoucherFilterColKey, next: Set<string> | null) => {
    setColFilters((prev) => ({ ...prev, [colKey]: next }));
    setPage(1);
  };

  const handleSortChange = (colKey: VoucherFilterColKey, dir: 'asc' | 'desc' | null) => {
    if (!dir) setSortSpec(null);
    else setSortSpec({ colKey, dir });
    setPage(1);
  };

  const hasActiveColFilter = useMemo(
    () => Object.values(colFilters).some((s) => s !== null && s !== undefined),
    [colFilters]
  );

  const numericSize =
    pageSize === 'semua' ? filteredPayables.length || 1 : Number(pageSize);
  const totalPages =
    pageSize === 'semua'
      ? 1
      : Math.max(1, Math.ceil(filteredPayables.length / numericSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = pageSize === 'semua' ? 0 : (safePage - 1) * numericSize;
  const paginatedPayables = useMemo(() => {
    if (pageSize === 'semua') return filteredPayables;
    return filteredPayables.slice(startIdx, startIdx + numericSize);
  }, [filteredPayables, pageSize, startIdx, numericSize]);

  // Bank popover helpers
  const handleCopyText = async (fieldKey: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setBankCopiedField(fieldKey);
      setTimeout(() => setBankCopiedField(null), 2000);
    } catch {
      // ignore
    }
  };

  const handleOpenBankPopover = (
    item: AccountingPayableItem,
    e: React.MouseEvent<HTMLElement>
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const popoverWidth = 280;
    let left = rect.left + window.scrollX;
    if (left + popoverWidth > window.innerWidth - 16) {
      left = window.innerWidth - popoverWidth - 16;
    }
    setBankPopoverPos({
      top: rect.bottom + window.scrollY + 6,
      left: Math.max(16, left),
    });
    setActiveBankPopoverPayable(item);
  };

  useEffect(() => {
    if (!activeBankPopoverPayable) return;
    const handleDown = (e: MouseEvent) => {
      const el = document.getElementById('voucher-bank-popover');
      if (el && !el.contains(e.target as Node)) {
        setActiveBankPopoverPayable(null);
      }
    };
    document.addEventListener('mousedown', handleDown);
    return () => document.removeEventListener('mousedown', handleDown);
  }, [activeBankPopoverPayable]);

  const handlePayableApprovalChange = async (
    item: AccountingPayableItem,
    nextStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED'
  ) => {
    const currentStatus = item.approval_status || 'APPROVED';
    if (nextStatus === currentStatus) return;

    let reason: string | null = null;
    if (nextStatus === 'REJECTED') {
      const input = window.prompt(
        `Masukkan alasan penolakan untuk ${item.transaction_no} (${item.supplier_name}):`,
        'Pengajuan ditolak'
      );
      if (input === null) return;
      reason = input.trim() || 'Pengajuan ditolak';
    }

    setApprovalBusyId(item.id);
    try {
      const res = await authenticatedFetch(
        `/api/reports/accounting/payables/${encodeURIComponent(item.id)}/approval`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: effectivePropId,
            approval_status: nextStatus,
            reason,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        throw new Error(json.message || 'Gagal memperbarui status persetujuan');
      }
      handleAfterMutation();
    } catch (err: any) {
      alert(err.message || 'Gagal memperbarui status persetujuan');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const executeConfirmDelete = async () => {
    if (!confirmDeleteState) return;
    setDeleteBusy(true);
    try {
      const res = await authenticatedFetch(confirmDeleteState.endpoint, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        alert(json.message || 'Gagal menghapus data');
      } else {
        setConfirmDeleteState(null);
        handleAfterMutation();
      }
    } catch (err: any) {
      alert(err.message || 'Gagal menghapus data');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleExportExcel = () => {
    const rows: (string | number)[][] = [
      [
        'Supplier / Penerima',
        'Tanggal',
        'No. Voucher / Transaksi',
        'Jenis',
        'Lokasi / Dept',
        'Diajukan Oleh',
        'Bank Penerima',
        'No. Rekening',
        'Atas Nama',
        'Total (Rp)',
        'Sudah Bayar (Rp)',
        'Sisa Tagihan (Rp)',
        'Jatuh Tempo',
        'Persetujuan',
        'Status Pembayaran',
        'Keterangan',
      ],
      ...filteredPayables.map((it) => {
        const effApp = it.status === 'PAID' ? 'APPROVED' : it.approval_status || 'APPROVED';
        return [
          it.supplier_name,
          it.tx_date,
          it.transaction_no,
          getPayableJenisLabel(it),
          getPayableLokasiLabel(it),
          it.requested_by || 'Staff',
          it.bank_name || '-',
          it.bank_account || '-',
          it.bank_holder || '-',
          it.total_amount,
          it.paid_amount,
          it.remaining_amount,
          it.due_date || '-',
          effApp === 'APPROVED'
            ? 'Disetujui'
            : effApp === 'REJECTED'
            ? 'Ditolak'
            : 'Menunggu',
          it.status === 'PAID'
            ? 'Lunas'
            : it.status === 'PARTIAL'
            ? 'Sebagian'
            : 'Belum Bayar',
          it.notes || '-',
        ];
      }),
    ];
    downloadExportXml(`Voucher_Pembayaran_HIMS_${todayHotelDate}.xls`, [
      { name: 'Voucher Pembayaran', rows },
    ]);
  };

  const renderActionButtons = () => (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void loadPayables(true)}
        disabled={refreshing || loading}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
        title="Segarkan Data Voucher Pembayaran"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-emerald-700' : ''}`} />
        <span>Refresh</span>
      </button>

      {voucherPerms.canExport && (
        <button
          type="button"
          onClick={handleExportExcel}
          disabled={filteredPayables.length === 0}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-900 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-40"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-800" />
          <span>Export Excel (.xls)</span>
        </button>
      )}

      {onNavigateToAkuntansi && (
        <button
          type="button"
          onClick={onNavigateToAkuntansi}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-2xs transition cursor-pointer"
          title="Lihat Buku Pencatatan Hutang di Akuntansi"
        >
          <span>Buku Hutang (Akuntansi)</span>
        </button>
      )}

      {voucherPerms.canCreate && (
        <button
          type="button"
          onClick={() => setShowAddPayableModal(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
        >
          <span>+ Catat Hutang / Tagihan Manual</span>
        </button>
      )}
    </div>
  );

  return (
    <div className={`laporan-workspace space-y-4 min-w-0 ${embedded ? 'pt-1' : ''}`}>
      {/* Page Header */}
      {!embedded ? (
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-900/10 text-[#123524] flex items-center justify-center shrink-0 mt-0.5">
              <IconCreditCard className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 leading-tight">
                Voucher Pembayaran
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Verifikasi persetujuan (approval), realisasi pembayaran PO & pengeluaran operasional, serta cetak Payment Voucher.
              </p>
            </div>
          </div>
          {renderActionButtons()}
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block"></span>
              Daftar Tagihan &amp; Realisasi Pembayaran Voucher (PO &amp; Hutang Operasional)
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Verifikasi persetujuan, realisasi pembayaran supplier, upload bukti transfer, dan cetak Payment Voucher resmi.
            </p>
          </div>
          {renderActionButtons()}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Status Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'UNPAID', label: `Belum Bayar (${kpiStats.unpaidCount})` },
                { key: 'PARTIAL', label: `Sebagian (${kpiStats.partialCount})` },
                { key: 'PAID', label: `Lunas (${kpiStats.paidCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setPage(1);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  statusFilter === tab.key
                    ? 'bg-[#123524] text-[#E6C786]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}

            {(hasActiveColFilter || sortSpec) && (
              <button
                type="button"
                onClick={() => {
                  setColFilters({});
                  setSortSpec(null);
                  setPage(1);
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
              >
                Reset Filter Kolom
              </button>
            )}
          </div>

          {/* Period & Search */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={datePreset}
              onChange={(e) => {
                setDatePreset(e.target.value as VoucherDatePreset);
                setPage(1);
              }}
              className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 font-semibold focus:outline-hidden focus:ring-1 focus:ring-emerald-600 cursor-pointer"
              title="Filter Periode Tanggal"
            >
              <option value="all">Semua Tanggal</option>
              <option value="today">Hari Ini</option>
              <option value="last7">7 Hari Terakhir</option>
              <option value="this_month">Bulan Ini</option>
              <option value="last_month">Bulan Lalu</option>
              <option value="custom">Pilih Rentang Tanggal...</option>
            </select>

            {datePreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => {
                    setCustomStart(e.target.value);
                    setPage(1);
                  }}
                  className="text-xs border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
                />
                <span className="text-xs text-slate-400">s/d</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => {
                    setCustomEnd(e.target.value);
                    setPage(1);
                  }}
                  className="text-xs border border-slate-200 rounded-lg px-2 py-1 text-slate-700"
                />
              </div>
            )}

            <div className="relative flex-1 sm:w-64 min-w-[200px]">
              <IconSearch className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari supplier, no. PO/voucher..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-hidden focus:border-emerald-700"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <label className="text-[11px] text-slate-400 shrink-0">Baris</label>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(e.target.value as '30' | '50' | '100' | 'semua');
                  setPage(1);
                }}
                className="text-xs bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700 font-medium focus:outline-hidden focus:ring-1 focus:ring-emerald-400 cursor-pointer"
              >
                <option value="30">30</option>
                <option value="50">50</option>
                <option value="100">100</option>
                <option value="semua">Semua</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPayables(false)}
            className="px-3 py-1 rounded-lg bg-rose-700 text-white font-bold cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Main Voucher Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="overflow-auto max-h-[calc(100vh-300px)]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#123524] text-white text-left">
                <VoucherColumnFilterTh
                  label="Supplier / Penerima"
                  colKey="supplier"
                  allValues={uniqueColOptions.supplier}
                  selectedValues={colFilters.supplier ?? null}
                  onApply={handleApplyColFilter}
                  sortDir={sortSpec?.colKey === 'supplier' ? sortSpec.dir : null}
                  onSortChange={handleSortChange}
                />
                <th className="py-3 px-3.5 font-semibold bg-[#123524] whitespace-nowrap">
                  Tanggal
                </th>
                <th className="py-3 px-3 font-semibold text-center bg-[#123524] whitespace-nowrap">
                  Data Rekening
                </th>
                <th className="py-3 px-4 font-semibold bg-[#123524] whitespace-nowrap">
                  No. Voucher / Transaksi
                </th>
                <VoucherColumnFilterTh
                  label="Jenis"
                  colKey="jenis"
                  allValues={uniqueColOptions.jenis}
                  selectedValues={colFilters.jenis ?? null}
                  onApply={handleApplyColFilter}
                  sortDir={sortSpec?.colKey === 'jenis' ? sortSpec.dir : null}
                  onSortChange={handleSortChange}
                  align="center"
                />
                <VoucherColumnFilterTh
                  label="Lokasi / Dept"
                  colKey="lokasi"
                  allValues={uniqueColOptions.lokasi}
                  selectedValues={colFilters.lokasi ?? null}
                  onApply={handleApplyColFilter}
                  sortDir={sortSpec?.colKey === 'lokasi' ? sortSpec.dir : null}
                  onSortChange={handleSortChange}
                  align="center"
                />
                <th className="py-3 px-3.5 font-semibold bg-[#123524] whitespace-nowrap">
                  Diajukan Oleh
                </th>
                <th className="py-3 px-4 font-semibold text-right bg-[#123524] whitespace-nowrap">
                  Total
                </th>
                <th className="py-3 px-4 font-semibold text-right bg-[#123524] whitespace-nowrap">
                  Sudah Bayar
                </th>
                <th className="py-3 px-4 font-semibold text-right bg-[#123524] whitespace-nowrap">
                  Sisa
                </th>
                <th className="py-3 px-4 font-semibold bg-[#123524] whitespace-nowrap">
                  Jatuh Tempo
                </th>
                <th className="py-3 px-3 font-semibold text-center bg-[#123524] whitespace-nowrap">
                  Nota
                </th>
                <th className="py-3 px-3 font-semibold text-center bg-[#123524] whitespace-nowrap">
                  Persetujuan
                </th>
                <th className="py-3 px-3 font-semibold text-center bg-[#123524] whitespace-nowrap">
                  Bukti Bayar
                </th>
                <th className="py-3 px-4 font-semibold text-center bg-[#123524] whitespace-nowrap">
                  Status
                </th>
                <th className="py-3 px-4 font-semibold text-center bg-[#123524] whitespace-nowrap">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={16} className="py-12 text-center text-slate-400 font-medium">
                    Memuat daftar Voucher Pembayaran...
                  </td>
                </tr>
              ) : paginatedPayables.length === 0 ? (
                <tr>
                  <td colSpan={16} className="py-12 text-center text-slate-400">
                    Tidak ada data voucher pembayaran pada filter ini.
                  </td>
                </tr>
              ) : (
                paginatedPayables.map((item) => {
                  const effApproval =
                    item.status === 'PAID' ? 'APPROVED' : item.approval_status || 'APPROVED';
                  const isPendingApproval = effApproval === 'PENDING_APPROVAL';
                  const isExpenseItem =
                    item.source === 'HIMS_PURCHASE' && item.tx_type === 'EXPENSE';
                  const isPurchaseItem =
                    item.source === 'HIMS_PURCHASE' && item.tx_type !== 'EXPENSE';

                  return (
                    <tr key={item.id} className="hover:bg-emerald-50/30 transition">
                      {/* 1. Supplier */}
                      <td className="py-3 px-3.5 font-bold text-slate-900">
                        {item.supplier_name}
                      </td>
                      {/* 2. Tanggal */}
                      <td className="py-3 px-3.5 text-slate-600 font-medium whitespace-nowrap">
                        {formatMediumDateId(item.tx_date)}
                      </td>
                      {/* 3. Data Rekening */}
                      <td className="py-3 px-3 text-center">
                        <button
                          type="button"
                          onClick={(e) => handleOpenBankPopover(item, e)}
                          onMouseEnter={(e) => handleOpenBankPopover(item, e)}
                          className="inline-flex items-center justify-center p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                          title="Lihat Rekening, Kontak & Salin Info Supplier"
                        >
                          <IconCreditCard className="w-4 h-4" />
                        </button>
                      </td>
                      {/* 4. Transaksi */}
                      <td className="py-3 px-4 font-semibold whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedSummaryPayable(item)}
                            className="text-emerald-800 hover:text-emerald-950 hover:underline font-bold text-left cursor-pointer transition-colors whitespace-nowrap"
                            title="Klik untuk melihat rincian item"
                          >
                            {item.transaction_no}
                          </button>
                          <CopyCodeButton value={item.transaction_no} />
                        </div>
                        {item.notes && (
                          <div
                            className="text-[10px] font-normal text-slate-500 truncate max-w-[200px]"
                            title={item.notes}
                          >
                            {item.notes}
                          </div>
                        )}
                      </td>
                      {/* 5. Jenis */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {isExpenseItem ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            Pengeluaran
                          </span>
                        ) : isPurchaseItem ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            Pembelian
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            Hutang Manual
                          </span>
                        )}
                      </td>
                      {/* 6. Lokasi / Dept */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {item.warehouse_code ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            {item.warehouse_code}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-xs">—</span>
                        )}
                      </td>
                      {/* 7. Diajukan Oleh */}
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <span
                          className="inline-block max-w-[140px] truncate px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 align-middle"
                          title={item.requested_by || 'Staff'}
                        >
                          {item.requested_by || 'Staff'}
                        </span>
                      </td>
                      {/* 8. Total */}
                      <td className="py-3 px-4 text-right font-bold text-slate-800 whitespace-nowrap">
                        {formatIdr(item.total_amount)}
                      </td>
                      {/* 9. Sudah Bayar */}
                      <td className="py-3 px-4 text-right font-semibold text-emerald-700 whitespace-nowrap">
                        {formatIdr(item.paid_amount)}
                      </td>
                      {/* 10. Sisa */}
                      <td className="py-3 px-4 text-right font-bold text-rose-600 whitespace-nowrap">
                        {formatIdr(item.remaining_amount)}
                      </td>
                      {/* 11. Jatuh Tempo */}
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {formatMediumDateId(item.due_date)}
                      </td>
                      {/* 12. Nota */}
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        {(() => {
                          const notaList =
                            Array.isArray(item.invoice_attachments) && item.invoice_attachments.length > 0
                              ? item.invoice_attachments
                              : item.invoice_attachment
                              ? [item.invoice_attachment]
                              : [];
                          if (notaList.length === 0) {
                            return <span className="text-slate-400 text-xs">—</span>;
                          }
                          return (
                            <div className="inline-flex items-center justify-center gap-1 flex-wrap max-w-[140px]">
                              {notaList.map((att, idx) => (
                                <AttachmentMiniThumb
                                  key={att.id}
                                  size="sm"
                                  variant="amber"
                                  filePath={buildTransactionAttachmentFilePath(item.raw_id, att.id, effectivePropId)}
                                  mimeType={att.mime_type}
                                  badgeLabel={notaList.length > 1 ? `Nota ${idx + 1}` : 'Nota'}
                                  onClick={() =>
                                    setSelectedProofModal({
                                      filePath: buildTransactionAttachmentFilePath(item.raw_id, att.id, effectivePropId),
                                      title: `Nota #${idx + 1} — ${item.transaction_no}`,
                                      uploadId: null,
                                    })
                                  }
                                  title={`Lihat Nota #${idx + 1} (${item.transaction_no})`}
                                />
                              ))}
                            </div>
                          );
                        })()}
                      </td>
                      {/* 13. Persetujuan */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {item.source === 'HIMS_PURCHASE' && voucherPerms.canEdit ? (
                          <div className="relative inline-flex items-center">
                            <select
                              value={effApproval}
                              disabled={approvalBusyId === item.id || item.status === 'PAID'}
                              onChange={(e) =>
                                handlePayableApprovalChange(
                                  item,
                                  e.target.value as
                                    | 'PENDING_APPROVAL'
                                    | 'APPROVED'
                                    | 'REJECTED'
                                )
                              }
                              title="Status Persetujuan Pengajuan"
                              className={`appearance-none pl-2.5 pr-6 py-0.5 rounded-full text-[10px] font-bold border transition-all focus:outline-none ${
                                effApproval === 'APPROVED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                  : effApproval === 'REJECTED'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                              } ${
                                approvalBusyId === item.id || item.status === 'PAID'
                                  ? 'opacity-70 cursor-not-allowed'
                                  : 'cursor-pointer'
                              }`}
                            >
                              <option
                                value="PENDING_APPROVAL"
                                className="bg-white text-slate-800 font-semibold"
                              >
                                Menunggu
                              </option>
                              <option
                                value="APPROVED"
                                className="bg-white text-emerald-700 font-semibold"
                              >
                                Disetujui
                              </option>
                              <option
                                value="REJECTED"
                                className="bg-white text-rose-700 font-semibold"
                              >
                                Ditolak
                              </option>
                            </select>
                            <svg
                              className={`pointer-events-none absolute right-1.5 w-3 h-3 ${
                                effApproval === 'APPROVED'
                                  ? 'text-emerald-600'
                                  : effApproval === 'REJECTED'
                                  ? 'text-rose-600'
                                  : 'text-amber-700'
                              }`}
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2.5"
                                d="M19 9l-7 7-7-7"
                              />
                            </svg>
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              effApproval === 'APPROVED'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : effApproval === 'REJECTED'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {effApproval === 'APPROVED'
                              ? 'Disetujui'
                              : effApproval === 'REJECTED'
                              ? 'Ditolak'
                              : 'Menunggu'}
                          </span>
                        )}
                      </td>
                      {/* 14. Bukti Bayar */}
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        {item.payment_proof_attachment ? (
                          <AttachmentMiniThumb
                            size="sm"
                            variant="emerald"
                            filePath={buildTransactionAttachmentFilePath(
                              item.raw_id,
                              item.payment_proof_attachment!.id,
                              effectivePropId
                            )}
                            mimeType={(item.payment_proof_attachment as any).mime_type}
                            badgeLabel="Bukti"
                            onClick={() =>
                              setSelectedProofModal({
                                filePath: buildTransactionAttachmentFilePath(
                                  item.raw_id,
                                  item.payment_proof_attachment!.id,
                                  effectivePropId
                                ),
                                title: `Bukti Bayar — ${item.transaction_no}`,
                                uploadId: voucherPerms.canEdit ? item.id : null,
                              })
                            }
                            title={`Lihat Bukti Bayar (${item.transaction_no})`}
                          />
                        ) : item.proof_url ? (
                          <AttachmentMiniThumb
                            size="sm"
                            variant="emerald"
                            filePath={item.proof_url!}
                            badgeLabel="Bukti"
                            onClick={() =>
                              setSelectedProofModal({
                                filePath: item.proof_url!,
                                title: `Bukti Bayar — ${item.transaction_no}`,
                                uploadId: voucherPerms.canEdit ? item.id : null,
                              })
                            }
                            title={`Lihat Bukti Bayar (${item.transaction_no})`}
                          />
                        ) : item.status === 'PAID' && voucherPerms.canEdit ? (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedProofModal({
                                filePath: null,
                                title: `Bukti Bayar — ${item.transaction_no}`,
                                uploadId: item.id,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-50 text-slate-600 border border-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 transition-colors cursor-pointer"
                            title="Unggah Bukti Bayar"
                          >
                            <span>+ Bukti</span>
                          </button>
                        ) : (
                          <span className="text-slate-400 text-xs">—</span>
                        )}
                      </td>
                      {/* 15. Status */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            item.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'PARTIAL'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {item.status === 'PAID'
                            ? 'Lunas'
                            : item.status === 'PARTIAL'
                            ? 'Sebagian'
                            : 'Belum Bayar'}
                        </span>
                      </td>
                      {/* 16. Aksi */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          {item.status !== 'PAID' && voucherPerms.canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                if (isPendingApproval) {
                                  const ok = window.confirm(
                                    `Pengajuan ${item.transaction_no} (${item.supplier_name}) masih berstatus "Menunggu". Setujui pengajuan ini dan lanjutkan ke pembayaran voucher?`
                                  );
                                  if (!ok) return;
                                }
                                setSettleModalItem(item);
                              }}
                              title={
                                isPendingApproval
                                  ? 'Setujui & Bayar Voucher'
                                  : 'Bayar / Lunasi Voucher'
                              }
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center transition bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void printPaymentVoucherDocument(item, propertyName)}
                            title="Cetak Dokumen Voucher Pembayaran (Payment Voucher)"
                            className="w-8 h-8 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 inline-flex items-center justify-center transition cursor-pointer"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          {voucherPerms.canDelete && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteState({
                                  title: 'Hapus Permanen Voucher / Transaksi Hutang',
                                  description: `Apakah Anda yakin ingin menghapus permanen transaksi "${item.supplier_name}" (${item.transaction_no}) sebesar ${formatIdr(item.total_amount)} dari sistem?`,
                                  endpoint: `/api/reports/accounting/payables/${encodeURIComponent(item.id)}?property_id=${effectivePropId}`,
                                })
                              }
                              title="Hapus Permanen Voucher / Transaksi"
                              className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-[#f3f6f4] shadow-[0_-1px_0_0_#e2e8f0]">
              <tr className="font-extrabold text-slate-900 border-t border-slate-200">
                <td colSpan={7} className="py-3 px-4 whitespace-nowrap bg-[#f3f6f4]">
                  Total ({filteredPayables.length} voucher)
                </td>
                <td className="py-3 px-4 text-right whitespace-nowrap bg-[#f3f6f4]">
                  {formatIdr(filteredPayables.reduce((s, i) => s + i.total_amount, 0))}
                </td>
                <td className="py-3 px-4 text-right text-emerald-700 whitespace-nowrap bg-[#f3f6f4]">
                  Dibayar: {formatIdr(filteredPayables.reduce((s, i) => s + i.paid_amount, 0))}
                </td>
                <td className="py-3 px-4 text-right text-rose-600 whitespace-nowrap bg-[#f3f6f4]">
                  Belum dibayar:{' '}
                  {formatIdr(filteredPayables.reduce((s, i) => s + i.remaining_amount, 0))}
                </td>
                <td colSpan={6} className="bg-[#f3f6f4]" />
              </tr>
            </tfoot>
          </table>
        </div>

        {filteredPayables.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>
              {startIdx + 1}&ndash;
              {Math.min(startIdx + paginatedPayables.length, filteredPayables.length)} dari{' '}
              {filteredPayables.length} voucher
            </span>
            {pageSize !== 'semua' && totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Sebelumnya
                </button>
                <span className="px-2 font-semibold text-slate-700">
                  Hal {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Berikutnya
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modals */}
      {showAddPayableModal && (
        <AddPayableOrReceivableModal
          mode="PAYABLE"
          propertyId={effectivePropId}
          onClose={() => setShowAddPayableModal(false)}
          onSaved={handleAfterMutation}
        />
      )}

      {settleModalItem && (
        <SettlePaymentModal
          mode="PAYABLE"
          propertyId={effectivePropId}
          item={settleModalItem}
          onClose={() => setSettleModalItem(null)}
          onSaved={handleAfterMutation}
        />
      )}

      {confirmDeleteState && (
        <ConfirmDeleteModal
          title={confirmDeleteState.title}
          description={confirmDeleteState.description}
          busy={deleteBusy}
          onCancel={() => setConfirmDeleteState(null)}
          onConfirm={executeConfirmDelete}
        />
      )}

      {selectedSummaryPayable && (
        <PurchaseItemsSummaryModal
          payableId={selectedSummaryPayable.id}
          transactionNo={selectedSummaryPayable.transaction_no}
          supplierName={selectedSummaryPayable.supplier_name}
          onClose={() => setSelectedSummaryPayable(null)}
        />
      )}

      {selectedProofModal && (
        <PaymentProofModal
          filePath={selectedProofModal.filePath}
          title={selectedProofModal.title}
          uploadId={selectedProofModal.uploadId}
          propertyId={effectivePropId}
          onUploaded={handleAfterMutation}
          onClose={() => setSelectedProofModal(null)}
        />
      )}

      {/* Bank Info Popover */}
      {activeBankPopoverPayable && (
        <div
          id="voucher-bank-popover"
          style={{
            position: 'absolute',
            top: `${bankPopoverPos.top}px`,
            left: `${bankPopoverPos.left}px`,
            zIndex: 60,
          }}
          className="bg-white rounded-xl shadow-xl border border-slate-200 p-3.5 w-72 text-xs text-slate-800 animate-in fade-in zoom-in-95 duration-100"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
            <div className="font-bold text-slate-900 truncate">
              {activeBankPopoverPayable.supplier_name}
            </div>
            <button
              type="button"
              onClick={() => setActiveBankPopoverPayable(null)}
              className="text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block">
                Rekening Bank
              </span>
              {activeBankPopoverPayable.bank_account ||
              activeBankPopoverPayable.bank_name ||
              activeBankPopoverPayable.bank_holder ? (
                <div className="mt-0.5 space-y-1">
                  <div className="font-medium text-slate-800">
                    {activeBankPopoverPayable.bank_name || 'Bank'}
                    {activeBankPopoverPayable.bank_holder
                      ? ` a.n ${activeBankPopoverPayable.bank_holder}`
                      : ''}
                  </div>
                  {activeBankPopoverPayable.bank_account && (
                    <div className="flex items-center justify-between gap-1.5 bg-slate-50 p-1.5 rounded-lg border border-slate-200">
                      <span className="font-mono font-bold text-slate-900 text-xs">
                        {activeBankPopoverPayable.bank_account}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText('bank', activeBankPopoverPayable.bank_account!)
                        }
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                          bankCopiedField === 'bank'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                        }`}
                      >
                        {bankCopiedField === 'bank' ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <span className="text-slate-400 italic text-[11px]">Belum diatur</span>
              )}
            </div>

            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block">
                Email Supplier
              </span>
              {activeBankPopoverPayable.supplier_email ? (
                <div className="flex items-center justify-between gap-1.5 mt-1 bg-slate-50 p-1.5 rounded-lg border border-slate-200">
                  <span
                    className="font-medium text-slate-800 text-xs truncate max-w-[170px]"
                    title={activeBankPopoverPayable.supplier_email}
                  >
                    {activeBankPopoverPayable.supplier_email}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText('email', activeBankPopoverPayable.supplier_email!)
                    }
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                      bankCopiedField === 'email'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                    }`}
                  >
                    {bankCopiedField === 'email' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <span className="text-slate-400 italic text-[11px]">Belum diatur</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
