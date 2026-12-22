import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  List,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { authenticatedFetch } from '../../../lib/authenticatedFetch';
import { PaymentProofModal } from '../../transactions/PaymentProofModal';
import { clearPaymentVoucherCache } from '../../transactions/PaymentVoucherWorkspace';
import { PurchaseItemsSummaryModal } from '../../transactions/PurchaseItemsSummaryModal';
import { buildTransactionAttachmentFilePath } from '../../common/securePrivateMedia';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  TablePaginationFooter,
  paginateRows,
  type ReportPageSize,
  formatIdr,
  formatNumber,
} from './laporanUi';
import {
  IconBadgePercent,
  IconBarChart3,
  IconBuilding2,
  IconCreditCard,
  IconDownload,
  IconFileSpreadsheet,
  IconFileText,
  IconLayoutGrid,
  IconPackage,
  IconScale,
  IconSearch,
  IconTrendingDown,
  IconTrendingUp,
  IconWallet,
} from './LaporanIcons';
import { LaporanTabKeseluruhan } from './LaporanTabKeseluruhan';
import { downloadExportXml } from './exportLaporan';
import { printJurnalUmumPdf } from './printAccountingPdf';
import { downloadAssetsXlsx, parseUploadedAssetsFile } from './xlsxAsetUtils';
import {
  AddAssetModal,
  AddBankModal,
  AddPayableOrReceivableModal,
  AssetActionModal,
  AssetPhotoQuickModal,
  CoaAccountModal,
  ConfirmDeleteModal,
  InvestorTransferModal,
  SettlePaymentModal,
} from './akuntansiModals';
import type { DailyOperationsData } from './useDailyOperations';
import type {
  AccountingPayableItem,
  AccountingReceivableItem,
  AnalyticsHubData,
  CoaAccountItem,
  FinancialsData,
  FixedAssetItem,
} from './laporanTypes';

export type AkuntansiSubView =
  | 'transaksi'
  | 'neraca'
  | 'laba_rugi'
  | 'arus_kas'
  | 'jurnal'
  | 'hutang'
  | 'piutang'
  | 'aset'
  | 'list_bank'
  | 'daftar_akun'
  | 'data_ppn'
  | 'data_service_charge';

export const AKUNTANSI_SUBVIEW_OPTIONS: {
  value: AkuntansiSubView;
  label: string;
  icon: React.ReactNode;
}[] = [
  { value: 'transaksi', label: 'Transaksi', icon: <IconLayoutGrid className="w-3.5 h-3.5" /> },
  { value: 'neraca', label: 'Neraca', icon: <IconScale className="w-3.5 h-3.5" /> },
  { value: 'laba_rugi', label: 'Laba Rugi', icon: <IconBarChart3 className="w-3.5 h-3.5" /> },
  { value: 'arus_kas', label: 'Arus Kas', icon: <IconWallet className="w-3.5 h-3.5" /> },
  { value: 'jurnal', label: 'Jurnal', icon: <IconFileSpreadsheet className="w-3.5 h-3.5" /> },
  { value: 'hutang', label: 'Hutang', icon: <IconTrendingDown className="w-3.5 h-3.5" /> },
  { value: 'piutang', label: 'Piutang', icon: <IconTrendingUp className="w-3.5 h-3.5" /> },
  { value: 'aset', label: 'Aset', icon: <IconPackage className="w-3.5 h-3.5" /> },
  { value: 'list_bank', label: 'List Bank', icon: <IconCreditCard className="w-3.5 h-3.5" /> },
  { value: 'daftar_akun', label: 'Daftar Akun', icon: <IconBuilding2 className="w-3.5 h-3.5" /> },
  { value: 'data_ppn', label: 'Data PPN', icon: <IconBadgePercent className="w-3.5 h-3.5" /> },
  { value: 'data_service_charge', label: 'Data Service Charge', icon: <IconBadgePercent className="w-3.5 h-3.5" /> },
];

export interface LaporanTabAkuntansiProps {
  propertyId: number;
  startDate: string;
  endDate: string;
  dailyOps: DailyOperationsData | null;
  dailyOpsError: { endpoint: string; message: string } | null;
  financials: FinancialsData | null;
  financialsError: { endpoint: string; message: string } | null;
  analytics: AnalyticsHubData | null;
  analyticsError?: { endpoint: string; message: string } | null;
  loading: boolean;
  onRetry: () => void;
  subView: AkuntansiSubView;
  onChangeSubView: (sv: AkuntansiSubView) => void;
}

const MONTH_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function formatMediumDateId(ymd: string | null | undefined): string {
  if (!ymd) return '-';
  const parts = String(ymd).slice(0, 10).split('-');
  if (parts.length !== 3) return String(ymd);
  const day = parseInt(parts[2], 10);
  const monthIdx = parseInt(parts[1], 10) - 1;
  return `${day} ${MONTH_SHORT_ID[monthIdx] || parts[1]} ${parts[0]}`;
}

type HutangFilterColKey = 'supplier' | 'jenis' | 'lokasi';

function getPayableJenisLabel(item: AccountingPayableItem): string {
  if (item.source === 'HIMS_PURCHASE' && item.tx_type === 'EXPENSE') return 'Pengeluaran';
  if (item.source === 'HIMS_PURCHASE') return 'Pembelian';
  return 'Hutang Manual';
}

function getPayableLokasiLabel(item: AccountingPayableItem): string {
  const code = String(item.warehouse_code || '—').trim();
  return code || '—';
}

interface PayableColumnFilterThProps {
  label: string;
  colKey: HutangFilterColKey;
  allValues: string[];
  selectedValues: Set<string> | null;
  onApply: (colKey: HutangFilterColKey, next: Set<string> | null) => void;
  sortDir?: 'asc' | 'desc' | null;
  onSortChange?: (colKey: HutangFilterColKey, dir: 'asc' | 'desc' | null) => void;
  align?: 'left' | 'center';
}

const PayableColumnFilterTh: React.FC<PayableColumnFilterThProps> = ({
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
          <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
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
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Urutkan:</span>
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

export const LaporanTabAkuntansi: React.FC<LaporanTabAkuntansiProps> = ({
  propertyId,
  startDate,
  endDate,
  dailyOps,
  dailyOpsError,
  financials,
  financialsError,
  analytics,
  analyticsError,
  loading,
  onRetry,
  subView,
  onChangeSubView,
}) => {
  // Search & filter states across sub-views
  const [jurnalSearch, setJurnalSearch] = useState('');
  const [jurnalBadgeFilter, setJurnalBadgeFilter] = useState<string>('ALL');
  const [jurnalPageSize, setJurnalPageSize] = useState<'30' | '50' | '100' | 'semua'>('30');
  const [jurnalPage, setJurnalPage] = useState<number>(1);
  const [hutangFilter, setHutangFilter] = useState<'ALL' | 'UNPAID' | 'PARTIAL' | 'PAID'>('UNPAID');
  const [hutangSearch, setHutangSearch] = useState('');
  const [hutangPageSize, setHutangPageSize] = useState<'30' | '50' | '100' | 'semua'>('30');
  const [hutangPage, setHutangPage] = useState<number>(1);
  const [hutangColFilters, setHutangColFilters] = useState<
    Partial<Record<HutangFilterColKey, Set<string> | null>>
  >({});
  const [hutangSortSpec, setHutangSortSpec] = useState<{
    colKey: HutangFilterColKey;
    dir: 'asc' | 'desc';
  } | null>(null);
  const [piutangFilter, setPiutangFilter] = useState<'UNPAID' | 'PARTIAL' | 'PAID'>('UNPAID');
  const [piutangSearch, setPiutangSearch] = useState('');
  const [piutangCategoryTab, setPiutangCategoryTab] = useState<'GUEST' | 'OTA'>('GUEST');
  const [piutangOtaPlatformFilter, setPiutangOtaPlatformFilter] = useState<string>('ALL');
  const [piutangPage, setPiutangPage] = useState<number>(1);
  const [piutangPageSize, setPiutangPageSize] = useState<ReportPageSize>(20);
  const [coaSearch, setCoaSearch] = useState('');
  const [ppnSourceFilter, setPpnSourceFilter] = useState<'ALL' | 'KAMAR' | 'POS' | 'PEMBELIAN'>('ALL');
  const [ppnPage, setPpnPage] = useState<number>(1);
  const [ppnPageSize, setPpnPageSize] = useState<ReportPageSize>(20);
  const [serviceSourceFilter, setServiceSourceFilter] = useState<'ALL' | 'KAMAR' | 'POS'>('ALL');
  const [servicePage, setServicePage] = useState<number>(1);
  const [servicePageSize, setServicePageSize] = useState<ReportPageSize>(20);

  // Modals
  const [coaModalItem, setCoaModalItem] = useState<CoaAccountItem | null | undefined>(undefined);
  const [showAddBankModal, setShowAddBankModal] = useState(false);
  const [showInvestorTransferModal, setShowInvestorTransferModal] = useState(false);
  const [showAddAssetModal, setShowAddAssetModal] = useState(false);
  const [editingAssetItem, setEditingAssetItem] = useState<FixedAssetItem | null>(null);
  const [quickPhotoAsset, setQuickPhotoAsset] = useState<FixedAssetItem | null>(null);
  const [quickPhotoGroupIds, setQuickPhotoGroupIds] = useState<number[] | undefined>(undefined);
  const [actionAssetItem, setActionAssetItem] = useState<FixedAssetItem | null>(null);
  const [showAddPayableModal, setShowAddPayableModal] = useState(false);
  const [showAddReceivableModal, setShowAddReceivableModal] = useState(false);

  // Asset filter, sort, search & pagination state
  const [assetSearch, setAssetSearch] = useState('');
  const [assetStatusFilter, setAssetStatusFilter] = useState<
    'ACTIVE' | 'MAINTENANCE' | 'WRITTEN_OFF' | 'SOLD' | 'LOST' | 'ALL'
  >('ACTIVE');
  const [assetViewMode, setAssetViewMode] = useState<'GROUPED' | 'FLAT'>('GROUPED');
  const [expandedAssetGroupKeys, setExpandedAssetGroupKeys] = useState<Set<string>>(new Set());
  const [assetCategoryFilter, setAssetCategoryFilter] = useState('ALL');
  const [assetLocationFilter, setAssetLocationFilter] = useState('ALL');
  const [assetBrandFilter, setAssetBrandFilter] = useState('ALL');
  const [assetSortBy, setAssetSortBy] = useState<
    'NEWEST' | 'CATEGORY' | 'LOCATION' | 'BRAND' | 'NAME' | 'VALUE_DESC'
  >('NEWEST');
  const [assetPageSize, setAssetPageSize] = useState<'30' | '50' | '100' | 'semua'>('30');
  const [assetPage, setAssetPage] = useState<number>(1);

  // Settle modal state (Gambar 2 reference popup)
  const [settleModalState, setSettleModalState] = useState<{
    mode: 'PAYABLE' | 'RECEIVABLE';
    item: AccountingPayableItem | AccountingReceivableItem;
  } | null>(null);

  // Payables extras: Popover, Summary modal, Proof modal
  const [activeBankPopoverPayable, setActiveBankPopoverPayable] = useState<AccountingPayableItem | null>(null);
  const [bankPopoverPos, setBankPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [bankCopiedField, setBankCopiedField] = useState<string | null>(null);
  const [selectedSummaryPayable, setSelectedSummaryPayable] = useState<AccountingPayableItem | null>(null);
  const [selectedProofModal, setSelectedProofModal] = useState<{
    filePath: string | null;
    title: string;
    uploadId?: string | number | null;
  } | null>(null);

  const handleCopyText = async (fieldKey: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setBankCopiedField(fieldKey);
      setTimeout(() => setBankCopiedField(null), 2000);
    } catch {
      // ignore
    }
  };

  const handleOpenBankPopover = (item: AccountingPayableItem, e: React.MouseEvent<HTMLElement>) => {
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
      const el = document.getElementById('payable-bank-popover');
      if (el && !el.contains(e.target as Node)) {
        setActiveBankPopoverPayable(null);
      }
    };
    document.addEventListener('mousedown', handleDown);
    return () => document.removeEventListener('mousedown', handleDown);
  }, [activeBankPopoverPayable]);

  // Confirm delete modal state
  const [confirmDeleteState, setConfirmDeleteState] = useState<{
    title: string;
    description: string;
    endpoint: string;
    method?: 'DELETE' | 'POST';
    body?: Record<string, any>;
    deletedId?: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Optimistic UI state for instant 0ms feedback on Piutang settle & delete
  const [optimisticSettledMap, setOptimisticSettledMap] = useState<
    Record<
      string,
      {
        paidDelta: number;
        proofUrl?: string | null;
        proofFileName?: string | null;
      }
    >
  >({});
  const [optimisticDeletedIds, setOptimisticDeletedIds] = useState<Set<string>>(() => new Set());
  const [optimisticAssetPhotoMap, setOptimisticAssetPhotoMap] = useState<Record<number, string | null>>({});

  useEffect(() => {
    setOptimisticSettledMap({});
    setOptimisticDeletedIds(new Set());
  }, [analytics]);

  // XLSX Import ref & state
  const assetFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importingXlsx, setImportingXlsx] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const subledger = analytics?.accounting_subledger;

  // Filtered Journal rows
  const filteredJournalRows = useMemo(() => {
    const rows = subledger?.general_journal.rows || [];
    const q = jurnalSearch.trim().toLowerCase();
    return rows.filter((r) => {
      if (jurnalBadgeFilter !== 'ALL' && r.badge_type !== jurnalBadgeFilter) return false;
      if (!q) return true;
      return (
        r.bid_or_ref.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.payment_method.toLowerCase().includes(q)
      );
    });
  }, [subledger, jurnalSearch, jurnalBadgeFilter]);

  const jurnalNumericSize = jurnalPageSize === 'semua' ? filteredJournalRows.length || 1 : Number(jurnalPageSize);
  const jurnalTotalPages =
    jurnalPageSize === 'semua'
      ? 1
      : Math.max(1, Math.ceil(filteredJournalRows.length / jurnalNumericSize));
  const jurnalSafePage = Math.min(Math.max(1, jurnalPage), jurnalTotalPages);
  const jurnalStartIdx = jurnalPageSize === 'semua' ? 0 : (jurnalSafePage - 1) * jurnalNumericSize;
  const paginatedJournalRows = useMemo(() => {
    if (jurnalPageSize === 'semua') return filteredJournalRows;
    return filteredJournalRows.slice(jurnalStartIdx, jurnalStartIdx + jurnalNumericSize);
  }, [filteredJournalRows, jurnalPageSize, jurnalStartIdx, jurnalNumericSize]);

  // Period-scoped & status-filtered Payables (before column checkbox filters)
  const periodScopedPayables = useMemo(() => {
    const items = subledger?.payables.items || [];
    const q = hutangSearch.trim().toLowerCase();
    return items.filter((it) => {
      if (hutangFilter !== 'ALL' && it.status !== hutangFilter) return false;
      const txDate = String(it.tx_date || '').slice(0, 10);
      if (startDate && endDate && txDate) {
        if (txDate < startDate || txDate > endDate) return false;
      }
      if (!q) return true;
      return (
        it.supplier_name.toLowerCase().includes(q) ||
        it.transaction_no.toLowerCase().includes(q) ||
        (it.notes || '').toLowerCase().includes(q)
      );
    });
  }, [subledger, hutangFilter, hutangSearch, startDate, endDate]);

  const hutangUniqueOptions = useMemo(() => {
    const suppliers = new Set<string>();
    const jenisSet = new Set<string>();
    const lokasiSet = new Set<string>();
    for (const it of periodScopedPayables) {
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
  }, [periodScopedPayables]);

  // Filtered Payables (with Excel-style column filters & sorting applied)
  const filteredPayables = useMemo(() => {
    const supSet = hutangColFilters.supplier ?? null;
    const jenSet = hutangColFilters.jenis ?? null;
    const lokSet = hutangColFilters.lokasi ?? null;

    const list = periodScopedPayables.filter((it) => {
      const supVal = (it.supplier_name || '—').trim() || '—';
      const jenVal = getPayableJenisLabel(it);
      const lokVal = getPayableLokasiLabel(it);
      if (supSet !== null && !supSet.has(supVal)) return false;
      if (jenSet !== null && !jenSet.has(jenVal)) return false;
      if (lokSet !== null && !lokSet.has(lokVal)) return false;
      return true;
    });

    if (!hutangSortSpec) return list;
    const { colKey, dir } = hutangSortSpec;
    const mult = dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const getVal = (row: AccountingPayableItem) => {
        if (colKey === 'supplier') return (row.supplier_name || '—').trim() || '—';
        if (colKey === 'jenis') return getPayableJenisLabel(row);
        return getPayableLokasiLabel(row);
      };
      return getVal(a).localeCompare(getVal(b), 'id', { sensitivity: 'base' }) * mult;
    });
  }, [periodScopedPayables, hutangColFilters, hutangSortSpec]);

  const handleApplyHutangColFilter = (colKey: HutangFilterColKey, next: Set<string> | null) => {
    setHutangColFilters((prev) => ({ ...prev, [colKey]: next }));
    setHutangPage(1);
  };

  const handleHutangSortChange = (colKey: HutangFilterColKey, dir: 'asc' | 'desc' | null) => {
    if (!dir) setHutangSortSpec(null);
    else setHutangSortSpec({ colKey, dir });
    setHutangPage(1);
  };

  const hasActiveHutangColFilter = useMemo(
    () => Object.values(hutangColFilters).some((s) => s !== null && s !== undefined),
    [hutangColFilters]
  );

  const hutangNumericSize =
    hutangPageSize === 'semua' ? filteredPayables.length || 1 : Number(hutangPageSize);
  const hutangTotalPages =
    hutangPageSize === 'semua'
      ? 1
      : Math.max(1, Math.ceil(filteredPayables.length / hutangNumericSize));
  const hutangSafePage = Math.min(Math.max(1, hutangPage), hutangTotalPages);
  const hutangStartIdx = hutangPageSize === 'semua' ? 0 : (hutangSafePage - 1) * hutangNumericSize;
  const paginatedPayables = useMemo(() => {
    if (hutangPageSize === 'semua') return filteredPayables;
    return filteredPayables.slice(hutangStartIdx, hutangStartIdx + hutangNumericSize);
  }, [filteredPayables, hutangPageSize, hutangStartIdx, hutangNumericSize]);

  // Filtered Receivables (with Optimistic UI state + Period Date Filter applied)
  const effectiveReceivables = useMemo(() => {
    const rawItems = subledger?.receivables.items || [];
    return rawItems
      .filter((it) => !optimisticDeletedIds.has(it.id))
      .map((it) => {
        const opt = optimisticSettledMap[it.id];
        if (!opt) return it;
        const total = Math.max(0, Number(it.total_amount || 0));
        const newPaid = Math.min(total, Math.max(0, Number(it.paid_amount || 0) + (opt.paidDelta || 0)));
        const newRem = Math.max(0, total - newPaid);
        const newStatus: 'UNPAID' | 'PARTIAL' | 'PAID' =
          newRem <= 0 ? 'PAID' : newPaid > 0 ? 'PARTIAL' : 'UNPAID';
        return {
          ...it,
          paid_amount: newPaid,
          remaining_amount: newRem,
          status: newStatus,
          proof_url: opt.proofUrl || it.proof_url || null,
          payment_proof_attachment: opt.proofFileName
            ? {
                id: 0,
                original_name: opt.proofFileName,
                file_name: opt.proofFileName,
              }
            : it.payment_proof_attachment || null,
        };
      })
      .filter((it) => {
        if (!startDate || !endDate) return true;
        const txDate = String(it.tx_date || it.check_in_date || '').slice(0, 10);
        const dueDate = String(it.due_date || '').slice(0, 10);
        const inTxRange = txDate ? txDate >= startDate && txDate <= endDate : false;
        const inDueRange = dueDate ? dueDate >= startDate && dueDate <= endDate : false;
        if (!txDate && !dueDate) return true;
        return inTxRange || inDueRange;
      });
  }, [subledger, optimisticDeletedIds, optimisticSettledMap, startDate, endDate]);

  const effectiveGuestUnpaidCount = useMemo(
    () => effectiveReceivables.filter((i) => i.source !== 'OTA' && i.status === 'UNPAID').length,
    [effectiveReceivables]
  );

  const effectiveGuestPartialCount = useMemo(
    () => effectiveReceivables.filter((i) => i.source !== 'OTA' && i.status === 'PARTIAL').length,
    [effectiveReceivables]
  );

  const effectiveGuestPaidCount = useMemo(
    () => effectiveReceivables.filter((i) => i.source !== 'OTA' && i.status === 'PAID').length,
    [effectiveReceivables]
  );

  const effectiveOtaUnpaidCount = useMemo(
    () => effectiveReceivables.filter((i) => i.source === 'OTA' && i.status === 'UNPAID').length,
    [effectiveReceivables]
  );

  const effectiveOtaPartialCount = useMemo(
    () => effectiveReceivables.filter((i) => i.source === 'OTA' && i.status === 'PARTIAL').length,
    [effectiveReceivables]
  );

  const effectiveOtaPaidCount = useMemo(
    () => effectiveReceivables.filter((i) => i.source === 'OTA' && i.status === 'PAID').length,
    [effectiveReceivables]
  );

  const availableOtaPlatforms = useMemo(() => {
    const set = new Set<string>();
    for (const it of effectiveReceivables) {
      if (it.source === 'OTA' && it.platform) {
        set.add(it.platform.toUpperCase());
      }
    }
    return Array.from(set).sort();
  }, [effectiveReceivables]);

  const filteredReceivables = useMemo(() => {
    const q = piutangSearch.trim().toLowerCase();
    return effectiveReceivables.filter((it) => {
      if (piutangCategoryTab === 'OTA') {
        if (it.source !== 'OTA') return false;
        if (
          piutangOtaPlatformFilter !== 'ALL' &&
          (it.platform || '').toUpperCase() !== piutangOtaPlatformFilter.toUpperCase()
        ) {
          return false;
        }
      } else {
        if (it.source === 'OTA') return false;
      }
      if (it.status !== piutangFilter) return false;
      if (!q) return true;
      return (
        it.customer_name.toLowerCase().includes(q) ||
        it.transaction_no.toLowerCase().includes(q) ||
        (it.ota_booking_number || '').toLowerCase().includes(q) ||
        (it.room_summary || '').toLowerCase().includes(q) ||
        (it.notes || '').toLowerCase().includes(q) ||
        (it.platform || '').toLowerCase().includes(q)
      );
    });
  }, [effectiveReceivables, piutangCategoryTab, piutangOtaPlatformFilter, piutangFilter, piutangSearch]);

  // Filtered COA
  const filteredCoa = useMemo(() => {
    const items = subledger?.coa_accounts || [];
    const q = coaSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (c) =>
        c.account_number.toLowerCase().includes(q) ||
        c.account_name.toLowerCase().includes(q) ||
        c.classification.toLowerCase().includes(q)
    );
  }, [subledger, coaSearch]);

  // Filtered PPN rows
  const filteredPpnRows = useMemo(() => {
    const rows = subledger?.ppn_summary.rows || [];
    if (ppnSourceFilter === 'ALL') return rows;
    return rows.filter((r) => r.source === ppnSourceFilter);
  }, [subledger, ppnSourceFilter]);

  // Filtered Service Charge rows
  const filteredServiceChargeRows = useMemo(() => {
    const rows = subledger?.service_charge_summary?.rows || [];
    if (serviceSourceFilter === 'ALL') return rows;
    return rows.filter((r) => r.source === serviceSourceFilter);
  }, [subledger, serviceSourceFilter]);

  // Asset filter options & filtered/sorted assets
  const assetCategoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of subledger?.fixed_assets.items || []) {
      if (a.category && a.category.trim()) set.add(a.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [subledger]);

  const assetLocationOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of subledger?.fixed_assets.items || []) {
      const loc = (a.storage_location || '').trim();
      if (loc && loc !== '-') set.add(loc);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [subledger]);

  const assetBrandOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of subledger?.fixed_assets.items || []) {
      const br = (a.brand || '').trim();
      if (br && br !== '-') set.add(br);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [subledger]);

  const normalizeAssetStatus = (raw?: string): 'ACTIVE' | 'MAINTENANCE' | 'WRITTEN_OFF' | 'SOLD' | 'LOST' => {
    const s = String(raw || 'ACTIVE').trim().toUpperCase();
    if (s === 'MAINTENANCE' || s === 'DALAM PERBAIKAN' || s === 'DALAM_PERBAIKAN' || s === 'SERVIS') {
      return 'MAINTENANCE';
    }
    if (s === 'WRITTEN_OFF' || s === 'RUSAK' || s === 'AFKIR') return 'WRITTEN_OFF';
    if (s === 'SOLD' || s === 'DIJUAL' || s === 'TERJUAL') return 'SOLD';
    if (s === 'LOST' || s === 'HILANG') return 'LOST';
    return 'ACTIVE';
  };

  const assetStatusCounts = useMemo(() => {
    const counts = { ACTIVE: 0, MAINTENANCE: 0, WRITTEN_OFF: 0, SOLD: 0, LOST: 0, ALL: 0 };
    for (const a of subledger?.fixed_assets.items || []) {
      const st = normalizeAssetStatus(a.status);
      counts[st] = (counts[st] || 0) + 1;
      counts.ALL += 1;
    }
    return counts;
  }, [subledger]);

  const filteredAndSortedAssets = useMemo(() => {
    const rawItems = subledger?.fixed_assets.items || [];
    const items = rawItems.map((a) =>
      Object.prototype.hasOwnProperty.call(optimisticAssetPhotoMap, a.id)
        ? { ...a, photo_data_url: optimisticAssetPhotoMap[a.id] }
        : a
    );
    const q = assetSearch.trim().toLowerCase();
    const filtered = items.filter((a) => {
      const st = normalizeAssetStatus(a.status);
      if (assetStatusFilter !== 'ALL' && st !== assetStatusFilter) return false;
      if (assetCategoryFilter !== 'ALL' && a.category !== assetCategoryFilter) return false;
      if (
        assetLocationFilter !== 'ALL' &&
        (a.storage_location || '-') !== assetLocationFilter
      ) {
        return false;
      }
      if (assetBrandFilter !== 'ALL' && (a.brand || '-') !== assetBrandFilter) return false;
      if (!q) return true;
      const codeStr = (a.asset_code || `AST-${String(a.id).padStart(4, '0')}`).toLowerCase();
      return (
        codeStr.includes(q) ||
        (a.asset_name || '').toLowerCase().includes(q) ||
        (a.brand || '').toLowerCase().includes(q) ||
        (a.serial_number || '').toLowerCase().includes(q) ||
        (a.storage_location || '').toLowerCase().includes(q) ||
        (a.category || '').toLowerCase().includes(q) ||
        (a.notes || '').toLowerCase().includes(q) ||
        (a.disposal_reason || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (assetSortBy === 'CATEGORY') {
        return (a.category || '').localeCompare(b.category || '') || b.id - a.id;
      }
      if (assetSortBy === 'LOCATION') {
        return (
          (a.storage_location || '-').localeCompare(b.storage_location || '-') || b.id - a.id
        );
      }
      if (assetSortBy === 'BRAND') {
        return (a.brand || '-').localeCompare(b.brand || '-') || b.id - a.id;
      }
      if (assetSortBy === 'NAME') {
        return (a.asset_name || '').localeCompare(b.asset_name || '') || b.id - a.id;
      }
      if (assetSortBy === 'VALUE_DESC') {
        return Number(b.current_value || 0) - Number(a.current_value || 0) || b.id - a.id;
      }
      return b.id - a.id;
    });
    return sorted;
  }, [
    subledger,
    optimisticAssetPhotoMap,
    assetSearch,
    assetStatusFilter,
    assetCategoryFilter,
    assetLocationFilter,
    assetBrandFilter,
    assetSortBy,
  ]);

  const groupedAssets = useMemo(() => {
    const map = new Map<
      string,
      {
        groupKey: string;
        representative: FixedAssetItem;
        units: FixedAssetItem[];
        totalPurchasePrice: number;
        totalCurrentValue: number;
        codeSummary: string;
        status: 'ACTIVE' | 'MAINTENANCE' | 'WRITTEN_OFF' | 'SOLD' | 'LOST';
      }
    >();

    for (const a of filteredAndSortedAssets) {
      const st = normalizeAssetStatus(a.status);
      const key = [
        (a.asset_name || '').trim().toUpperCase(),
        (a.category || '').trim().toUpperCase(),
        (a.brand || '-').trim().toUpperCase(),
        (a.storage_location || '-').trim().toUpperCase(),
        st,
      ].join('||');

      let grp = map.get(key);
      if (!grp) {
        grp = {
          groupKey: key,
          representative: a,
          units: [],
          totalPurchasePrice: 0,
          totalCurrentValue: 0,
          codeSummary: '',
          status: st,
        };
        map.set(key, grp);
      } else if (!grp.representative.photo_data_url && a.photo_data_url) {
        grp.representative = a;
      }
      grp.units.push(a);
      grp.totalPurchasePrice += Number(a.purchase_price) || 0;
      grp.totalCurrentValue += Number(a.current_value) || 0;
    }

    const list = Array.from(map.values());
    for (const g of list) {
      g.units.sort((x, y) => {
        const cx = x.asset_code || `AST-${String(x.id).padStart(4, '0')}`;
        const cy = y.asset_code || `AST-${String(y.id).padStart(4, '0')}`;
        return cx.localeCompare(cy, undefined, { numeric: true });
      });
      const firstWithPhoto = g.units.find((u) => Boolean(u.photo_data_url));
      g.representative = firstWithPhoto || g.units[0] || g.representative;
      const firstCode =
        g.units[0]?.asset_code || `AST-${String(g.units[0]?.id || 0).padStart(4, '0')}`;
      const lastCode =
        g.units[g.units.length - 1]?.asset_code ||
        `AST-${String(g.units[g.units.length - 1]?.id || 0).padStart(4, '0')}`;
      g.codeSummary = g.units.length > 1 ? `${firstCode} s/d ${lastCode}` : firstCode;
    }
    return list;
  }, [filteredAndSortedAssets]);

  const toggleAssetGroupExpand = (groupKey: string) => {
    setExpandedAssetGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const hasActiveAssetFilter = useMemo(
    () =>
      Boolean(
        assetSearch.trim() !== '' ||
          assetStatusFilter !== 'ACTIVE' ||
          assetCategoryFilter !== 'ALL' ||
          assetLocationFilter !== 'ALL' ||
          assetBrandFilter !== 'ALL'
      ),
    [assetSearch, assetStatusFilter, assetCategoryFilter, assetLocationFilter, assetBrandFilter]
  );

  const filteredAssetsTotalPurchasePrice = useMemo(
    () =>
      filteredAndSortedAssets.reduce((sum, a) => sum + (Number(a.purchase_price) || 0), 0),
    [filteredAndSortedAssets]
  );

  const filteredAssetsTotalCurrentValue = useMemo(
    () =>
      filteredAndSortedAssets.reduce((sum, a) => sum + (Number(a.current_value) || 0), 0),
    [filteredAndSortedAssets]
  );

  const effectiveAssetRowTotal =
    assetViewMode === 'GROUPED' ? groupedAssets.length : filteredAndSortedAssets.length;
  const assetNumericSize =
    assetPageSize === 'semua' ? effectiveAssetRowTotal || 1 : Number(assetPageSize);
  const assetTotalPages =
    assetPageSize === 'semua'
      ? 1
      : Math.max(1, Math.ceil(effectiveAssetRowTotal / assetNumericSize));
  const assetSafePage = Math.min(Math.max(1, assetPage), assetTotalPages);
  const assetStartIdx = assetPageSize === 'semua' ? 0 : (assetSafePage - 1) * assetNumericSize;
  const paginatedAssets = useMemo(() => {
    if (assetPageSize === 'semua') return filteredAndSortedAssets;
    return filteredAndSortedAssets.slice(assetStartIdx, assetStartIdx + assetNumericSize);
  }, [filteredAndSortedAssets, assetPageSize, assetStartIdx, assetNumericSize]);

  const paginatedAssetGroups = useMemo(() => {
    if (assetPageSize === 'semua') return groupedAssets;
    return groupedAssets.slice(assetStartIdx, assetStartIdx + assetNumericSize);
  }, [groupedAssets, assetPageSize, assetStartIdx, assetNumericSize]);

  const isAnalyticsDependent = ['transaksi', 'neraca', 'laba_rugi', 'arus_kas', 'jurnal', 'data_ppn', 'data_service_charge'].includes(subView);

  if (loading && !analytics && !financials && isAnalyticsDependent) {
    return <LoadingState label="Memuat data akuntansi OAK HIMS..." />;
  }
  if (isAnalyticsDependent && analyticsError) {
    return (
      <ErrorState
        message={analyticsError.message}
        onRetry={onRetry}
      />
    );
  }
  if (isAnalyticsDependent && !analytics && (dailyOpsError || financialsError)) {
    return (
      <ErrorState
        message={(dailyOpsError || financialsError)!.message}
        onRetry={onRetry}
      />
    );
  }
  if (isAnalyticsDependent && !analytics) {
    return <EmptyState title="Belum ada data akuntansi" message="Pilih periode untuk memuat laporan akuntansi." />;
  }

  // Delegate Neraca, Laba Rugi, Arus Kas to LaporanTabKeseluruhan which already renders the full statements
  if (subView === 'neraca' || subView === 'laba_rugi' || subView === 'arus_kas') {
    return (
      <LaporanTabKeseluruhan
        dailyOps={dailyOps}
        dailyOpsError={dailyOpsError}
        financials={financials}
        financialsError={financialsError}
        analytics={analytics}
        loading={loading}
        onRetry={onRetry}
        subView={subView}
      />
    );
  }

  const executeConfirmDelete = async () => {
    if (!confirmDeleteState) return;
    setDeleteBusy(true);
    try {
      const method = confirmDeleteState.method || 'DELETE';
      const res = await authenticatedFetch(confirmDeleteState.endpoint, {
        method,
        ...(confirmDeleteState.body
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(confirmDeleteState.body),
            }
          : {}),
      });
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        alert(json.message || 'Gagal menghapus data');
      } else {
        if (confirmDeleteState.deletedId) {
          const targetId = confirmDeleteState.deletedId;
          setOptimisticDeletedIds((prev) => {
            const next = new Set(prev);
            next.add(targetId);
            return next;
          });
        }
        setConfirmDeleteState(null);
        clearPaymentVoucherCache();
        onRetry();
      }
    } catch (err: any) {
      alert(err.message || 'Gagal menghapus data');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleExportAssetsXlsx = () => {
    const items = subledger?.fixed_assets.items || [];
    downloadAssetsXlsx(`Data_Aset_Tetap_HIMS_${endDate}.xlsx`, items);
  };

  const handleImportAssetsFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImportingXlsx(true);
    setImportNotice(null);
    try {
      const parsedRows = await parseUploadedAssetsFile(file);
      if (parsedRows.length === 0) {
        throw new Error(
          'Tidak ditemukan baris aset yang valid di dalam file. Pastikan kolom pertama berisi Nama Aset.'
        );
      }
      const res = await authenticatedFetch('/api/reports/accounting/assets/bulk-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          items: parsedRows,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        throw new Error(json.message || 'Gagal mengimpor file XLSX');
      }
      setImportNotice(`Berhasil mengimpor ${json.imported_count || parsedRows.length} data aset tetap.`);
      onRetry();
    } catch (err: any) {
      alert(err.message || 'Gagal membaca/mengimpor file XLSX');
    } finally {
      setImportingXlsx(false);
    }
  };

  const handleExportJurnalExcel = () => {
    const headerRow = [
      '#',
      'BID / No. Ref',
      'Kategori',
      'Tanggal',
      'Keterangan',
      'Metode Bayar',
      'Uang Masuk',
      'Uang Keluar',
      'Saldo',
    ];
    const dataRows = filteredJournalRows.map((r) => [
      r.row_no,
      r.bid_or_ref,
      r.badge_type,
      r.tx_datetime,
      r.description,
      r.payment_method,
      r.cash_in,
      r.cash_out,
      r.running_balance,
    ]);
    downloadExportXml(`Jurnal_Umum_${startDate}_${endDate}.xls`, [
      {
        name: 'Jurnal Umum',
        rows: [headerRow, ...dataRows],
      },
    ]);
  };

  const pl = analytics?.accounting_statements?.profit_loss;
  const bs = analytics?.accounting_statements?.balance_sheet;
  const cf = analytics?.accounting_statements?.cash_flow;

  return (
    <div className="space-y-5">
      {/* =====================================================================
          1. SUB-VIEW: TRANSAKSI (Ikhtisar Akuntansi Terintegrasi HIMS)
         ===================================================================== */}
      {subView === 'transaksi' && (
        <div className="space-y-5">
          <div className="bg-linear-to-r from-[#123524] via-[#1B4332] to-[#123524] rounded-2xl p-6 text-white shadow-md border border-emerald-800/40 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[#E6C786]/20 text-[#E6C786] border border-[#E6C786]/40">
                Pusat Akuntansi Terintegrasi OAK HIMS
              </span>
              <h2 className="text-xl font-bold mt-2 text-[#FDFBF7]">
                Ikhtisar Transaksi & Buku Besar Akuntansi
              </h2>
              <p className="text-xs text-emerald-100/80 mt-1">
                Seluruh angka dihitung otomatis 100% dari transaksi real HIMS (Penjualan Kamar, POS, Pembelian, Pengeluaran, Sheet Piutang, & Aset).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => onChangeSubView('jurnal')}
                className="px-3.5 py-2 rounded-xl bg-[#E6C786] text-[#123524] text-xs font-bold hover:bg-[#d8b774] transition shadow-xs"
              >
                Buka Jurnal Umum →
              </button>
              <button
                onClick={() => onChangeSubView('neraca')}
                className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/20 transition"
              >
                Lihat Neraca
              </button>
            </div>
          </div>

          {/* 4 Main Financial Pillar Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div
              onClick={() => onChangeSubView('laba_rugi')}
              className="cursor-pointer bg-white rounded-xl p-4 border border-slate-200/80 shadow-xs hover:border-emerald-700/40 transition"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>TOTAL PENDAPATAN (LABA RUGI)</span>
                <IconTrendingUp className="w-4 h-4 text-emerald-700" />
              </div>
              <div className="text-xl font-extrabold text-emerald-800 mt-2">
                {formatIdr(pl?.revenue.total_revenue || 0)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                <span>Laba Bersih:</span>
                <span className="font-bold text-slate-800">{formatIdr(pl?.net_profit || 0)}</span>
              </div>
            </div>

            <div
              onClick={() => onChangeSubView('arus_kas')}
              className="cursor-pointer bg-white rounded-xl p-4 border border-slate-200/80 shadow-xs hover:border-emerald-700/40 transition"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>SALDO KAS AKHIR (ARUS KAS)</span>
                <IconWallet className="w-4 h-4 text-emerald-700" />
              </div>
              <div className="text-xl font-extrabold text-slate-900 mt-2">
                {formatIdr(cf?.closing_cash_balance || 0)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                <span>Perubahan Kas Periode:</span>
                <span className="font-bold text-emerald-700">{formatIdr(cf?.net_cash_change || 0)}</span>
              </div>
            </div>

            <div
              onClick={() => onChangeSubView('piutang')}
              className="cursor-pointer bg-white rounded-xl p-4 border border-slate-200/80 shadow-xs hover:border-amber-600/40 transition"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>PIUTANG AKTIF (SHEET PIUTANG)</span>
                <IconTrendingUp className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-xl font-extrabold text-amber-700 mt-2">
                {formatIdr(subledger?.receivables.unpaid_total || 0)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                <span>Tagihan Belum Diterima:</span>
                <span className="font-bold text-slate-800">
                  {formatNumber(subledger?.receivables.unpaid_count || 0)} transaksi
                </span>
              </div>
            </div>

            <div
              onClick={() => onChangeSubView('hutang')}
              className="cursor-pointer bg-white rounded-xl p-4 border border-slate-200/80 shadow-xs hover:border-rose-600/40 transition"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>HUTANG USAHA BELUM LUNAS</span>
                <IconTrendingDown className="w-4 h-4 text-rose-600" />
              </div>
              <div className="text-xl font-extrabold text-rose-700 mt-2">
                {formatIdr(subledger?.payables.unpaid_total || 0)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                <span>Tagihan Supplier:</span>
                <span className="font-bold text-slate-800">
                  {formatNumber(subledger?.payables.unpaid_count || 0)} transaksi
                </span>
              </div>
            </div>
          </div>

          {/* Quick Navigation Grid for All 11 Sub-Menus */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Modul Buku Besar & Sub-Ledger Akuntansi</h3>
                <p className="text-xs text-slate-500">
                  Klik salah satu modul untuk membuka rincian laporan atau mengelola data akuntansi.
                </p>
              </div>
              <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
                Total Aset Neraca: {formatIdr(bs?.assets.total_assets || 0)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {AKUNTANSI_SUBVIEW_OPTIONS.filter((o) => o.value !== 'transaksi').map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => onChangeSubView(opt.value)}
                  className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-200 hover:border-[#123524] hover:bg-emerald-50/40 text-left transition group"
                >
                  <div className="w-9 h-9 rounded-lg bg-[#123524]/10 text-[#123524] group-hover:bg-[#123524] group-hover:text-[#E6C786] flex items-center justify-center transition">
                    {opt.icon}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-800 group-hover:text-[#123524]">
                      {opt.label}
                    </div>
                    <div className="text-[11px] text-slate-500">Buka modul →</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          5. SUB-VIEW: JURNAL (Jurnal Umum — Kronologi Uang Masuk, Keluar & Saldo)
         ===================================================================== */}
      {subView === 'jurnal' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-700" />
                Jurnal Umum
              </h2>
              <p className="text-xs text-slate-500">
                Kronologi transaksi uang masuk, uang keluar, dan saldo berjalan dari seluruh aktivitas HIMS ({startDate} s/d {endDate}).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void printJurnalUmumPdf({
                    startDate,
                    endDate,
                    badgeFilter: jurnalBadgeFilter,
                    searchQuery: jurnalSearch,
                    totalIn: subledger?.general_journal.total_in || 0,
                    totalOut: subledger?.general_journal.total_out || 0,
                    closingBalance: subledger?.general_journal.closing_balance || 0,
                    rows: filteredJournalRows,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <IconFileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={handleExportJurnalExcel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <IconDownload className="w-3.5 h-3.5" />
                Export Excel
              </button>
            </div>
          </div>

          {/* 4 Summary Cards matching ANKA reference in OAK Emerald/Gold */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-emerald-800">Total Uang Masuk</div>
              <div className="text-xl font-extrabold text-emerald-700 mt-1">
                {formatIdr(subledger?.general_journal.total_in || 0)}
              </div>
            </div>
            <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-rose-800">Total Uang Keluar</div>
              <div className="text-xl font-extrabold text-rose-600 mt-1">
                {formatIdr(subledger?.general_journal.total_out || 0)}
              </div>
            </div>
            <div className="bg-[#FDFBF7] border border-[#E6C786] rounded-xl p-4">
              <div className="text-xs font-semibold text-[#123524]">Saldo Akhir</div>
              <div className="text-xl font-extrabold text-[#123524] mt-1">
                {formatIdr(subledger?.general_journal.closing_balance || 0)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">Jumlah Transaksi</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">
                {formatNumber(filteredJournalRows.length)}
              </div>
            </div>
          </div>

          {/* Search & Category Filter */}
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex flex-1 items-center gap-2.5">
              <div className="relative flex-1">
                <IconSearch className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={jurnalSearch}
                  onChange={(e) => {
                    setJurnalSearch(e.target.value);
                    setJurnalPage(1);
                  }}
                  placeholder="Cari BID, nomor transaksi, atau keterangan..."
                  className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <label className="text-[11px] text-slate-400 shrink-0">Baris</label>
                <select
                  value={jurnalPageSize}
                  onChange={(e) => {
                    setJurnalPageSize(e.target.value as '30' | '50' | '100' | 'semua');
                    setJurnalPage(1);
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
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'Penjualan', 'Pemasukan', 'Pengeluaran', 'Pembelian', 'Transfer Investor'] as const).map(
                (cat) => (
                  <button
                    key={cat}
                    onClick={() => {
                      setJurnalBadgeFilter(cat);
                      setJurnalPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      jurnalBadgeFilter === cat
                        ? 'bg-[#123524] text-[#E6C786]'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat === 'ALL' ? 'Semua' : cat}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Journal Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    <th className="py-3 px-3 font-semibold w-12 bg-[#123524]">#</th>
                    <th className="py-3 px-3 font-semibold bg-[#123524]">BID / No. Ref</th>
                    <th className="py-3 px-3 font-semibold bg-[#123524]">Tanggal</th>
                    <th className="py-3 px-3 font-semibold bg-[#123524]">Keterangan</th>
                    <th className="py-3 px-3 font-semibold bg-[#123524]">Metode Bayar</th>
                    <th className="py-3 px-3 font-semibold text-right bg-[#123524]">Uang Masuk</th>
                    <th className="py-3 px-3 font-semibold text-right bg-[#123524]">Uang Keluar</th>
                    <th className="py-3 px-3 font-semibold text-right bg-[#123524]">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedJournalRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        Belum ada transaksi jurnal pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    paginatedJournalRows.map((row, idx) => {
                      const badgeColor =
                        row.badge_type === 'Penjualan'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : row.badge_type === 'Pemasukan'
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : row.badge_type === 'Pembelian'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : row.badge_type === 'Transfer Investor'
                          ? 'bg-purple-50 text-purple-800 border-purple-200'
                          : 'bg-rose-50 text-rose-800 border-rose-200';
                      return (
                        <tr key={row.id} className="hover:bg-emerald-50/30 transition">
                          <td className="py-3 px-3 text-slate-500 font-medium">{jurnalStartIdx + idx + 1}</td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-slate-800">{row.bid_or_ref}</div>
                            <span
                              className={`inline-block mt-0.5 px-2 py-0.2 rounded-md text-[10px] font-semibold border ${badgeColor}`}
                            >
                              {row.badge_type}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{row.tx_datetime}</td>
                          <td className="py-3 px-3 text-slate-800 font-medium">{row.description}</td>
                          <td className="py-3 px-3">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                              {row.payment_method}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                            {row.cash_in > 0 ? formatIdr(row.cash_in) : '-'}
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-rose-600 whitespace-nowrap">
                            {row.cash_out > 0 ? formatIdr(row.cash_out) : '-'}
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold text-slate-900 whitespace-nowrap">
                            {formatIdr(row.running_balance)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredJournalRows.length > 0 && (
              <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  {jurnalStartIdx + 1}&ndash;{Math.min(jurnalStartIdx + paginatedJournalRows.length, filteredJournalRows.length)} dari {filteredJournalRows.length}
                </span>
                {jurnalPageSize !== 'semua' && jurnalTotalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={jurnalSafePage <= 1}
                      onClick={() => setJurnalPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Sebelumnya
                    </button>
                    <span className="px-2 font-semibold text-slate-700">
                      Hal {jurnalSafePage} / {jurnalTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={jurnalSafePage >= jurnalTotalPages}
                      onClick={() => setJurnalPage((p) => Math.min(jurnalTotalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Berikutnya
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          6. SUB-VIEW: HUTANG (Buku Pencatatan Hutang Usaha — Pembelian HIMS + Hutang Manual)
         ===================================================================== */}
      {subView === 'hutang' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Buku Pencatatan Hutang Usaha</h2>
              <p className="text-xs text-slate-500">
                Rekapitulasi & pencatatan kewajiban hutang dari Purchase Order, Pengeluaran, dan Hutang Manual. Eksekusi approve & pembayaran dilakukan melalui menu <strong>Voucher Pembayaran</strong>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent('oak_hims_navigate_menu', { detail: 'Voucher Pembayaran' })
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold shadow-2xs transition cursor-pointer"
                title="Buka Menu Voucher Pembayaran untuk Approve & Pelunasan"
              >
                <span>Buka Voucher Pembayaran →</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAddPayableModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
              >
                + Catat Hutang Manual
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'UNPAID', label: 'Belum Bayar' },
                  { key: 'PARTIAL', label: 'Sebagian' },
                  { key: 'PAID', label: 'Lunas' },
                  { key: 'ALL', label: 'Semua' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => {
                    setHutangFilter(tab.key);
                    setHutangPage(1);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    hutangFilter === tab.key
                      ? 'bg-[#123524] text-[#E6C786]'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              {(hasActiveHutangColFilter || hutangSortSpec) && (
                <button
                  type="button"
                  onClick={() => {
                    setHutangColFilters({});
                    setHutangSortSpec(null);
                    setHutangPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
                >
                  Reset Filter Kolom
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <IconSearch className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={hutangSearch}
                  onChange={(e) => {
                    setHutangSearch(e.target.value);
                    setHutangPage(1);
                  }}
                  placeholder="Cari supplier atau transaksi..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200"
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <label className="text-[11px] text-slate-400 shrink-0">Baris</label>
                <select
                  value={hutangPageSize}
                  onChange={(e) => {
                    setHutangPageSize(e.target.value as '30' | '50' | '100' | 'semua');
                    setHutangPage(1);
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

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    <PayableColumnFilterTh
                      label="Supplier / Penerima"
                      colKey="supplier"
                      allValues={hutangUniqueOptions.supplier}
                      selectedValues={hutangColFilters.supplier ?? null}
                      onApply={handleApplyHutangColFilter}
                      sortDir={hutangSortSpec?.colKey === 'supplier' ? hutangSortSpec.dir : null}
                      onSortChange={handleHutangSortChange}
                    />
                    <th className="py-3 px-3.5 font-semibold bg-[#123524] whitespace-nowrap">Tanggal</th>
                    <th className="py-3 px-3 font-semibold text-center bg-[#123524] whitespace-nowrap">Data Rekening</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Transaksi</th>
                    <PayableColumnFilterTh
                      label="Jenis"
                      colKey="jenis"
                      allValues={hutangUniqueOptions.jenis}
                      selectedValues={hutangColFilters.jenis ?? null}
                      onApply={handleApplyHutangColFilter}
                      sortDir={hutangSortSpec?.colKey === 'jenis' ? hutangSortSpec.dir : null}
                      onSortChange={handleHutangSortChange}
                      align="center"
                    />
                    <PayableColumnFilterTh
                      label="Lokasi / Dept"
                      colKey="lokasi"
                      allValues={hutangUniqueOptions.lokasi}
                      selectedValues={hutangColFilters.lokasi ?? null}
                      onApply={handleApplyHutangColFilter}
                      sortDir={hutangSortSpec?.colKey === 'lokasi' ? hutangSortSpec.dir : null}
                      onSortChange={handleHutangSortChange}
                      align="center"
                    />
                    <th className="py-3 px-3.5 font-semibold bg-[#123524] whitespace-nowrap">Diajukan Oleh</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Total</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Sudah Bayar</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Sisa</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Jatuh Tempo</th>
                    <th className="py-3 px-3 font-semibold text-center bg-[#123524]">Nota</th>
                    <th className="py-3 px-3 font-semibold text-center bg-[#123524]">Persetujuan</th>
                    <th className="py-3 px-3 font-semibold text-center bg-[#123524]">Bukti Bayar</th>
                    <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Status</th>
                    <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedPayables.length === 0 ? (
                    <tr>
                      <td colSpan={16} className="py-10 text-center text-slate-400">
                        Tidak ada data hutang pada periode dan filter ini.
                      </td>
                    </tr>
                  ) : (
                    paginatedPayables.map((item) => {
                      const effApproval = item.status === 'PAID' ? 'APPROVED' : (item.approval_status || 'APPROVED');
                      const isExpenseItem = item.source === 'HIMS_PURCHASE' && item.tx_type === 'EXPENSE';
                      const isPurchaseItem = item.source === 'HIMS_PURCHASE' && item.tx_type !== 'EXPENSE';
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
                        {/* 3. Rekening Supplier */}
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
                        <td className="py-3 px-4 font-semibold">
                          <button
                            type="button"
                            onClick={() => setSelectedSummaryPayable(item)}
                            className="text-emerald-800 hover:text-emerald-950 hover:underline font-bold text-left cursor-pointer transition-colors"
                            title="Klik untuk melihat ringkasan item"
                          >
                            {item.transaction_no}
                          </button>
                          {item.notes && (
                            <div className="text-[10px] font-normal text-slate-500 truncate max-w-[200px]" title={item.notes}>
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
                        {/* 6. Lokasi Gudang / Dept */}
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
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {item.requested_by || 'Staff'}
                          </span>
                        </td>
                        {/* 8. Total */}
                        <td className="py-3 px-4 text-right font-bold text-slate-800">
                          {formatIdr(item.total_amount)}
                        </td>
                        {/* 9. Sudah Bayar */}
                        <td className="py-3 px-4 text-right font-semibold text-emerald-700">
                          {formatIdr(item.paid_amount)}
                        </td>
                        {/* 10. Sisa */}
                        <td className="py-3 px-4 text-right font-bold text-rose-600">
                          {formatIdr(item.remaining_amount)}
                        </td>
                        {/* 11. Jatuh Tempo */}
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {formatMediumDateId(item.due_date)}
                        </td>
                        {/* 12. Nota */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {item.invoice_attachment ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedProofModal({
                                  filePath: buildTransactionAttachmentFilePath(
                                    item.raw_id,
                                    item.invoice_attachment!.id
                                  ),
                                  title: `Nota Pengajuan — ${item.transaction_no}`,
                                  uploadId: null,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer"
                              title="Lihat Lampiran Nota Pengajuan"
                            >
                              <span>📎 Nota</span>
                            </button>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        {/* 13. Persetujuan (Read-only status pencatatan) */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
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
                        </td>
                        {/* 14. Bukti Bayar */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {item.payment_proof_attachment ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedProofModal({
                                  filePath: buildTransactionAttachmentFilePath(
                                    item.raw_id,
                                    item.payment_proof_attachment!.id
                                  ),
                                  title: `Bukti Bayar — ${item.transaction_no}`,
                                  uploadId: null,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors cursor-pointer"
                              title="Lihat Bukti Bayar"
                            >
                              <svg className="w-3 h-3 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                              </svg>
                              <span>Bukti</span>
                            </button>
                          ) : item.proof_url ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedProofModal({
                                  filePath: item.proof_url!,
                                  title: `Bukti Bayar — ${item.transaction_no}`,
                                  uploadId: null,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors cursor-pointer"
                              title="Lihat Bukti Bayar"
                            >
                              <svg className="w-3 h-3 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                              </svg>
                              <span>Bukti</span>
                            </button>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        {/* 15. Status */}
                        <td className="py-3 px-4 text-center">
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
                            {item.status !== 'PAID' && (
                              <button
                                type="button"
                                onClick={() =>
                                  window.dispatchEvent(
                                    new CustomEvent('oak_hims_navigate_menu', {
                                      detail: 'Voucher Pembayaran',
                                    })
                                  )
                                }
                                title="Proses Approve & Pembayaran di Menu Voucher Pembayaran"
                                className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 transition cursor-pointer"
                              >
                                Ke Voucher →
                              </button>
                            )}
                            {item.source === 'MANUAL' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDeleteState({
                                    title: 'Hapus Catatan Hutang Manual',
                                    description: `Apakah Anda yakin ingin menghapus catatan hutang manual "${item.supplier_name}" (${item.transaction_no}) sebesar ${formatIdr(item.total_amount)}?`,
                                    endpoint: `/api/reports/accounting/payables/${encodeURIComponent(item.id)}?property_id=${propertyId}`,
                                  })
                                }
                                title="Hapus Catatan Hutang Manual"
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
                      Total ({filteredPayables.length} transaksi)
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap bg-[#f3f6f4]">
                      {formatIdr(filteredPayables.reduce((s, i) => s + i.total_amount, 0))}
                    </td>
                    <td className="py-3 px-4 text-right text-emerald-700 whitespace-nowrap bg-[#f3f6f4]">
                      Dibayar: {formatIdr(filteredPayables.reduce((s, i) => s + i.paid_amount, 0))}
                    </td>
                    <td className="py-3 px-4 text-right text-rose-600 whitespace-nowrap bg-[#f3f6f4]">
                      Belum dibayar: {formatIdr(filteredPayables.reduce((s, i) => s + i.remaining_amount, 0))}
                    </td>
                    <td colSpan={6} className="bg-[#f3f6f4]" />
                  </tr>
                </tfoot>
              </table>
            </div>
            {filteredPayables.length > 0 && (
              <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  {hutangStartIdx + 1}&ndash;
                  {Math.min(hutangStartIdx + paginatedPayables.length, filteredPayables.length)} dari{' '}
                  {filteredPayables.length} transaksi
                </span>
                {hutangPageSize !== 'semua' && hutangTotalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={hutangSafePage <= 1}
                      onClick={() => setHutangPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Sebelumnya
                    </button>
                    <span className="px-2 font-semibold text-slate-700">
                      Hal {hutangSafePage} / {hutangTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={hutangSafePage >= hutangTotalPages}
                      onClick={() => setHutangPage((p) => Math.min(hutangTotalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Berikutnya
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          7. SUB-VIEW: PIUTANG (Dual Tab: Piutang Tamu & Korporat + Piutang OTA)
         ===================================================================== */}
      {subView === 'piutang' && (
        <div className="space-y-4">
          {/* Dual-Tab Category Header */}
          <div className="flex border-b border-slate-200 gap-2 pb-1">
            <button
              type="button"
              onClick={() => {
                setPiutangCategoryTab('GUEST');
                setPiutangFilter('UNPAID');
              }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-t-xl text-xs font-bold transition-all border-b-2 cursor-pointer ${
                piutangCategoryTab === 'GUEST'
                  ? 'border-[#123524] text-[#123524] bg-emerald-50/50'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
              }`}
            >
              <span>Piutang Tamu & Korporat</span>
              {(effectiveGuestUnpaidCount + effectiveGuestPartialCount) > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-700">
                  {effectiveGuestUnpaidCount + effectiveGuestPartialCount} belum lunas
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setPiutangCategoryTab('OTA');
                setPiutangFilter('UNPAID');
              }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-t-xl text-xs font-bold transition-all border-b-2 cursor-pointer ${
                piutangCategoryTab === 'OTA'
                  ? 'border-[#123524] text-[#123524] bg-emerald-50/50'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
              }`}
            >
              <span>Piutang OTA (Online Travel Agent)</span>
              {(effectiveOtaUnpaidCount + effectiveOtaPartialCount) > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800">
                  {effectiveOtaUnpaidCount + effectiveOtaPartialCount} belum lunas
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                {piutangCategoryTab === 'GUEST' ? 'Piutang Tamu & Korporat' : 'Piutang OTA (City Ledger)'}
              </h2>
              <p className="text-xs text-slate-500">
                {piutangCategoryTab === 'GUEST'
                  ? 'Otomatis menarik seluruh reservasi Check-Out yang belum lunas dari Sheet Piutang HIMS & piutang manual.'
                  : 'Daftar reservasi tamu OTA (Agoda, Trip.com, Traveloka, Booking.com, dll.) yang telah check-out namun dana pembayaran kamar belum dicairkan ke rekening hotel.'}
              </p>
            </div>
            {piutangCategoryTab === 'GUEST' && (
              <button
                onClick={() => setShowAddReceivableModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
              >
                + Tambah Piutang Manual
              </button>
            )}
          </div>

          {/* Filter Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  {
                    key: 'UNPAID' as const,
                    label: 'Belum Lunas',
                    count:
                      piutangCategoryTab === 'GUEST'
                        ? effectiveGuestUnpaidCount
                        : effectiveOtaUnpaidCount,
                  },
                  {
                    key: 'PARTIAL' as const,
                    label: 'Lunas Sebagian',
                    count:
                      piutangCategoryTab === 'GUEST'
                        ? effectiveGuestPartialCount
                        : effectiveOtaPartialCount,
                  },
                  {
                    key: 'PAID' as const,
                    label: 'Lunas',
                    count:
                      piutangCategoryTab === 'GUEST'
                        ? effectiveGuestPaidCount
                        : effectiveOtaPaidCount,
                  },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => setPiutangFilter(tab.key)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                      piutangFilter === tab.key
                        ? 'bg-[#123524] text-[#E6C786]'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count > 0 && (
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                          piutangFilter === tab.key
                            ? 'bg-[#E6C786] text-[#123524]'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-72">
                <IconSearch className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={piutangSearch}
                  onChange={(e) => setPiutangSearch(e.target.value)}
                  placeholder={
                    piutangCategoryTab === 'GUEST'
                      ? 'Cari pelanggan, BID, atau kamar...'
                      : 'Cari tamu, BID, No. Booking OTA, atau kamar...'
                  }
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200"
                />
              </div>
            </div>

            {/* Platform filter pills for OTA */}
            {piutangCategoryTab === 'OTA' && availableOtaPlatforms.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 text-xs">
                <span className="text-[11px] font-bold text-slate-500 mr-1">Platform OTA:</span>
                <button
                  type="button"
                  onClick={() => setPiutangOtaPlatformFilter('ALL')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                    piutangOtaPlatformFilter === 'ALL'
                      ? 'bg-emerald-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Semua OTA
                </button>
                {availableOtaPlatforms.map((plat) => (
                  <button
                    key={plat}
                    type="button"
                    onClick={() => setPiutangOtaPlatformFilter(plat)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                      piutangOtaPlatformFilter === plat
                        ? 'bg-emerald-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {plat}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    {piutangCategoryTab === 'GUEST' ? (
                      <>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Pelanggan</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Transaksi</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Tanggal</th>
                        <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Total</th>
                        <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Sudah Terima</th>
                        <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Sisa</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Jatuh Tempo</th>
                        <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Bukti Bayar</th>
                        <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Status</th>
                        <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Aksi</th>
                      </>
                    ) : (
                      <>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Nama Tamu & Kamar</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Platform OTA & BID</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">No. Booking OTA</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Tanggal</th>
                        <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Tagihan Kamar</th>
                        <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Pencairan Diterima</th>
                        <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Sisa Piutang OTA</th>
                        <th className="py-3 px-4 font-semibold bg-[#123524]">Tgl Check-Out</th>
                        <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Bukti Bayar</th>
                        <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Status</th>
                        <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Aksi</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReceivables.length === 0 ? (
                    <tr>
                      <td colSpan={piutangCategoryTab === 'GUEST' ? 10 : 11} className="py-10 text-center text-slate-400">
                        {piutangCategoryTab === 'GUEST'
                          ? 'Tidak ada data piutang tamu pada tab dan periode ini.'
                          : 'Tidak ada data piutang OTA pada tab dan periode ini.'}
                      </td>
                    </tr>
                  ) : (
                    paginateRows(filteredReceivables, piutangPage, piutangPageSize).paginatedRows.map((item, rowIdx) => (
                      <tr key={`${piutangCategoryTab}-${item.id}-${rowIdx}`} className="hover:bg-emerald-50/30 transition">
                        {piutangCategoryTab === 'GUEST' ? (
                          <>
                            <td className="py-3 px-4 font-bold text-slate-900">
                              {item.customer_name}
                              {item.room_summary && (
                                <div className="text-[10px] font-normal text-slate-500">{item.room_summary}</div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-bold text-emerald-800">{item.transaction_no}</div>
                              <span className="text-[10px] text-slate-400">
                                {item.source === 'HIMS_RESERVATION' ? 'Sheet Piutang HIMS' : 'Piutang Manual'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                              {formatMediumDateId(item.check_in_date || item.tx_date)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-800">
                              {formatIdr(item.total_amount)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-700">
                              {formatIdr(item.paid_amount)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-rose-600">
                              {formatIdr(item.remaining_amount)}
                            </td>
                            <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                              {formatMediumDateId(item.due_date)}
                            </td>
                            <td className="py-3 px-4 text-center">
                              {item.proof_url || item.payment_proof_attachment ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedProofModal({
                                      filePath:
                                        item.proof_url ||
                                        `/api/reports/accounting/receivables/${encodeURIComponent(item.id)}/proof?property_id=${propertyId}`,
                                      title: `Bukti Pembayaran Piutang — ${item.transaction_no} (${item.customer_name})`,
                                      uploadId: item.id,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-semibold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                  title={item.payment_proof_attachment?.original_name || 'Lihat Bukti Pembayaran'}
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Bukti</span>
                                </button>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${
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
                                  ? 'Lunas Sebagian'
                                  : 'Belum Lunas'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {item.status !== 'PAID' && (
                                  <button
                                    type="button"
                                    onClick={() => setSettleModalState({ mode: 'RECEIVABLE', item })}
                                    title="Terima Pembayaran Piutang"
                                    className="w-8 h-8 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 inline-flex items-center justify-center transition cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDeleteState({
                                      title: 'Hapus Transaksi & Riwayat Piutang',
                                      description: `Apakah Anda yakin ingin menghapus transaksi "${item.customer_name}" (${item.transaction_no}) sebesar ${formatIdr(item.total_amount)}? Seluruh riwayat transaksi yang bersangkutan juga akan dihapus permanen dari laporan transaksi dan penjualan.`,
                                      endpoint: `/api/reports/accounting/receivables/${encodeURIComponent(item.id)}?property_id=${propertyId}`,
                                      deletedId: item.id,
                                    })
                                  }
                                  title="Hapus Transaksi & Riwayat"
                                  className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-3 px-4 font-bold text-slate-900">
                              {item.customer_name}
                              {item.room_summary && (
                                <div className="text-[10px] font-normal text-slate-500">{item.room_summary}</div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  {item.platform || 'OTA'}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] font-bold text-emerald-800">{item.transaction_no}</div>
                            </td>
                            <td className="py-3 px-4">
                              {item.ota_booking_number ? (
                                <span className="font-mono text-[11px] font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                                  {item.ota_booking_number}
                                </span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                              {formatMediumDateId(item.check_in_date || item.tx_date)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-800">
                              {formatIdr(item.total_amount)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-emerald-700">
                              {formatIdr(item.paid_amount)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-rose-600">
                              {formatIdr(item.remaining_amount)}
                            </td>
                            <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                              {formatMediumDateId(item.due_date)}
                            </td>
                            <td className="py-3 px-4 text-center">
                              {item.proof_url || item.payment_proof_attachment ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedProofModal({
                                      filePath:
                                        item.proof_url ||
                                        `/api/reports/accounting/receivables/${encodeURIComponent(item.id)}/proof?property_id=${propertyId}`,
                                      title: `Bukti Pencairan Dana OTA — ${item.platform || 'OTA'} (${item.transaction_no} • ${item.customer_name})`,
                                      uploadId: item.id,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-semibold text-[11px] inline-flex items-center gap-1 transition cursor-pointer"
                                  title={item.payment_proof_attachment?.original_name || 'Lihat Bukti Transfer Pencairan'}
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Bukti</span>
                                </button>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${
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
                                  ? 'Lunas Sebagian'
                                  : 'Belum Lunas'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {item.status !== 'PAID' ? (
                                  <button
                                    type="button"
                                    onClick={() => setSettleModalState({ mode: 'RECEIVABLE', item })}
                                    title="Catat Pencairan Dana OTA"
                                    className="px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs transition cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-200" />
                                    <span>Pencairan</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] font-semibold text-emerald-600 inline-flex items-center gap-1 whitespace-nowrap">
                                    <Check className="w-3.5 h-3.5" /> Lunas
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDeleteState({
                                      title: 'Hapus Transaksi & Riwayat Reservasi OTA',
                                      description: `Apakah Anda yakin ingin menghapus transaksi OTA "${item.customer_name}" (${item.transaction_no}) sebesar ${formatIdr(item.total_amount)}? Seluruh riwayat transaksi yang bersangkutan akan dihapus permanen dari laporan transaksi, laporan penjualan, dan kalender reservasi.`,
                                      endpoint: `/api/reports/accounting/receivables/${encodeURIComponent(item.id)}?property_id=${propertyId}`,
                                      deletedId: item.id,
                                    })
                                  }
                                  title="Hapus Transaksi & Riwayat"
                                  className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-emerald-950/5 font-extrabold text-slate-900 border-t border-slate-200">
                    <td colSpan={piutangCategoryTab === 'GUEST' ? 3 : 4} className="py-3 px-4">
                      Total ({filteredReceivables.length} transaksi)
                    </td>
                    <td className="py-3 px-4 text-right">
                      {formatIdr(filteredReceivables.reduce((s, i) => s + i.total_amount, 0))}
                    </td>
                    <td className="py-3 px-4 text-right text-emerald-700">
                      {piutangCategoryTab === 'GUEST' ? 'Diterima: ' : 'Telah Cair: '}
                      {formatIdr(filteredReceivables.reduce((s, i) => s + i.paid_amount, 0))}
                    </td>
                    <td className="py-3 px-4 text-right text-rose-600">
                      {piutangCategoryTab === 'GUEST' ? 'Belum Lunas: ' : 'Belum Lunas: '}
                      {formatIdr(filteredReceivables.reduce((s, i) => s + i.remaining_amount, 0))}
                    </td>
                    <td colSpan={4} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <TablePaginationFooter
              totalFiltered={filteredReceivables.length}
              page={paginateRows(filteredReceivables, piutangPage, piutangPageSize).safePage}
              pageSize={piutangPageSize}
              onPageChange={setPiutangPage}
              onPageSizeChange={setPiutangPageSize}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          8. SUB-VIEW: ASET (Daftar Aset Tetap + Lokasi Penyimpanan + Export/Import XLSX)
         ===================================================================== */}
      {subView === 'aset' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 flex flex-wrap items-center gap-2">
                <span>Aset</span>
                {hasActiveAssetFilter ? (
                  <span className="text-xs font-semibold text-slate-600">
                    ({filteredAndSortedAssets.length} barang sesuai pencarian dari{' '}
                    {subledger?.fixed_assets.active_count || 0} aset aktif · Total Harga Beli:{' '}
                    <strong className="text-slate-800">
                      {formatIdr(filteredAssetsTotalPurchasePrice)}
                    </strong>{' '}
                    · Total Nilai Aset:{' '}
                    <strong className="text-emerald-800">
                      {formatIdr(filteredAssetsTotalCurrentValue)}
                    </strong>
                    )
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-slate-500">
                    ({subledger?.fixed_assets.active_count || 0} aktif · Total nilai:{' '}
                    <strong className="text-emerald-800">
                      {formatIdr(subledger?.fixed_assets.active_total_value || 0)}
                    </strong>
                    )
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500">
                Total nilai aset aktif otomatis mengisi akun <code className="font-bold">12000 - Aset Tetap</code> di Daftar Akun (COA) dan Laporan Neraca.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={assetFileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleImportAssetsFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={importingXlsx}
                onClick={() => assetFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-800/30 bg-white hover:bg-emerald-50 text-[#123524] text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
              >
                <IconFileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                {importingXlsx ? 'Mengimpor...' : 'Import XLSX'}
              </button>
              <button
                type="button"
                onClick={handleExportAssetsXlsx}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-800/30 bg-white hover:bg-emerald-50 text-[#123524] text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <IconDownload className="w-3.5 h-3.5 text-emerald-700" />
                Export XLSX
              </button>
              <button
                type="button"
                onClick={() => setShowAddAssetModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
              >
                + Tambah Aset
              </button>
            </div>
          </div>

          {importNotice && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center justify-between">
              <span>{importNotice}</span>
              <button
                type="button"
                onClick={() => setImportNotice(null)}
                className="text-emerald-700 hover:text-emerald-950 font-bold"
              >
                Tutup
              </button>
            </div>
          )}

          {/* Toolbar Filter, Sort, Search & Baris Aset */}
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
            {/* Baris 1: Tab Status Siklus Hidup Aset & Sakelar Mode Tampilan (Ringkas vs Rincian) */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'ACTIVE' as const, label: 'Aktif', count: assetStatusCounts.ACTIVE },
                  {
                    key: 'MAINTENANCE' as const,
                    label: 'Dalam Servis',
                    count: assetStatusCounts.MAINTENANCE,
                  },
                  {
                    key: 'WRITTEN_OFF' as const,
                    label: 'Rusak / Afkir',
                    count: assetStatusCounts.WRITTEN_OFF,
                  },
                  { key: 'SOLD' as const, label: 'Terjual', count: assetStatusCounts.SOLD },
                  { key: 'LOST' as const, label: 'Hilang', count: assetStatusCounts.LOST },
                  { key: 'ALL' as const, label: 'Semua Status', count: assetStatusCounts.ALL },
                ].map((tab) => {
                  const isActive = assetStatusFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setAssetStatusFilter(tab.key);
                        setAssetPage(1);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                        isActive
                          ? 'bg-[#123524] text-[#E6C786] shadow-2xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none ${
                          isActive
                            ? 'bg-emerald-900/90 text-[#E6C786]'
                            : 'bg-white text-slate-600 border border-slate-200'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setAssetViewMode('GROUPED');
                    setAssetPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assetViewMode === 'GROUPED'
                      ? 'bg-[#123524] text-[#E6C786] shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Kelompokkan aset dengan nama, merek, dan lokasi yang sama ke dalam 1 baris ringkas"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Mode Ringkas ({groupedAssets.length} Grup)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetViewMode('FLAT');
                    setAssetPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    assetViewMode === 'FLAT'
                      ? 'bg-[#123524] text-[#E6C786] shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Tampilkan setiap kode unik aset satu per satu"
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Mode Rincian ({filteredAndSortedAssets.length} Unit)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
              <div className="relative lg:col-span-3">
                <IconSearch className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={assetSearch}
                  onChange={(e) => {
                    setAssetSearch(e.target.value);
                    setAssetPage(1);
                  }}
                  placeholder="Cari kode, nama, merek, no seri..."
                  className="w-full pl-9 pr-7 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-800"
                />
                {assetSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setAssetSearch('');
                      setAssetPage(1);
                    }}
                    title="Bersihkan pencarian"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="lg:col-span-2">
                <select
                  value={assetCategoryFilter}
                  onChange={(e) => {
                    setAssetCategoryFilter(e.target.value);
                    setAssetPage(1);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-700 font-medium"
                >
                  <option value="ALL">Semua Kategori</option>
                  {assetCategoryOptions.map((cat) => (
                    <option key={cat} value={cat}>
                      Kategori: {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <select
                  value={assetLocationFilter}
                  onChange={(e) => {
                    setAssetLocationFilter(e.target.value);
                    setAssetPage(1);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-700 font-medium"
                >
                  <option value="ALL">Semua Lokasi Penyimpanan</option>
                  {assetLocationOptions.map((loc) => (
                    <option key={loc} value={loc}>
                      Lokasi: {loc}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <select
                  value={assetBrandFilter}
                  onChange={(e) => {
                    setAssetBrandFilter(e.target.value);
                    setAssetPage(1);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-700 font-medium"
                >
                  <option value="ALL">Semua Merek</option>
                  {assetBrandOptions.map((br) => (
                    <option key={br} value={br}>
                      Merek: {br}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <select
                  value={assetSortBy}
                  onChange={(e) => {
                    setAssetSortBy(e.target.value as any);
                    setAssetPage(1);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-700 font-bold"
                >
                  <option value="NEWEST">Urutkan: Terbaru</option>
                  <option value="CATEGORY">Urutkan: Kategori (A-Z)</option>
                  <option value="LOCATION">Urutkan: Lokasi Penyimpanan (A-Z)</option>
                  <option value="BRAND">Urutkan: Merek (A-Z)</option>
                  <option value="NAME">Urutkan: Nama Barang (A-Z)</option>
                  <option value="VALUE_DESC">Urutkan: Nilai Saat Ini Tertinggi</option>
                </select>
              </div>

              <div className="lg:col-span-1 flex items-center justify-end gap-1.5">
                <label className="text-[11px] text-slate-400 shrink-0">Baris</label>
                <select
                  value={assetPageSize}
                  onChange={(e) => {
                    setAssetPageSize(e.target.value as '30' | '50' | '100' | 'semua');
                    setAssetPage(1);
                  }}
                  className="w-full sm:w-auto text-xs bg-white border border-slate-200 rounded-lg px-2 py-2 text-slate-700 font-medium focus:outline-hidden focus:ring-1 focus:ring-emerald-400 cursor-pointer"
                >
                  <option value="30">30</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                  <option value="semua">Semua</option>
                </select>
              </div>
            </div>

            {hasActiveAssetFilter && (
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-slate-700">
                  <span>
                    Hasil Pencarian
                    {assetSearch.trim() ? (
                      <>
                        {' '}
                        untuk <strong className="text-emerald-950">&ldquo;{assetSearch.trim()}&rdquo;</strong>
                      </>
                    ) : (
                      ' Filter'
                    )}
                    :
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#123524] text-[#E6C786] font-extrabold">
                    {filteredAndSortedAssets.length} Unit ({groupedAssets.length} Grup)
                  </span>
                  <span>
                    Total Harga Beli:{' '}
                    <strong className="text-slate-900">
                      {formatIdr(filteredAssetsTotalPurchasePrice)}
                    </strong>
                  </span>
                  <span>
                    Total Nilai Aset Saat Ini:{' '}
                    <strong className="text-emerald-800">
                      {formatIdr(filteredAssetsTotalCurrentValue)}
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAssetSearch('');
                    setAssetStatusFilter('ACTIVE');
                    setAssetCategoryFilter('ALL');
                    setAssetLocationFilter('ALL');
                    setAssetBrandFilter('ALL');
                    setAssetPage(1);
                  }}
                  className="text-xs font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer"
                >
                  Reset Pencarian &amp; Filter
                </button>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            {(subledger?.fixed_assets.items || []).length === 0 ? (
              <div className="py-14 text-center">
                <IconPackage className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <div className="text-sm font-bold text-slate-600">Belum ada data aset</div>
                <p className="text-xs text-slate-400 mt-1">
                  Klik tombol &ldquo;+ Tambah Aset&rdquo; atau &ldquo;Import XLSX&rdquo; untuk mencatat inventaris & aset tetap hotel.
                </p>
              </div>
            ) : filteredAndSortedAssets.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                Tidak ada aset yang cocok dengan filter atau status saat ini.
              </div>
            ) : (
              <>
                <div className="overflow-auto max-h-[calc(100vh-270px)]">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-20">
                      <tr className="bg-[#123524] text-white text-left">
                        <th className="py-3 px-3.5 font-semibold bg-[#123524]">Kode Aset</th>
                        <th className="py-3 px-3 font-semibold text-center bg-[#123524]">Foto/Gambar</th>
                        <th className="py-3 px-3.5 font-semibold bg-[#123524]">Nama Barang</th>
                        <th className="py-3 px-3 font-semibold text-center bg-[#123524]">Jumlah (Qty)</th>
                        <th className="py-3 px-3.5 font-semibold bg-[#123524]">Merek</th>
                        <th className="py-3 px-3.5 font-semibold bg-[#123524]">No. Seri</th>
                        <th className="py-3 px-3.5 font-semibold bg-[#123524]">Lokasi Penyimpanan</th>
                        <th className="py-3 px-3.5 font-semibold text-right bg-[#123524]">Harga Beli</th>
                        <th className="py-3 px-3.5 font-semibold text-right bg-[#123524]">Nilai Saat Ini</th>
                        <th className="py-3 px-3 font-semibold text-center bg-[#123524]">Status</th>
                        <th className="py-3 px-3.5 font-semibold bg-[#123524]">Catatan</th>
                        <th className="py-3 px-3.5 font-semibold text-center bg-[#123524]">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {assetViewMode === 'GROUPED'
                        ? paginatedAssetGroups.map((group) => {
                            const rep = group.representative;
                            const qty = group.units.length;
                            const isExpanded = expandedAssetGroupKeys.has(group.groupKey);
                            const renderStatusBadge = (st: string, item?: FixedAssetItem) => {
                              const norm = normalizeAssetStatus(st);
                              if (norm === 'MAINTENANCE') {
                                return (
                                  <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[10px]">
                                    Dalam Servis
                                  </span>
                                );
                              }
                              if (norm === 'WRITTEN_OFF') {
                                return (
                                  <span className="inline-block px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 font-bold text-[10px]">
                                    Rusak / Afkir
                                  </span>
                                );
                              }
                              if (norm === 'SOLD') {
                                return (
                                  <div className="space-y-0.5">
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 font-bold text-[10px]">
                                      Terjual
                                    </span>
                                    {item?.disposal_price ? (
                                      <div className="text-[10px] font-bold text-sky-800">
                                        {formatIdr(item.disposal_price)}
                                      </div>
                                    ) : null}
                                  </div>
                                );
                              }
                              if (norm === 'LOST') {
                                return (
                                  <span className="inline-block px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 border border-slate-300 font-bold text-[10px]">
                                    Hilang
                                  </span>
                                );
                              }
                              return (
                                <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px]">
                                  Aktif
                                </span>
                              );
                            };

                            return (
                              <React.Fragment key={group.groupKey}>
                                <tr
                                  className={`transition ${
                                    isExpanded ? 'bg-emerald-50/40' : 'hover:bg-emerald-50/30'
                                  }`}
                                >
                                  <td className="py-3 px-3.5 font-mono text-[11px] font-bold text-[#123524]">
                                    <div>{group.codeSummary}</div>
                                    <div className="font-sans text-[10px] font-normal text-slate-400">
                                      {formatMediumDateId(rep.purchase_date)}
                                    </div>
                                    <div className="mt-1">
                                      <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-sans font-semibold text-[10px]">
                                        {rep.category}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-center">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setQuickPhotoGroupIds(group.units.map((u) => u.id));
                                        setQuickPhotoAsset(rep);
                                      }}
                                      title={
                                        rep.photo_data_url
                                          ? 'Klik untuk lihat / ganti foto grup aset ini'
                                          : 'Klik untuk upload foto atau buka kamera'
                                      }
                                      className="w-11 h-11 rounded-xl border border-dashed border-slate-300 hover:border-emerald-700 bg-slate-50/70 inline-flex items-center justify-center overflow-hidden transition cursor-pointer group mx-auto"
                                    >
                                      {rep.photo_data_url ? (
                                        <img
                                          src={rep.photo_data_url}
                                          alt={rep.asset_name}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <ImageIcon className="w-5 h-5 text-slate-400 group-hover:text-emerald-800 transition" />
                                      )}
                                    </button>
                                  </td>
                                  <td className="py-3 px-3.5 font-bold text-slate-900">
                                    <div>{rep.asset_name}</div>
                                    {qty > 1 && (
                                      <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                                        Harga satuan: {formatIdr(rep.purchase_price)}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3 px-3 text-center">
                                    {qty > 1 ? (
                                      <button
                                        type="button"
                                        onClick={() => toggleAssetGroupExpand(group.groupKey)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#123524] hover:bg-emerald-900 text-[#E6C786] font-extrabold text-[11px] shadow-2xs transition cursor-pointer"
                                        title="Klik untuk melihat rincian tiap kode aset"
                                      >
                                        <span>{qty} Unit</span>
                                        {isExpanded ? (
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    ) : (
                                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[11px]">
                                        1 Unit
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-3.5 font-medium text-slate-700">
                                    {rep.brand || '-'}
                                  </td>
                                  <td className="py-3 px-3.5 font-mono text-[11px] text-slate-700">
                                    {qty > 1 ? (
                                      <span className="text-[10px] font-sans text-slate-400 italic">
                                        Lihat rincian ({qty})
                                      </span>
                                    ) : (
                                      rep.serial_number || '-'
                                    )}
                                  </td>
                                  <td className="py-3 px-3.5 font-medium text-slate-700">
                                    {rep.storage_location || '-'}
                                  </td>
                                  <td className="py-3 px-3.5 text-right font-semibold text-slate-700">
                                    {formatIdr(group.totalPurchasePrice)}
                                  </td>
                                  <td className="py-3 px-3.5 text-right font-extrabold text-emerald-800">
                                    {formatIdr(group.totalCurrentValue)}
                                  </td>
                                  <td className="py-3 px-3 text-center">
                                    {renderStatusBadge(group.status, qty === 1 ? rep : undefined)}
                                  </td>
                                  <td className="py-3 px-3.5 text-slate-500">
                                    {rep.disposal_reason || rep.notes || '-'}
                                  </td>
                                  <td className="py-3 px-3.5 text-center">
                                    {qty > 1 ? (
                                      <div className="flex items-center justify-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => toggleAssetGroupExpand(group.groupKey)}
                                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#123524] font-bold text-[11px] transition cursor-pointer"
                                        >
                                          <span>{isExpanded ? 'Tutup' : 'Rincian'}</span>
                                          {isExpanded ? (
                                            <ChevronDown className="w-3.5 h-3.5" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setConfirmDeleteState({
                                              title: `Hapus Grup Aset (${qty} Unit)`,
                                              description: `Apakah Anda yakin ingin menghapus seluruh grup aset "${rep.asset_name}" sebanyak ${qty} unit (${group.codeSummary}) sekaligus?`,
                                              endpoint: '/api/reports/accounting/assets/bulk-delete',
                                              method: 'POST',
                                              body: {
                                                property_id: propertyId,
                                                ids: group.units.map((u) => u.id),
                                              },
                                            })
                                          }
                                          title={`Hapus Seluruh Grup (${qty} Unit)`}
                                          className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center justify-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setActionAssetItem(rep)}
                                          title="Tindakan Status Aset (Servis / Rusak / Jual)"
                                          className="px-2 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-[10px] inline-flex items-center gap-1 transition cursor-pointer"
                                        >
                                          <SlidersHorizontal className="w-3 h-3" />
                                          <span>Status</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingAssetItem(rep)}
                                          title="Edit Aset"
                                          className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 inline-flex items-center justify-center transition cursor-pointer"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setConfirmDeleteState({
                                              title: 'Hapus Aset Tetap',
                                              description: `Apakah Anda yakin ingin menghapus aset tetap "${rep.asset_name}" (${rep.asset_code})?`,
                                              endpoint: `/api/reports/accounting/assets/${rep.id}`,
                                            })
                                          }
                                          title="Hapus Aset"
                                          className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                                {qty > 1 &&
                                  isExpanded &&
                                  group.units.map((unit, uIdx) => (
                                    <tr
                                      key={unit.id}
                                      className="bg-slate-50/90 hover:bg-emerald-50/40 border-l-4 border-l-[#123524] transition"
                                    >
                                      <td className="py-2.5 pl-6 pr-3.5 font-mono text-[11px] font-bold text-[#123524]">
                                        <span className="text-slate-400 font-sans mr-1.5">
                                          #{uIdx + 1}
                                        </span>
                                        {unit.asset_code ||
                                          `AST-${String(unit.id).padStart(4, '0')}`}
                                      </td>
                                      <td className="py-2 px-3 text-center text-[10px] text-slate-300 select-none">
                                        —
                                      </td>
                                      <td className="py-2.5 px-3.5 font-semibold text-slate-700">
                                        {unit.asset_name}
                                      </td>
                                      <td className="py-2.5 px-3 text-center text-[10px] font-semibold text-slate-500">
                                        1 Unit
                                      </td>
                                      <td className="py-2.5 px-3.5 text-slate-600">
                                        {unit.brand || '-'}
                                      </td>
                                      <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700">
                                        {unit.serial_number || '-'}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-slate-600">
                                        {unit.storage_location || '-'}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-right text-slate-700">
                                        {formatIdr(unit.purchase_price)}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-right font-bold text-emerald-800">
                                        {formatIdr(unit.current_value)}
                                      </td>
                                      <td className="py-2.5 px-3 text-center">
                                        {renderStatusBadge(unit.status, unit)}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-slate-500">
                                        {unit.disposal_reason || unit.notes || '-'}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-center">
                                        <div className="flex items-center justify-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => setActionAssetItem(unit)}
                                            title="Tindakan Status Unit Ini (Servis / Rusak / Jual)"
                                            className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-[10px] inline-flex items-center gap-1 transition cursor-pointer"
                                          >
                                            <SlidersHorizontal className="w-3 h-3" />
                                            <span>Status</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEditingAssetItem(unit)}
                                            title="Edit Unit Ini"
                                            className="w-7 h-7 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 inline-flex items-center justify-center transition cursor-pointer"
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setConfirmDeleteState({
                                                title: 'Hapus Unit Aset',
                                                description: `Apakah Anda yakin ingin menghapus unit "${unit.asset_name}" dengan kode ${unit.asset_code}?`,
                                                endpoint: `/api/reports/accounting/assets/${unit.id}`,
                                              })
                                            }
                                            title="Hapus Unit Ini"
                                            className="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                              </React.Fragment>
                            );
                          })
                        : paginatedAssets.map((asset) => {
                            const norm = normalizeAssetStatus(asset.status);
                            return (
                              <tr key={asset.id} className="hover:bg-emerald-50/30 transition">
                                <td className="py-3 px-3.5 font-mono text-[11px] font-bold text-[#123524]">
                                  <div>
                                    {asset.asset_code || `AST-${String(asset.id).padStart(4, '0')}`}
                                  </div>
                                  <div className="font-sans text-[10px] font-normal text-slate-400">
                                    {formatMediumDateId(asset.purchase_date)}
                                  </div>
                                  <div className="mt-1">
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-sans font-semibold text-[10px]">
                                      {asset.category}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuickPhotoGroupIds([asset.id]);
                                      setQuickPhotoAsset(asset);
                                    }}
                                    title={
                                      asset.photo_data_url
                                        ? 'Klik untuk lihat / ganti foto aset'
                                        : 'Klik untuk upload foto atau buka kamera'
                                    }
                                    className="w-11 h-11 rounded-xl border border-dashed border-slate-300 hover:border-emerald-700 bg-slate-50/70 inline-flex items-center justify-center overflow-hidden transition cursor-pointer group mx-auto"
                                  >
                                    {asset.photo_data_url ? (
                                      <img
                                        src={asset.photo_data_url}
                                        alt={asset.asset_name}
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <ImageIcon className="w-5 h-5 text-slate-400 group-hover:text-emerald-800 transition" />
                                    )}
                                  </button>
                                </td>
                                <td className="py-3 px-3.5 font-bold text-slate-900">
                                  {asset.asset_name}
                                </td>
                                <td className="py-3 px-3 text-center">
                                  <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[11px]">
                                    1 Unit
                                  </span>
                                </td>
                                <td className="py-3 px-3.5 font-medium text-slate-700">
                                  {asset.brand || '-'}
                                </td>
                                <td className="py-3 px-3.5 font-mono text-[11px] text-slate-700">
                                  {asset.serial_number || '-'}
                                </td>
                                <td className="py-3 px-3.5 font-medium text-slate-700">
                                  {asset.storage_location || '-'}
                                </td>
                                <td className="py-3 px-3.5 text-right font-semibold text-slate-700">
                                  {formatIdr(asset.purchase_price)}
                                </td>
                                <td className="py-3 px-3.5 text-right font-extrabold text-emerald-800">
                                  {formatIdr(asset.current_value)}
                                </td>
                                <td className="py-3 px-3 text-center">
                                  {norm === 'MAINTENANCE' ? (
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[10px]">
                                      Dalam Servis
                                    </span>
                                  ) : norm === 'WRITTEN_OFF' ? (
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 font-bold text-[10px]">
                                      Rusak / Afkir
                                    </span>
                                  ) : norm === 'SOLD' ? (
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 font-bold text-[10px]">
                                      Terjual
                                    </span>
                                  ) : norm === 'LOST' ? (
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 border border-slate-300 font-bold text-[10px]">
                                      Hilang
                                    </span>
                                  ) : (
                                    <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px]">
                                      Aktif
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3.5 text-slate-500">
                                  {asset.disposal_reason || asset.notes || '-'}
                                </td>
                                <td className="py-3 px-3.5 text-center">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setActionAssetItem(asset)}
                                      title="Tindakan Status Aset (Servis / Rusak / Jual)"
                                      className="px-2 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-[10px] inline-flex items-center gap-1 transition cursor-pointer"
                                    >
                                      <SlidersHorizontal className="w-3 h-3" />
                                      <span>Status</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingAssetItem(asset)}
                                      title="Edit Aset"
                                      className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 inline-flex items-center justify-center transition cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDeleteState({
                                          title: 'Hapus Aset Tetap',
                                          description: `Apakah Anda yakin ingin menghapus aset tetap "${asset.asset_name}" (${asset.category})?`,
                                          endpoint: `/api/reports/accounting/assets/${asset.id}`,
                                        })
                                      }
                                      title="Hapus Aset"
                                      className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                    </tbody>
                    <tfoot className="sticky bottom-0 z-10 bg-[#f3f6f4] shadow-[0_-1px_0_0_#e2e8f0]">
                      <tr className="font-extrabold text-slate-900 border-t border-slate-200">
                        <td colSpan={7} className="py-3 px-3.5 whitespace-nowrap bg-[#f3f6f4]">
                          Total {hasActiveAssetFilter ? 'Sesuai Filter' : 'Aset Aktif'} (
                          {filteredAndSortedAssets.length} unit dalam {groupedAssets.length} grup)
                        </td>
                        <td className="py-3 px-3.5 text-right text-slate-800 whitespace-nowrap bg-[#f3f6f4]">
                          {formatIdr(filteredAssetsTotalPurchasePrice)}
                        </td>
                        <td className="py-3 px-3.5 text-right text-emerald-800 whitespace-nowrap bg-[#f3f6f4]">
                          {formatIdr(filteredAssetsTotalCurrentValue)}
                        </td>
                        <td colSpan={3} className="bg-[#f3f6f4]" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
                {effectiveAssetRowTotal > 0 && (
                  <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      {assetStartIdx + 1}&ndash;
                      {Math.min(
                        assetStartIdx +
                          (assetViewMode === 'GROUPED'
                            ? paginatedAssetGroups.length
                            : paginatedAssets.length),
                        effectiveAssetRowTotal
                      )}{' '}
                      dari {effectiveAssetRowTotal}{' '}
                      {assetViewMode === 'GROUPED' ? 'grup barang' : 'unit aset'} (Total{' '}
                      {filteredAndSortedAssets.length} unit)
                    </span>
                    {assetPageSize !== 'semua' && assetTotalPages > 1 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={assetSafePage <= 1}
                          onClick={() => setAssetPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                        >
                          Sebelumnya
                        </button>
                        <span className="px-2 font-semibold text-slate-700">
                          Hal {assetSafePage} / {assetTotalPages}
                        </span>
                        <button
                          type="button"
                          disabled={assetSafePage >= assetTotalPages}
                          onClick={() => setAssetPage((p) => Math.min(assetTotalPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                        >
                          Berikutnya
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          9. SUB-VIEW: LIST BANK (Rekening Auto Metode Bayar HIMS + Manual + Transfer Investor)
         ===================================================================== */}
      {subView === 'list_bank' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">List Bank</h2>
              <p className="text-xs text-slate-500">
                Saldo otomatis dari metode pembayaran HIMS dikurangi Transfer Investor, ditambah rekening manual.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setShowInvestorTransferModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold transition cursor-pointer"
              >
                Transfer Investor
              </button>
              <button
                onClick={() => setShowAddBankModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
              >
                + Tambah Bank
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Nama Bank</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">No. Rekening</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Atas Nama</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Saldo</th>
                    <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Sumber</th>
                    <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(subledger?.bank_list || []).map((bank) => (
                    <tr key={bank.id} className="hover:bg-emerald-50/30 transition">
                      <td className="py-3.5 px-4 font-bold text-slate-900 flex items-center gap-2">
                        <span>{bank.bank_name}</span>
                        {bank.source_type === 'AUTO' && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                            Auto
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600">{bank.account_number}</td>
                      <td className="py-3.5 px-4 text-slate-600">{bank.account_holder}</td>
                      <td className="py-3.5 px-4 text-right font-extrabold text-emerald-700">
                        {formatIdr(bank.balance)}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
                          {bank.source_type === 'AUTO' ? 'Metode Bayar' : 'Rekening Manual'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {bank.source_type === 'MANUAL' && bank.manual_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteState({
                                title: 'Hapus Rekening Bank Manual',
                                description: `Apakah Anda yakin ingin menghapus rekening bank manual "${bank.bank_name}"?`,
                                endpoint: `/api/reports/accounting/banks/${bank.manual_id}`,
                              })
                            }
                            title="Hapus Rekening Bank Manual"
                            className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Riwayat Transfer ke Investor */}
          {(subledger?.investor_transfers || []).length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-[#FDFBF7] border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-[#123524] uppercase tracking-wider">
                  Riwayat Transfer ke Investor
                </h3>
                <span className="text-xs font-bold text-rose-700">
                  Total Periode Ini: {formatIdr(subledger?.period_investor_transfers || 0)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 text-left">
                      <th className="py-2.5 px-4 font-semibold">Tanggal</th>
                      <th className="py-2.5 px-4 font-semibold">Nama Investor</th>
                      <th className="py-2.5 px-4 font-semibold">Dari Akun</th>
                      <th className="py-2.5 px-4 font-semibold">Keterangan</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(subledger?.investor_transfers || [])
                      .filter((tr) => {
                        const tDate = String(tr.transfer_date || '').slice(0, 10);
                        if (!startDate || !endDate || !tDate) return true;
                        return tDate >= startDate && tDate <= endDate;
                      })
                      .map((tr) => (
                        <tr key={tr.id}>
                          <td className="py-2.5 px-4 text-slate-600">{formatMediumDateId(tr.transfer_date)}</td>
                          <td className="py-2.5 px-4 font-bold text-slate-800">{tr.investor_name}</td>
                          <td className="py-2.5 px-4 font-semibold text-emerald-800">{tr.source_account}</td>
                          <td className="py-2.5 px-4 text-slate-500">{tr.notes || '-'}</td>
                          <td className="py-2.5 px-4 text-right font-bold text-rose-600">
                            {formatIdr(tr.amount)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          10. SUB-VIEW: DAFTAR AKUN (Chart of Accounts — COA)
         ===================================================================== */}
      {subView === 'daftar_akun' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Daftar Akun (Chart of Accounts)
              </h2>
              <p className="text-xs text-slate-500">
                Saldo tiap akun terhubung langsung dengan Kas & Bank, Sheet Piutang, Persediaan, Aset Tetap, Hutang Usaha, dan Neraca.
              </p>
            </div>
            <button
              onClick={() => setCoaModalItem(null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123524] hover:bg-emerald-950 text-[#E6C786] text-xs font-bold shadow-xs transition cursor-pointer"
            >
              + Tambah Akun
            </button>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="relative">
              <IconSearch className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={coaSearch}
                onChange={(e) => setCoaSearch(e.target.value)}
                placeholder="Cari nama atau nomor akun..."
                className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-slate-200"
              />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Nomor Akun</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Nama Akun</th>
                    <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Klasifikasi</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Saldo Awal</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Saldo Akhir (Live HIMS)</th>
                    <th className="py-3 px-4 font-semibold text-center bg-[#123524]">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCoa.map((acc) => (
                    <tr key={acc.account_number} className="hover:bg-emerald-50/30 transition">
                      <td className="py-3.5 px-4 font-bold text-slate-700">{acc.account_number}</td>
                      <td className="py-3.5 px-4 font-bold text-emerald-900">{acc.account_name}</td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                          {acc.classification}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right text-slate-500 font-medium">
                        {formatIdr(acc.opening_balance)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-extrabold text-slate-900">
                        {formatIdr(acc.current_balance)}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCoaModalItem(acc)}
                            title="Edit Akun / Saldo Awal"
                            className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 inline-flex items-center justify-center transition cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {!acc.is_system && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteState({
                                  title: 'Hapus Akun COA',
                                  description: `Apakah Anda yakin ingin menghapus akun "${acc.account_number} - ${acc.account_name}"?`,
                                  endpoint: `/api/reports/accounting/coa/${acc.id}`,
                                })
                              }
                              title="Hapus Akun COA"
                              className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          11. SUB-VIEW: DATA PPN (Rekap Pajak PPN Keluaran Kamar & POS vs PPN Masukan)
         ===================================================================== */}
      {subView === 'data_ppn' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Data PPN ({subledger?.ppn_summary.tax_percentage || 11}%)
              </h2>
              <p className="text-xs text-slate-500">
                Rekapitulasi Pajak Pertambahan Nilai (PPN) dari transaksi Kamar, Resto/POS, dan Pembelian.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">PPN Penjualan Kamar</div>
              <div className="text-xl font-extrabold text-emerald-800 mt-1">
                {formatIdr(subledger?.ppn_summary.room_tax_total || 0)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">PPN Penjualan POS</div>
              <div className="text-xl font-extrabold text-emerald-700 mt-1">
                {formatIdr(subledger?.ppn_summary.pos_tax_total || 0)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">PPN Masukan (Pembelian)</div>
              <div className="text-xl font-extrabold text-amber-700 mt-1">
                {formatIdr(subledger?.ppn_summary.purchase_tax_total || 0)}
              </div>
            </div>
            <div className="bg-[#FDFBF7] border border-[#E6C786] rounded-xl p-4">
              <div className="text-xs font-semibold text-[#123524]">Total PPN Keluaran Bersih</div>
              <div className="text-xl font-extrabold text-[#123524] mt-1">
                {formatIdr(subledger?.ppn_summary.net_ppn_payable || 0)}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'ALL', label: 'Semua Sumber' },
                { key: 'KAMAR', label: 'Kamar' },
                { key: 'POS', label: 'POS / Resto' },
                { key: 'PEMBELIAN', label: 'Pembelian' },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                onClick={() => setPpnSourceFilter(f.key)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                  ppnSourceFilter === f.key
                    ? 'bg-[#123524] text-[#E6C786]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Tanggal</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">No. Referensi / BID</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Sumber</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Pelanggan / Supplier</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">DPP</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">PPN</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Total Nilai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPpnRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Tidak ada baris PPN tercatat pada filter/periode ini.
                      </td>
                    </tr>
                  ) : (
                    paginateRows(filteredPpnRows, ppnPage, ppnPageSize).paginatedRows.map((row) => (
                      <tr key={row.id} className="hover:bg-emerald-50/30 transition">
                        <td className="py-3 px-4 text-slate-600">{formatMediumDateId(row.tx_date)}</td>
                        <td className="py-3 px-4 font-bold text-slate-800">{row.ref_no}</td>
                        <td className="py-3 px-4">
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                            {row.source}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-800">{row.party_name}</td>
                        <td className="py-3 px-4 text-right text-slate-600">{formatIdr(row.dpp_amount)}</td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700">
                          {formatIdr(row.ppn_amount)}
                        </td>
                        <td className="py-3 px-4 text-right font-extrabold text-slate-900">
                          {formatIdr(row.total_amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePaginationFooter
              totalFiltered={filteredPpnRows.length}
              page={paginateRows(filteredPpnRows, ppnPage, ppnPageSize).safePage}
              pageSize={ppnPageSize}
              onPageChange={setPpnPage}
              onPageSizeChange={setPpnPageSize}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          12. SUB-VIEW: DATA SERVICE CHARGE (Rekap Service Charge Kamar & POS)
         ===================================================================== */}
      {subView === 'data_service_charge' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Data Service Charge (
                {subledger?.service_charge_summary?.service_percentage ??
                  analytics?.pricing_settings?.service_charge_percent ??
                  0}
                %)
              </h2>
              <p className="text-xs text-slate-500">
                Rekapitulasi Service Charge dari transaksi Kamar, Folio Stay Charges, dan Resto/POS.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">Service Charge Kamar</div>
              <div className="text-xl font-extrabold text-emerald-800 mt-1">
                {formatIdr(subledger?.service_charge_summary?.room_service_total || 0)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">Service Charge POS / Resto</div>
              <div className="text-xl font-extrabold text-emerald-700 mt-1">
                {formatIdr(subledger?.service_charge_summary?.pos_service_total || 0)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">Jumlah Transaksi</div>
              <div className="text-xl font-extrabold text-slate-900 mt-1">
                {formatNumber(filteredServiceChargeRows.length)}
              </div>
            </div>
            <div className="bg-[#FDFBF7] border border-[#E6C786] rounded-xl p-4">
              <div className="text-xs font-semibold text-[#123524]">Total Service Charge Terkumpul</div>
              <div className="text-xl font-extrabold text-[#123524] mt-1">
                {formatIdr(subledger?.service_charge_summary?.total_service_charge || 0)}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'ALL', label: 'Semua Sumber' },
                { key: 'KAMAR', label: 'Kamar' },
                { key: 'POS', label: 'POS / Resto' },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                onClick={() => setServiceSourceFilter(f.key)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  serviceSourceFilter === f.key
                    ? 'bg-[#123524] text-[#E6C786]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-auto max-h-[calc(100vh-270px)]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#123524] text-white text-left">
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Tanggal</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">No. Referensi / BID</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Sumber</th>
                    <th className="py-3 px-4 font-semibold bg-[#123524]">Tamu / Pelanggan</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">DPP / Subtotal</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Service Charge</th>
                    <th className="py-3 px-4 font-semibold text-right bg-[#123524]">Total Nilai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredServiceChargeRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Tidak ada baris Service Charge tercatat pada filter/periode ini.
                      </td>
                    </tr>
                  ) : (
                    paginateRows(filteredServiceChargeRows, servicePage, servicePageSize).paginatedRows.map((row) => (
                      <tr key={row.id} className="hover:bg-emerald-50/30 transition">
                        <td className="py-3 px-4 text-slate-600">{formatMediumDateId(row.tx_date)}</td>
                        <td className="py-3 px-4 font-bold text-slate-800">{row.ref_no}</td>
                        <td className="py-3 px-4">
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                            {row.source}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-800">{row.party_name}</td>
                        <td className="py-3 px-4 text-right text-slate-600">{formatIdr(row.dpp_amount)}</td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700">
                          {formatIdr(row.service_amount)}
                        </td>
                        <td className="py-3 px-4 text-right font-extrabold text-slate-900">
                          {formatIdr(row.total_amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePaginationFooter
              totalFiltered={filteredServiceChargeRows.length}
              page={paginateRows(filteredServiceChargeRows, servicePage, servicePageSize).safePage}
              pageSize={servicePageSize}
              onPageChange={setServicePage}
              onPageSizeChange={setServicePageSize}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          INTERACTIVE MODALS
         ===================================================================== */}
      {coaModalItem !== undefined && (
        <CoaAccountModal
          propertyId={propertyId}
          initial={coaModalItem}
          onClose={() => setCoaModalItem(undefined)}
          onSaved={onRetry}
        />
      )}
      {showAddBankModal && (
        <AddBankModal
          propertyId={propertyId}
          onClose={() => setShowAddBankModal(false)}
          onSaved={onRetry}
        />
      )}
      {showInvestorTransferModal && (
        <InvestorTransferModal
          propertyId={propertyId}
          banks={subledger?.bank_list || []}
          defaultDate={endDate}
          onClose={() => setShowInvestorTransferModal(false)}
          onSaved={onRetry}
        />
      )}
      {(showAddAssetModal || editingAssetItem) && (
        <AddAssetModal
          propertyId={propertyId}
          defaultDate={endDate}
          initialAsset={editingAssetItem}
          categories={subledger?.fixed_assets.categories}
          onClose={() => {
            setShowAddAssetModal(false);
            setEditingAssetItem(null);
          }}
          onSaved={onRetry}
        />
      )}
      {quickPhotoAsset && (
        <AssetPhotoQuickModal
          propertyId={propertyId}
          asset={quickPhotoAsset}
          groupAssetIds={quickPhotoGroupIds}
          onClose={() => {
            setQuickPhotoAsset(null);
            setQuickPhotoGroupIds(undefined);
          }}
          onSaved={(updatedPhotoDataUrl, targetIds) => {
            if (Array.isArray(targetIds) && targetIds.length > 0) {
              setOptimisticAssetPhotoMap((prev) => {
                const next = { ...prev };
                targetIds.forEach((tid, idx) => {
                  next[tid] = idx === 0 ? (updatedPhotoDataUrl ?? null) : null;
                });
                return next;
              });
            }
            onRetry();
          }}
        />
      )}
      {actionAssetItem && (
        <AssetActionModal
          propertyId={propertyId}
          asset={actionAssetItem}
          defaultDate={endDate}
          onClose={() => setActionAssetItem(null)}
          onSaved={onRetry}
        />
      )}
      {showAddPayableModal && (
        <AddPayableOrReceivableModal
          mode="PAYABLE"
          propertyId={propertyId}
          onClose={() => setShowAddPayableModal(false)}
          onSaved={() => {
            clearPaymentVoucherCache();
            onRetry();
          }}
        />
      )}
      {showAddReceivableModal && (
        <AddPayableOrReceivableModal
          mode="RECEIVABLE"
          propertyId={propertyId}
          onClose={() => setShowAddReceivableModal(false)}
          onSaved={onRetry}
        />
      )}
      {settleModalState && (
        <SettlePaymentModal
          mode={settleModalState.mode}
          propertyId={propertyId}
          item={settleModalState.item}
          onClose={() => setSettleModalState(null)}
          onSaved={(payload) => {
            if (payload && settleModalState.mode === 'RECEIVABLE') {
              setOptimisticSettledMap((prev) => {
                const existing = prev[payload.id];
                return {
                  ...prev,
                  [payload.id]: {
                    paidDelta: (existing?.paidDelta || 0) + (payload.paidDelta || 0),
                    proofUrl: payload.proofUrl || existing?.proofUrl || null,
                    proofFileName: payload.proofFileName || existing?.proofFileName || null,
                  },
                };
              });
            }
            onRetry();
          }}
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

      {/* Popover Rekening & Info Supplier */}
      {activeBankPopoverPayable && (
        <div
          id="payable-bank-popover"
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
              ✕
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block">Rekening Bank</span>
              {activeBankPopoverPayable.bank_account || activeBankPopoverPayable.bank_name || activeBankPopoverPayable.bank_holder ? (
                <div className="mt-0.5 space-y-1">
                  <div className="font-medium text-slate-800">
                    {activeBankPopoverPayable.bank_name || 'Bank'}
                    {activeBankPopoverPayable.bank_holder ? ` a.n ${activeBankPopoverPayable.bank_holder}` : ''}
                  </div>
                  {activeBankPopoverPayable.bank_account && (
                    <div className="flex items-center justify-between gap-1.5 bg-slate-50 p-1.5 rounded-lg border border-slate-200">
                      <span className="font-mono font-bold text-slate-900 text-xs">
                        {activeBankPopoverPayable.bank_account}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyText('bank', activeBankPopoverPayable.bank_account!)}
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
              <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block">Email Supplier</span>
              {activeBankPopoverPayable.supplier_email ? (
                <div className="flex items-center justify-between gap-1.5 mt-1 bg-slate-50 p-1.5 rounded-lg border border-slate-200">
                  <span className="font-medium text-slate-800 text-xs truncate max-w-[170px]" title={activeBankPopoverPayable.supplier_email}>
                    {activeBankPopoverPayable.supplier_email}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyText('email', activeBankPopoverPayable.supplier_email!)}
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

      {/* Modal Ringkasan Item Transaksi */}
      {selectedSummaryPayable && (
        <PurchaseItemsSummaryModal
          payableId={selectedSummaryPayable.id}
          transactionNo={selectedSummaryPayable.transaction_no}
          supplierName={selectedSummaryPayable.supplier_name}
          onClose={() => setSelectedSummaryPayable(null)}
        />
      )}

      {/* Modal Preview Bukti Bayar */}
      {selectedProofModal && (
        <PaymentProofModal
          filePath={selectedProofModal.filePath}
          title={selectedProofModal.title}
          uploadId={selectedProofModal.uploadId}
          propertyId={propertyId}
          onUploaded={(newFilePath) => {
            const upId = selectedProofModal.uploadId ? String(selectedProofModal.uploadId) : '';
            if (upId && (upId.startsWith('OTA-AR-') || upId.startsWith('HIMS-AR-') || upId.startsWith('MANUAL-AR-'))) {
              setOptimisticSettledMap((prev) => {
                const existing = prev[upId];
                return {
                  ...prev,
                  [upId]: {
                    paidDelta: existing?.paidDelta || 0,
                    proofUrl: newFilePath || `/api/reports/accounting/receivables/${encodeURIComponent(upId)}/proof?property_id=${propertyId}&t=${Date.now()}`,
                    proofFileName: existing?.proofFileName || 'bukti-bayar',
                  },
                };
              });
            }
            onRetry?.();
          }}
          onClose={() => setSelectedProofModal(null)}
        />
      )}
    </div>
  );
};
