import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  fetchPurchaseOrders,
  fetchPurchaseOrderById,
  createPurchaseOrder,
  updatePurchaseOrder,
  updatePurchaseOrderStatus,
  fetchSuppliers,
  fetchRawMaterialCandidates,
  fetchProductPackagingsForGrn,
  fetchRequisitions,
  createRequisition,
  updateRequisition,
  executeRequisitionAction,
  completePoHandover,
  fetchHotelAssets,
  createGoodsReceipt,
  type PosPurchaseOrder,
  type PosSupplier,
  type RawMaterialCandidate,
  type ProductPackagingOption,
  type PosItemRequisition,
  type PosHotelAsset,
} from '../posInventory/posPurchaseOrderApi';
import { fetchStockLocations } from '../posInventory/posInventoryApi';
import type { StockLocation } from '../posInventory/posInventoryTypes';
import { uploadTransactionAttachmentApi, deleteTransactionAttachmentApi } from './transactionClient';
import { buildTransactionAttachmentFilePath, fetchAuthenticatedBlobObjectUrl } from '../common/securePrivateMedia';
import { AttachmentMiniThumb } from '../common/AttachmentMiniThumb';
import { CopyCodeButton } from '../common/CopyCodeButton';
import { authenticatedFetch } from '../../lib/authenticatedFetch';
import { PaymentVoucherWorkspace } from './PaymentVoucherWorkspace';
import {
  Tag,
  Package,
  CreditCard,
  ArrowRightLeft,
  ShoppingCart,
  Check,
  CheckCircle2,
  X,
  AlertCircle,
  MapPin,
  Bell,
  Zap,
  ClipboardList,
  FileText,
  Split,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Paperclip,
  Trash2,
} from 'lucide-react';

interface ProcurementPoSectionProps {
  propertyId: number;
  currentStaffName?: string;
  currentUserId?: string | number | null;
  searchQuery?: string;
  refreshTrigger?: number;
  showCreateModalExternal?: boolean;
  onClearShowCreateModalExternal?: () => void;
  onOpenReceiveGoodsForPo: (po: PosPurchaseOrder) => void;
  onOpenViewReceiptsForPo: (po: PosPurchaseOrder) => void;
  onOpenCreateInvoiceForPo?: (po: PosPurchaseOrder) => void;
  onOpenInvoiceDetailDrawer: (transactionId: number | string) => void;
  onOpenVendorSupplierMaster?: () => void;
  onRefreshParentTransactions?: () => void;
  initialStageTab?: WorkflowStageTab;
}

interface PoFormLineItem {
  id?: number | null;
  requisition_item_id?: number | null;
  selected_for_po?: boolean;
  product_id: string;
  packaging_id: string;
  ordered_unit: string;
  conversion_factor: number;
  ordered_qty: string;
  received_qty: number;
  unit_cost: string;
  notes: string;
}

interface ReqFormLineItem {
  product_id: string;
  requested_qty: string;
  unit_code: string;
  estimated_unit_cost: string;
  notes: string;
}

export type WorkflowStageTab = 'STAGE_1_REQ' | 'STAGE_2_PO' | 'STAGE_3_RCV' | 'STAGE_4_PAYMENT' | 'STAGE_5_CLOSED';

const HOTEL_DEPARTMENTS = [
  'Housekeeping',
  'Kitchen & F&B',
  'Front Office',
  'Engineering & Maintenance',
  'Admin & Umum',
];

function formatIDR(value: number | string | null | undefined): string {
  const num = typeof value === 'string' ? parseFloat(value) || 0 : Number(value || 0);
  return 'Rp ' + Math.round(num).toLocaleString('id-ID');
}

function formatQty(val: number | string | null | undefined): string {
  const num = typeof val === 'string' ? parseFloat(val) || 0 : Number(val || 0);
  return num.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

function isPoEligibleForOperationalActions(po: PosPurchaseOrder | null | undefined): boolean {
  if (!po) return false;
  const st = String(po.status || '').toUpperCase();
  if (st === 'CANCELLED' || st === 'REJECTED' || st === 'DRAFT' || st === 'PENDING_APPROVAL') {
    return false;
  }
  const app = String(po.approval_status || '').toUpperCase();
  if (app) {
    return app === 'APPROVED';
  }
  return ['APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED', 'COMPLETED'].includes(st);
}

function getJakartaDateToday(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatDateId(val?: string | null): string {
  if (!val) return '-';
  const raw = String(val).trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return raw;
  const [, y, m, d] = match;
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatMonthLabel(ym: string): string {
  if (!ym || ym === 'ALL') return 'Semua Periode';
  const parts = ym.split('-');
  if (parts.length < 2) return ym;
  const monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  const mIdx = Number(parts[1]) - 1;
  return `${monthNames[mIdx] || parts[1]} ${parts[0]}`;
}

function getPoProductTypeBadge(productType?: string | null): { label: string; className: string } {
  const code = String(productType || 'FINISHED_GOOD').trim().toUpperCase();
  switch (code) {
    case 'RAW_MATERIAL':
      return { label: 'BAHAN BAKU', className: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'SEMI_FINISHED':
      return { label: 'SETENGAH JADI', className: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'OPERATIONAL_ITEM':
      return { label: 'OPERASIONAL', className: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    case 'MINI_ZOO':
      return { label: 'MINIZOO', className: 'bg-orange-50 text-orange-800 border-orange-200' };
    case 'GARDEN':
      return { label: 'GARDEN', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'FINISHED_GOOD':
    default:
      return { label: 'PRODUK JADI', className: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

function getDestinationBadge(dest?: string | null): { label: string; className: string; destType: 'ASSET' | 'EXPENSE' | 'INVENTORY' } {
  const d = String(dest || 'INVENTORY').trim().toUpperCase();
  if (d === 'ASSET') {
    return {
      label: 'Inventaris Aset',
      className: 'bg-amber-50 text-amber-900 border-amber-300',
      destType: 'ASSET',
    };
  }
  if (d === 'EXPENSE') {
    return {
      label: 'Biaya / Expense',
      className: 'bg-blue-50 text-blue-900 border-blue-300',
      destType: 'EXPENSE',
    };
  }
  return {
    label: 'Stok Gudang',
    className: 'bg-emerald-50 text-emerald-900 border-emerald-300',
    destType: 'INVENTORY',
  };
}

function renderDestinationBadge(dest?: string | null) {
  const badge = getDestinationBadge(dest);
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-bold border ${badge.className}`}>
      {badge.destType === 'ASSET' ? (
        <Tag className="w-2.5 h-2.5 text-amber-700 shrink-0" />
      ) : badge.destType === 'EXPENSE' ? (
        <CreditCard className="w-2.5 h-2.5 text-blue-700 shrink-0" />
      ) : (
        <Package className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
      )}
      <span>{badge.label}</span>
    </span>
  );
}

function isPaymentProofAttachment(att: any): boolean {
  const purpose = String(att?.attachment_purpose || '').toUpperCase();
  const uploadedBy = String(att?.uploaded_by || '').trim();
  return purpose === 'PAYMENT_PROOF' || uploadedBy === 'Akuntansi';
}

export const ProcurementPoSection: React.FC<ProcurementPoSectionProps> = ({
  propertyId,
  currentStaffName = 'Staff Purchasing',
  currentUserId = null,
  searchQuery = '',
  refreshTrigger = 0,
  showCreateModalExternal = false,
  onClearShowCreateModalExternal,
  onOpenReceiveGoodsForPo,
  onOpenViewReceiptsForPo,
  onOpenInvoiceDetailDrawer,
  onOpenVendorSupplierMaster,
  onRefreshParentTransactions,
  initialStageTab,
}) => {
  const [orders, setOrders] = useState<PosPurchaseOrder[]>([]);
  const [requisitions, setRequisitions] = useState<PosItemRequisition[]>([]);
  const [assets, setAssets] = useState<PosHotelAsset[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [workflowTab, setWorkflowTab] = useState<WorkflowStageTab>(initialStageTab || 'STAGE_1_REQ');
  const [unpaidVouchersCount, setUnpaidVouchersCount] = useState<number>(0);
  const [includeArchived] = useState<boolean>(false);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const currentMonthStr = useMemo(() => {
    try {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    } catch {
      return '2026-12';
    }
  }, []);

  const lastMonthStr = useMemo(() => {
    try {
      const now = new Date();
      now.setMonth(now.getMonth() - 1);
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    } catch {
      return '2026-11';
    }
  }, []);

  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    try {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    } catch {
      return '2026-12';
    }
  });

  const [currentPage, setCurrentPage] = useState<number>(1);
  const PAGE_SIZE = 15;

  useEffect(() => {
    if (initialStageTab) {
      setWorkflowTab(initialStageTab);
    }
  }, [initialStageTab]);

  // Detail Drawer state
  const [selectedPo, setSelectedPo] = useState<PosPurchaseOrder | null>(null);
  const [_detailLoading, setDetailLoading] = useState<boolean>(false);
  const [actionBusyId, setActionBusyId] = useState<number | string | null>(null);

  // Asset Register Modal
  const [showAssetModal, setShowAssetModal] = useState<boolean>(false);

  // Create / Edit Requisition Modal (Tahap 1: Permintaan Barang Departemen)
  const [showReqModal, setShowReqModal] = useState<boolean>(false);
  const [editingReq, setEditingReq] = useState<PosItemRequisition | null>(null);
  const [reqDepartment, setReqDepartment] = useState<string>('Housekeeping');
  const [reqType, setReqType] = useState<'STOCK_OUT' | 'TRANSFER' | 'PURCHASE'>('STOCK_OUT');
  const [reqSourceLocationId, setReqSourceLocationId] = useState<number | null>(null);
  const [reqTargetLocationId, setReqTargetLocationId] = useState<number | null>(null);
  const [hrdDepartments, setHrdDepartments] = useState<Array<{ id: number; name: string; code: string }>>([]);
  const [reqNotes, setReqNotes] = useState<string>('');
  const [reqItems, setReqItems] = useState<ReqFormLineItem[]>([
    { product_id: '', requested_qty: '1', unit_code: 'PCS', estimated_unit_cost: '0', notes: '' },
  ]);
  const [reqFormError, setReqFormError] = useState<string | null>(null);
  const [isSubmittingReq, setIsSubmittingReq] = useState<boolean>(false);
  const [reqOpenSearchRowIdx, setReqOpenSearchRowIdx] = useState<number | null>(null);
  const [reqSearchQueryByIdx, setReqSearchQueryByIdx] = useState<Record<number, string>>({});
  const [_reqHighlightedOptionIdx, setReqHighlightedOptionIdx] = useState<number>(0);
  const [isFabOpen, setIsFabOpen] = useState<boolean>(false);

  // Quick Receive Modal (Tahap 4: Penerimaan Barang Fisik / Partial Receiving)
  const [receivingPo, setReceivingPo] = useState<PosPurchaseOrder | null>(null);
  const [receiveLocationId, setReceiveLocationId] = useState<string>('');
  const [receiveInvoiceNo, setReceiveInvoiceNo] = useState<string>('');
  const [receiveInvoiceFiles, setReceiveInvoiceFiles] = useState<File[]>([]);
  const [receiveNotes, setReceiveNotes] = useState<string>('');
  const [receiveQtys, setReceiveQtys] = useState<Record<number, string>>({});
  const [receiveError, setReceiveError] = useState<string | null>(null);
  const [isSubmittingReceive, setIsSubmittingReceive] = useState<boolean>(false);

  // Attachment Preview Modal state (Multi-Nota)
  const [notaPreview, setNotaPreview] = useState<{
    title: string;
    objectUrl: string;
    mimeType: string;
  } | null>(null);
  const [notaPreviewLoadingId, setNotaPreviewLoadingId] = useState<number | null>(null);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<number | null>(null);

  // Create / Edit PO Modal state
  const [showFormModal, setShowFormModal] = useState<boolean>(false);
  const [editingPo, setEditingPo] = useState<PosPurchaseOrder | null>(null);
  const [sourceRequisitionForPo, setSourceRequisitionForPo] = useState<PosItemRequisition | null>(null);
  const [formDepartment, setFormDepartment] = useState<string>('Housekeeping');
  const [formIsDirectPurchase, setFormIsDirectPurchase] = useState<boolean>(false);
  const [suppliers, setSuppliers] = useState<PosSupplier[]>([]);
  const [rawMaterials, setRawMaterials] = useState<RawMaterialCandidate[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [packagingsByProduct, setPackagingsByProduct] = useState<Record<number, ProductPackagingOption[]>>({});

  const [formSupplierId, setFormSupplierId] = useState<string>('');
  const [formOrderDate, setFormOrderDate] = useState<string>(() => getJakartaDateToday());
  const [formExpectedDate, setFormExpectedDate] = useState<string>('');
  const [formLocationId, setFormLocationId] = useState<string>('');
  const [formNotes, setFormNotes] = useState<string>('');
  const [formInvoiceRef, setFormInvoiceRef] = useState<string>('');
  const [formInvoiceFiles, setFormInvoiceFiles] = useState<File[]>([]);
  const [formItems, setFormItems] = useState<PoFormLineItem[]>([
    {
      id: null,
      product_id: '',
      packaging_id: '',
      ordered_unit: 'PCS',
      conversion_factor: 1,
      ordered_qty: '1',
      received_qty: 0,
      unit_cost: '0',
      notes: '',
    },
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmittingForm, setIsSubmittingForm] = useState<boolean>(false);

  // Searchable Product Combobox State per PO Form Row
  const [openSearchRowIdx, setOpenSearchRowIdx] = useState<number | null>(null);
  const [rowSearchQueryByIdx, setRowSearchQueryByIdx] = useState<Record<number, string>>({});
  const [_highlightedOptionIdx, setHighlightedOptionIdx] = useState<number>(0);

  const trackedInventoryProducts = useMemo(() => {
    return rawMaterials;
  }, [rawMaterials]);

  const availableDepartments = useMemo(() => {
    if (hrdDepartments.length > 0) {
      return hrdDepartments.map((d) => d.name);
    }
    return HOTEL_DEPARTMENTS;
  }, [hrdDepartments]);

  const loadAllProcurementData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [poRes, reqRes, assetRes, payablesRes, deptRes] = await Promise.all([
        fetchPurchaseOrders(propertyId, {
          search: searchQuery.trim() || undefined,
          include_archived: includeArchived,
        }),
        fetchRequisitions(propertyId).catch(() => [] as PosItemRequisition[]),
        fetchHotelAssets(propertyId).catch(() => [] as PosHotelAsset[]),
        authenticatedFetch(`/api/reports/accounting/payables?property_id=${propertyId}`, { cache: 'no-store' })
          .then((r) => r.json())
          .catch(() => null),
        authenticatedFetch(`/api/hrd/departments?property_id=${propertyId}`)
          .then(async (r) => {
            if (!r.ok) return [];
            const j = await r.json();
            return Array.isArray(j?.data) ? j.data : [];
          })
          .catch(() => []),
      ]);
      setOrders(poRes.orders || []);
      setRequisitions(reqRes || []);
      setAssets(assetRes || []);
      if (Array.isArray(deptRes) && deptRes.length > 0) {
        setHrdDepartments(deptRes.filter((d: any) => d && d.is_active !== false));
      }
      if (payablesRes?.data?.items && Array.isArray(payablesRes.data.items)) {
        const openCount = payablesRes.data.items.filter(
          (item: any) => item.status !== 'PAID' && Number(item.remaining_amount || 0) > 0
        ).length;
        setUnpaidVouchersCount(openCount);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat daftar pengadaan & permintaan barang');
    } finally {
      setLoading(false);
    }
  }, [propertyId, searchQuery, includeArchived]);

  useEffect(() => {
    void loadAllProcurementData();
  }, [loadAllProcurementData]);

  useEffect(() => {
    if (!refreshTrigger) return;
    void loadAllProcurementData();
    if (selectedPo?.id) {
      fetchPurchaseOrderById(propertyId, selectedPo.id)
        .then((freshPo) => {
          setSelectedPo((prev) => (prev && prev.id === freshPo.id ? freshPo : prev));
        })
        .catch(() => {});
    }
  }, [refreshTrigger, loadAllProcurementData, propertyId, selectedPo?.id]);

  const ensurePackagingsLoaded = useCallback(
    async (prodId: number): Promise<ProductPackagingOption[]> => {
      if (!prodId || prodId <= 0) return [];
      if (packagingsByProduct[prodId]) return packagingsByProduct[prodId];
      try {
        const list = await fetchProductPackagingsForGrn(propertyId, prodId);
        setPackagingsByProduct((prev) => ({ ...prev, [prodId]: list }));
        return list;
      } catch {
        return [];
      }
    },
    [propertyId, packagingsByProduct]
  );

  const preloadFormReferenceData = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && suppliers.length > 0 && rawMaterials.length > 0 && locations.length > 0) {
      return { supRes: suppliers, rawRes: rawMaterials, locRes: locations };
    }
    try {
      const [supRes, rawRes, locRes, deptRes] = await Promise.all([
        fetchSuppliers(propertyId, { is_active: true }).catch(() => [] as PosSupplier[]),
        fetchRawMaterialCandidates(propertyId).catch(() => [] as RawMaterialCandidate[]),
        fetchStockLocations(propertyId).catch(() => [] as StockLocation[]),
        authenticatedFetch(`/api/hrd/departments?property_id=${propertyId}`)
          .then(async (r) => {
            if (!r.ok) return [];
            const j = await r.json();
            return Array.isArray(j?.data) ? j.data : [];
          })
          .catch(() => []),
      ]);
      setSuppliers(supRes || []);
      setRawMaterials(rawRes || []);
      setLocations(locRes || []);
      if (Array.isArray(deptRes) && deptRes.length > 0) {
        setHrdDepartments(deptRes.filter((d: any) => d && d.is_active !== false));
      }
      return { supRes: supRes || [], rawRes: rawRes || [], locRes: locRes || [] };
    } catch {
      return { supRes: suppliers, rawRes: rawMaterials, locRes: locations };
    }
  }, [propertyId, suppliers, rawMaterials, locations]);

  const handleOpenNotaPreview = useCallback(
    async (att: { id: number; transaction_id: number; original_name?: string; file_name?: string; mime_type?: string }) => {
      setNotaPreviewLoadingId(att.id);
      try {
        const pathUrl = buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId);
        const objectUrl = await fetchAuthenticatedBlobObjectUrl(pathUrl, authenticatedFetch);
        setNotaPreview({
          title: att.original_name || att.file_name || `Nota #${att.id}`,
          objectUrl,
          mimeType: att.mime_type || 'image/jpeg',
        });
      } catch (err: any) {
        alert(err?.message || 'Gagal membuka file nota');
      } finally {
        setNotaPreviewLoadingId(null);
      }
    },
    [propertyId]
  );

  const handleDeleteExistingNota = useCallback(
    async (poId: number, att: { id: number; transaction_id: number; original_name?: string; file_name?: string }) => {
      const label = att.original_name || att.file_name || `Nota #${att.id}`;
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (!window.confirm(`Hapus lampiran nota "${label}"?`)) return;
      }
      setDeletingAttachmentId(att.id);
      try {
        await deleteTransactionAttachmentApi(att.transaction_id, att.id, propertyId, currentStaffName);
        const refreshed = await fetchPurchaseOrderById(propertyId, poId);
        setEditingPo((prev) => (prev && prev.id === poId ? refreshed : prev));
        setReceivingPo((prev) => (prev && prev.id === poId ? refreshed : prev));
        setSelectedPo((prev) => (prev && prev.id === poId ? refreshed : prev));
      } catch (err: any) {
        alert(err?.message || 'Gagal menghapus lampiran nota');
      } finally {
        setDeletingAttachmentId(null);
      }
    },
    [propertyId, currentStaffName]
  );

  const openCreateRequisitionModal = useCallback(async () => {
    setEditingReq(null);
    setReqFormError(null);
    setReqDepartment((prev) => (availableDepartments.includes(prev) ? prev : (availableDepartments[0] || 'Housekeeping')));
    setReqType('STOCK_OUT');
    setReqSourceLocationId(null);
    setReqTargetLocationId(null);
    setReqNotes('');
    setReqItems([{ product_id: '', requested_qty: '1', unit_code: 'PCS', estimated_unit_cost: '0', notes: '' }]);
    setReqOpenSearchRowIdx(null);
    setReqSearchQueryByIdx({});
    setShowReqModal(true);
    await preloadFormReferenceData();
  }, [availableDepartments, preloadFormReferenceData]);

  const openEditRequisitionModal = useCallback(
    async (req: PosItemRequisition) => {
      setEditingReq(req);
      setReqFormError(null);
      setReqDepartment(req.department || (availableDepartments[0] || 'Housekeeping'));
      setReqType((req.request_type as 'STOCK_OUT' | 'TRANSFER' | 'PURCHASE') || 'STOCK_OUT');
      setReqSourceLocationId(req.source_location_id ? Number(req.source_location_id) : null);
      setReqTargetLocationId(req.target_location_id ? Number(req.target_location_id) : null);
      setReqNotes(req.notes || '');
      if (req.items && req.items.length > 0) {
        setReqItems(
          req.items.map((it) => ({
            product_id: String(it.product_id),
            requested_qty: String(it.requested_qty || '1'),
            unit_code: it.unit_code || 'PCS',
            estimated_unit_cost: String(it.estimated_unit_cost || '0'),
            notes: it.notes || '',
          }))
        );
      } else {
        setReqItems([{ product_id: '', requested_qty: '1', unit_code: 'PCS', estimated_unit_cost: '0', notes: '' }]);
      }
      setReqOpenSearchRowIdx(null);
      setReqSearchQueryByIdx({});
      setShowReqModal(true);
      await preloadFormReferenceData();
    },
    [availableDepartments, preloadFormReferenceData]
  );

  const openCreatePoModal = useCallback(
    async (fromReq?: PosItemRequisition, directPurchaseDefault = false) => {
      setEditingPo(null);
      setSourceRequisitionForPo(fromReq || null);
      setFormDepartment(fromReq?.department || 'Housekeeping');
      setFormIsDirectPurchase(directPurchaseDefault);
      setFormError(null);
      setOpenSearchRowIdx(null);
      setRowSearchQueryByIdx({});
      setHighlightedOptionIdx(0);
      setFormOrderDate(getJakartaDateToday());
      setFormExpectedDate('');
      setFormNotes(
        fromReq
          ? `Dari Permintaan ${fromReq.req_number} (${fromReq.department})${fromReq.notes ? ` • ${fromReq.notes}` : ''}`
          : ''
      );
      setFormInvoiceRef('');
      setFormInvoiceFiles([]);

      if (fromReq && Array.isArray(fromReq.items) && fromReq.items.length > 0) {
        // Ambil item yang belum diterbitkan PO (linked_po_id kosong) untuk Split PO
        const unlinkedItems = fromReq.items.filter((it) => !it.linked_po_id);
        const targetItems = unlinkedItems.length > 0 ? unlinkedItems : fromReq.items;

        const initQueries: Record<number, string> = {};
        targetItems.forEach((it, idx) => {
          initQueries[idx] = it.product_name || '';
        });
        setRowSearchQueryByIdx(initQueries);
        setFormItems(
          targetItems.map((it) => ({
            id: null,
            requisition_item_id: it.id,
            selected_for_po: true,
            product_id: String(it.product_id),
            packaging_id: '',
            ordered_unit: it.unit_code || 'PCS',
            conversion_factor: 1,
            ordered_qty: String(it.requested_qty),
            received_qty: 0,
            unit_cost: String(it.estimated_unit_cost || 0),
            notes: it.notes || '',
          }))
        );
      } else {
        setFormItems([
          {
            id: null,
            product_id: '',
            packaging_id: '',
            ordered_unit: 'PCS',
            conversion_factor: 1,
            ordered_qty: '1',
            received_qty: 0,
            unit_cost: '0',
            notes: '',
          },
        ]);
      }

      setShowFormModal(true);
      const { supRes, locRes } = await preloadFormReferenceData();
      if (supRes.length > 0) {
        setFormSupplierId(String(supRes[0].id));
      } else {
        setFormSupplierId('');
      }
      const gudang1 = locRes.find((l) => l.code === 'WH-01' || l.code === 'WH_MAIN' || l.location_type === 'WAREHOUSE') || locRes[0];
      setFormLocationId(gudang1 ? String(gudang1.id) : '');
    },
    [preloadFormReferenceData]
  );

  useEffect(() => {
    if (showCreateModalExternal) {
      void openCreateRequisitionModal();
      if (onClearShowCreateModalExternal) {
        onClearShowCreateModalExternal();
      }
    }
  }, [showCreateModalExternal, openCreateRequisitionModal, onClearShowCreateModalExternal]);

  const openQuickReceiveModal = async (poSummary: PosPurchaseOrder) => {
    setReceiveError(null);
    setReceiveInvoiceNo('');
    setReceiveInvoiceFiles([]);
    setReceiveNotes('');
    try {
      const [detail, refData] = await Promise.all([
        fetchPurchaseOrderById(propertyId, poSummary.id),
        preloadFormReferenceData(),
      ]);
      setReceivingPo(detail);
      const gudang1 =
        refData.locRes.find(
          (l) => l.code === 'WH-01' || l.name === 'Gudang 1' || l.location_type === 'WAREHOUSE'
        ) || refData.locRes[0];
      setReceiveLocationId(
        detail.destination_location_id
          ? String(detail.destination_location_id)
          : gudang1
          ? String(gudang1.id)
          : ''
      );
      const initQtys: Record<number, string> = {};
      (detail.items || []).forEach((it) => {
        const ordered = Number(it.ordered_qty || 0);
        const received = Number(it.received_qty || 0);
        const rem = Math.max(0, Number((ordered - received).toFixed(4)));
        initQtys[it.id] = rem > 0 ? String(rem) : '0';
      });
      setReceiveQtys(initQtys);
    } catch (err: any) {
      alert(err?.message || 'Gagal memuat detail PO untuk penerimaan barang');
    }
  };

  const handleConfirmQuickReceive = async () => {
    if (!receivingPo) return;
    setReceiveError(null);
    const itemsToReceive = (receivingPo.items || [])
      .map((it) => {
        const q = parseFloat(receiveQtys[it.id] || '0');
        return {
          product_id: Number(it.product_id),
          po_item_id: Number(it.id),
          packaging_id: it.packaging_id ? Number(it.packaging_id) : null,
          received_qty: q,
          unit_cost: Number(it.unit_cost || 0),
        };
      })
      .filter((it) => it.received_qty > 0);

    if (itemsToReceive.length === 0) {
      setReceiveError('Masukkan jumlah fisik barang yang diterima (> 0) minimal pada 1 baris.');
      return;
    }
    if (!receiveLocationId) {
      setReceiveError('Lokasi penerimaan gudang wajib dipilih.');
      return;
    }

    setIsSubmittingReceive(true);
    try {
      const grn = await createGoodsReceipt({
        property_id: propertyId,
        po_id: receivingPo.id,
        supplier_id: receivingPo.canonical_supplier_id || receivingPo.supplier_id,
        location_id: Number(receiveLocationId),
        receipt_date: getJakartaDateToday(),
        invoice_no: receiveInvoiceNo.trim() || null,
        received_by: currentStaffName,
        notes: receiveNotes.trim() || `Penerimaan dari tabel pengadaan terpadu (${receivingPo.po_number})`,
        status: 'POSTED',
        is_draft: false,
        items: itemsToReceive,
      });
      const linkedTxId = receivingPo.linked_invoices?.[0]?.id || grn.transaction_id;
      if (linkedTxId && receiveInvoiceFiles.length > 0) {
        for (const file of receiveInvoiceFiles) {
          await uploadTransactionAttachmentApi(linkedTxId, propertyId, file, 'INVOICE', currentStaffName);
        }
      }
      const uploadedCount = receiveInvoiceFiles.length;
      setReceivingPo(null);
      setReceiveInvoiceFiles([]);
      setBannerSuccess(
        `Barang PO #${receivingPo.po_number} berhasil diterima (No. GRN: ${grn.grn_number})${
          uploadedCount > 0 ? ` beserta ${uploadedCount} lampiran nota` : ''
        } dan otomatis dipisahkan ke Stok Gudang / Inventaris Aset / Pengeluaran sesuai kategori item.`
      );
      await loadAllProcurementData();
      if (onRefreshParentTransactions) onRefreshParentTransactions();
    } catch (err: any) {
      setReceiveError(err?.message || 'Gagal memproses penerimaan barang');
    } finally {
      setIsSubmittingReceive(false);
    }
  };

  const handleSubmitRequisition = async () => {
    setReqFormError(null);
    const cleaned = reqItems
      .map((it) => ({
        product_id: Number(it.product_id),
        requested_qty: parseFloat(it.requested_qty),
        unit_code: it.unit_code || 'PCS',
        estimated_unit_cost: parseFloat(it.estimated_unit_cost || '0'),
        notes: it.notes.trim() || null,
      }))
      .filter((it) => it.product_id > 0 && it.requested_qty > 0);

    if (cleaned.length === 0) {
      setReqFormError('Pilih minimal 1 barang dan isi jumlah permintaan > 0.');
      return;
    }

    if (reqType === 'TRANSFER') {
      if (!reqSourceLocationId) {
        setReqFormError('Pilih gudang asal (sumber) stok untuk transfer antar-gudang.');
        return;
      }
      if (!reqTargetLocationId) {
        setReqFormError('Pilih gudang tujuan (penerima) stok untuk transfer antar-gudang.');
        return;
      }
      if (reqSourceLocationId === reqTargetLocationId) {
        setReqFormError('Gudang asal dan gudang tujuan transfer tidak boleh sama.');
        return;
      }
    }

    setIsSubmittingReq(true);
    try {
      if (editingReq) {
        const updated = await updateRequisition(editingReq.id, {
          property_id: propertyId,
          department: reqDepartment,
          request_type: reqType,
          source_location_id: reqType === 'STOCK_OUT' || reqType === 'TRANSFER' ? reqSourceLocationId : null,
          target_location_id: reqType === 'TRANSFER' ? reqTargetLocationId : null,
          notes: reqNotes.trim() || null,
          items: cleaned,
        });
        setShowReqModal(false);
        setEditingReq(null);
        setBannerSuccess(
          `Permintaan Barang #${updated.req_number} (${updated.department}) berhasil diperbarui.`
        );
      } else {
        const created = await createRequisition({
          property_id: propertyId,
          department: reqDepartment,
          request_type: reqType,
          source_location_id: reqType === 'STOCK_OUT' || reqType === 'TRANSFER' ? reqSourceLocationId : null,
          target_location_id: reqType === 'TRANSFER' ? reqTargetLocationId : null,
          requested_by: currentStaffName,
          notes: reqNotes.trim() || null,
          items: cleaned,
        });
        setShowReqModal(false);
        setBannerSuccess(
          `Permintaan Barang #${created.req_number} (${created.department}) berhasil diajukan dan berstatus Menunggu Approval.`
        );
      }
      await loadAllProcurementData();
    } catch (err: any) {
      setReqFormError(err?.message || 'Gagal menyimpan permintaan barang');
    } finally {
      setIsSubmittingReq(false);
    }
  };

  const handleReqAction = async (
    reqItem: PosItemRequisition,
    action: 'APPROVE_STOCK_OUT' | 'APPROVE_PURCHASE' | 'COMPLETE_PICKUP' | 'COMPLETE_HANDOVER' | 'REJECT' | 'CANCEL'
  ) => {
    setActionBusyId(`req-${reqItem.id}`);
    setErrorMsg(null);
    try {
      const updated = await executeRequisitionAction(reqItem.id, {
        property_id: propertyId,
        action,
        actor_name: currentStaffName,
      });
      if (action === 'APPROVE_STOCK_OUT') {
        setBannerSuccess(
          `Permintaan #${reqItem.req_number} disetujui untuk Ambil Stok Gudang (Status: Ready to Pickup).`
        );
      } else if (action === 'APPROVE_PURCHASE') {
        setBannerSuccess(
          `Permintaan #${reqItem.req_number} disetujui untuk Pembelian Baru (Status: Approved for Purchase). Silakan klik "Terbitkan PO".`
        );
      } else if (action === 'COMPLETE_PICKUP') {
        setBannerSuccess(
          `Barang #${reqItem.req_number} telah diambil oleh ${reqItem.department} — Saldo Stok Gudang otomatis dipotong (Status: Completed).`
        );
      } else if (action === 'COMPLETE_HANDOVER') {
        setBannerSuccess(
          `Serah terima akhir #${reqItem.req_number} ke departemen ${reqItem.department} selesai (Status: Closed).`
        );
      } else {
        setBannerSuccess(`Status permintaan #${updated.req_number} diperbarui.`);
      }
      await loadAllProcurementData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memproses aksi permintaan barang');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCompletePoHandover = async (po: PosPurchaseOrder) => {
    setActionBusyId(po.id);
    setErrorMsg(null);
    try {
      await completePoHandover(po.id, propertyId, currentStaffName);
      setBannerSuccess(
        `Serah terima akhir barang PO #${po.po_number} ke departemen selesai (Status: Closed).`
      );
      await loadAllProcurementData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyelesaikan serah terima PO');
    } finally {
      setActionBusyId(null);
    }
  };

  const openEditPoModal = async (poSummary: PosPurchaseOrder) => {
    setFormError(null);
    setSourceRequisitionForPo(null);
    setOpenSearchRowIdx(null);
    setHighlightedOptionIdx(0);

    // 1. Buka modal seketika dengan data ringkasan PO agar tidak menunggu jaringan!
    setEditingPo(poSummary);
    setFormDepartment(poSummary.department || 'Housekeeping');
    setFormIsDirectPurchase(Boolean(poSummary.is_direct_purchase));
    setFormSupplierId(String(poSummary.canonical_supplier_id || poSummary.supplier_id || ''));
    setFormOrderDate((poSummary.order_date || getJakartaDateToday()).slice(0, 10));
    setFormExpectedDate(poSummary.expected_date ? String(poSummary.expected_date).slice(0, 10) : '');
    setFormLocationId(poSummary.destination_location_id ? String(poSummary.destination_location_id) : '');
    setFormNotes(poSummary.notes || '');
    setFormInvoiceRef('');
    setFormInvoiceFiles([]);

    if (Array.isArray(poSummary.items) && poSummary.items.length > 0) {
      const initQueries: Record<number, string> = {};
      poSummary.items.forEach((it, idx) => {
        initQueries[idx] = it.product_name || '';
      });
      setRowSearchQueryByIdx(initQueries);
      setFormItems(
        poSummary.items.map((it) => ({
          id: it.id ? Number(it.id) : null,
          product_id: String(it.product_id || ''),
          packaging_id: it.packaging_id ? String(it.packaging_id) : '',
          ordered_unit: String(it.ordered_unit || it.packaging_code || it.base_unit || 'PCS'),
          conversion_factor: Number(it.conversion_factor || 1),
          ordered_qty: String(Number(it.ordered_qty || 0)),
          received_qty: Number(it.received_qty || 0),
          unit_cost: String(Number(it.unit_cost || 0)),
          notes: it.notes || '',
        }))
      );
    } else {
      setRowSearchQueryByIdx({});
    }
    setShowFormModal(true);

    // 2. Muat detail lengkap PO + referensi di background secara paralel
    setDetailLoading(true);
    try {
      const [detail, refData] = await Promise.all([
        fetchPurchaseOrderById(propertyId, poSummary.id),
        preloadFormReferenceData(),
      ]);
      setEditingPo(detail);
      setFormDepartment(detail.department || 'Housekeeping');
      setFormIsDirectPurchase(Boolean(detail.is_direct_purchase));
      setFormSupplierId(String(detail.canonical_supplier_id || detail.supplier_id || ''));
      setFormOrderDate((detail.order_date || getJakartaDateToday()).slice(0, 10));
      setFormExpectedDate(detail.expected_date ? String(detail.expected_date).slice(0, 10) : '');
      setFormLocationId(detail.destination_location_id ? String(detail.destination_location_id) : '');
      setFormNotes(detail.notes || '');

      const items = Array.isArray(detail.items) ? detail.items : [];
      if (items.length > 0) {
        const initQueries: Record<number, string> = {};
        items.forEach((it, idx) => {
          const foundRm = refData.rawRes.find((m) => Number(m.id) === Number(it.product_id));
          initQueries[idx] = foundRm?.name || it.product_name || '';
        });
        setRowSearchQueryByIdx(initQueries);
        setFormItems(
          items.map((it) => ({
            id: it.id ? Number(it.id) : null,
            product_id: String(it.product_id || ''),
            packaging_id: it.packaging_id ? String(it.packaging_id) : '',
            ordered_unit: String(it.ordered_unit || it.packaging_code || it.base_unit || 'PCS'),
            conversion_factor: Number(it.conversion_factor || 1),
            ordered_qty: String(Number(it.ordered_qty || 0)),
            received_qty: Number(it.received_qty || 0),
            unit_cost: String(Number(it.unit_cost || 0)),
            notes: it.notes || '',
          }))
        );

        // Muat opsi kemasan secara paralel di background tanpa menahan tampilan modal
        const uniqueProdIds = Array.from(
          new Set(items.map((it) => Number(it.product_id)).filter((pid) => pid > 0))
        );
        void Promise.all(uniqueProdIds.map((pid) => ensurePackagingsLoaded(pid)));
      }
    } catch (err: any) {
      setFormError(err?.message || 'Gagal memuat rincian lengkap PO');
    } finally {
      setDetailLoading(false);
    }
  };

  const openPoDetailDrawer = async (poId: number) => {
    setDetailLoading(true);
    try {
      const detail = await fetchPurchaseOrderById(propertyId, poId);
      setSelectedPo(detail);
    } catch (err: any) {
      alert(err?.message || 'Gagal memuat detail PO');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleAddFormLine = () => {
    setFormItems((prev) => [
      ...prev,
      {
        id: null,
        product_id: '',
        packaging_id: '',
        ordered_unit: 'PCS',
        conversion_factor: 1,
        ordered_qty: '1',
        received_qty: 0,
        unit_cost: '0',
        notes: '',
      },
    ]);
  };

  const handleRemoveFormLine = (index: number) => {
    if (formItems.length <= 1) return;
    const target = formItems[index];
    if (target.received_qty > 0) {
      alert('Baris PO yang sudah memiliki penerimaan barang (GRN Posted) tidak dapat dihapus.');
      return;
    }
    setOpenSearchRowIdx(null);
    setRowSearchQueryByIdx((prev) => {
      const next: Record<number, string> = {};
      Object.keys(prev).forEach((k) => {
        const numK = Number(k);
        if (numK < index) next[numK] = prev[numK];
        else if (numK > index) next[numK - 1] = prev[numK];
      });
      return next;
    });
    setFormItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleFormProductChange = async (index: number, prodIdStr: string) => {
    const prodId = Number(prodIdStr);
    const rm = rawMaterials.find((m) => Number(m.id) === prodId);
    const baseUnit = rm?.canonical_base_unit_code || rm?.base_unit || 'PCS';
    const baseCost =
      rm?.last_cost && Number(rm.last_cost) > 0
        ? Number(rm.last_cost)
        : rm?.average_cost && Number(rm.average_cost) > 0
        ? Number(rm.average_cost)
        : 0;

    setRowSearchQueryByIdx((prev) => ({
      ...prev,
      [index]: rm ? rm.name : '',
    }));
    setOpenSearchRowIdx(null);

    const pkgList = prodId > 0 ? await ensurePackagingsLoaded(prodId) : [];
    const defaultPkg = pkgList.find((p) => p.is_default_purchase && p.is_active !== false);

    setFormItems((prev) => {
      const copy = [...prev];
      if (defaultPkg) {
        const factor = Number(defaultPkg.to_base_factor || 1);
        copy[index] = {
          ...copy[index],
          product_id: prodIdStr,
          packaging_id: String(defaultPkg.id),
          ordered_unit: defaultPkg.packaging_code,
          conversion_factor: factor,
          unit_cost: baseCost > 0 ? String(Math.round(baseCost * factor)) : copy[index].unit_cost,
        };
      } else {
        copy[index] = {
          ...copy[index],
          product_id: prodIdStr,
          packaging_id: '',
          ordered_unit: baseUnit,
          conversion_factor: 1,
          unit_cost: baseCost > 0 ? String(Math.round(baseCost)) : copy[index].unit_cost,
        };
      }
      return copy;
    });
  };

  const handleFormPackagingChange = (index: number, pkgIdStr: string) => {
    setFormItems((prev) => {
      const copy = [...prev];
      const line = copy[index];
      const prodId = Number(line.product_id);
      const rm = rawMaterials.find((m) => Number(m.id) === prodId);
      const baseUnit = rm?.canonical_base_unit_code || rm?.base_unit || 'PCS';
      const baseCost =
        rm?.last_cost && Number(rm.last_cost) > 0
          ? Number(rm.last_cost)
          : rm?.average_cost && Number(rm.average_cost) > 0
          ? Number(rm.average_cost)
          : 0;

      if (!pkgIdStr) {
        copy[index] = {
          ...line,
          packaging_id: '',
          ordered_unit: baseUnit,
          conversion_factor: 1,
          unit_cost: baseCost > 0 ? String(Math.round(baseCost)) : line.unit_cost,
        };
      } else {
        const pkgs = packagingsByProduct[prodId] || [];
        const found = pkgs.find((p) => String(p.id) === pkgIdStr);
        if (found) {
          const factor = Number(found.to_base_factor || 1);
          copy[index] = {
            ...line,
            packaging_id: String(found.id),
            ordered_unit: found.packaging_code,
            conversion_factor: factor,
            unit_cost: baseCost > 0 ? String(Math.round(baseCost * factor)) : line.unit_cost,
          };
        }
      }
      return copy;
    });
  };

  const handleFormLineFieldChange = (index: number, field: keyof PoFormLineItem, value: any) => {
    setFormItems((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  const calculatedPoTotal = useMemo(() => {
    return formItems.reduce((acc, it) => {
      if (sourceRequisitionForPo && it.selected_for_po === false) return acc;
      const q = parseFloat(it.ordered_qty) || 0;
      const c = parseFloat(it.unit_cost) || 0;
      return acc + q * c;
    }, 0);
  }, [formItems, sourceRequisitionForPo]);

  const handleSubmitPoForm = async (submitForApproval: boolean) => {
    setFormError(null);
    if (!formSupplierId) {
      setFormError('Pilih pemasok (Supplier) dari Master Rekanan terlebih dahulu.');
      return;
    }

    const effectiveFormItems = sourceRequisitionForPo
      ? formItems.filter((it) => it.selected_for_po !== false)
      : formItems;

    if (effectiveFormItems.length === 0) {
      setFormError('Pilih / centang minimal 1 item barang untuk dipesan pada Purchase Order ini.');
      return;
    }

    const cleanedItems = effectiveFormItems.map((it) => ({
      id: it.id || null,
      requisition_item_id: it.requisition_item_id || null,
      product_id: Number(it.product_id),
      packaging_id: it.packaging_id ? Number(it.packaging_id) : null,
      ordered_unit: it.ordered_unit || 'PCS',
      ordered_qty: parseFloat(it.ordered_qty),
      unit_cost: parseFloat(it.unit_cost || '0'),
      notes: it.notes.trim() || null,
    }));

    if (
      cleanedItems.length === 0 ||
      cleanedItems.some((it) => !it.product_id || Number.isNaN(it.ordered_qty) || it.ordered_qty <= 0)
    ) {
      setFormError('Setiap baris PO wajib memilih produk dan jumlah pesan > 0.');
      return;
    }

    setIsSubmittingForm(true);
    try {
      const combinedNotes =
        [
          formInvoiceRef.trim() ? `No. Nota/Faktur: ${formInvoiceRef.trim()}` : '',
          formNotes.trim(),
        ]
          .filter(Boolean)
          .join(' • ') || null;

      if (editingPo) {
        const updated = await updatePurchaseOrder(propertyId, editingPo.id, {
          supplier_id: Number(formSupplierId),
          order_date: formOrderDate || undefined,
          expected_date: formExpectedDate || null,
          destination_location_id: formLocationId ? Number(formLocationId) : null,
          department: formDepartment.trim() || null,
          notes: combinedNotes,
          submit_for_approval: submitForApproval,
          updated_by: currentUserId || currentStaffName,
          actor_name_snapshot: currentStaffName,
          items: cleanedItems,
        });
        const linkedTxId = updated.linked_invoices?.[0]?.id;
        if (linkedTxId && formInvoiceFiles.length > 0) {
          for (const file of formInvoiceFiles) {
            await uploadTransactionAttachmentApi(linkedTxId, propertyId, file, 'INVOICE', currentStaffName);
          }
        }
        setShowFormModal(false);
        setEditingPo(null);
        setFormInvoiceFiles([]);
        setBannerSuccess(`PO #${updated.po_number} berhasil diperbarui.`);
        await loadAllProcurementData();
      } else {
        const created = await createPurchaseOrder({
          property_id: propertyId,
          supplier_id: Number(formSupplierId),
          order_date: formOrderDate || undefined,
          expected_date: formExpectedDate || null,
          destination_location_id: formLocationId ? Number(formLocationId) : null,
          notes: combinedNotes,
          submit_for_approval: !formIsDirectPurchase,
          initial_status: formIsDirectPurchase ? 'ORDERED' : 'PENDING_APPROVAL',
          requisition_id: sourceRequisitionForPo ? sourceRequisitionForPo.id : null,
          department: formDepartment || null,
          is_direct_purchase: formIsDirectPurchase,
          created_by: currentUserId || currentStaffName,
          actor_name_snapshot: currentStaffName,
          items: cleanedItems,
        });
        const linkedTxId = created.linked_invoices?.[0]?.id;
        if (linkedTxId && formInvoiceFiles.length > 0) {
          for (const file of formInvoiceFiles) {
            await uploadTransactionAttachmentApi(linkedTxId, propertyId, file, 'INVOICE', currentStaffName);
          }
        }
        setShowFormModal(false);
        setFormInvoiceFiles([]);

        const currentReq = sourceRequisitionForPo;
        setSourceRequisitionForPo(null);

        let successMsg = formIsDirectPurchase
          ? `Pembelian Langsung (PO #${created.po_number}) berhasil diterbitkan!`
          : `PO #${created.po_number} berhasil diterbitkan.`;

        if (currentReq) {
          const unlinkedBefore = (currentReq.items || []).filter((it) => it.linked_po_id == null);
          const remainingCount = Math.max(0, unlinkedBefore.length - cleanedItems.length);
          if (remainingCount > 0) {
            successMsg += ` Sisa ${remainingCount} barang di Permintaan #${currentReq.req_number} tersimpan dan dapat diterbitkan ke supplier lain (Split PO).`;
          } else {
            successMsg += ` Semua barang di Permintaan #${currentReq.req_number} kini lengkap diterbitkan PO.`;
          }
        }

        setBannerSuccess(successMsg);
        await loadAllProcurementData();
      }
      if (onRefreshParentTransactions) onRefreshParentTransactions();
    } catch (err: any) {
      setFormError(err?.message || 'Gagal menyimpan Purchase Order');
    } finally {
      setIsSubmittingForm(false);
    }
  };

  const handlePoStatusAction = async (
    po: PosPurchaseOrder,
    action: 'SUBMIT' | 'APPROVE' | 'REJECT' | 'ARCHIVE' | 'UNARCHIVE' | 'CANCELLED'
  ) => {
    let reason: string | null = null;
    if (action === 'REJECT') {
      const input = window.prompt(`Masukkan alasan penolakan PO #${po.po_number}:`, 'Harga / kuantitas perlu direvisi');
      if (input === null) return;
      reason = input.trim() || 'Ditolak oleh pejabat berwenang';
    } else if (action === 'CANCELLED') {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm(
          `Batalkan / Hapus Purchase Order #${po.po_number} (${po.supplier_name || 'Supplier'})?\n\nPO dan tagihan pembelian terkait yang belum memiliki penerimaan barang akan dibatalkan.`
        );
        if (!ok) return;
      }
      reason = 'Dibatalkan oleh staf Purchasing';
    } else if (action === 'ARCHIVE') {
      reason = 'Diarsipkan dari halaman Pengadaan Terpadu';
    }

    setActionBusyId(po.id);
    setErrorMsg(null);
    try {
      await updatePurchaseOrderStatus(propertyId, po.id, action, currentStaffName, {
        reason,
        actor_name_snapshot: currentStaffName,
      });
      setBannerSuccess(`Status PO #${po.po_number} berhasil diperbarui.`);
      await loadAllProcurementData();
      if (selectedPo && selectedPo.id === po.id) {
        const refreshed = await fetchPurchaseOrderById(propertyId, po.id);
        setSelectedPo(refreshed);
      }
      if (onRefreshParentTransactions) onRefreshParentTransactions();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memperbarui status PO');
    } finally {
      setActionBusyId(null);
    }
  };

  // Klasifikasi tahap alur untuk setiap Requisition & PO agar tampil rapi dalam 1 Tabel Utama
  const classifyRequisitionStage = (r: PosItemRequisition): WorkflowStageTab => {
    const st = String(r.status || '').toUpperCase();
    if (['DRAFT', 'PENDING_APPROVAL', 'READY_TO_PICKUP'].includes(st)) return 'STAGE_1_REQ';
    if (st === 'APPROVED_FOR_PURCHASE' || st === 'PARTIAL_PO') return 'STAGE_2_PO';
    if (['ORDERED_PO', 'PARTIAL_RECEIVED', 'RECEIVED_READY_HANDOVER'].includes(st)) return 'STAGE_3_RCV';
    return 'STAGE_5_CLOSED';
  };

  const classifyPoStage = (po: PosPurchaseOrder): WorkflowStageTab => {
    const st = String(po.status || '').toUpperCase();
    const app = String(po.approval_status || '').toUpperCase();
    const rcv = String(po.receiving_status || '').toUpperCase();
    const ho = String(po.handover_status || 'OPEN').toUpperCase();

    if (st === 'CANCELLED' || st === 'REJECTED' || app === 'REJECTED') return 'STAGE_5_CLOSED';
    if (st === 'COMPLETED' || rcv === 'DITERIMA_LENGKAP') {
      // Jika PO punya departemen peminta / requisition dan belum serah terima, tampilkan juga di Receiving agar bisa diklik Serah Terima
      if (po.requisition_id && ho !== 'CLOSED') return 'STAGE_3_RCV';
      return 'STAGE_5_CLOSED';
    }
    if (app === 'APPROVED' || ['APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED'].includes(st)) {
      return 'STAGE_3_RCV';
    }
    return 'STAGE_2_PO';
  };

  const filteredReqsByMonth = useMemo(() => {
    if (selectedMonth === 'ALL') return requisitions;
    return requisitions.filter((r) => {
      const m = (r.created_at || '').slice(0, 7);
      return m === selectedMonth;
    });
  }, [requisitions, selectedMonth]);

  const filteredOrdersByMonth = useMemo(() => {
    if (selectedMonth === 'ALL') return orders;
    return orders.filter((p) => {
      const m = (p.order_date || p.created_at || '').slice(0, 7);
      return m === selectedMonth;
    });
  }, [orders, selectedMonth]);

  // Hanya tampilkan Requisition yang belum berubah menjadi PO di tabel (atau yang berada di tahap 1 & 2 & selesai ambil gudang)
  // agar ketika Requisition sudah terbit PO, tidak muncul 2 baris duplikat (PO-nya yang melanjutkan perjalanan di tabel!)
  const visibleRequisitions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredReqsByMonth.filter((r) => {
      if (r.linked_po_id && ['ORDERED_PO', 'PARTIAL_RECEIVED', 'RECEIVED_READY_HANDOVER', 'COMPLETED'].includes(r.status)) {
        return false; // Sudah diwakili oleh baris PO terkait
      }
      if (q) {
        const matchNum = r.req_number.toLowerCase().includes(q);
        const matchDept = (r.department || '').toLowerCase().includes(q);
        const matchBy = (r.requested_by || '').toLowerCase().includes(q);
        const matchNotes = (r.notes || '').toLowerCase().includes(q);
        const matchItem = (r.items || []).some((i) => (i.product_name || '').toLowerCase().includes(q));
        if (!matchNum && !matchDept && !matchBy && !matchNotes && !matchItem) return false;
      }
      return classifyRequisitionStage(r) === workflowTab;
    });
  }, [filteredReqsByMonth, searchQuery, workflowTab]);

  const visibleOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredOrdersByMonth.filter((po) => {
      if (q) {
        const matchNum = po.po_number.toLowerCase().includes(q);
        const matchSup = (po.supplier_name || '').toLowerCase().includes(q);
        const matchSupCode = (po.supplier_code || '').toLowerCase().includes(q);
        const matchDept = (po.department || '').toLowerCase().includes(q);
        const matchNotes = (po.notes || '').toLowerCase().includes(q);
        const matchBy = (po.created_by_name || po.submitted_by_name_snapshot || '').toLowerCase().includes(q);
        const matchItem = (po.items || []).some((it) => (it.product_name || '').toLowerCase().includes(q));
        if (!matchNum && !matchSup && !matchSupCode && !matchDept && !matchNotes && !matchBy && !matchItem) return false;
      }
      return classifyPoStage(po) === workflowTab;
    });
  }, [filteredOrdersByMonth, searchQuery, workflowTab]);

  const stageCounts = useMemo(() => {
    const nonLinkedReqs = filteredReqsByMonth.filter(
      (r) => !(r.linked_po_id && ['ORDERED_PO', 'PARTIAL_RECEIVED', 'RECEIVED_READY_HANDOVER', 'COMPLETED'].includes(r.status))
    );
    const c1 = nonLinkedReqs.filter((r) => classifyRequisitionStage(r) === 'STAGE_1_REQ').length;
    const c2 =
      nonLinkedReqs.filter((r) => classifyRequisitionStage(r) === 'STAGE_2_PO').length +
      filteredOrdersByMonth.filter((p) => classifyPoStage(p) === 'STAGE_2_PO').length;
    const c3 = filteredOrdersByMonth.filter((p) => classifyPoStage(p) === 'STAGE_3_RCV').length;
    const c5 =
      nonLinkedReqs.filter((r) => classifyRequisitionStage(r) === 'STAGE_5_CLOSED').length +
      filteredOrdersByMonth.filter((p) => classifyPoStage(p) === 'STAGE_5_CLOSED').length;
    return {
      STAGE_1_REQ: c1,
      STAGE_2_PO: c2,
      STAGE_3_RCV: c3,
      STAGE_4_PAYMENT: unpaidVouchersCount,
      STAGE_5_CLOSED: c5,
    };
  }, [filteredReqsByMonth, filteredOrdersByMonth, unpaidVouchersCount]);

  const unifiedRows = useMemo(() => {
    const rows: Array<
      | { kind: 'REQ'; id: string; sortDate: number; req: PosItemRequisition }
      | { kind: 'PO'; id: string; sortDate: number; po: PosPurchaseOrder }
    > = [];

    for (const r of visibleRequisitions) {
      const dt = new Date(r.updated_at || r.created_at).getTime();
      rows.push({
        kind: 'REQ',
        id: `req-${r.id}`,
        sortDate: isNaN(dt) ? 0 : dt,
        req: r,
      });
    }

    for (const p of visibleOrders) {
      const dt = new Date(p.updated_at || p.order_date || p.created_at).getTime();
      rows.push({
        kind: 'PO',
        id: `po-${p.id}`,
        sortDate: isNaN(dt) ? 0 : dt,
        po: p,
      });
    }

    // "setiap trankasi baru yg masuk ke selesai posisi di atas"
    // Sort descending by sortDate (most recently updated/completed/created first)
    rows.sort((a, b) => b.sortDate - a.sortDate);
    return rows;
  }, [visibleRequisitions, visibleOrders]);

  useEffect(() => {
    setCurrentPage(1);
  }, [workflowTab, searchQuery, selectedMonth]);

  const totalRows = unifiedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return unifiedRows.slice(start, start + PAGE_SIZE);
  }, [unifiedRows, currentPage, PAGE_SIZE]);

  const renderPoApprovalBadge = (po: PosPurchaseOrder) => {
    const app = po.approval_status || (po.status === 'DRAFT' ? 'DRAFT' : po.status === 'REJECTED' ? 'REJECTED' : 'APPROVED');
    if (po.status === 'CANCELLED') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-300">
          Dibatalkan
        </span>
      );
    }
    if (app === 'APPROVED') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
          {po.is_direct_purchase ? 'Beli Langsung (Approved)' : 'PO Disetujui'}
        </span>
      );
    }
    if (app === 'PENDING_APPROVAL') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          Menunggu Approval PO
        </span>
      );
    }
    if (app === 'REJECTED') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
          Ditolak
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
        Draft PO
      </span>
    );
  };

  const summarizePoReceivingProgress = (progressText?: string | null, itemCount?: number) => {
    if (!progressText) return null;
    const parts = progressText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;
    if (parts.length <= 2) {
      return { headline: parts.join(', '), subline: null, tooltip: progressText };
    }
    let receivedItemCount = 0;
    let completedItemCount = 0;
    for (const p of parts) {
      const m = /^([\d.,]+)\s*\/\s*([\d.,]+)/.exec(p);
      if (m) {
        const rec = parseFloat(m[1].replace(',', '.')) || 0;
        const ord = parseFloat(m[2].replace(',', '.')) || 0;
        if (rec > 0) receivedItemCount += 1;
        if (ord > 0 && rec + 0.0001 >= ord) completedItemCount += 1;
      }
    }
    const total = itemCount || parts.length;
    const headline =
      completedItemCount > 0 || receivedItemCount > 0
        ? `${completedItemCount}/${total} item selesai`
        : `0/${total} item diterima`;
    const subline = `${parts.slice(0, 2).join(', ')} (+${parts.length - 2} lainnya)`;
    return { headline, subline, tooltip: progressText };
  };

  const renderPoReceivingBadge = (po: PosPurchaseOrder) => {
    const rcv = po.receiving_status || 'BELUM_DITERIMA';
    const progress = po.receiving_progress_text;
    const summary = summarizePoReceivingProgress(progress, po.item_count);
    const isHandoverOpen = po.requisition_id && po.handover_status !== 'CLOSED';
    if (rcv === 'DITERIMA_LENGKAP' || po.status === 'COMPLETED') {
      return (
        <div className="inline-flex flex-col items-center gap-0.5 max-w-[210px]" title={summary?.tooltip || undefined}>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">
            {isHandoverOpen ? (
              <>
                <Bell className="w-3 h-3 text-emerald-700 shrink-0" />
                <span>Tiba di Receiving (Siap Diambil)</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
                <span>Selesai (Closed)</span>
              </>
            )}
          </span>
          {summary && (
            <span className="text-[10px] font-mono text-emerald-700 font-semibold truncate max-w-[200px]">
              {summary.headline}
            </span>
          )}
        </div>
      );
    }
    if (rcv === 'DITERIMA_SEBAGIAN' || po.status === 'PARTIALLY_RECEIVED') {
      return (
        <div className="inline-flex flex-col items-center gap-0.5 max-w-[210px]" title={summary?.tooltip || undefined}>
          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
            Diterima Sebagian (Partial)
          </span>
          {summary && (
            <span className="text-[10px] font-mono text-amber-700 font-semibold truncate max-w-[200px]">
              {summary.headline}
            </span>
          )}
          {summary?.subline && (
            <span className="text-[9px] font-mono text-amber-600/80 truncate max-w-[200px]">
              {summary.subline}
            </span>
          )}
        </div>
      );
    }
    return (
      <div className="inline-flex flex-col items-center gap-0.5 max-w-[210px]" title={summary?.tooltip || undefined}>
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
          Menunggu Barang Tiba
        </span>
        {summary && (
          <span className="text-[10px] font-mono text-slate-500 font-medium truncate max-w-[200px]">
            {summary.headline}
          </span>
        )}
      </div>
    );
  };

  const renderPoPaymentSettlementBadge = (po: PosPurchaseOrder) => {
    const st = po.payment_settlement_status || (Number(po.invoice_count || 0) === 0 ? 'BELUM_ADA_TAGIHAN' : 'BELUM_DIBAYAR');
    if (st === 'BELUM_ADA_TAGIHAN') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
          Belum Ada Tagihan
        </span>
      );
    }
    if (st === 'LUNAS') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
          Lunas
        </span>
      );
    }
    if (st === 'DIBAYAR_SEBAGIAN') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
          Dibayar Sebagian
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
        Belum Dibayar
      </span>
    );
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
      {/* Unified Workflow Stage Tabs & Action Bar */}
      <div className="px-5 py-4 bg-gradient-to-r from-[#1b4332]/5 via-amber-50/30 to-white border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* 5 Workflow Tracking Tabs */}
        <div className="flex items-center gap-1.5 bg-slate-100 p-1.5 rounded-xl border border-slate-200 text-xs flex-wrap">
          {[
            { key: 'STAGE_1_REQ', label: `1. Permintaan (${stageCounts.STAGE_1_REQ})` },
            { key: 'STAGE_2_PO', label: `2. Pembelian / PO (${stageCounts.STAGE_2_PO})` },
            { key: 'STAGE_3_RCV', label: `3. Penerimaan Fisik (${stageCounts.STAGE_3_RCV})` },
            { key: 'STAGE_4_PAYMENT', label: `4. Voucher & Pembayaran (${stageCounts.STAGE_4_PAYMENT})` },
            { key: 'STAGE_5_CLOSED', label: `5. Selesai (${stageCounts.STAGE_5_CLOSED})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setWorkflowTab(tab.key as WorkflowStageTab)}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                workflowTab === tab.key
                  ? 'bg-[#1b4332] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Quick Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowAssetModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold cursor-pointer transition-colors"
            title="Lihat Daftar Inventaris Aset Hotel yang tercatat otomatis dari penerimaan barang"
          >
            <Tag className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>Inventaris Aset ({assets.length})</span>
          </button>
        </div>
      </div>

      {/* Filter Periode Bulan */}
      <div className="px-5 py-2.5 bg-slate-50/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-slate-700 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-emerald-800 shrink-0" />
            <span>Periode Bulan:</span>
          </span>
          <button
            type="button"
            onClick={() => setSelectedMonth(currentMonthStr)}
            className={`px-3 py-1 rounded-lg font-bold border transition-colors cursor-pointer text-xs ${
              selectedMonth === currentMonthStr
                ? 'bg-[#1b4332] text-white border-[#1b4332] shadow-2xs'
                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Bulan Ini ({formatMonthLabel(currentMonthStr)})
          </button>
          <button
            type="button"
            onClick={() => setSelectedMonth(lastMonthStr)}
            className={`px-3 py-1 rounded-lg font-bold border transition-colors cursor-pointer text-xs ${
              selectedMonth === lastMonthStr
                ? 'bg-[#1b4332] text-white border-[#1b4332] shadow-2xs'
                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Bulan Lalu ({formatMonthLabel(lastMonthStr)})
          </button>
          <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1">
            <span className="text-[11px] text-slate-500 font-medium">Pilih:</span>
            <input
              type="month"
              value={selectedMonth === 'ALL' ? '' : selectedMonth}
              onChange={(e) => {
                if (e.target.value) setSelectedMonth(e.target.value);
              }}
              className="text-xs text-slate-700 font-bold focus:outline-none cursor-pointer"
              title="Pilih bulan & tahun tertentu"
            />
          </div>
          <button
            type="button"
            onClick={() => setSelectedMonth('ALL')}
            className={`px-3 py-1 rounded-lg font-bold border transition-colors cursor-pointer text-xs ${
              selectedMonth === 'ALL'
                ? 'bg-[#1b4332] text-white border-[#1b4332] shadow-2xs'
                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Semua Periode
          </button>
        </div>
        <div className="text-slate-500 text-[11px] flex items-center gap-2">
          <span>
            Aktif: <strong className="text-slate-800">{formatMonthLabel(selectedMonth)}</strong>
          </span>
          {selectedMonth !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedMonth('ALL')}
              className="text-emerald-800 font-bold underline cursor-pointer hover:text-emerald-950"
            >
              Reset ke Semua
            </button>
          )}
        </div>
      </div>

      {bannerSuccess && (
        <div className="px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 text-emerald-800 text-xs font-medium flex items-center justify-between">
          <span>{bannerSuccess}</span>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-emerald-700 hover:text-emerald-900 font-bold cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-700 text-xs font-medium flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadAllProcurementData()}
            className="underline font-bold cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Tab Content: Jika Tab 4: Voucher & Pembayaran, tampilkan PaymentVoucherWorkspace terpadu */}
      {workflowTab === 'STAGE_4_PAYMENT' ? (
        <div className="p-3 sm:p-5">
          <PaymentVoucherWorkspace
            propertyId={propertyId}
            propertyName="OAK LAWANG HIMS"
            embedded={true}
          />
        </div>
      ) : (
        <>
          {/* 1 Unified Table for Requisitions + Purchase Orders + Receiving */}
          <div className="overflow-auto max-h-[calc(100vh-250px)]">
        <table className="w-full text-left text-xs text-slate-700" style={{ tableLayout: 'auto' }}>
          <thead className="sticky top-0 z-20 bg-slate-50 text-slate-500 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 shadow-2xs">
            <tr>
              <th className="py-2.5 px-4">No. Dokumen &amp; Tanggal</th>
              <th className="py-2.5 px-3">Departemen / Supplier</th>
              <th className="py-2.5 px-3">Rincian Barang &amp; Tujuan</th>
              <th className="py-2.5 px-3 text-right">Estimasi / Nilai</th>
              <th className="py-2.5 px-3 text-center">Status Persetujuan</th>
              <th className="py-2.5 px-3 text-center">Status Fisik / Receiving</th>
              <th className="py-2.5 px-4 text-center">Aksi Alur Terpadu</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  Memuat daftar pengadaan &amp; permintaan barang...
                </td>
              </tr>
            ) : totalRows === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  Belum ada dokumen pada tahap ini. Klik <strong>+ Buat Permintaan Barang</strong> (untuk departemen) atau <strong>+ Buat PO / Beli Langsung</strong> di kanan atas.
                </td>
              </tr>
            ) : (
              paginatedRows.map((row) => {
                if (row.kind === 'REQ') {
                  const reqRow = row.req;
                  const isBusy = actionBusyId === `req-${reqRow.id}`;
                  const allHaveStock = (reqRow.items || []).every(
                    (it) => Number(it.current_stock_qty || 0) >= Number(it.requested_qty || 0)
                  );
                  return (
                    <tr
                      key={row.id}
                      onClick={() => void openEditRequisitionModal(reqRow)}
                      className="bg-emerald-50/20 hover:bg-emerald-50/50 transition-colors cursor-pointer"
                      title="Klik untuk membuka & mengubah formulir Permintaan Barang"
                    >
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-teal-100 text-teal-900 border border-teal-300">
                            REQUEST
                          </span>
                          <span className="font-mono font-bold text-teal-900">{reqRow.req_number}</span>
                          <CopyCodeButton value={reqRow.req_number} />
                        </div>
                        <div className="text-xs text-slate-600 font-medium mt-1 flex items-center gap-1 flex-wrap">
                          <span>Tgl:</span>
                          <span className="font-bold text-slate-800">{formatDateId(reqRow.created_at)}</span>
                          <span className="text-slate-400">•</span>
                          <span>Oleh:</span>
                          <span className="font-bold text-slate-800">{reqRow.requested_by}</span>
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 text-xs">Dept: {reqRow.department}</div>
                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-1 mt-1">
                          <span>Kebutuhan:</span>
                          <span className="font-bold text-slate-800">
                            {reqRow.request_type === 'TRANSFER'
                              ? 'Pindah Stok Antar-Gudang'
                              : reqRow.request_type === 'STOCK_OUT'
                              ? 'Ambil Stok Gudang'
                              : 'Beli Baru (Purchase)'}
                          </span>
                          {reqRow.request_type === 'TRANSFER' ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                              <MapPin className="w-3 h-3 text-blue-600 shrink-0" />
                              <span>{reqRow.source_location_name || 'Gudang Asal'}</span>
                              <ArrowRightLeft className="w-3 h-3 text-blue-500 shrink-0" />
                              <span>{reqRow.target_location_name || 'Gudang Tujuan'}</span>
                            </span>
                          ) : reqRow.source_location_name ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                              <MapPin className="w-3 h-3 text-teal-600 shrink-0" />
                              <span>{reqRow.source_location_name}</span>
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="space-y-1">
                          {(reqRow.items || []).slice(0, 3).map((it) => {
                            const stockEnough = Number(it.current_stock_qty || 0) >= Number(it.requested_qty || 0);
                            return (
                              <div key={it.id} className="flex items-center gap-1.5 flex-wrap text-xs">
                                <span className="font-semibold text-slate-900">
                                  {it.product_name} ({formatQty(it.requested_qty)} {it.unit_code})
                                </span>
                                {renderDestinationBadge(it.item_destination)}
                                {it.linked_po_id ? (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                                    PO: #{it.linked_po_number || it.linked_po_id}
                                  </span>
                                ) : (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                                      stockEnough
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-rose-100 text-rose-800'
                                    }`}
                                  >
                                    Stok Gudang: {formatQty(it.current_stock_qty)} {it.unit_code}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                          {(reqRow.items || []).length > 3 && (
                            <div className="text-[11px] text-slate-500 font-medium">
                              +{(reqRow.items || []).length - 3} barang lainnya...
                            </div>
                          )}
                        </div>
                        {reqRow.notes && (
                          <div className="mt-1">
                            <span className="inline-block text-xs font-semibold text-slate-700 bg-slate-100/90 px-2 py-0.5 rounded border border-slate-200 max-w-sm truncate" title={reqRow.notes}>
                              {reqRow.notes}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatIDR(reqRow.estimated_total)}
                      </td>

                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {reqRow.status === 'PENDING_APPROVAL' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            Menunggu Approval
                          </span>
                        )}
                        {reqRow.status === 'READY_TO_PICKUP' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                            <Check className="w-3 h-3 text-teal-700 shrink-0" />
                            <span>{reqRow.request_type === 'TRANSFER' ? 'Disetujui Pindah Gudang' : 'Disetujui Ambil Gudang'}</span>
                          </span>
                        )}
                        {reqRow.status === 'APPROVED_FOR_PURCHASE' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                            <Check className="w-3 h-3 text-blue-700 shrink-0" />
                            <span>Disetujui Beli (Antrean PO)</span>
                          </span>
                        )}
                        {reqRow.status === 'PARTIAL_PO' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            <span>Sebagian PO (Sisa {reqRow.remaining_items_count ?? (reqRow.items || []).filter((i) => !i.linked_po_id).length} Item)</span>
                          </span>
                        )}
                        {reqRow.status === 'ORDERED_PO' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                            <CheckCircle2 className="w-3 h-3 text-teal-700 shrink-0" />
                            <span>Semua PO Diterbitkan</span>
                          </span>
                        )}
                        {reqRow.status === 'COMPLETED' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
                            <span>Selesai</span>
                          </span>
                        )}
                        {(reqRow.status === 'REJECTED' || reqRow.status === 'CANCELLED') && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                            <X className="w-3 h-3 text-rose-700 shrink-0" />
                            <span>Ditolak / Batal</span>
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {reqRow.status === 'PARTIAL_PO' || (reqRow.linked_pos && reqRow.linked_pos.length > 0) ? (
                          <div className="space-y-0.5 text-[10px]">
                            <div className="font-semibold text-slate-700 flex items-center justify-center gap-1">
                              <FileText className="w-2.5 h-2.5 text-slate-500" />
                              <span>{reqRow.linked_pos?.length || 1} PO Terbit:</span>
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-1">
                              {(reqRow.linked_pos || (reqRow.linked_po_number ? [{ id: reqRow.linked_po_id!, po_number: reqRow.linked_po_number, status: 'ORDERED' }] : [])).map((lp) => (
                                <span key={lp.id} className="inline-flex items-center gap-0.5 font-mono text-[9px] px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold">
                                  <span>#{lp.po_number}</span>
                                  <CopyCodeButton value={lp.po_number} iconClassName="w-2.5 h-2.5" />
                                </span>
                              ))}
                            </div>
                          </div>
                        ) : reqRow.status === 'READY_TO_PICKUP' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                            <Package className="w-3 h-3 text-amber-800 shrink-0" />
                            <span>{reqRow.request_type === 'TRANSFER' ? 'Siap Dipindahkan' : 'Siap Diambil di Gudang'}</span>
                          </span>
                        ) : reqRow.status === 'APPROVED_FOR_PURCHASE' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                            <FileText className="w-3 h-3 text-indigo-700 shrink-0" />
                            <span>Siap Diterbitkan PO</span>
                          </span>
                        ) : reqRow.status === 'COMPLETED' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
                            <span>{reqRow.request_type === 'TRANSFER' ? 'Stok Berhasil Dipindahkan' : 'Stok Gudang Terpotong'}</span>
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">-</span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5 flex-wrap">
                          {reqRow.status === 'PENDING_APPROVAL' && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleReqAction(reqRow, 'APPROVE_STOCK_OUT')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                                  allHaveStock
                                    ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                                    : 'bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300'
                                }`}
                                title={reqRow.request_type === 'TRANSFER' ? 'Setujui Pindah Stok Gudang' : 'Jalur A: Barang tersedia di gudang → Ubah status menjadi Ready to Pickup'}
                              >
                                <Check className="w-3 h-3" />
                                <span>{reqRow.request_type === 'TRANSFER' ? 'Setujui Pindah Gudang' : 'Setujui Ambil Gudang'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleReqAction(reqRow, 'APPROVE_PURCHASE')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                                  !allHaveStock
                                    ? 'bg-[#1b4332] hover:bg-[#143427] text-white'
                                    : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                                }`}
                                title="Jalur B: Stok kosong / beli baru → Masukkan ke antrean Pembelian (PO)"
                              >
                                <Check className="w-3 h-3" />
                                <span>Setujui Beli (PO)</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleReqAction(reqRow, 'REJECT')}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                                <span>Tolak</span>
                              </button>
                            </>
                          )}

                          {reqRow.status === 'READY_TO_PICKUP' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReqAction(reqRow, 'COMPLETE_PICKUP')}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[10px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white shadow-2xs cursor-pointer"
                              title={
                                reqRow.request_type === 'TRANSFER'
                                  ? 'Serah terima barang → Memotong stok gudang asal dan menambah stok gudang tujuan'
                                  : 'Barang diambil oleh departemen → Otomatis memotong saldo stok gudang'
                              }
                            >
                              {reqRow.request_type === 'TRANSFER' ? (
                                <>
                                  <ArrowRightLeft className="w-3.5 h-3.5" />
                                  <span>Serahkan &amp; Pindahkan Stok</span>
                                </>
                              ) : (
                                <>
                                  <Package className="w-3.5 h-3.5" />
                                  <span>Serahkan &amp; Potong Stok (Completed)</span>
                                </>
                              )}
                            </button>
                          )}

                          {reqRow.status === 'APPROVED_FOR_PURCHASE' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void openCreatePoModal(reqRow, false)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[10px] font-bold bg-[#1b4332] hover:bg-[#143427] text-white shadow-2xs cursor-pointer"
                              title="Pilih Supplier & Harga Beli untuk menerbitkan PO dari permintaan ini"
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                              <span>Proses Terbitkan PO</span>
                            </button>
                          )}

                          {reqRow.status === 'PARTIAL_PO' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void openCreatePoModal(reqRow, false)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-2xs cursor-pointer"
                              title={`Masih ada ${reqRow.remaining_items_count ?? (reqRow.items || []).filter((i) => !i.linked_po_id).length} barang belum dipesan. Klik untuk menerbitkan PO berikutnya ke supplier lain.`}
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                              <span>Terbitkan PO Sisa ({reqRow.remaining_items_count ?? (reqRow.items || []).filter((i) => !i.linked_po_id).length} Item)</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                } else {
                  const po = row.po;
                  const isApproved = isPoEligibleForOperationalActions(po);
                  const isFullyReceived =
                    po.receiving_status === 'DITERIMA_LENGKAP' || po.status === 'COMPLETED';
                  const hasAnyGrn = Number(po.grn_posted_count || 0) > 0 || Number(po.grn_draft_count || 0) > 0;
                  const needsDepartmentHandover =
                    isFullyReceived && po.requisition_id && po.handover_status !== 'CLOSED';

                  return (
                    <tr
                      key={row.id}
                      onClick={() => void openPoDetailDrawer(po.id)}
                      className={`hover:bg-slate-50/80 transition-colors cursor-pointer ${
                        po.archived_at ? 'opacity-65 bg-slate-50/40' : ''
                      }`}
                    >
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-emerald-900/10 text-emerald-950 border border-emerald-800/20">
                            {po.is_direct_purchase ? 'DIRECT PO' : 'PO'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void openPoDetailDrawer(po.id);
                            }}
                            className="font-mono font-bold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer text-left"
                          >
                            {po.po_number}
                          </button>
                          <CopyCodeButton value={po.po_number} />
                        </div>
                        <div className="text-xs text-slate-600 font-medium mt-1 flex items-center gap-1 flex-wrap">
                          <span>Tgl:</span>
                          <span className="font-bold text-slate-800">{formatDateId(po.order_date)}</span>
                          <span className="text-slate-400">•</span>
                          <span>Oleh:</span>
                          <span className="font-bold text-slate-800">{po.created_by_name || po.submitted_by_name_snapshot || 'Staff'}</span>
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 text-xs">{po.supplier_name || '-'}</div>
                        <div className="text-xs text-slate-600 flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className="font-mono font-medium text-slate-500">{po.supplier_code || ''}</span>
                          {po.department && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                              Dept: {po.department}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="text-xs font-semibold text-slate-800">
                          {po.item_count || (po.items ? po.items.length : 1)} jenis barang pesanan
                        </div>
                        {po.notes && (
                          <div className="mt-1">
                            <span className="inline-block text-xs font-semibold text-slate-700 bg-slate-100/90 px-2 py-0.5 rounded border border-slate-200 max-w-sm truncate" title={po.notes}>
                              {po.notes}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div>{formatIDR(po.total_amount ?? po.total_estimated_amount)}</div>
                        <div className="mt-0.5">{renderPoPaymentSettlementBadge(po)}</div>
                      </td>

                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {renderPoApprovalBadge(po)}
                      </td>

                      <td className="py-2.5 px-3 text-center max-w-[220px]">
                        {renderPoReceivingBadge(po)}
                      </td>

                      <td className="py-2.5 px-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5 flex-wrap">
                          {(po.approval_status === 'DRAFT' ||
                            po.status === 'DRAFT' ||
                            po.approval_status === 'PENDING_APPROVAL') && (
                            <>
                              <button
                                type="button"
                                disabled={actionBusyId === po.id}
                                onClick={() => void handlePoStatusAction(po, 'APPROVE')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                                title="Setujui PO ini agar siap menerima barang (Receiving)"
                              >
                                <Check className="w-3 h-3" />
                                <span>Setujui PO</span>
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === po.id}
                                onClick={() => void handlePoStatusAction(po, 'REJECT')}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                                <span>Tolak</span>
                              </button>
                            </>
                          )}

                          {po.approval_status === 'REJECTED' && (
                            <button
                              type="button"
                              disabled={actionBusyId === po.id}
                              onClick={() => void handlePoStatusAction(po, 'SUBMIT')}
                              className="px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 cursor-pointer"
                            >
                              Ajukan Ulang
                            </button>
                          )}

                          {isApproved && !isFullyReceived && (
                            <button
                              type="button"
                              onClick={() => void openQuickReceiveModal(po)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-[#1b4332] hover:bg-[#143427] text-white cursor-pointer"
                              title="Terima barang fisik (mendukung Partial / Diterima Sebagian & pemisahan otomatis Stok/Aset/Biaya)"
                            >
                              <Package className="w-3 h-3" />
                              <span>Terima Barang (Receive)</span>
                            </button>
                          )}

                          {needsDepartmentHandover && (
                            <button
                              type="button"
                              disabled={actionBusyId === po.id}
                              onClick={() => void handleCompletePoHandover(po)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-teal-700 hover:bg-teal-800 text-white cursor-pointer"
                              title="Konfirmasi barang sudah diserahkan ke departemen peminta (Status: Closed)"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Serah Terima Selesai (Closed)</span>
                            </button>
                          )}

                          {(isFullyReceived || hasAnyGrn) && (
                            <button
                              type="button"
                              onClick={() => onOpenViewReceiptsForPo(po)}
                              className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 cursor-pointer"
                            >
                              Riwayat GRN
                            </button>
                          )}

                          {!isFullyReceived && po.status !== 'CANCELLED' && (
                            <button
                              type="button"
                              onClick={() => void openEditPoModal(po)}
                              className="px-2 py-1 rounded-lg text-[10px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 cursor-pointer"
                            >
                              Edit
                            </button>
                          )}

                          {!hasAnyGrn &&
                            po.receiving_status !== 'DITERIMA_SEBAGIAN' &&
                            po.receiving_status !== 'DITERIMA_LENGKAP' &&
                            po.status !== 'CANCELLED' &&
                            po.status !== 'COMPLETED' && (
                              <button
                                type="button"
                                disabled={actionBusyId === po.id}
                                onClick={() => void handlePoStatusAction(po, 'CANCELLED')}
                                title="Batalkan / Hapus PO (selama belum ada penerimaan barang)"
                                className="px-2 py-1 rounded-lg text-[10px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 cursor-pointer"
                              >
                                Batal PO
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                }
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Bar - Batasi 15 baris/halaman */}
      <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
        <div className="font-medium">
          Menampilkan <strong className="text-slate-900">{totalRows === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}</strong> - <strong className="text-slate-900">{Math.min(currentPage * PAGE_SIZE, totalRows)}</strong> dari <strong className="text-slate-900">{totalRows}</strong> dokumen ({PAGE_SIZE} per halaman)
        </div>
        {totalPages > 1 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Sebelumnya</span>
            </button>
            <div className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200 font-bold">
              Halaman {currentPage} dari {totalPages}
            </div>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <span>Selanjutnya</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
      </>
      )}

      {/* MODAL TAHAP 1: BUAT / EDIT PERMINTAAN BARANG (REQUISITION) */}
      {showReqModal && (() => {
        const isReqLocked = Boolean(editingReq && !['PENDING_APPROVAL', 'DRAFT'].includes(editingReq.status));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {editingReq
                      ? `Edit Permintaan Barang #${editingReq.req_number}`
                      : 'Buat Permintaan Barang (Requisition — Pintu Pengajuan Semua Departemen)'}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {editingReq
                      ? isReqLocked
                        ? `Dokumen berstatus '${editingReq.status}' (Terkunci - Hanya Baca)`
                        : `Departemen: ${editingReq.department} • Diajukan oleh: ${editingReq.requested_by}`
                      : 'Pilih departemen & barang. Sistem otomatis menampilkan sisa stok gudang agar Anda tahu barang masih tersedia atau harus dibeli.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowReqModal(false);
                    setEditingReq(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
                {isReqLocked && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-medium flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      <strong className="font-bold">Dokumen Terkunci:</strong> Permintaan ini sudah disetujui / diproses (Status: <strong>{editingReq?.status}</strong>). Rincian barang dikunci demi integritas audit pengadaan.
                    </span>
                  </div>
                )}

                {reqFormError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{reqFormError}</span>
                  </div>
                )}

                <div className={`grid grid-cols-1 ${reqType === 'TRANSFER' ? 'sm:grid-cols-2 md:grid-cols-4' : reqType === 'STOCK_OUT' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Departemen Peminta *</label>
                    <select
                      disabled={isReqLocked}
                      value={reqDepartment}
                      onChange={(e) => setReqDepartment(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      {availableDepartments.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Jenis Kebutuhan *</label>
                    <select
                      disabled={isReqLocked}
                      value={reqType}
                      onChange={(e) => setReqType(e.target.value as 'STOCK_OUT' | 'TRANSFER' | 'PURCHASE')}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="STOCK_OUT">Ambil Stok — Pemakaian Langsung (Habis Pakai)</option>
                      <option value="TRANSFER">Pindah Stok Antar-Gudang (Transfer)</option>
                      <option value="PURCHASE">Beli Baru ke Supplier (Purchase)</option>
                    </select>
                  </div>

                  {reqType === 'STOCK_OUT' && (
                    <div>
                      <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-teal-600" />
                        Gudang Asal Barang
                      </label>
                      <select
                        disabled={isReqLocked}
                        value={reqSourceLocationId ?? ''}
                        onChange={(e) => setReqSourceLocationId(e.target.value ? Number(e.target.value) : null)}
                        className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500"
                      >
                        <option value="">Otomatis (Semua Gudang)</option>
                        {locations.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name} ({loc.code})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {reqType === 'TRANSFER' && (
                    <>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-blue-600" />
                          Gudang Asal (Sumber) *
                        </label>
                        <select
                          disabled={isReqLocked}
                          value={reqSourceLocationId ?? ''}
                          onChange={(e) => setReqSourceLocationId(e.target.value ? Number(e.target.value) : null)}
                          className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="">-- Pilih Gudang Asal --</option>
                          {locations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.name} ({loc.code})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                          Gudang Tujuan (Penerima) *
                        </label>
                        <select
                          disabled={isReqLocked}
                          value={reqTargetLocationId ?? ''}
                          onChange={(e) => setReqTargetLocationId(e.target.value ? Number(e.target.value) : null)}
                          className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="">-- Pilih Gudang Tujuan --</option>
                          {locations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.name} ({loc.code})
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}

                  <div className={reqType === 'TRANSFER' ? 'sm:col-span-2 md:col-span-4' : ''}>
                    <label className="block font-bold text-slate-700 mb-1">Catatan Keperluan</label>
                    <input
                      type="text"
                      disabled={isReqLocked}
                      value={reqNotes}
                      onChange={(e) => setReqNotes(e.target.value)}
                      placeholder="Contoh: Restock kamar lantai 2 / stok dapur / mutasi ke front desk..."
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                </div>

                {reqType === 'TRANSFER' && reqSourceLocationId && reqTargetLocationId && reqSourceLocationId === reqTargetLocationId && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Gudang Asal dan Gudang Tujuan transfer tidak boleh sama. Silakan pilih gudang yang berbeda.</span>
                  </div>
                )}

                {reqType === 'TRANSFER' ? (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px] leading-relaxed flex items-start gap-2.5">
                    <ArrowRightLeft className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-blue-950">Alur Pindah Stok Antar-Gudang (Inter-Warehouse Stock Transfer):</p>
                      <p className="text-blue-800 mt-0.5">
                        Barang diminta untuk dipindahkan dari Gudang Asal ke Gudang Tujuan (misal: Front Office mengambil air mineral dari Gudang Housekeeping untuk persediaan Resepsionis). Saat diserah-terimakan, <strong>saldo stok gudang asal berkurang</strong> dan <strong>saldo stok gudang tujuan otomatis bertambah</strong>.
                      </p>
                    </div>
                  </div>
                ) : reqType === 'STOCK_OUT' ? (
                  <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 text-[11px] leading-relaxed flex items-start gap-2.5">
                    <Package className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-teal-900">Alur Ambil Stok Gudang (Stock Out — Habis Pakai):</p>
                      <p className="text-teal-700 mt-0.5">
                        Barang fisik diambil dari persediaan hotel di gudang yang dipilih untuk langsung dipakai operasional (habis pakai). Saat permintaan disetujui &amp; diserah-terimakan, <strong>saldo stok fisik gudang tersebut otomatis berkurang</strong> dan tercatat di riwayat mutasi stok.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] leading-relaxed flex items-start gap-2.5">
                    <ShoppingCart className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-amber-900">Alur Beli Baru ke Supplier (Purchase Order):</p>
                      <p className="text-amber-700 mt-0.5">
                        Barang fisik belum ada / habis di gudang. Permintaan ini akan diteruskan ke antrean persetujuan belanja (PO) untuk dipesan ke supplier resmi.
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-800">Daftar Barang &amp; Jumlah yang Diminta</label>
                    {!isReqLocked && (
                      <button
                        type="button"
                        onClick={() =>
                          setReqItems((prev) => [
                            ...prev,
                            { product_id: '', requested_qty: '1', unit_code: 'PCS', estimated_unit_cost: '0', notes: '' },
                          ])
                        }
                        className="px-3 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold cursor-pointer"
                      >
                        + Tambah Baris Barang
                      </button>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-visible">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                        <tr>
                          <th className="py-2 px-3">Nama Barang (Cari Nama / SKU)</th>
                          <th className="py-2 px-3 text-center">Info Sisa Stok Gudang</th>
                          <th className="py-2 px-3 text-right w-28">Qty Diminta</th>
                          <th className="py-2 px-3 w-48">Catatan Item</th>
                          <th className="py-2 px-2 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reqItems.map((rit, rIdx) => {
                          const selectedProd = rawMaterials.find((m) => Number(m.id) === Number(rit.product_id));
                          const unitCode =
                            selectedProd?.canonical_base_unit_code || selectedProd?.base_unit || rit.unit_code || 'PCS';
                          const stockQty = Number(selectedProd?.current_stock_qty || 0);
                          const reqQtyNum = parseFloat(rit.requested_qty) || 0;

                          const isSearchOpen = reqOpenSearchRowIdx === rIdx && !isReqLocked;
                          const inputDisplayValue =
                            reqSearchQueryByIdx[rIdx] !== undefined
                              ? reqSearchQueryByIdx[rIdx]
                              : selectedProd
                              ? selectedProd.name
                              : '';
                          const qTrim = inputDisplayValue.trim().toLowerCase();
                          const filteredCandidates = rawMaterials
                            .filter((m) => {
                              if (!qTrim) return true;
                              const nameMatch = (m.name || '').toLowerCase().includes(qTrim);
                              const skuMatch = (m.item_code || '').toLowerCase().includes(qTrim);
                              const catMatch = (m.category_name || '').toLowerCase().includes(qTrim);
                              return nameMatch || skuMatch || catMatch;
                            })
                            .slice(0, 60);

                          return (
                            <tr key={rIdx} className="align-top">
                              <td className="py-2 px-3 relative">
                                <div className="relative">
                                  <input
                                    type="text"
                                    disabled={isReqLocked}
                                    value={inputDisplayValue}
                                    placeholder="Ketik nama barang / SKU..."
                                    onFocus={() => {
                                      setReqOpenSearchRowIdx(rIdx);
                                      setReqHighlightedOptionIdx(0);
                                    }}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setReqSearchQueryByIdx((prev) => ({ ...prev, [rIdx]: val }));
                                      setReqOpenSearchRowIdx(rIdx);
                                      setReqHighlightedOptionIdx(0);
                                      if (!val.trim() && rit.product_id) {
                                        setReqItems((prev) =>
                                          prev.map((row, i) => (i === rIdx ? { ...row, product_id: '' } : row))
                                        );
                                      }
                                    }}
                                    onBlur={() => {
                                      setTimeout(() => {
                                        setReqOpenSearchRowIdx((curr) => (curr === rIdx ? null : curr));
                                        if (selectedProd) {
                                          setReqSearchQueryByIdx((prev) => ({
                                            ...prev,
                                            [rIdx]: selectedProd.name,
                                          }));
                                        }
                                      }, 180);
                                    }}
                                    className={`w-full border rounded-lg pl-2.5 pr-7 py-1.5 bg-white text-slate-800 disabled:bg-slate-100 disabled:text-slate-500 ${
                                      selectedProd ? 'border-emerald-400 font-semibold' : 'border-slate-300'
                                    }`}
                                  />
                                  {selectedProd && !isReqLocked && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setReqSearchQueryByIdx((prev) => ({ ...prev, [rIdx]: '' }));
                                        setReqItems((prev) =>
                                          prev.map((row, i) => (i === rIdx ? { ...row, product_id: '' } : row))
                                        );
                                      }}
                                      className="absolute right-2 top-2 text-slate-400 hover:text-rose-500 font-bold text-xs cursor-pointer"
                                      title="Hapus pilihan barang"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  {isSearchOpen && (
                                    <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-slate-300 rounded-xl shadow-2xl w-[480px] max-w-[90vw] max-h-64 overflow-y-auto divide-y divide-slate-100">
                                      {filteredCandidates.length === 0 ? (
                                        <div className="p-3 text-center text-slate-400 text-xs">
                                          Barang tidak ditemukan untuk "{qTrim}".
                                        </div>
                                      ) : (
                                        filteredCandidates.map((cand, cIdx) => {
                                          const candUnit = cand.canonical_base_unit_code || cand.base_unit || 'PCS';
                                          const candStock = Number(cand.current_stock_qty || 0);
                                          return (
                                            <button
                                              key={cand.id}
                                              type="button"
                                              onMouseDown={(e) => {
                                                e.preventDefault();
                                                const pid = String(cand.id);
                                                const u = cand.canonical_base_unit_code || cand.base_unit || 'PCS';
                                                const c = Number(cand.last_cost || cand.average_cost || 0);
                                                setReqItems((prev) =>
                                                  prev.map((row, i) =>
                                                    i === rIdx
                                                      ? {
                                                          ...row,
                                                          product_id: pid,
                                                          unit_code: u,
                                                          estimated_unit_cost: String(c),
                                                        }
                                                      : row
                                                  )
                                                );
                                                setReqSearchQueryByIdx((prev) => ({ ...prev, [rIdx]: cand.name }));
                                                setReqOpenSearchRowIdx(null);
                                                if (candStock <= 0) {
                                                  setReqType('PURCHASE');
                                                }
                                              }}
                                              onMouseEnter={() => setReqHighlightedOptionIdx(cIdx)}
                                              className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                                            >
                                              <div>
                                                <div className="font-bold text-slate-900 text-xs">{cand.name}</div>
                                                <div className="flex items-center gap-1.5 mt-0.5 flex-wrap text-[10px]">
                                                  <span className="font-mono font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded">
                                                    {cand.item_code || `ID-${cand.id}`}
                                                  </span>
                                                  {renderDestinationBadge(cand.item_destination)}
                                                  <span className="font-mono font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.2 rounded">
                                                    Stok Gudang: {formatQty(candStock)} {candUnit}
                                                  </span>
                                                </div>
                                              </div>
                                              <span className="text-[10px] text-emerald-700 font-bold shrink-0">
                                                Pilih →
                                              </span>
                                            </button>
                                          );
                                        })
                                      )}
                                    </div>
                                  )}
                                </div>
                                {selectedProd && (
                                  <div className="mt-1 flex items-center gap-1.5">
                                    {renderDestinationBadge(selectedProd.item_destination)}
                                    <span className="text-[10px] text-slate-500 font-mono">
                                      SKU: {selectedProd.item_code || `ID-${selectedProd.id}`}
                                    </span>
                                  </div>
                                )}
                              </td>

                              <td className="py-2 px-3 text-center">
                                {selectedProd ? (
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-md font-mono font-bold text-[10px] border ${
                                      stockQty >= reqQtyNum && stockQty > 0
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    {stockQty > 0
                                      ? `Tersedia: ${formatQty(stockQty)} ${unitCode}`
                                      : `Stok Habis (0 ${unitCode}) — Beli Baru`}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>

                              <td className="py-2 px-3">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    disabled={isReqLocked}
                                    min="0.01"
                                    step="any"
                                    value={rit.requested_qty}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setReqItems((prev) =>
                                        prev.map((row, i) => (i === rIdx ? { ...row, requested_qty: val } : row))
                                      );
                                    }}
                                    className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-right font-mono disabled:bg-slate-100 disabled:text-slate-500"
                                  />
                                  <span className="text-[10px] font-bold text-slate-500">{unitCode}</span>
                                </div>
                              </td>

                              <td className="py-2 px-3">
                                <input
                                  type="text"
                                  disabled={isReqLocked}
                                  value={rit.notes}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setReqItems((prev) =>
                                      prev.map((row, i) => (i === rIdx ? { ...row, notes: val } : row))
                                    );
                                  }}
                                  placeholder="Keterangan..."
                                  className="w-full border border-slate-300 rounded-lg px-2 py-1.5 disabled:bg-slate-100 disabled:text-slate-500"
                                />
                              </td>

                              <td className="py-2 px-2 text-center">
                                {!isReqLocked && reqItems.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => setReqItems((prev) => prev.filter((_, i) => i !== rIdx))}
                                    className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setShowReqModal(false);
                    setEditingReq(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {isReqLocked ? 'Tutup' : 'Batal'}
                </button>
                {!isReqLocked && (
                  <button
                    type="button"
                    disabled={isSubmittingReq}
                    onClick={() => void handleSubmitRequisition()}
                    className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm cursor-pointer"
                  >
                    {isSubmittingReq
                      ? 'Menyimpan...'
                      : editingReq
                      ? 'Simpan Perubahan'
                      : 'Kirim Permintaan Barang'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL TAHAP 4: TERIMA BARANG CEPAT (RECEIVING — FULL / PARTIAL & AUTO-SPLIT) */}
      {receivingPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Terima Barang Fisik (Receiving) — PO #{receivingPo.po_number}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Supplier: <strong>{receivingPo.supplier_name}</strong> • Masukkan jumlah fisik yang tiba (jika datang sebagian, sistem otomatis mencatat <strong>Partial</strong> dan sisanya tetap terbuka).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceivingPo(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
              {receiveError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{receiveError}</span>
                </div>
              )}

              <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-950 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <strong>Pemisahan Pencatatan Otomatis:</strong> Saat Anda klik Terima Barang, sistem otomatis mengarahkan barang kategori <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800"><Package className="w-2.5 h-2.5" /> Stok Gudang</span> ke Saldo Gudang, <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-900"><Tag className="w-2.5 h-2.5" /> Inventaris Aset</span> ke Buku Inventaris Aset, dan <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-blue-900"><CreditCard className="w-2.5 h-2.5" /> Biaya / Expense</span> langsung ke Pengeluaran tanpa mengotori stok gudang.
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Lokasi Gudang Penerima *</label>
                  <select
                    value={receiveLocationId}
                    onChange={(e) => setReceiveLocationId(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-semibold"
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">No. Surat Jalan / Nota Supplier</label>
                  <input
                    type="text"
                    value={receiveInvoiceNo}
                    onChange={(e) => setReceiveInvoiceNo(e.target.value)}
                    placeholder="Contoh: SJ-00123 / Nota #2..."
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Catatan Penerimaan</label>
                  <input
                    type="text"
                    value={receiveNotes}
                    onChange={(e) => setReceiveNotes(e.target.value)}
                    placeholder="Kedatangan ke-1 / ke-2 / kondisi baik..."
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Lampiran Nota Kedatangan Ini (Multi-Nota)
                  </label>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => {
                      const picked = e.target.files ? Array.from(e.target.files) : [];
                      if (picked.length > 0) {
                        setReceiveInvoiceFiles((prev) => [...prev, ...picked]);
                      }
                      e.target.value = '';
                    }}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 bg-white text-slate-700 text-[11px]"
                  />
                </div>
              </div>

              {/* Daftar Nota Baru yang Akan Diunggah & Riwayat Multi-Nota PO di Modal Receiving */}
              {(() => {
                const allAtts = (receivingPo.linked_invoices || []).flatMap(
                  (inv: any) => (Array.isArray(inv.attachments) ? inv.attachments : [])
                );
                const notaAtts = allAtts.filter((att: any) => !isPaymentProofAttachment(att));
                const proofAtts = allAtts.filter((att: any) => isPaymentProofAttachment(att));
                if (receiveInvoiceFiles.length === 0 && notaAtts.length === 0 && proofAtts.length === 0) return null;
                return (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-start gap-6">
                    {(notaAtts.length > 0 || receiveInvoiceFiles.length > 0) && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Multi-Nota / Bon Barang ({notaAtts.length + receiveInvoiceFiles.length}):</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {notaAtts.map((att: any, idx: number) => (
                            <AttachmentMiniThumb
                              key={att.id}
                              filePath={buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId)}
                              mimeType={att.mime_type}
                              badgeLabel={`Nota #${idx + 1}`}
                              variant="emerald"
                              busy={notaPreviewLoadingId === att.id}
                              onClick={() => void handleOpenNotaPreview(att)}
                              title={`Klik untuk lihat Nota #${idx + 1}`}
                            />
                          ))}
                          {receiveInvoiceFiles.map((f, fIdx) => (
                            <AttachmentMiniThumb
                              key={`new-${f.name}-${fIdx}`}
                              localFile={f}
                              mimeType={f.type}
                              badgeLabel={`Baru #${fIdx + 1}`}
                              variant="amber"
                              onClick={() => {
                                const objUrl = URL.createObjectURL(f);
                                setNotaPreview({
                                  title: `Nota Baru #${fIdx + 1}`,
                                  objectUrl: objUrl,
                                  mimeType: f.type || 'image/jpeg',
                                });
                              }}
                              onRemove={() =>
                                setReceiveInvoiceFiles((prev) => prev.filter((_, i) => i !== fIdx))
                              }
                              title={`Nota Baru #${fIdx + 1} (Siap Diunggah)`}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {proofAtts.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5 text-blue-700" />
                          <span>Bukti Bayar ({proofAtts.length}):</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {proofAtts.map((att: any, idx: number) => (
                            <AttachmentMiniThumb
                              key={att.id}
                              filePath={buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId)}
                              mimeType={att.mime_type}
                              badgeLabel={proofAtts.length > 1 ? `Bukti #${idx + 1}` : 'Bukti Bayar'}
                              variant="blue"
                              busy={notaPreviewLoadingId === att.id}
                              onClick={() => void handleOpenNotaPreview(att)}
                              title="Klik untuk lihat Bukti Bayar"
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3">Nama Barang</th>
                      <th className="py-2 px-3">Tujuan Pencatatan Otomatis</th>
                      <th className="py-2 px-3 text-right">Dipesan</th>
                      <th className="py-2 px-3 text-right">Sudah Diterima</th>
                      <th className="py-2 px-3 text-right">Sisa Terbuka</th>
                      <th className="py-2 px-3 text-right w-36">Diterima Sekarang</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(receivingPo.items || []).map((item) => {
                      const ordered = Number(item.ordered_qty || 0);
                      const received = Number(item.received_qty || 0);
                      const remaining = Math.max(0, Number((ordered - received).toFixed(4)));
                      const unitLabel = item.ordered_unit || item.packaging_code || item.base_unit || 'PCS';
                      const rm = rawMaterials.find((m) => Number(m.id) === Number(item.product_id));
                      const destBadge = getDestinationBadge(rm?.item_destination);

                      return (
                        <tr key={item.id}>
                          <td className="py-2 px-3 font-semibold text-slate-900">{item.product_name}</td>
                          <td className="py-2 px-3">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${destBadge.className}`}>
                              {destBadge.label}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{formatQty(ordered)} {unitLabel}</td>
                          <td className="py-2 px-3 text-right font-mono text-emerald-700">{formatQty(received)} {unitLabel}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">{formatQty(remaining)} {unitLabel}</td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min="0"
                              max={remaining}
                              step="any"
                              disabled={remaining <= 0}
                              value={receiveQtys[item.id] ?? '0'}
                              onChange={(e) =>
                                setReceiveQtys((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                              className="w-full border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold disabled:bg-slate-100"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  const poRef = receivingPo;
                  setReceivingPo(null);
                  onOpenReceiveGoodsForPo(poRef);
                }}
                className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
              >
                Buka Formulir GRN Lengkap →
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReceivingPo(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSubmittingReceive}
                  onClick={() => void handleConfirmQuickReceive()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#1b4332] hover:bg-[#143427] text-white text-xs font-bold shadow-sm cursor-pointer"
                >
                  {isSubmittingReceive ? (
                    'Memproses...'
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Konfirmasi Terima Barang</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL BUKU INVENTARIS ASET HOTEL */}
      {showAssetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Tag className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Daftar Inventaris Aset Hotel (Tercatat Otomatis dari Penerimaan Barang)</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Semua barang berkategori <strong>Inventaris Aset</strong> (TV, sprei/gelas sirkulasi kamar, peralatan) otomatis tercatat di sini saat diterima di Receiving.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAssetModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 text-xs">
              {assets.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  Belum ada inventaris aset yang tercatat. Saat Anda menerima barang berkategori <strong>Inventaris Aset</strong> di Receiving, datanya otomatis muncul di sini.
                </div>
              ) : (
                <table className="w-full text-left text-xs border border-slate-200 rounded-xl overflow-hidden">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">Kode Aset &amp; Tgl Terima</th>
                      <th className="py-2.5 px-3">Nama Barang Aset</th>
                      <th className="py-2.5 px-3">Departemen / Lokasi</th>
                      <th className="py-2.5 px-3 text-right">Jumlah</th>
                      <th className="py-2.5 px-3 text-right">Nilai Perolehan</th>
                      <th className="py-2.5 px-3">Referensi PO / GRN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {assets.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 px-3 font-mono font-bold text-slate-800">
                          <div className="flex items-center gap-1">
                            <span>{a.asset_code}</span>
                            <CopyCodeButton value={a.asset_code} />
                          </div>
                          <div className="text-[10px] font-normal text-slate-400">{formatDateId(a.received_date)}</div>
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{a.asset_name}</td>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-800">{a.department}</div>
                          <div className="text-[10px] text-slate-500">{a.placement_location || '-'}</div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold">
                          {formatQty(a.quantity)} {a.unit_code}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                          {formatIDR(a.total_value)}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                          {a.po_number || '-'} {a.grn_number ? `• ${a.grn_number}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}


      {/* PO Detail Modal / Drawer */}
      {selectedPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white w-full max-w-3xl h-full overflow-y-auto shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="p-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between sticky top-0 z-10">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base font-bold text-slate-900">
                    {selectedPo.po_number}
                  </span>
                  <CopyCodeButton value={selectedPo.po_number} />
                  {renderPoApprovalBadge(selectedPo)}
                  {renderPoReceivingBadge(selectedPo)}
                  {renderPoPaymentSettlementBadge(selectedPo)}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Supplier: <strong>{selectedPo.supplier_name}</strong> ({selectedPo.supplier_code}) • Tanggal PO: {formatDateId(selectedPo.order_date)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPo(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 flex-1 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-slate-700">
                  Aksi Dokumen Pengadaan Terpadu:
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {(selectedPo.approval_status === 'DRAFT' ||
                    selectedPo.status === 'DRAFT' ||
                    selectedPo.approval_status === 'PENDING_APPROVAL') && (
                    <button
                      type="button"
                      disabled={actionBusyId === selectedPo.id}
                      onClick={() => void handlePoStatusAction(selectedPo, 'APPROVE')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Setujui PO Sekarang</span>
                    </button>
                  )}

                  {selectedPo.approval_status === 'REJECTED' && (
                    <button
                      type="button"
                      disabled={actionBusyId === selectedPo.id}
                      onClick={() => void handlePoStatusAction(selectedPo, 'SUBMIT')}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                    >
                      Ajukan Ulang
                    </button>
                  )}

                  {isPoEligibleForOperationalActions(selectedPo) && (
                    <>
                      {selectedPo.receiving_status !== 'DITERIMA_LENGKAP' && (
                        <button
                          type="button"
                          onClick={() => {
                            const poRef = selectedPo;
                            setSelectedPo(null);
                            void openQuickReceiveModal(poRef);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1b4332] hover:bg-[#143427] text-white font-bold cursor-pointer"
                        >
                          <Package className="w-3.5 h-3.5" />
                          <span>Terima Barang (Receive)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const poRef = selectedPo;
                          setSelectedPo(null);
                          onOpenViewReceiptsForPo(poRef);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold cursor-pointer"
                      >
                        Lihat Penerimaan
                      </button>
                    </>
                  )}

                  {selectedPo.receiving_status !== 'DITERIMA_LENGKAP' && (
                    <button
                      type="button"
                      onClick={() => {
                        const poRef = selectedPo;
                        setSelectedPo(null);
                        void openEditPoModal(poRef);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                    >
                      Edit / Revisi PO
                    </button>
                  )}

                  {Number(selectedPo.grn_posted_count || 0) === 0 &&
                    selectedPo.receiving_status !== 'DITERIMA_SEBAGIAN' &&
                    selectedPo.receiving_status !== 'DITERIMA_LENGKAP' &&
                    selectedPo.status !== 'CANCELLED' &&
                    selectedPo.status !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={actionBusyId === selectedPo.id}
                        onClick={() => {
                          const poRef = selectedPo;
                          setSelectedPo(null);
                          void handlePoStatusAction(poRef, 'CANCELLED');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer"
                      >
                        Batalkan / Hapus PO
                      </button>
                    )}
                </div>
              </div>

              {/* PO Line Items Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-700">
                  Rincian Baris Pesanan PO
                </div>
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3">Produk / SKU</th>
                      <th className="py-2 px-3">Satuan</th>
                      <th className="py-2 px-3 text-right">Dipesan</th>
                      <th className="py-2 px-3 text-right">Diterima</th>
                      <th className="py-2 px-3 text-right">Sisa</th>
                      <th className="py-2 px-3 text-right">Harga Satuan</th>
                      <th className="py-2 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedPo.items || []).map((item) => {
                      const ordered = Number(item.ordered_qty || 0);
                      const received = Number(item.received_qty || 0);
                      const remaining = Math.max(0, Number((ordered - received).toFixed(4)));
                      const unitLabel = item.ordered_unit || item.packaging_code || item.base_unit || 'PCS';
                      return (
                        <tr key={item.id}>
                          <td className="py-2 px-3 font-semibold text-slate-800">{item.product_name}</td>
                          <td className="py-2 px-3">{unitLabel}</td>
                          <td className="py-2 px-3 text-right font-mono">{formatQty(ordered)}</td>
                          <td className="py-2 px-3 text-right font-mono text-emerald-700 font-semibold">{formatQty(received)}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold">{formatQty(remaining)}</td>
                          <td className="py-2 px-3 text-right font-mono">{formatIDR(item.unit_cost)}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            {formatIDR(item.line_total ?? ordered * Number(item.unit_cost || 0))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Linked Invoices */}
              {Array.isArray(selectedPo.linked_invoices) && selectedPo.linked_invoices.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-700">
                    Tagihan / Nota Pembelian Terkait
                  </div>
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3">No. Transaksi</th>
                        <th className="py-2 px-3">Tanggal</th>
                        <th className="py-2 px-3 text-right">Total Tagihan</th>
                        <th className="py-2 px-3 text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedPo.linked_invoices.map((inv: any) => (
                        <tr key={inv.id}>
                          <td className="py-2 px-3 font-mono font-bold text-emerald-800">
                            <span className="inline-flex items-center gap-1">
                              <span>{inv.transaction_no}</span>
                              <CopyCodeButton value={inv.transaction_no} />
                            </span>
                          </td>
                          <td className="py-2 px-3">{formatDateId(inv.transaction_date)}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            {formatIDR(inv.net_amount ?? inv.total_amount ?? 0)}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPo(null);
                                onOpenInvoiceDetailDrawer(inv.id);
                              }}
                              className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                            >
                              Lihat Detail
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {(() => {
                    const detailAtts = (selectedPo.linked_invoices || []).flatMap(
                      (inv: any) => (Array.isArray(inv.attachments) ? inv.attachments : [])
                    );
                    const notaAtts = detailAtts.filter((att: any) => !isPaymentProofAttachment(att));
                    const proofAtts = detailAtts.filter((att: any) => isPaymentProofAttachment(att));
                    if (notaAtts.length === 0 && proofAtts.length === 0) return null;
                    return (
                      <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200 flex flex-wrap items-start gap-6">
                        {notaAtts.length > 0 && (
                          <div>
                            <div className="text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                              <Paperclip className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Multi-Nota / Bon Barang ({notaAtts.length}):</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {notaAtts.map((att: any, idx: number) => (
                                <AttachmentMiniThumb
                                  key={att.id}
                                  filePath={buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId)}
                                  mimeType={att.mime_type}
                                  badgeLabel={`Nota #${idx + 1}`}
                                  variant="emerald"
                                  busy={notaPreviewLoadingId === att.id}
                                  onClick={() => void handleOpenNotaPreview(att)}
                                  onRemove={() => void handleDeleteExistingNota(selectedPo.id, att)}
                                  removeDisabled={deletingAttachmentId === att.id}
                                  title={`Klik untuk lihat Nota #${idx + 1}`}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                        {proofAtts.length > 0 && (
                          <div>
                            <div className="text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                              <CreditCard className="w-3.5 h-3.5 text-blue-700" />
                              <span>Bukti Bayar ({proofAtts.length}):</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {proofAtts.map((att: any, idx: number) => (
                                <AttachmentMiniThumb
                                  key={att.id}
                                  filePath={buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId)}
                                  mimeType={att.mime_type}
                                  badgeLabel={proofAtts.length > 1 ? `Bukti #${idx + 1}` : 'Bukti Bayar'}
                                  variant="blue"
                                  busy={notaPreviewLoadingId === att.id}
                                  onClick={() => void handleOpenNotaPreview(att)}
                                  title="Klik untuk lihat Bukti Bayar"
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit PO Modal (Tahap 3: Proses Pembelian / PO & Opsi Direct Purchase) */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl h-[90vh] max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <span>
                    {editingPo
                      ? `Edit / Revisi Purchase Order #${editingPo.po_number}`
                      : sourceRequisitionForPo
                      ? `Terbitkan PO dari Permintaan #${sourceRequisitionForPo.req_number} (${sourceRequisitionForPo.department})`
                      : 'Buat Purchase Order (PO) / Pembelian Langsung'}
                  </span>
                  {editingPo && <CopyCodeButton value={editingPo.po_number} />}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs pb-56">
              {!editingPo && (
                <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="font-bold text-amber-950 flex items-center gap-1.5">
                      <Zap className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Opsi Pembelian Mendadak / Tunai (Direct Purchase / Belanja Pasar)</span>
                    </div>
                    <div className="text-[11px] text-amber-800">
                      Centang opsi ini jika belanja bersifat tunai/mendadak (misal: beli akrilik menu di toko atau belanja pasar pagi) agar PO langsung berstatus <strong>Disetujui (Ordered)</strong> dan siap diterima tanpa menunggu antrean approval.
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-amber-300 font-bold text-amber-950 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={formIsDirectPurchase}
                      onChange={(e) => setFormIsDirectPurchase(e.target.checked)}
                      className="h-4 w-4 rounded border-amber-400 text-emerald-700"
                    />
                    <span>Direct Purchase (Beli Langsung)</span>
                  </label>
                </div>
              )}

              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">
                      Supplier (Rekanan) <span className="text-rose-500">*</span>
                    </label>
                    {onOpenVendorSupplierMaster && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowFormModal(false);
                          onOpenVendorSupplierMaster();
                        }}
                        className="text-[10px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                      >
                        + Kelola Supplier
                      </button>
                    )}
                  </div>
                  <select
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-medium"
                  >
                    <option value="">-- Pilih Supplier --</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Departemen Peminta</label>
                  <select
                    value={formDepartment}
                    onChange={(e) => setFormDepartment(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800 font-medium"
                  >
                    {availableDepartments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Tanggal PO</label>
                  <input
                    type="date"
                    value={formOrderDate}
                    onChange={(e) => setFormOrderDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Lokasi Gudang Tujuan</label>
                  <select
                    value={formLocationId}
                    onChange={(e) => setFormLocationId(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800"
                  >
                    <option value="">Gudang Utama (Default)</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">No. Nota / Faktur Supplier (Opsional)</label>
                  <input
                    type="text"
                    value={formInvoiceRef}
                    onChange={(e) => setFormInvoiceRef(e.target.value)}
                    placeholder="Contoh: INV-2026/12/001"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Catatan PO / Keperluan</label>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Catatan spesifikasi pesanan..."
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Lampiran Nota / Bon (Bisa Multi-Nota)
                  </label>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => {
                      const picked = e.target.files ? Array.from(e.target.files) : [];
                      if (picked.length > 0) {
                        setFormInvoiceFiles((prev) => [...prev, ...picked]);
                      }
                      e.target.value = '';
                    }}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 bg-white text-slate-700 text-[11px]"
                  />
                </div>
              </div>

              {/* Galeri Multi-Nota & Bukti Bayar Terpisah (Mini-Thumbnail Ringkas) */}
              {(() => {
                const allAtts = (editingPo?.linked_invoices || []).flatMap(
                  (inv: any) => (Array.isArray(inv.attachments) ? inv.attachments : [])
                );
                const notaAtts = allAtts.filter((att: any) => !isPaymentProofAttachment(att));
                const proofAtts = allAtts.filter((att: any) => isPaymentProofAttachment(att));
                if (notaAtts.length === 0 && proofAtts.length === 0 && formInvoiceFiles.length === 0) return null;
                return (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-start gap-6">
                    {(notaAtts.length > 0 || formInvoiceFiles.length > 0) && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Multi-Nota / Bon Barang ({notaAtts.length + formInvoiceFiles.length}):</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          {notaAtts.map((att: any, idx: number) => (
                            <AttachmentMiniThumb
                              key={att.id}
                              filePath={buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId)}
                              mimeType={att.mime_type}
                              badgeLabel={`Nota #${idx + 1}`}
                              variant="emerald"
                              busy={notaPreviewLoadingId === att.id}
                              onClick={() => void handleOpenNotaPreview(att)}
                              onRemove={
                                editingPo
                                  ? () => void handleDeleteExistingNota(editingPo.id, att)
                                  : undefined
                              }
                              removeDisabled={deletingAttachmentId === att.id}
                              title={`Klik untuk memperbesar Nota #${idx + 1}`}
                            />
                          ))}
                          {formInvoiceFiles.map((f, fIdx) => (
                            <AttachmentMiniThumb
                              key={`new-form-${f.name}-${fIdx}`}
                              localFile={f}
                              mimeType={f.type}
                              badgeLabel={`Baru #${fIdx + 1}`}
                              variant="amber"
                              onClick={() => {
                                const objUrl = URL.createObjectURL(f);
                                setNotaPreview({
                                  title: `Nota Baru #${fIdx + 1}`,
                                  objectUrl: objUrl,
                                  mimeType: f.type || 'image/jpeg',
                                });
                              }}
                              onRemove={() =>
                                setFormInvoiceFiles((prev) => prev.filter((_, i) => i !== fIdx))
                              }
                              title={`Nota Baru #${fIdx + 1} (Akan diunggah saat simpan)`}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {proofAtts.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5 text-blue-700" />
                          <span>Bukti Bayar Voucher ({proofAtts.length}):</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          {proofAtts.map((att: any, idx: number) => (
                            <AttachmentMiniThumb
                              key={att.id}
                              filePath={buildTransactionAttachmentFilePath(att.transaction_id, att.id, propertyId)}
                              mimeType={att.mime_type}
                              badgeLabel={proofAtts.length > 1 ? `Bukti #${idx + 1}` : 'Bukti Bayar'}
                              variant="blue"
                              busy={notaPreviewLoadingId === att.id}
                              onClick={() => void handleOpenNotaPreview(att)}
                              title="Klik untuk memperbesar Bukti Bayar"
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Info Split PO jika PO dibuat dari Requisition */}
              {sourceRequisitionForPo && (
                <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2.5">
                  <Split className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <span>Penerbitan PO Multi-Supplier (Split PO) dari Permintaan #{sourceRequisitionForPo.req_number}</span>
                    </div>
                    <p className="mt-0.5 text-slate-600 text-[11px]">
                      Centang hanya barang yang akan dipesan ke supplier ini (<strong>{suppliers.find((s) => String(s.id) === formSupplierId)?.name || 'Supplier Terpilih'}</strong>). Barang yang tidak dicentang akan tetap tersimpan di Permintaan Barang dan dapat diterbitkan PO berikutnya ke supplier lain.
                    </p>
                    {sourceRequisitionForPo.items && sourceRequisitionForPo.items.some((i) => i.linked_po_id) && (
                      <div className="mt-1.5 pt-1.5 border-t border-amber-200/60 flex items-center gap-1.5 flex-wrap text-[10px] text-slate-500">
                        <span className="font-semibold text-slate-700">Barang yang sudah dipesan di PO sebelumnya:</span>
                        {sourceRequisitionForPo.items
                          .filter((i) => i.linked_po_id)
                          .map((i) => (
                            <span key={i.id} className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200 font-mono">
                              {i.product_name} ({formatQty(i.requested_qty)} {i.unit_code}) &rarr; #{i.linked_po_number || i.linked_po_id}
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Line Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="font-bold text-slate-800">Daftar Barang yang Dipesan</label>
                    <p className="text-[10px] text-slate-500">
                      Menampilkan info sisa stok gudang &amp; kategori tujuan otomatis (Stok Gudang / Inventaris Aset / Pengeluaran).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddFormLine}
                    className="px-3 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold cursor-pointer"
                  >
                    + Tambah Baris Item
                  </button>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-visible">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                      <tr>
                        {sourceRequisitionForPo && (
                          <th className="py-2 px-2.5 text-center w-12">Pilih</th>
                        )}
                        <th className="py-2 px-3 min-w-[280px]">Produk (Cari Nama / SKU)</th>
                        <th className="py-2 px-3 w-36">Tujuan &amp; Stok</th>
                        <th className="py-2 px-3 min-w-[155px]">Kemasan / Satuan Beli</th>
                        <th className="py-2 px-3 text-right w-24">Qty Pesan</th>
                        <th className="py-2 px-3 text-right w-36">Harga Satuan (IDR)</th>
                        <th className="py-2 px-3 text-right w-32">Subtotal</th>
                        <th className="py-2 px-2 text-center w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {formItems.map((it, idx) => {
                        const prodId = Number(it.product_id);
                        const rm = rawMaterials.find((m) => Number(m.id) === prodId);
                        const baseUnit = rm?.canonical_base_unit_code || rm?.base_unit || 'PCS';
                        const pkgOptions = prodId > 0 ? packagingsByProduct[prodId] || [] : [];
                        const isUnselected = Boolean(sourceRequisitionForPo && it.selected_for_po === false);
                        const subtotal = isUnselected
                          ? 0
                          : (parseFloat(it.ordered_qty) || 0) * (parseFloat(it.unit_cost) || 0);
                        const isLockedByReceipt = it.received_qty > 0;
                        const destBadge = getDestinationBadge(rm?.item_destination);

                        const isSearchOpen = openSearchRowIdx === idx && !isLockedByReceipt && !isUnselected;
                        const inputDisplayValue =
                          rowSearchQueryByIdx[idx] !== undefined
                            ? rowSearchQueryByIdx[idx]
                            : rm
                            ? rm.name
                            : '';
                        const qTrim = inputDisplayValue.trim().toLowerCase();
                        const filteredCandidates = trackedInventoryProducts
                          .filter((m) => {
                            if (!qTrim) return true;
                            const nameMatch = (m.name || '').toLowerCase().includes(qTrim);
                            const skuMatch = (m.item_code || '').toLowerCase().includes(qTrim);
                            const catMatch = (m.category_name || '').toLowerCase().includes(qTrim);
                            return nameMatch || skuMatch || catMatch;
                          })
                          .slice(0, 60);

                        return (
                          <tr
                            key={it.id || `new-${idx}`}
                            className={`align-top transition-colors ${
                              isUnselected ? 'bg-slate-50/70 opacity-50' : ''
                            }`}
                          >
                            {sourceRequisitionForPo && (
                              <td className="py-2.5 px-2.5 text-center align-middle">
                                <input
                                  type="checkbox"
                                  checked={it.selected_for_po !== false}
                                  onChange={(e) =>
                                    handleFormLineFieldChange(idx, 'selected_for_po', e.target.checked)
                                  }
                                  className="w-4 h-4 text-emerald-700 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                                  title={
                                    it.selected_for_po !== false
                                      ? 'Pesan barang ini di PO ini'
                                      : 'Lewati barang ini (akan dipesan di PO supplier lain)'
                                  }
                                />
                              </td>
                            )}
                            <td className="py-2 px-3 relative">
                              <div className="relative">
                                <input
                                  type="text"
                                  disabled={isLockedByReceipt || isUnselected}
                                  value={inputDisplayValue}
                                  placeholder="Ketik nama barang / SKU..."
                                  onFocus={() => {
                                    setOpenSearchRowIdx(idx);
                                    setHighlightedOptionIdx(0);
                                  }}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setRowSearchQueryByIdx((prev) => ({ ...prev, [idx]: val }));
                                    setOpenSearchRowIdx(idx);
                                    setHighlightedOptionIdx(0);
                                    if (!val.trim() && it.product_id) {
                                      handleFormLineFieldChange(idx, 'product_id', '');
                                    }
                                  }}
                                  onBlur={() => {
                                    setTimeout(() => {
                                      setOpenSearchRowIdx((curr) => (curr === idx ? null : curr));
                                      if (rm) {
                                        setRowSearchQueryByIdx((prev) => ({
                                          ...prev,
                                          [idx]: rm.name,
                                        }));
                                      }
                                    }, 180);
                                  }}
                                  className={`w-full border rounded-lg pl-2.5 pr-7 py-1.5 bg-white text-slate-800 ${
                                    rm ? 'border-emerald-400 font-semibold' : 'border-slate-300'
                                  }`}
                                />
                                {isSearchOpen && (
                                  <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-slate-300 rounded-xl shadow-2xl w-[540px] max-w-[90vw] max-h-72 overflow-y-auto divide-y divide-slate-100">
                                    {filteredCandidates.map((cand, cIdx) => {
                                      const candUnit = cand.canonical_base_unit_code || cand.base_unit || 'PCS';
                                      const cDest = getDestinationBadge(cand.item_destination);
                                      const typeBadge = getPoProductTypeBadge(cand.product_type);
                                      return (
                                        <button
                                          key={cand.id}
                                          type="button"
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            void handleFormProductChange(idx, String(cand.id));
                                          }}
                                          onMouseEnter={() => setHighlightedOptionIdx(cIdx)}
                                          className="w-full text-left px-3.5 py-2.5 hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                                        >
                                          <div>
                                            <div className="font-bold text-slate-900 text-xs">{cand.name}</div>
                                            <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[10px]">
                                              <span className="font-mono font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded">
                                                {cand.item_code || `ID-${cand.id}`}
                                              </span>
                                              <span className={`border px-1.5 py-0.2 rounded font-bold ${cDest.className}`}>
                                                {cDest.label}
                                              </span>
                                              <span className={`border px-1.5 py-0.2 rounded font-bold ${typeBadge.className}`}>
                                                {typeBadge.label}
                                              </span>
                                              <span className="font-mono font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.2 rounded">
                                                Stok Gudang: {formatQty(cand.current_stock_qty || 0)} {candUnit}
                                              </span>
                                            </div>
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                                {isUnselected && (
                                  <div className="mt-1">
                                    <span className="inline-block text-[9px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">
                                      Dilewati untuk PO Supplier Lain
                                    </span>
                                  </div>
                                )}
                              </div>
                            </td>

                            <td className="py-2 px-3">
                              {rm ? (
                                <div className="space-y-1">
                                  <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${destBadge.className}`}>
                                    {destBadge.label}
                                  </span>
                                  <div className="text-[10px] font-mono text-slate-600">
                                    Stok: <strong>{formatQty(rm.current_stock_qty || 0)}</strong> {baseUnit}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>

                            <td className="py-2 px-3">
                              <select
                                value={it.packaging_id}
                                disabled={!prodId || isLockedByReceipt || isUnselected}
                                onChange={(e) => handleFormPackagingChange(idx, e.target.value)}
                                className="w-full border border-slate-300 rounded-lg px-2 py-1.5 bg-white text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                              >
                                <option value="">Satuan Dasar ({baseUnit} × 1)</option>
                                {pkgOptions.map((pkg) => (
                                  <option key={pkg.id} value={pkg.id}>
                                    {pkg.packaging_name || pkg.packaging_code} ({pkg.packaging_code} ={' '}
                                    {formatQty(pkg.to_base_factor)} {baseUnit})
                                  </option>
                                ))}
                              </select>
                            </td>

                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                disabled={isLockedByReceipt || isUnselected}
                                value={it.ordered_qty}
                                onChange={(e) => handleFormLineFieldChange(idx, 'ordered_qty', e.target.value)}
                                className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-right font-mono disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>

                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                disabled={isLockedByReceipt || isUnselected}
                                value={it.unit_cost}
                                onChange={(e) => handleFormLineFieldChange(idx, 'unit_cost', e.target.value)}
                                className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-right font-mono disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>

                            <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                              {isUnselected ? (
                                <span className="text-[10px] text-slate-400 font-normal italic">Dilewati</span>
                              ) : (
                                formatIDR(subtotal)
                              )}
                            </td>

                            <td className="py-2 px-2 text-center">
                              {formItems.length > 1 && !isLockedByReceipt && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFormLine(idx)}
                                  className="text-rose-600 hover:text-rose-800 p-1 rounded hover:bg-rose-50 cursor-pointer inline-flex items-center justify-center"
                                  title="Hapus Baris"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end pt-2">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-right">
                    <span className="text-slate-500 mr-3">Total Estimasi PO:</span>
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {formatIDR(calculatedPoTotal)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmittingForm}
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                {editingPo &&
                  Number(editingPo.grn_posted_count || 0) === 0 &&
                  editingPo.receiving_status !== 'DITERIMA_SEBAGIAN' &&
                  editingPo.receiving_status !== 'DITERIMA_LENGKAP' &&
                  editingPo.status !== 'CANCELLED' &&
                  editingPo.status !== 'COMPLETED' && (
                    <button
                      type="button"
                      disabled={isSubmittingForm || actionBusyId === editingPo.id}
                      onClick={() => {
                        const poRef = editingPo;
                        setShowFormModal(false);
                        setEditingPo(null);
                        void handlePoStatusAction(poRef, 'CANCELLED');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 cursor-pointer"
                      title="Batalkan seluruh Purchase Order ini"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Batalkan / Hapus PO</span>
                    </button>
                  )}
              </div>
              <button
                type="button"
                disabled={isSubmittingForm}
                onClick={() => void handleSubmitPoForm(true)}
                className="px-5 py-2 rounded-xl bg-[#1b4332] hover:bg-[#143427] text-white text-xs font-bold shadow-sm cursor-pointer"
              >
                {isSubmittingForm ? (
                  'Memproses...'
                ) : formIsDirectPurchase ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-300" />
                    <span>Terbitkan Direct Purchase (Langsung Siap Diterima)</span>
                  </span>
                ) : (
                  'Simpan & Terbitkan PO'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PREVIEW LAMPIRAN NOTA / BON */}
      {notaPreview && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs"
          onClick={() => {
            try {
              URL.revokeObjectURL(notaPreview.objectUrl);
            } catch {}
            setNotaPreview(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="font-bold text-sm text-slate-900 truncate pr-4">
                Lampiran Nota: {notaPreview.title}
              </div>
              <button
                type="button"
                onClick={() => {
                  try {
                    URL.revokeObjectURL(notaPreview.objectUrl);
                  } catch {}
                  setNotaPreview(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-900/95 flex-1 overflow-auto flex items-center justify-center min-h-[320px]">
              {notaPreview.mimeType.toLowerCase().includes('pdf') ? (
                <iframe
                  src={notaPreview.objectUrl}
                  title={notaPreview.title}
                  className="w-full h-[70vh] rounded bg-white"
                />
              ) : (
                <img
                  src={notaPreview.objectUrl}
                  alt={notaPreview.title}
                  className="max-h-[70vh] w-auto object-contain rounded-lg shadow-lg"
                />
              )}
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <a
                href={notaPreview.objectUrl}
                download={notaPreview.title}
                className="px-4 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                Unduh Nota
              </a>
              <button
                type="button"
                onClick={() => {
                  try {
                    URL.revokeObjectURL(notaPreview.objectUrl);
                  } catch {}
                  setNotaPreview(null);
                }}
                className="px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
      {/* FLOATING ACTION BUTTON (FAB) & SPEED DIAL PENGADAAN */}
      {isFabOpen && (
        <div
          className="fixed inset-0 z-35 bg-black/10 backdrop-blur-[1px]"
          onClick={() => setIsFabOpen(false)}
        />
      )}
      <div className="fixed bottom-6 right-6 z-40 flex flex-col items-end">
        {/* Speed Dial Menu Popover */}
        {isFabOpen && (
          <div className="mb-3 flex flex-col items-end gap-2 animate-in fade-in slide-in-from-bottom-2 duration-150">
            <button
              type="button"
              onClick={() => {
                setIsFabOpen(false);
                void openCreateRequisitionModal();
              }}
              className="group flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white text-slate-800 shadow-xl border border-slate-200/90 hover:bg-emerald-50 hover:text-emerald-900 transition-all cursor-pointer active:scale-95"
            >
              <div className="text-right">
                <div className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">
                  + Buat Permintaan Barang
                </div>
                <div className="text-[10px] text-slate-400">Pengajuan internal departemen</div>
              </div>
              <span className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-base shadow-2xs">
                <ClipboardList className="w-4 h-4 text-emerald-800" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsFabOpen(false);
                void openCreatePoModal(undefined, false);
              }}
              className="group flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white text-slate-800 shadow-xl border border-slate-200/90 hover:bg-emerald-50 hover:text-[#1b4332] transition-all cursor-pointer active:scale-95"
            >
              <div className="text-right">
                <div className="text-xs font-bold text-slate-900 group-hover:text-[#1b4332]">
                  + Buat PO / Beli Langsung
                </div>
                <div className="text-[10px] text-slate-400">Pesanan supplier / belanja pasar</div>
              </div>
              <span className="w-8 h-8 rounded-xl bg-[#1b4332] text-white flex items-center justify-center font-bold text-base shadow-2xs">
                <ShoppingCart className="w-4 h-4 text-white" />
              </span>
            </button>
          </div>
        )}

        {/* Main Floating Action Button */}
        <button
          type="button"
          onClick={() => setIsFabOpen((prev) => !prev)}
          title={isFabOpen ? 'Tutup Menu' : 'Tambah Permintaan atau PO Baru'}
          aria-label="Aksi Pengadaan Cepat"
          data-testid="fab-procurement-actions"
          className={`w-14 h-14 rounded-full text-white shadow-lg shadow-emerald-950/25 flex items-center justify-center transition-all duration-200 cursor-pointer focus:outline-hidden focus:ring-4 ${
            isFabOpen
              ? 'bg-rose-600 hover:bg-rose-700 rotate-45 focus:ring-rose-500/30'
              : 'bg-[#1db954] hover:bg-emerald-600 active:scale-95 focus:ring-emerald-500/30'
          }`}
        >
          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M12 5v14m7-7H5" />
          </svg>
        </button>
      </div>
    </div>
  );
};
