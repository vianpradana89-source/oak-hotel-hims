import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import GuestPicker from './GuestPicker';
import {buildPosOrderDraft, buildPosOrderEditPayload, previewPosDraft, normalizeDiscountInput, type PosCartLine, type PosDiscountType, type PosPricingPreviewParams, type PosOrderEditItem} from './posOrderDraft';
import { authenticatedFetch } from '../../lib/authenticatedFetch';
import type { PosPayCashOrderContext } from './PosPayCashModal';
import type { Guest, PropertyLoyaltySettings } from '../guests/guestTypes';
import { CopyCodeButton } from '../common/CopyCodeButton';

function formatPosOrderDisplayRef(orderId: number | string | null | undefined): string {
  if (orderId === null || orderId === undefined || orderId === '') return '';
  const num = typeof orderId === 'number' ? orderId : parseInt(String(orderId).trim(), 10);
  if (!Number.isFinite(num) || num <= 0) {
    const raw = String(orderId).trim();
    if (/^POS-\d+$/i.test(raw)) {
      const parsed = parseInt(raw.slice(4), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        const s = String(parsed);
        return `POS-${s.length < 6 ? s.padStart(6, '0') : s}`;
      }
    }
    return raw;
  }
  const str = String(num);
  const padded = str.length < 6 ? str.padStart(6, '0') : str;
  return `POS-${padded}`;
}

export interface PosMenuVariant {
  name: string;
  price: number;
  sku?: string | null;
  barcode?: string | null;
}

export interface PosMenuItem {
  id: number;
  item_code?: string;
  barcode?: string | null;
  name: string;
  category_name?: string;
  category_product_type?: string | null;
  product_type?: string | null;
  price: number | string | null;
  is_available?: boolean;
  is_active?: boolean;
  is_sellable_pos?: boolean;
  has_photo?: boolean;
  photo_url?: string | null;
  variants?: PosMenuVariant[] | null;
  variant_name?: string | null;
}

export function isSellablePosMenuItem(
  item: PosMenuItem | null | undefined
): item is PosMenuItem & { price: number | string } {
  if (!item) return false;
  if (item.is_active === false || item.is_available === false) return false;
  if (item.is_sellable_pos === false) return false;
  if (item.product_type && String(item.product_type).trim().toUpperCase() !== 'FINISHED_GOOD') {
    return false;
  }
  if (item.price === null || item.price === undefined) return false;
  if (typeof item.price === 'string' && item.price.trim() === '') return false;
  const numPrice = Number(item.price);
  return Number.isFinite(numPrice) && numPrice >= 0 && Math.floor(numPrice) === numPrice;
}

function getCartLineKey(item: { id: number; variant_name?: string | null }): string {
  const v = typeof item.variant_name === 'string' ? item.variant_name.trim() : '';
  return v ? `${item.id}::${v}` : String(item.id);
}

export interface PosOrderItem {
  id: number;
  order_number: string;
  transaction_no?: string | null;
  booking_bid?: string | null;
  reservation_id?: number | null;
  table_number?: string;
  guest_name?: string;
  status: string;
  total_amount: number | string;
  created_at?: string;
  items?: {
    id: number;
    menu_item_id: number;
    name: string;
    quantity: number;
    unit_price: number | string;
    line_total: number | string;
  }[];
}

/**
 * Response shape ACTUAL dari POST /api/pos/orders (handler backend):
 *  - create → 201 { status:'SUCCESS', data: <pos_order> }
 *  - replay → 200 { status:'REPLAY',  data: { ...pos_order, items: [...] } }
 * Order berada LANGSUNG di json.data — bukan json.data.order.
 * items hanya hadir pada path replay; harga adalah milik backend.
 */
interface PosCreateOrderResponse {
  status: string;
  data: {
    id: number;
    property_id: number;
    order_number: string;
    status: string;
    total_amount: number | string;
    table_number?: string | null;
    guest_name?: string | null;
    reservation_id?: number | null;
    created_at?: string | null;
    items?: unknown[];
  };
}

/**
 * Hasil `handleSaveOrder`:
 *  - ok: true  → order tervalidasi + payContext (context pembayaran)
 *  - ok: false → tanpa order/payContext (gagal, ditolak, atau ambiguous)
 */
export type PosSaveOrderResult =
  | { ok: true; order: PosOrderItem; payContext: PosPayCashOrderContext }
  | { ok: false };

interface Props {
  propertyId: number | null;
  posMenu: PosMenuItem[];
  posOrders: PosOrderItem[];
  /** Tampilkan tombol "Buat Order Contoh" (mode halaman penuh, TIDAK untuk modal). */
  onCreateDemoOrder?: () => void | Promise<void>;
  onRefresh?: () => void;
  /** Notifikasi perubahan isi cart ke parent (untuk guard close modal). */
  onCartChange?: (hasItems: boolean) => void;
  /**
   * Notifikasi request in-flight (saving=true saat request berjalan, false
   * saat selesai). Parent (PosModal/App) memakai ref sinkron untuk guard
   * close/pindah konteks. TERPISAH dari `busy` parent: `busy` hanya mengunci
   * mutasi draft, TIDAK memblokir Retry.
   */
  onRequestPending?: (pending: boolean) => void;
  /**
   * Notifikasi status unresolved (snapshot ambigu dipertahankan).
   * Parent memakai ref sinkron untuk guard close/pindah konteks yang
   * akan membuang snapshot. Retry tetap dapat digunakan saat unresolved.
   */
  onUnresolvedChange?: (unresolved: boolean) => void;
  /** Request sedang berjalan di parent — kunci mutasi draft (bukan Retry). */
  busy?: boolean;
  /**
   * Authenticated fetch — jika disediakan, "Simpan Pesanan" akan melakukan
   * POST /api/pos/orders dengan Idempotency-Key. Tanpa ini, tombol tetap
   * menunjukkan demo alert (backward-compatible untuk halaman penuh).
   */
  authFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** reservation_id untuk scope order ke reservasi tertentu */
  reservationId?: number | null;
  /**
   * Identitas reservasi/tamu — ditampilkan di header modal bila scoped.
   */
  reservationLabel?: string;
  /**
   * Nama tamu dari reservasi — inisialisasi field "Nama Tamu" HANYA saat
   * draft baru (cart kosong & snapshot null & tidak pending/unresolved).
   * Tidak menyentuh draft yang sudah ada.
   */
  guestNameInitial?: string | null;
  /**
   * Nomor kamar dari reservasi — ditampilkan sebagai identitas di header
   * POS. TIDAK mengisi field "Nomor Meja" atau payload `table_number`.
   */
  roomNumberInitial?: string | null;
  /** Callback sukses — parent bisa refresh order list dsb. */
  onOrderCreated?: (order: PosOrderItem) => void;
  /**
   * POS-EDIT-1B.4: Callback setelah PUT edit order BERHASIL (200, shape valid).
   * Parent (App) dipanggil sekali untuk mem-bump refresh panel reservasi
   * scoped (posOrdersRefreshVersion + posOrdersRefreshReservationId),
   * tanpa membuat order baru atau menjalankan pembayaran.
   * Tidak dipanggil saat PUT gagal / ambiguous / 409.
   */
  onOrderEdited?: (order: {
    orderId: number;
    orderNumber: string;
    total_amount: number;
    version: number;
    reservationId: number | null;
  }) => void;
  /** Gate "Simpan Pesanan": hanya true bila user punya izin edit POS. */
  canEditPos?: boolean;
  /** Separate granular pos.discount.edit grant. */
  canDiscountPos?: boolean;
  /**
   * Buka modal pembayaran CASH untuk order yang baru dibuat.
   * Dipanggil setelah create-order sukses dari dalam PosWorkspace
   * (tombol "Bayar" di hasil sukses). `context` berisi data order
   * yang baru dibuat + properti/reservasi aktif.
   */
  onOpenCashPayment?: (ctx: PosPayCashOrderContext) => void;
  /**
   * Tampilkan GuestPicker di mode POS header (tanpa reservation_id scoped).
   * Hanya dirender bila `reservationId === null` dan prop ini `true`.
   * Caller (App) bertanggung jawab memastikan user punya Kalender:view
   * sebelum meneruskan `true`.
   */
  canPickGuest?: boolean;
  /**
   * Signal pembayaran sukses dari App: propertyId + orderId dari settlement
   * terverifikasi. Bila cocok saveResult.order, status lokal diubah PAID dan
   * tombol "Bayar" hilang.
   */
  paidOrderId?: PosOrderPaidSignal | null;
  /** ID order yang langsung dibuka dalam mode edit saat PosWorkspace tampil */
  initialEditOrderId?: number | null;
  onConsumedInitialEditOrderId?: () => void;
  /** Buka modal cetak struk thermal 80mm untuk order tertentu */
  onPrintReceipt?: (orderId: number) => void;
}

/**
 * Pengaturan pricing properti (sumber dari GET /api/pos/pricing-settings).
 * Persentase selalu berasal dari sini — backend adalah pricing authority.
 */
interface PosPricingSettings {
  service_charge_enabled: boolean;
  service_charge_percent: number;
  tax_enabled: boolean;
  tax_percent: number;
}

/** Status muat pricing settings. */
type PricingSettingsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PosPricingSettings };

function formatIDR(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(amount);
}

/** Generate UUID v4 (fallback jika crypto.randomUUID tidak tersedia) */
function generateUUIDv4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Manual v4 fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

/**
 * POS-EDIT-1B (P3): identitas LOKAL stabil per baris cart edit.
 *
 * localId dibuat sekali saat baris lahir (seed dari server atau tambah menu)
 * dan ikut terbawa setiap kali baris diubah (spread `{...line}`). Dipakai untuk
 * mengaitkan baris draft dengan baris yang BENAR-BENAR dikirim dalam snapshot
 * PUT — sehingga rekonsiliasi identitas tidak perlu menebak dari menu saja.
 */
let editCartLineSeq = 0;
function newEditCartLineId(): string {
  editCartLineSeq += 1;
  return `edit-line-${editCartLineSeq}`;
}

/** Field identitas yang relevan untuk memetakan baris draft ↔ item server. */
type EditCartIdentityFields = {
  localId: string;
  menuItemId: number;
  orderItemId?: number;
  notes: string | null;
  discount_type: 'NOMINAL' | 'PERCENT' | null;
  discount_value: number | null;
};

/**
 * Snapshot PUT terakhir: isi draft yang benar-benar dikirim ke server
 * (bukan draft terkini) + id item yang SUDAH dikenal sebelum PUT itu.
 * Disimpan di ref, bukan state, karena hanya dibaca saat respons GET menyusul.
 */
type EditPutSnapshot = {
  orderId: number;
  entries: EditCartIdentityFields[];
  knownIds: number[];
};

type EditServerItemIdentity = {
  posOrderItemId: number;
  menuItemId: number;
  notes: string | null;
  discount_type: 'NOMINAL' | 'PERCENT' | null;
  discount_value: number | null;
};

/**
 * Tanda identitas item = menu + notes + diskon item (BUKAN menu saja).
 * Quantity sengaja TIDAK dipakai: pengguna boleh mengubah quantity selama GET
 * tanpa mengubah identitas baris. Harga juga tidak dipakai (snapshot server).
 */
function editItemSignature(x: {
  menuItemId: number;
  notes: string | null;
  discount_type: 'NOMINAL' | 'PERCENT' | null;
  discount_value: number | null;
}): string {
  return [x.menuItemId, x.notes ?? '', x.discount_type ?? '', x.discount_value ?? ''].join('\u0001');
}

/**
 * POS-EDIT-1B (P3): petakan baris snapshot PUT yang dikirim TANPA id (item
 * baru yang baru dibuat server) ke `pos_order_items.id` hasil GET.
 *
 * Aturan (tanpa menebak dari menu saja):
 *  1. Kandidat hanya item server yang id-nya BELUM dikenal sebelum PUT
 *     (`knownIds`/id yang dikirim sebagai item existing) — id item lama yang
 *     dihapus pengguna tidak akan pernah dipakai ulang untuk baris pengganti.
 *  2. Baris dipetakan lewat `localId` (identitas lokal stabil) ↔ snapshot,
 *     lalu dicocokkan ke item server dengan tanda identitas penuh
 *     (menu + notes + diskon item).
 *  3. Pemetaan hanya diterapkan bila jumlah baris dan kandidat per tanda
 *     identitas SAMA. Bila tidak (respons tidak cukup untuk memastikan),
 *     fungsi mengembalikan `unresolved = true` dan pemanggil WAJIB memblokir
 *     simpan serta menampilkan penanganan eksplisit — draft tetap dipertahankan.
 *
 * Baris yang lahir SETELAH snapshot PUT tidak ada di peta: baris itu memang
 * belum pernah disimpan dan tetap tanpa id (akan INSERT baris baru).
 */
function mapPutNewItemIds(
  snapshot: EditPutSnapshot | null,
  serverItems: EditServerItemIdentity[]
): { ids: Map<string, number>; unresolved: boolean } {
  const ids = new Map<string, number>();
  if (!snapshot) return {ids, unresolved: true};
  const known = new Set(snapshot.knownIds);
  const sentExisting = new Set<number>();
  for (const e of snapshot.entries) {
    if (e.orderItemId !== undefined) sentExisting.add(e.orderItemId);
  }
  // Item yang baru dibuat oleh PUT ini: id tidak dikenal sebelumnya & bukan
  // item existing yang dikirim ulang.
  const candidates = serverItems.filter((it) =>
    Number.isInteger(it.posOrderItemId)
    && !known.has(it.posOrderItemId)
    && !sentExisting.has(it.posOrderItemId));
  const pending = snapshot.entries.filter((e) => e.orderItemId === undefined);
  if (pending.length === 0) return {ids, unresolved: false};

  const pendingBySig = new Map<string, EditCartIdentityFields[]>();
  for (const e of pending) {
    const key = editItemSignature(e);
    const group = pendingBySig.get(key);
    if (group) group.push(e); else pendingBySig.set(key, [e]);
  }
  const candidatesBySig = new Map<string, number[]>();
  for (const it of candidates) {
    const key = editItemSignature(it);
    const group = candidatesBySig.get(key);
    if (group) group.push(it.posOrderItemId); else candidatesBySig.set(key, [it.posOrderItemId]);
  }
  let unresolved = false;
  for (const [sig, entries] of pendingBySig) {
    const pool = candidatesBySig.get(sig) ?? [];
    // Jumlah tidak sama → respons tidak cukup untuk memastikan pemetaan.
    // Baris dengan tanda identitas identik saling setara, jadi urutan id
    // menaik aman dipakai ketika jumlahnya cocok.
    if (pool.length !== entries.length) { unresolved = true; continue; }
    const sorted = [...pool].sort((a, b) => a - b);
    entries.forEach((entry, i) => ids.set(entry.localId, sorted[i]));
  }
  return {ids, unresolved};
}

/**
 * Signal pembayaran sukses dari App (propertyId + orderId dari settlement
 * terverifikasi). PosModal meneruskan ke PosWorkspace; bila cocok dengan
 * order hasil create-session ini, status lokal diubah menjadi PAID.
 */
export interface PosOrderPaidSignal {
  propertyId: number;
  orderId: number;
}

export default function PosWorkspace({
  propertyId,
  posMenu,
  posOrders,
  onCreateDemoOrder,
  onRefresh,
  onCartChange,
  onRequestPending,
  onUnresolvedChange,
  busy = false,
  authFetch,
  reservationId,
  reservationLabel,
  guestNameInitial,
  roomNumberInitial,
  onOrderCreated,
  onOrderEdited,
  canEditPos = true,
  canDiscountPos = false,
  canPickGuest = false,
  onOpenCashPayment,
  paidOrderId,
  initialEditOrderId = null,
  onConsumedInitialEditOrderId,
  onPrintReceipt,
}: Props) {
  const [activeTab, setActiveTab] = useState<'register' | 'orders'>('register');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [orderFilterQuery, setOrderFilterQuery] = useState<string>('');
  const [orderStatusTab, setOrderStatusTab] = useState<'ALL' | 'PROSES' | 'SELESAI'>('ALL');
  const [orderDatePreset, setOrderDatePreset] = useState<'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'THIS_MONTH' | 'LAST_MONTH' | 'CUSTOM'>('TODAY');
  const [orderCustomDateFrom, setOrderCustomDateFrom] = useState<string>('');
  const [orderCustomDateTo, setOrderCustomDateTo] = useState<string>('');
  const [showDateFilterMenu, setShowDateFilterMenu] = useState<boolean>(false);
  const [copiedOrderId, setCopiedOrderId] = useState<number | null>(null);
  const [deletedOrderIds, setDeletedOrderIds] = useState<number[]>([]);
  const [deletingOrderId, setDeletingOrderId] = useState<number | null>(null);
  const [expandedNoteKeys, setExpandedNoteKeys] = useState<Record<string, boolean>>({});
  const [directFetchedOrders, setDirectFetchedOrders] = useState<PosOrderItem[] | null>(null);
  const [refreshingOrdersList, setRefreshingOrdersList] = useState<boolean>(false);
  const [ordersFetchError, setOrdersFetchError] = useState<string | null>(null);

  // Reset directFetchedOrders when propertyId changes
  useEffect(() => {
    setDirectFetchedOrders(null);
    setOrdersFetchError(null);
  }, [propertyId]);

  const handleRefreshOrdersTab = useCallback(async (alsoRefreshParent = false) => {
    if (propertyId === null || propertyId === undefined) return;
    setRefreshingOrdersList(true);
    setOrdersFetchError(null);
    try {
      const fetcher = authFetch ?? authenticatedFetch;
      const res = await fetcher(`/api/pos/orders?property_id=${propertyId}`);
      if (!res.ok) {
        throw new Error(`Gagal memuat riwayat pesanan (HTTP ${res.status})`);
      }
      const json = await res.json().catch(() => null);
      if (json?.status === 'OK' && Array.isArray(json.data)) {
        setDirectFetchedOrders(json.data);
      }
      if (alsoRefreshParent) {
        onRefresh?.();
      }
    } catch (err: any) {
      setOrdersFetchError(err?.message || 'Gagal memuat riwayat pesanan POS');
    } finally {
      setRefreshingOrdersList(false);
    }
  }, [propertyId, authFetch, onRefresh]);

  // Saat pengguna membuka tab Riwayat Order ('orders') dan authFetch tersedia (mode aplikasi nyata),
  // otomatis segarkan daftar order dari server agar order terbaru tidak pernah terlewat.
  useEffect(() => {
    if (activeTab === 'orders' && propertyId !== null && authFetch) {
      void handleRefreshOrdersTab(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, propertyId]);

  const mergedPosOrders = useMemo(() => {
    if (!directFetchedOrders || directFetchedOrders.length === 0) {
      return posOrders;
    }
    const byId = new Map<number, PosOrderItem>();
    for (const o of posOrders) {
      byId.set(Number(o.id), o);
    }
    for (const o of directFetchedOrders) {
      byId.set(Number(o.id), o);
    }
    return Array.from(byId.values()).sort((a, b) => Number(b.id) - Number(a.id));
  }, [posOrders, directFetchedOrders]);

  const visiblePosOrders = useMemo(() => {
    return mergedPosOrders.filter(
      (order) =>
        String(order.status || '').toUpperCase() !== 'VOIDED' &&
        !deletedOrderIds.includes(Number(order.id))
    );
  }, [mergedPosOrders, deletedOrderIds]);

  const dateFilteredPosOrders = useMemo(() => {
    if (orderDatePreset === 'ALL') return visiblePosOrders;
    const toJakartaYmd = (d: Date): string => {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Jakarta',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d);
      } catch {
        return d.toISOString().slice(0, 10);
      }
    };
    const now = new Date();
    const todayYmd = toJakartaYmd(now);
    const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayYmd = toJakartaYmd(yesterdayDate);
    const sevenDaysAgoDate = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    const sevenDaysAgoYmd = toJakartaYmd(sevenDaysAgoDate);
    const [yrStr, moStr] = todayYmd.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    const thisMonthYm = `${yrStr}-${moStr}`;
    const lastMonthYr = mo === 1 ? yr - 1 : yr;
    const lastMonthMo = mo === 1 ? 12 : mo - 1;
    const lastMonthYm = `${String(lastMonthYr).padStart(4, '0')}-${String(lastMonthMo).padStart(2, '0')}`;

    return visiblePosOrders.filter((order) => {
      if (!order.created_at) return true;
      const parsed = new Date(order.created_at);
      if (Number.isNaN(parsed.getTime())) return false;
      const orderYmd = toJakartaYmd(parsed);
      switch (orderDatePreset) {
        case 'TODAY':
          return orderYmd === todayYmd;
        case 'YESTERDAY':
          return orderYmd === yesterdayYmd;
        case 'LAST_7_DAYS':
          return orderYmd >= sevenDaysAgoYmd && orderYmd <= todayYmd;
        case 'THIS_MONTH':
          return orderYmd.slice(0, 7) === thisMonthYm;
        case 'LAST_MONTH':
          return orderYmd.slice(0, 7) === lastMonthYm;
        case 'CUSTOM': {
          if (orderCustomDateFrom && orderYmd < orderCustomDateFrom) return false;
          if (orderCustomDateTo && orderYmd > orderCustomDateTo) return false;
          return true;
        }
        default:
          return true;
      }
    });
  }, [visiblePosOrders, orderDatePreset, orderCustomDateFrom, orderCustomDateTo]);

  const searchAndDateFilteredOrders = useMemo(() => {
    if (!orderFilterQuery.trim()) return dateFilteredPosOrders;
    const q = orderFilterQuery.trim().toLowerCase();
    // Jika pengguna mengetik di kotak pencarian (misal menempelkan POS-000431, LWG-..., atau TRX-...),
    // apabila orderDatePreset masih default 'TODAY', cari di seluruh visiblePosOrders agar tidak terhalang filter Hari Ini!
    const sourcePool = orderDatePreset === 'TODAY' ? visiblePosOrders : dateFilteredPosOrders;
    return sourcePool.filter((order) => {
      const shortRef = formatPosOrderDisplayRef(order.id).toLowerCase();
      const orderNum = (order.order_number || '').toLowerCase();
      const txNo = (order.transaction_no || '').toLowerCase();
      const bid = (order.booking_bid || '').toLowerCase();
      const combinedRef = bid ? `${shortRef} • ${bid}` : shortRef;
      const guest = (order.guest_name || '').toLowerCase();
      const tbl = (order.table_number || '').toLowerCase();
      const idStr = String(order.id);
      return (
        shortRef.includes(q) ||
        q.includes(shortRef) ||
        combinedRef.includes(q) ||
        orderNum.includes(q) ||
        txNo.includes(q) ||
        bid.includes(q) ||
        guest.includes(q) ||
        tbl.includes(q) ||
        idStr.includes(q)
      );
    });
  }, [dateFilteredPosOrders, visiblePosOrders, orderDatePreset, orderFilterQuery]);

  const prosesOrdersCount = useMemo(
    () => searchAndDateFilteredOrders.filter((o) => String(o.status || 'OPEN').toUpperCase() === 'OPEN').length,
    [searchAndDateFilteredOrders]
  );

  const selesaiOrdersCount = useMemo(
    () =>
      searchAndDateFilteredOrders.filter((o) => {
        const s = String(o.status || 'PAID').toUpperCase();
        return ['PAID', 'BILLED_TO_ROOM', 'COMPLETED', 'CLOSED', 'SETTLED', 'POSTED'].includes(s);
      }).length,
    [searchAndDateFilteredOrders]
  );

  const filteredPosOrders = useMemo(() => {
    if (orderStatusTab === 'PROSES') {
      return searchAndDateFilteredOrders.filter((o) => String(o.status || 'OPEN').toUpperCase() === 'OPEN');
    }
    if (orderStatusTab === 'SELESAI') {
      return searchAndDateFilteredOrders.filter((o) => {
        const s = String(o.status || 'PAID').toUpperCase();
        return ['PAID', 'BILLED_TO_ROOM', 'COMPLETED', 'CLOSED', 'SETTLED', 'POSTED'].includes(s);
      });
    }
    return searchAndDateFilteredOrders;
  }, [searchAndDateFilteredOrders, orderStatusTab]);
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [tableNumber, setTableNumber] = useState('');
  const [guestName, setGuestName] = useState(() => guestNameInitial ?? '');
  const [guestPhone, setGuestPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [orderDiscountType, setOrderDiscountType] = useState<PosDiscountType>('PERCENT');
  const [orderDiscountInput, setOrderDiscountInput] = useState('');
  const [discountReason, setDiscountReason] = useState('');

  // ── Per-order Service Charge & PBJT toggle state ─────────────────────────
  // Default: mengikuti pengaturan properti (di-set setelah pricing settings
  // dimuat). Bila properti OFF, toggle terlihat abu-abu & disabled.
  // Terkunci saat draftLocked / pending / ambiguous.
  const readCachedPricingSettings = (pid: number | null): PosPricingSettings | null => {
    if (pid === null) return null;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        const raw = window.sessionStorage.getItem(`oak_pos_pricing_settings_v1_${pid}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.service_charge_enabled === 'boolean') {
            return {
              service_charge_enabled: Boolean(parsed.service_charge_enabled),
              service_charge_percent: Number(parsed.service_charge_percent) || 0,
              tax_enabled: Boolean(parsed.tax_enabled),
              tax_percent: Number(parsed.tax_percent) || 0,
            };
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    return null;
  };

  const writeCachedPricingSettings = (pid: number | null, settings: PosPricingSettings) => {
    if (pid === null) return;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(`oak_pos_pricing_settings_v1_${pid}`, JSON.stringify(settings));
      }
    } catch {
      // ignore
    }
  };

  const [svcToggleOn, setSvcToggleOn] = useState<boolean>(() => {
    const cached = readCachedPricingSettings(propertyId);
    return cached ? cached.service_charge_enabled : false;
  });
  const [taxToggleOn, setTaxToggleOn] = useState<boolean>(() => {
    const cached = readCachedPricingSettings(propertyId);
    return cached ? cached.tax_enabled : false;
  });

  // ── Pricing settings (GET /api/pos/pricing-settings) ─────────────────────
  // Dimuat saat propertyId berubah / draft baru di-reset.
  // status 'error' → jangan asumsikan OFF permanen; cegah submit dengan
  // expected_total yang tidak dapat dipercaya.
  const [pricingSettings, setPricingSettings] = useState<PricingSettingsState>(() => {
    const cached = readCachedPricingSettings(propertyId);
    if (cached) {
      return { status: 'ready', data: cached };
    }
    return { status: 'loading' };
  });

  // ── Stock locations (GET /api/pos/stock-locations) ─────────────────────────
  // Default lokasi pemotongan stok POS non-resep (wajib memprioritaskan RCP).
  const [stockLocationId, setStockLocationId] = useState<string>('');
  const stockLocFetchEpochRef = useRef(0);

  // Ref untuk mencegah stale request bila propertyId berubah cepat.
  const pricingFetchEpochRef = useRef(0);

  // ── GuestPicker state (hanya aktif di mode POS header) ──────────────────
  // pickedGuest: reservasi tamu menginap yang dipilih dari picker.
  // null = pelanggan manual (tanpa reservation_id).
  // TIDAK di-reset oleh pergantian cart (pergantian pilihan tidak menghapus cart).
  // Dihapus hanya saat modal ditutup/dibuka ulang (parent reset state).
  const [pickedGuest, setPickedGuest] = useState<{
    reservation_id: number;
    guest_name: string | null;
    room_number: string | null;
  } | null>(null);
  // GuestPicker hanya tampil di mode header (tanpa reservation scoped)
  // dan bila user punya izin Kalender:view (canPickGuest dari App).
  const showGuestPicker = reservationId === null && canPickGuest && propertyId !== null;

  // ── Save-order state (real API, bukan demo) ─────────────────────────────
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<{ ok: boolean; message: string; order?: PosOrderItem } | null>(null);
  // Ambiguous state: hasil request tidak diketahui (network error / timeout /
  // 5xx / respons sukses malformed). Draft + snapshot dipertahankan untuk retry.
  const [ambiguous, setAmbiguous] = useState(false);

  /**
   * Idempotency snapshot — dibuat SEKALI sebelum pengiriman pertama.
   * Retry WAJIB membaca pasangan (key, bodyJson) ini PERSIS — payload tidak
   * pernah di-rebuild dari state UI (state bisa berubah setelah snapshot).
   * cartFingerprint dipakai untuk memblokir submit BAHAN BARU setelah ada
   * snapshot (backend membalas 409 fingerprint mismatch bila key lama dipakai
   * untuk draft berbeda).
   *
   * `unresolved` = pengajuan sudah pernah menghasilkan status ambigu
   * (network/timeout, 5xx, atau respons 200/201 malformed). Selaam
   * unresolved:
   *  - retry WAJIB memakai (key, bodyJson) tersimpan persis — fingerprint
   *    draft TIDAK diperiksa lagi (draft ter-lock, snapshot tetap valid);
   *  - penolakan definitif 4xx TIDAK membuang snapshot, TIDAK membuat key
   *    baru, TIDAK mengurai unresolved — draft tetap terkunci dan alasan
   *    penolakan ditampilkan;
   *  - snapshot baru boleh dibuat hanya setelah draft bersih (cart kosong
   *    pasca-sukses) sehingga siklus pengajuan baru dimulai dari nol.
   */
  const idempotencySnapshotRef = useRef<{
    key: string;
    propertyId: number;
    reservationId: number | null;
    bodyJson: string;
    cartFingerprint: string;
    unresolved: boolean;
  } | null>(null);
  // Ref sinkron untuk guard submit ganda — state `saving` bisa tertinggal satu
  // tick di belakang; ref dicek secara sinkron sebelum request dimulai.
  const submittingRef = useRef(false);

  /**
   * Context identitas pembayaran — SIMPAN SEKALI saat create-order sukses.
   * Dipakai tombol "Bayar": jangan fallback ke pilihan tamu/reservasi
   * yang berubah kemudian (guestName draft, pickedGuest, dsb.).
   * reservation_id null (order umum) TIDAK boleh berubah menjadi reservasi
   * yang baru dipilih setelah order dibuat.
   */
  const payCtxRef = useRef<PosPayCashOrderContext | null>(null);

  /**
   * ID order yang status lokalnya diubah menjadi PAID oleh signal
   * `paidOrderId` (App → PosModal → PosWorkspace). Dibersihkan saat
   * siklus draft baru dimulai (cart diisi lagi setelah sukses).
   */
  const [localPaidOrderId, setLocalPaidOrderId] = useState<number | null>(null);

  // ── POS-EDIT-1B.2 — Editor state (terisolasi dari alur CREATE) ─────────────
  // Mode: 'create' (default, alur baru), 'edit' (order di-muat dari GET detail),
  //        'readonly' (order PAID/VOIDED, tidak bisa disimpan).
  // editingOrder: hasil GET detail yang sudah divalidasi; menyimpan:
  //   - order.id + version (untuk expected_version)
  //   - pos_order_items.id per item (separate dari menu_item_id)
  //   - notes & discount_type/value setiap item existing (untuk full-replace)
  // TIDAK mengganti snapshot unit_price dengan harga menu live.
  const [editMode, setEditMode] = useState<'create' | 'edit' | 'readonly'>('create');
  const [editingOrder, setEditingOrder] = useState<{
    orderId: number;
    version: number;          // expected_version dasar (version ?? 1)
    status: string;          // OPEN | PAID | VOIDED
    orderNumber: string;
    items: Array<{
      posOrderItemId: number;  // pos_order_items.id (WAJIB untuk item existing)
      menuItemId: number;
      quantity: number;
      notes: string | null;
      discount_type: 'NOMINAL' | 'PERCENT' | null;
      discount_value: number | null;
      unit_price: number;      // snapshot harga dari GET detail — hanya display
      name: string;            // item_name_snapshot (fallback 'Menu')
      code: string;            // item_code_snapshot (fallback '')
    }>;
    tableNumber: string | null;
    guestName: string | null;
    guestPhone: string | null;
    orderNotes: string | null;
    discountReason: string | null;
    orderDiscountType: 'NOMINAL' | 'PERCENT' | null;
    orderDiscountValue: number | null;
    // POS-EDIT-1B.4: reservation_id dari GET detail — dipakai untuk refresh
    // panel reservasi yang benar setelah edit sukses (ON clause WHERE IN).
    reservationId: number | null;
    roomNumber?: string | null;
    // ── POS-EDIT-1B.2.2: snapshot pricing order existing (untuk preview
    // cart edit) — TIDAK boleh diganti master settings properti saat ini;
    // backend pun memakai snapshot ini saat recompute di PUT.
    svcSnapshotEnabled: boolean;
    svcSnapshotPercent: number;
    taxSnapshotEnabled: boolean;
    taxSnapshotPercent: number;
  } | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  /** Conflict 409 spesifik — mengunci editor sampai reload detail. */
  const [editConflict, setEditConflict] = useState<{
    code: string;
    message: string;
  } | null>(null);

  /** POS-EDIT-1B.3: sukses — total versi server + version terbaru. */
  const [editSuccess, setEditSuccess] = useState<{
    total_amount: number;
    version: number;
    orderNumber: string;
  } | null>(null);

  /**
   * POS-EDIT-1B.3: ambiguous — hasil PUT tidak pasti (5xx/network).
   * Snapshot dipertahankan; retry identik ("Coba Lagi") boleh dipakai.
   * Cleared setelah retry definitif sukses/ditolak, atau closeEditorView.
   */
  const [editAmbiguous, setEditAmbiguous] = useState(false);

  /**
   * POS-EDIT-1B (P2): warning saat refresh detail pasca-PUT tidak berhasil.
   * PUT tetap dianggap sukses — hanya state draft yang belum sinkron.
   * Bersih (null) saat PUT sukses + GET juga sukses, atau saat editor ditutup.
   */
  const [editSyncWarning, setEditSyncWarning] = useState<string | null>(null);

  /**
   * POS-EDIT-1B.3: metadata order yang sedang di-edit (mirror editingOrder,
   * tetapi mutable via form input). TIDAK mengubah editingOrder sampai
   * saveEditedOrder dipanggil — hanya draft edit lokal.
   */
  interface EditMetaDraft {
    tableNumber: string;
    guestName: string;
    guestPhone: string;
    orderNotes: string;
    discountReason: string;
    orderDiscountType: 'NOMINAL' | 'PERCENT' | '';
    orderDiscountInput: string;
    svcEnabled?: boolean;
    taxEnabled?: boolean;
  }
  const [editMeta, setEditMeta] = useState<EditMetaDraft | null>(null);

  /**
   * Bentuk item `editingOrder.items` — dipakai seedEditCartFromDetail.
   * (Dideklarasi terpisah agar seed tidak bergantung urutan definisi state.)
   */
  type editingOrderItemsShape = {
    posOrderItemId: number;
    menuItemId: number;
    quantity: number;
    notes: string | null;
    discount_type: 'NOMINAL' | 'PERCENT' | null;
    discount_value: number | null;
    unit_price: number;
    name: string;
    code: string;
  };

  // ── POS-EDIT-1B.2.2 — Cart edit (TERPISAH dari cart CREATE `cart`) ───────
  // Baris cart edit = item yang akan dikirim sebagai items[] full-replace
  // di payload PUT. Identitas:
  //   - orderItemId terisi   → item existing  (kirim items[].id, snapshot
  //     harga backend dipertahankan, notes/diskon existing WAJIB resend)
  //   - orderItemId undefined → item baru (TIDAK kirim items[].id; backend
  //     mengambil harga DB saat INSERT)
  // unit_price = snapshot dari GET detail (item existing) ATAU harga live
  // posMenu (item baru) — HANYA untuk preview display, TIDAK dikirim.
  // items=[] DITOLAK (sesuai backend & builder): penghapusan terakhir
  // baris diblokir oleh removeEditCartLine.
  interface EditCartLine {
    /** Identitas LOKAL stabil (bukan id server) — kunci rekonsiliasi P3. */
    localId: string;
    orderItemId?: number;
    menuItemId: number;
    variantName?: string | null;
    quantity: number;
    notes: string | null;
    discount_type: 'NOMINAL' | 'PERCENT' | null;
    discount_value: number | null;
    unit_price: number;
    name: string;
    code: string;
  }
  const [editCart, setEditCart] = useState<EditCartLine[] | null>(null);

  /**
   * POS-EDIT-1B (P3 — race guard draft vs GET sinkronisasi):
   * Counter revision draft edit. DINAIKKAN SECARA SINKRON di setiap jalur
   * perubahan draft (quantity, tambah/hapus item, notes/diskon item, metadata
   * order) — bukan lewat useEffect dan bukan side effect di dalam updater
   * setState.
   *
   * loadOrderDetail mencatat nilai revision saat GET dimulai. Pada jalur
   * sinkronisasi pasca-PUT (preserveSuccess), hasil GET HANYA diterapkan bila
   * revision masih sama — draft yang berubah selama GET tidak boleh ditimpa
   * snapshot server yang lebih lama. GET awal (membuka order) tidak terpengaruh
   * karena draft belum ada / revision tidak berubah.
   *
   * `editDraftRevision` = cermin state (untuk render) dari ref di atas; nilainya
   * selalu di-set dari ref pada call site yang sama, bukan lewat useEffect.
   */
  const editDraftRevisionRef = useRef(0);
  const [editDraftRevision, setEditDraftRevision] = useState(0);

  /**
   * POS-EDIT-1B (P3b): revision draft yang sudah TERSIMPAN (PUT sukses
   * terakhir) atau yang baru di-seed dari server.
   * `editDraftRevision > editSavedRevision` (dan editSuccess ada) berarti ada
   * perubahan draft lanjutan yang belum tersimpan → UI menyediakan tombol
   * simpan lanjutan pada order yang sama, tanpa menghapus status PUT sukses.
   * null = belum ada baseline (editor belum pernah sukses PUT).
   */
  const [editSavedRevision, setEditSavedRevision] = useState<number | null>(null);

  /**
   * POS-EDIT-1B (P3b): pesan bila identitas item baru hasil PUT tidak dapat
   * dipastikan dari respons GET. Simpan DIBLOKIR (bukan menebak identitas) dan
   * draft tetap dipertahankan.
   */
  const [editIdentityUnresolved, setEditIdentityUnresolved] = useState<string | null>(null);

  /**
   * Snapshot PUT terakhir (draft yang benar-benar dikirim + id yang sudah
   * dikenal sebelum PUT). Dipakai saat respons GET sinkronisasi datang untuk
   * memetakan baris item baru ke pos_order_items.id tanpa menebak dari menu.
   */
  const editPutSnapshotRef = useRef<EditPutSnapshot | null>(null);

  const editSubmittingRef = useRef(false);
  // POS-EDIT-1B (taf2): guard sinkron anti double-click tombol Bayar EDIT.
  const editPayPendingRef = useRef(false);
  const [editPayPending, setEditPayPending] = useState(false);
  const [billingToRoom, setBillingToRoom] = useState(false);
  const [localBilledOrderId, setLocalBilledOrderId] = useState<number | null>(null);
  // Epoch guard untuk GET detail (propertyId bisa berubah cepat).
  const editDetailEpochRef = useRef(0);
  /** Promise in-flight dari pemanggilan loadOrderDetail terbaru (untuk await eksplisit tanpa polling). */
  const editDetailPromiseRef = useRef<Promise<boolean> | null>(null);

  /** Snapshot server otoritatif terbaru hasil GET detail (untuk context pembayaran & audit). */
  const editServerSnapshotRef = useRef<{
    orderId: number;
    propertyId: number;
    orderNumber: string;
    status: string;
    version: number;
    totalAmount: number | string;
    guestName: string | null;
    guestPhone: string | null;
    tableNumber: string | null;
    reservationId: number | null;
    epoch: number;
    draftRevision: number;
    timestamp: number;
  } | null>(null);

  /** Ref sinkron cermin state untuk perlindungan stale closure pada operasi async. */
  const editingOrderRef = useRef(editingOrder);
  editingOrderRef.current = editingOrder;
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;
  const editConflictRef = useRef(editConflict);
  editConflictRef.current = editConflict;
  const editAmbiguousRef = useRef(editAmbiguous);
  editAmbiguousRef.current = editAmbiguous;
  const editIdentityUnresolvedRef = useRef(editIdentityUnresolved);
  editIdentityUnresolvedRef.current = editIdentityUnresolved;
  const editSavedRevisionRef = useRef<number | null>(editSavedRevision);
  editSavedRevisionRef.current = editSavedRevision;
  const propertyIdRef = useRef(propertyId);
  propertyIdRef.current = propertyId;
  const editDetailInFlightRef = useRef(false);
  const editPayIntentIdRef = useRef(0);
  useEffect(() => () => {
    editPayIntentIdRef.current += 1;
    editDetailEpochRef.current += 1;
  }, []);
  const appliedPaidOrderIdRef = useRef<number | null>(null);
  const cartRef = useRef(cart);
  cartRef.current = cart;
  const ambiguousRef = useRef(ambiguous);
  ambiguousRef.current = ambiguous;
  const onCartChangeRef = useRef(onCartChange);
  onCartChangeRef.current = onCartChange;
  const onRequestPendingRef = useRef(onRequestPending);
  onRequestPendingRef.current = onRequestPending;
  const onUnresolvedChangeRef = useRef(onUnresolvedChange);
  onUnresolvedChangeRef.current = onUnresolvedChange;

  /**
   * Pelaporan gabungan CREATE + EDIT ke parent secara sinkron (melalui ref
   * callback terbaru). Mencegah nilai false dari CREATE menimpa state aktif
   * milik EDIT, maupun sebaliknya.
   */
  const reportDirtyToParent = useCallback((): void => {
    const createDirty = cartRef.current.length > 0;
    const editDirty = editingOrderRef.current !== null
      && editDraftRevisionRef.current > (editSavedRevisionRef.current ?? 0);
    onCartChangeRef.current?.(createDirty || editDirty);
  }, []);

  const reportPendingToParent = useCallback((): void => {
    const isPending = Boolean(submittingRef.current || editSubmittingRef.current);
    onRequestPendingRef.current?.(isPending);
  }, []);

  const reportUnresolvedToParent = useCallback((): void => {
    const isUnresolved = Boolean(
      ambiguousRef.current ||
      idempotencySnapshotRef.current?.unresolved === true ||
      editAmbiguousRef.current
    );
    onUnresolvedChangeRef.current?.(isUnresolved);
  }, []);

  /**
   * Tandai draft berubah: bump revision SECARA SINKRON (ref) + cermin state
   * untuk render. Tidak ada side effect di dalam updater setState.
   */
  const markEditDraftChanged = useCallback((): void => {
    editDraftRevisionRef.current += 1;
    setEditDraftRevision(editDraftRevisionRef.current);
    reportDirtyToParent();
  }, [reportDirtyToParent]);

  /**
   * P3b: ada perubahan draft SETELAH PUT sukses terakhir (atau setelah seed
   * server). Dipakai UI untuk membedakan "sudah tersimpan" dari "belum
   * tersimpan" — banner sukses tetap ada, tetapi tombol simpan lanjutan
   * disediakan pada order yang sama.
   */
  const hasUnsavedEditChanges = editingOrder !== null
    && editDraftRevision > (editSavedRevision ?? 0);

  /**
   * POS-EDIT-1B (P3b — celah lanjutan): GET sinkronisasi pasca-PUT GAGAL,
   * padahal PUT mengirim item BARU (tanpa `id`).
   *
   * Akibatnya identitas item yang SUDAH tersimpan (pos_order_items.id +
   * snapshot harga terkunci) belum dapat dipastikan. Memakai mekanisme
   * `editIdentityUnresolved` yang sudah ada (TIDAK menambah state baru):
   * simpan lanjutan diblokir lewat tombol DAN guard handler sampai identitas
   * dipastikan, dan draft pengguna dipertahankan.
   *
   * Ini kegagalan GET, BUKAN kegagalan PUT — banner sukses PUT pertama tetap
   * dipertahankan (R6 tidak dilanggar).
   */
  const flagUnresolvedAfterFailedSync = useCallback((): void => {
    const snapshot = editPutSnapshotRef.current;
    if (!snapshot) return;
    // Hanya relevan bila PUT memang mengirim item tanpa id (item baru).
    if (!snapshot.entries.some((entry) => entry.orderItemId === undefined)) return;
    const msg =
      'Sinkronisasi detail setelah simpan gagal, sehingga identitas item baru yang sudah tersimpan belum dapat dipastikan. ' +
      'Penyimpanan lanjutan diblokir agar item yang sudah tersimpan tidak dikirim ulang sebagai item baru (tanpa ID). ' +
      'Draft Anda dipertahankan — tekan "Muat Ulang Detail" untuk menyinkronkan (draft akan diganti data server).';
    editIdentityUnresolvedRef.current = msg;
    setEditIdentityUnresolved(msg);
  }, []);

  /**
   * seedEditCartFromDetail — mengisi cart edit dari items[] GET detail
   * (dipanggil oleh loadOrderDetail setelah setEditingOrder sukses).
   * - pos_order_items.id → orderItemId (WAJIB untuk item existing).
   * - menu_item_id → menuItemId.
   * - quantity, notes, discount_type/value, unit_price SNAPSHOT dari detail
   *   (TIDAK diganti harga menu live — backend yang mempertahankan snapshot).
   * Bila GET detail memuat order tanpa items (bukan mungkin untuk order
   * OPEN valid), cart edit = null → items[] di-omit saat PUT (preserve).
   */
  const seedEditCartFromDetail = useCallback(
    (items: editingOrderItemsShape[] | null): void => {
      if (items === null) {
        setEditCart(null);
        return;
      }
      setEditCart(items.map((it) => ({
        localId: newEditCartLineId(),
        orderItemId: it.posOrderItemId,
        menuItemId: it.menuItemId,
        quantity: it.quantity,
        notes: it.notes,
        discount_type: it.discount_type,
        discount_value: it.discount_value,
        unit_price: it.unit_price,
        name: it.name,
        code: it.code,
      })));
    },
    []
  );

  /**
   * POS-NAV-GUARD: Validasi sinkron & state apakah draft EDIT boleh dimutasi.
   * Menolak mutasi pada:
   * - mode readonly (editMode !== 'edit' || editModeRef.current !== 'edit')
   * - tanpa izin (!canEditPos)
   * - status order bukan OPEN (PAID, VOIDED, financial lock, atau terverifikasi signal PAID)
   * - PUT pending (editSubmittingRef.current || editSaving)
   * - hasil ambigu (editAmbiguousRef.current || editAmbiguous)
   * - conflict versi (editConflictRef.current !== null || editConflict !== null)
   * - properti tidak cocok (propertyId === null || propertyIdRef.current !== propertyId)
   *
   * CATATAN PENTING:
   * - GET sinkronisasi pasca-PUT (editDetailInFlightRef) TIDAK MEMBLOKIR mutasi draft
   *   lokal (sesuai regression R3/R4/R12/R18 dan S4d saat fase GET proses Bayar).
   * - editIdentityUnresolved TIDAK MEMBLOKIR mutasi draft lokal (sesuai R17); hanya
   *   penyimpanan (saveEditedOrder) dan pembayaran (handleEditPay) yang diblokir.
   */
  const canMutateEditDraft = useCallback((): boolean => {
    if (!canEditPos) return false;
    if (editMode !== 'edit' || editModeRef.current !== 'edit') return false;
    const cur = editingOrderRef.current ?? editingOrder;
    if (!cur) return false;
    if (cur.status === 'VOIDED') return false;
    if (editSubmittingRef.current || editSaving) return false;
    if (editAmbiguousRef.current || editAmbiguous) return false;
    if (editConflictRef.current !== null || editConflict !== null) return false;
    if (propertyId === null || propertyIdRef.current !== propertyId) return false;
    return true;
  }, [canEditPos, editMode, editingOrder, localPaidOrderId, editSaving, editAmbiguous, editConflict, propertyId]);

  /**
   * Ubah quantity satu baris cart edit dengan DELTA (±1).
   * Quantity hasil harus integer 1..9999 (kontrak backend).
   * Qty 1 + delta -1 → tidak berubah (guard minimum).
   * Qty 9999 + delta +1 → tidak berubah (guard maksimum).
   */
  const updateEditCartQuantity = useCallback(
    (index: number, delta: number): boolean => {
      if (!canMutateEditDraft()) return false;
      // P3: tandai draft berubah SINKRON — GET sinkronisasi yang sedang
      // in-flight tidak boleh menimpa draft ini. (No-op guard qty min/max tetap
      // dihitung sebagai interaksi draft; konsekuensinya hanya melewatkan satu
      // reseed.)
      markEditDraftChanged();
      let applied = false;
      setEditCart((prev) => {
        if (!prev || index < 0 || index >= prev.length || !Number.isInteger(delta)) {
          return prev;
        }
        const next = [...prev];
        const newQty = next[index].quantity + delta;
        if (newQty < 1 || newQty > 9999) return prev;
        next[index] = { ...next[index], quantity: newQty };
        applied = true;
        return next;
      });
      return applied;
    },
    [canMutateEditDraft, markEditDraftChanged]
  );

  /**
   * Tambah item baru ke cart edit (orderItemId = undefined → item baru).
   * unit_price diambil dari harga menu LIVE (PosMenuItem.price) — display
   * saja; harga final item baru adalah keputusan backend (harga DB saat
   * INSERT), bukan nilai ini.
   */
  const addNewEditCartLine = useCallback(
    (menuItem: PosMenuItem): void => {
      if (!isSellablePosMenuItem(menuItem)) return;
      if (!canMutateEditDraft()) return;
      // P3: tandai draft berubah sinkron (baris item baru ditambahkan).
      markEditDraftChanged();
      setEditCart((prev) => [
        ...(prev ?? []),
        {
          localId: newEditCartLineId(),
          menuItemId: menuItem.id,
          variantName: menuItem.variant_name ?? null,
          quantity: 1,
          notes: null,
          discount_type: null,
          discount_value: null,
          unit_price: Number(menuItem.price),
          name: menuItem.name,
          code: menuItem.item_code ?? '',
        },
      ]);
    },
    [canMutateEditDraft, markEditDraftChanged]
  );

  /**
   * Hapus satu baris cart edit. items=[] DITOLAK oleh backend →
   * penghapusan baris TERAKHIR diblokir (cart minimal 1 baris).
   */
  const removeEditCartLine = useCallback(
    (index: number): boolean => {
      if (!canMutateEditDraft()) return false;
      // P3: tandai draft berubah sinkron (baris item dihapus).
      markEditDraftChanged();
      let applied = false;
      setEditCart((prev) => {
        if (!prev || index < 0 || index >= prev.length) {
          return prev;
        }
        applied = true;
        return prev.filter((_, i) => i !== index);
      });
      return applied;
    },
    [canMutateEditDraft, markEditDraftChanged]
  );

  /**
   * Ubah notes dan/atau pasangan diskon satu baris cart edit.
   * notes: string (di-trim) | null (hapus).
   * discount_type & discount_value: WAJIB berpasangan (sama-sama ada /
   * sama-sama null) — sesuai kontrak builder & backend.
   */
  const updateEditCartItemMeta = useCallback(
    (
      index: number,
      changes: {
        notes?: string | null;
        discount_type?: 'NOMINAL' | 'PERCENT' | null;
        discount_value?: number | null;
      }
    ): boolean => {
      if (!canMutateEditDraft()) return false;
      // P3: tandai draft berubah sinkron (notes / diskon item).
      markEditDraftChanged();
      let applied = false;
      setEditCart((prev) => {
        if (!prev || index < 0 || index >= prev.length) return prev;
        applied = true;
        const next = [...prev];
        const line = { ...next[index] };
        if (changes.notes !== undefined) {
          line.notes = changes.notes === null ? null : String(changes.notes).trim();
        }
        // Pasangan diskon: hanya tulis bila SETIDAK SATU sisi dikirim,
        // sisi yang tidak dikirim mengikuti nilai line saat ini (konsisten
        // dengan semantik "ubah satu atribut per pemanggilan").
        const hasType = changes.discount_type !== undefined;
        const hasValue = changes.discount_value !== undefined;
        if (hasType || hasValue) {
          if (hasType) line.discount_type = changes.discount_type ?? null;
          if (hasValue) line.discount_value = changes.discount_value ?? null;
        }
        next[index] = line;
        return next;
      });
      return applied;
    },
    [canMutateEditDraft, markEditDraftChanged]
  );

  /**
   * POS-EDIT-1B (P3): satu-satunya jalur perubahan metadata order (meja,
   * nama tamu, WhatsApp, catatan, alasan diskon, tipe & nilai diskon order).
   * Semua field form memakai helper ini agar revision draft dinaikkan SECARA
   * SINKRON sebelum state berubah — bukan dari useEffect, bukan dari dalam
   * updater setState.
   */
  const updateEditMeta = useCallback((patch: Partial<EditMetaDraft>): void => {
    if (!canMutateEditDraft()) return;
    markEditDraftChanged();
    setEditMeta((prev) => (prev ? { ...prev, ...patch } : prev));
  }, [canMutateEditDraft, markEditDraftChanged]);

  // ── POS-EDIT-1B.2.2 — Preview total cart edit (HANYA display) ────────────
  // Menghitung total indikatif dari baris cart edit (snapshot harga existing
  // + harga live item baru) dengan formula canonical yang SAMA dengan
  // computePosPricing backend (previewPosDraft) — tetapi svc/tax PERSIFATAN
  // DIAMBIL DARI SNAPSHOT ORDER (service_charge_percent_snapshot, dsb. yang
  // tersimpan di editingOrder), BUKAN dari toggle UI (svcToggleOn/taxToggleOn
  // milik alur CREATE).
  //
  // ⚠️ HASIL INI TIDAK DIKIRIM SEBAGAI expected_total:
  // - Item baru memakai harga LIVE menu, sedangkan backend memakai harga DB
  //   SAAT INSERT → dapat berbeda (mis. harga menu diperbarui).
  // - Preview membulatkan intermediate, identik backend, tetapi bila ada
  //   selisih walau 1 rupiah → 409 PRICING_TOTAL_CHANGED.
  // Keputusan (POS-EDIT-1B.2.2): JANGAN kirim expected_total kecuali preview
  // akurat terverifikasi; biarkan backend menjadi sumber kalkulasi final.
  //
  // POS-EDIT-1B.4: diskon order dibaca dari `editMeta` (draft form lokal) bila
  // tersedia, fallback ke `editingOrder` original (nilai GET detail).
  // Perubahan diskon order di form langsung tercermin di preview ini.
  const editPreview = useMemo<ReturnType<typeof previewPosDraft> | null>(() => {
    if (editCart === null || editingOrder === null) return null;
    try {
      const lines: PosCartLine[] = editCart.map((l) => {
        const hasItemDiscount = l.discount_type !== null && l.discount_value !== null;
        return {
          item: { id: l.menuItemId, name: l.name, price: l.unit_price },
          qty: l.quantity,
          discountType: (hasItemDiscount ? l.discount_type : '') as PosDiscountType,
          discountInput: hasItemDiscount ? String(l.discount_value) : '',
          notes: l.notes ?? '',
        };
      });
      // POS-EDIT-1B.4: pakai editMeta bila tersedia (draft form aktif),
      // fallback ke editingOrder (nilai GET detail original).
      const orderDiscountInput = editMeta
        ? editMeta.orderDiscountInput
        : (editingOrder.orderDiscountValue == null ? '' : String(editingOrder.orderDiscountValue));
      const orderDiscountType = editMeta
        ? (editMeta.orderDiscountType === '' || orderDiscountInput.trim() === '' ? '' : editMeta.orderDiscountType) as PosDiscountType
        : ((editingOrder.orderDiscountType ?? '') as PosDiscountType);
      const effSvcEnabled =
        editMeta?.svcEnabled !== undefined ? editMeta.svcEnabled : editingOrder.svcSnapshotEnabled;
      const effTaxEnabled =
        editMeta?.taxEnabled !== undefined ? editMeta.taxEnabled : editingOrder.taxSnapshotEnabled;
      const effSvcPercent =
        editingOrder.svcSnapshotPercent > 0
          ? editingOrder.svcSnapshotPercent
          : (pricingSettings.status === 'ready' && pricingSettings.data.service_charge_percent > 0
              ? pricingSettings.data.service_charge_percent
              : 10);
      const effTaxPercent =
        editingOrder.taxSnapshotPercent > 0
          ? editingOrder.taxSnapshotPercent
          : (pricingSettings.status === 'ready' && pricingSettings.data.tax_percent > 0
              ? pricingSettings.data.tax_percent
              : 10);
      return previewPosDraft(
        lines,
        orderDiscountType,
        orderDiscountInput,
        {
          serviceChargeEnabled: effSvcEnabled,
          serviceChargePercent: effSvcPercent,
          taxEnabled: effTaxEnabled,
          taxPercent: effTaxPercent,
        }
      );
    } catch {
      // Preview tidak akurat (mis. harga tidak valid) → jangan kirim
      // expected_total; backend tetap menghitung final.
      return null;
    }
  }, [editCart, editingOrder, editMeta, pricingSettings]);

  // ── Bangun items[] payload edit dari cart edit ─────────────────────────────
  // Dipanggil oleh saveEditedOrder saat siklus BARU (bukan retry).
  // Aturan:
  //  - Item existing → kirim items[].id = orderItemId (snapshot harga dipertahankan).
  //  - Item baru     → TIDAK kirim items[].id (backend ambil harga DB saat INSERT).
  //  - Notes/diskon existing WAJIB di-resend (full-replace, bukan preserve-via-omit).
  //  - items=[] DITOLAK: bila cart edit kosong/null, items di-omit (undefined)
  //    → tanpa perubahan item (seluruh item existing dipertahankan backend).
  //  - TIDAK mengirim unit_price (backend sumber harga; CREATE path juga sama).
  //  - TIDAK mengirim field immutable (reservation_id, service_charge_enabled,
  //    tax_enabled) — builder reject bila muncul (UNSUPPORTED_FIELD).
  const buildEditItemsFromCart = useCallback(
    (): PosOrderEditItem[] | undefined => {
      if (editCart === null || editCart.length === 0) return undefined;
      return editCart.map((line) => {
        const hasItemDiscount = line.discount_type !== null && line.discount_value !== null;
        const item: PosOrderEditItem = {
          menu_item_id: line.menuItemId,
          quantity: line.quantity,
          // Notes/diskon: WAJIB resend (full-replace — omit ≠ preserve untuk
          // field item; undefined/omitted di JSON → NULL di DB).
          notes: line.notes,
          discount_type: hasItemDiscount ? line.discount_type : null,
          discount_value: hasItemDiscount ? line.discount_value : null,
        };
        // Item existing → kirim orderId (pos_order_items.id; builder
        // memetakan orderId → key output `id`). Item baru → tanpa key
        // (JSON.stringify tidak menyertakannya → backend INSERT).
        if (line.orderItemId !== undefined) {
          item.orderId = line.orderItemId;
        } else if (typeof line.variantName === 'string' && line.variantName.trim() !== '') {
          item.variant_name = line.variantName.trim();
        }
        return item;
      });
    },
    [editCart]
  );

  /**
   * buildCurrentEditBodyJson — bangun body JSON untuk PUT saat ini
   * (dipakai isEditSnapshotStale untuk membandingkan byte-per-byte dengan
   * snapshot ambigu yang tersimpan). Menggunakan key placeholder karena
   * hanya bentuk & isi payload yang relevan untuk perbandingan stale-check;
   * key sebenarnya diambil dari snapshot saat retry.
   * POS-EDIT-1B.5: metadata dibaca dari editMeta (draft form aktif),
   * fallback ke editingOrder original. Bila form metadata berubah setelah
   * snapshot 5xx, bodyJson berubah -> stale-check mendeteksi -> retry
   * diblokir. Draft identik -> rebuild identik -> retry diizinkan.
   */
  const buildCurrentEditBodyJson = useCallback(
    (key: string): string | null => {
      if (!editingOrder) return null;
      try {
        const items = buildEditItemsFromCart();
        const payload = buildPosOrderEditPayload(
          {
            property_id: propertyId!,
            expected_version: editingOrder.version,
            idempotency_key: key,
            items,
            // POS-EDIT-1B.5: baca dari editMeta (draft form aktif) bila ada;
            // tri-state ''→null identik dengan saveEditedOrder.
            table_number: editMeta?.tableNumber !== undefined
              ? (editMeta.tableNumber === '' ? null : editMeta.tableNumber)
              : editingOrder.tableNumber,
            guest_name: editMeta?.guestName !== undefined
              ? (editMeta.guestName === '' ? null : editMeta.guestName)
              : editingOrder.guestName,
            guest_phone: editMeta?.guestPhone !== undefined
              ? (editMeta.guestPhone === '' ? null : editMeta.guestPhone)
              : editingOrder.guestPhone,
            notes: editMeta?.orderNotes !== undefined
              ? (editMeta.orderNotes === '' ? null : editMeta.orderNotes)
              : editingOrder.orderNotes,
            discount_reason: editMeta?.discountReason !== undefined
              ? (editMeta.discountReason === '' ? null : editMeta.discountReason)
              : editingOrder.discountReason,
            order_discount_type: editMeta?.orderDiscountType !== undefined
              ? (editMeta.orderDiscountType === '' || (editMeta.orderDiscountInput ?? '').trim() === ''
                  ? null
                  : editMeta.orderDiscountType as 'NOMINAL' | 'PERCENT')
              : editingOrder.orderDiscountType,
            order_discount_value: editMeta?.orderDiscountInput !== undefined
              ? (() => {
                  const v = editMeta.orderDiscountInput.trim();
                  if (v === '') return null;
                  const n = Number(v);
                  return Number.isSafeInteger(n) && n >= 0 ? n : null;
                })()
              : editingOrder.orderDiscountValue,
            service_charge_enabled:
              editMeta?.svcEnabled !== undefined && editMeta.svcEnabled !== editingOrder.svcSnapshotEnabled
                ? editMeta.svcEnabled
                : undefined,
            tax_enabled:
              editMeta?.taxEnabled !== undefined && editMeta.taxEnabled !== editingOrder.taxSnapshotEnabled
                ? editMeta.taxEnabled
                : undefined,
          },
          canDiscountPos
        );
        return JSON.stringify(payload);
      } catch {
        // Builder menolak (mis. items kosong, diskon tidak valid) →
        // payload saat ini tidak valid → tandai stale (aman: retry diblokir).
        return null;
      }
    },
    [editingOrder, propertyId, canDiscountPos, buildEditItemsFromCart, editMeta]
  );

  /**
   * Guard idempotency: apakah snapshot (key + bodyJson) masih VALID untuk
   * retry identik. Valid hanya bila:
   *  - snapshot milik orderId yang sedang di-edit, DAN
   *  - snapshot dibuat dari state IDENTIK dengan state saat ini.
   * Bila cart/metadata divergensi (user mengubah sesuatu setelah snapshot
   * ambigu — mis. setelah 5xx), retry TIDAK BOLEH diam-diam mengganti
   * payload: submit diblokir sampai user reload detail (siklus baru, key
   * baru) atau eksplisit memilih "simpan versi snapshot lama".
   */
  const isEditSnapshotStale = useCallback((): boolean => {
    const snap = editIdempotencyRef.current;
    if (snap === null || !editingOrder) return false; // tanpa snapshot = belum ambiguous
    if (snap.orderId !== editingOrder.orderId) return true; // order berganti
    // Rebuild payload dengan state SAAT INI; bandingkan byte-per-byte.
    try {
      const currentBodyJson = buildCurrentEditBodyJson(snap.key);
      // currentBodyJson === null → builder menolak state saat ini → stale.
      return currentBodyJson === null || currentBodyJson !== snap.bodyJson;
    } catch {
      // Error tak terduga saat rebuild → aman: anggap stale.
      return true;
    }
  }, [editingOrder, buildCurrentEditBodyJson]);

  /**
   * POS-EDIT-1B.3: tutup panel editor, kembali ke daftar Riwayat.
   * TIDAK melakukan PUT ke server — hanya reset state lokal editor.
   * Snapshot idempotency dibuang (siklus edit selesai/dibatalkan).
   * GUARD: bila PUT masih in-flight (editSubmittingRef), penutupan
   * ditolak — mencegah request berjalan ditiadakan tengah jalan dan
   * respons 200 mengubah state yang sudah di-reset.
   */
  const closeEditorView = useCallback((): void => {
    if (editSubmittingRef.current || editSaving || editAmbiguousRef.current || editAmbiguous) {
      alert('Tunggu proses simpan/pembayaran selesai sebelum menutup editor.');
      return;
    }
    if (editingOrder !== null && hasUnsavedEditChanges) {
      if (!window.confirm('Ada perubahan draft yang belum disimpan. Yakin ingin membuang draft dan keluar?')) {
        return;
      }
    }
    setEditMode('create');
    setEditingOrder(null);
    setEditCart(null);
    setEditMeta(null);
    setEditError(null);
    setEditConflict(null);
    setEditSuccess(null);
    setEditAmbiguous(false);
    setEditSyncWarning(null);
    setEditIdentityUnresolved(null);
    setEditSavedRevision(null);
    setEditLoading(false);
    setEditSaving(false);
    editIdempotencyRef.current = null;
    editPutSnapshotRef.current = null;
    editSubmittingRef.current = false;
    editPayIntentIdRef.current += 1;
    editPayPendingRef.current = false;
    setEditPayPending(false);
    editingOrderRef.current = null;
    editModeRef.current = 'create';
    editConflictRef.current = null;
    editAmbiguousRef.current = false;
    editIdentityUnresolvedRef.current = null;
    editSavedRevisionRef.current = null;
    editServerSnapshotRef.current = null;
    editDetailPromiseRef.current = null;
    // P3c: editor ditutup → tidak ada simpan lanjutan yang mungkin; GET yang
    // masih in-flight tidak boleh membuka/menutup state (epoch guard).
    editDetailInFlightRef.current = false;
    // POS-EDIT-1B (P3 — race guard): bump epoch GET detail — setiap GET yang
    // masih in-flight saat close akan melihat epoch !== editDetailEpochRef.current
    // setelah await-nya selesai dan otomatis mengabaikan responsnya. Mencegah
    // GET lambat membuka ulang editor / menimpa state yang sudah di-reset.
    editDetailEpochRef.current++;
    reportDirtyToParent();
    reportUnresolvedToParent();
    // Kembali ke Riwayat (tabel daftar order).
    setActiveTab('orders');
  }, [hasUnsavedEditChanges, editSaving, editAmbiguous, editingOrder, reportDirtyToParent, reportUnresolvedToParent]);

  // Snapshot idempotency PUT — TERPISAH dari idempotencySnapshotRef (CREATE).
  // Setiap siklus edit (reload detail / open order baru) → key UUID baru.
  // Retry identik memakai key & bodyJson yang SAMA (tidak ganti key).
  const editIdempotencyRef = useRef<{
    key: string;
    bodyJson: string;
    orderId: number;
  } | null>(null);

  /**
   * loadOrderDetail(orderId) — GET /api/pos/orders/:id/detail?property_id=...
   * - Pakai authFetch (Bearer token dari localStorage, same origin).
   * - Validasi response: status OK, order.id === orderId, version ≥ 1, items array.
   * - Menyimpan pos_order_items.id (bukan menu_item_id) + notes + diskon per item.
   * - TIDAK mengganti unit_price snapshot (hanya disimpan untuk referensi display).
   * - Status PAID/VOIDED → mode readonly, editMode tetap di-set.
   * - Network error / 5xx → editError diisi, tidak mengubah editingOrder.
   * - 404 → order tidak ditemukan, state reset ke 'create'.
   * - 401/403 → hentikan operasi, tidak retry.
   * TIDAK dipanggil otomatis saat ini; diaktifkan di tahap UI wiring (POS-EDIT-1B.2.2).
   *
   * @param preserveSuccess - path sync pasca-PUT (P2): bila true, kegagalan
   *   GET mengisi editSyncWarning (bukan editError), dan sukses TIDAK clear
   *   editSuccess (banner tetap tampil). Default undefined = perilaku lama
   *   (reload/open editor).
   *
   * POS-EDIT-1B (P3 — race guard):
   *   - `epoch` membatalkan respons GET yang sudah tidak relevan (editor
   *     ditutup / order lain dibuka / property berubah / reload lebih baru).
   *     Guard diperiksa SETELAH SETIAP await, termasuk `res.json()` pada jalur
   *     error.
   *   - `draftRevisionAtStart` mencatat revision draft saat GET dimulai. Pada
   *     jalur sinkronisasi pasca-PUT, bila draft berubah selama GET, hasil GET
   *     TIDAK diterapkan: draft pengguna dipertahankan, hanya version server
   *     (monoton naik) dan identitas item baru yang direkonsiliasi, dan status
   *     sinkronisasi dilaporkan jujur lewat editSyncWarning.
   *     Reload/open eksplisit (non-preserveSuccess) sengaja tetap men-seed ulang
   *     draft — itu memang maksud tindakan pengguna.
   */
  const loadOrderDetail = useCallback(
    async (orderId: number, preserveSuccess?: boolean): Promise<boolean> => {
      let deferredResolve: (val: boolean) => void = () => {};
      editDetailPromiseRef.current = new Promise<boolean>((resolve) => {
        deferredResolve = resolve;
      });
      if (!authFetch || propertyId === null) {
        deferredResolve(false);
        return false;
      }
      const epoch = ++editDetailEpochRef.current;
      const draftRevisionAtStart = editDraftRevisionRef.current;
      const isStale = (): boolean => epoch !== editDetailEpochRef.current;
      setEditLoading(true);
      setEditError(null);
      setEditConflict(null);
      const reportSyncFailure = (msg: string): void => {
        if (preserveSuccess) {
          setEditSyncWarning(msg);
          flagUnresolvedAfterFailedSync();
        } else {
          setEditError(msg);
        }
      };
      editDetailInFlightRef.current = true;
      try {
        const res = await authFetch(
          `/api/pos/orders/${orderId}/detail?property_id=${propertyId}`
        );
        if (isStale()) return false; // editor ditutup / GET lebih baru / property berubah

        if (res.status === 404) {
          if (isStale()) return false;
          setEditLoading(false);
          if (preserveSuccess) {
            // P2 sync: order terhapus saat refresh - tampilkan peringatan,
            // jangan reset editor (PUT sudah sukses). P3b: identitas item baru
            // hasil PUT juga tidak dapat dipastikan → blokir simpan lanjutan.
            setEditSyncWarning('Order tidak ditemukan saat pemuatan ulang detail. Gunakan "Muat Ulang Detail".');
            flagUnresolvedAfterFailedSync();
          } else {
            setEditMode('create');
            setEditingOrder(null);
            setEditCart(null);
            editIdempotencyRef.current = null;
            editingOrderRef.current = null;
            editModeRef.current = 'create';
            editSavedRevisionRef.current = null;
            reportDirtyToParent();
          }
          return false;
        }
        if (res.status === 401 || res.status === 403) {
          const j = await res.json().catch(() => ({} as Record<string, unknown>));
          if (isStale()) return false; // respons basi: jangan sentuh state editor
          const msg = (j as { message?: string }).message || `Akses ditolak (HTTP ${res.status}).`;
          reportSyncFailure(msg);
          setEditLoading(false);
          return false;
        }
        if (!res.ok) {
          const j = await res.json().catch(() => ({} as Record<string, unknown>));
          if (isStale()) return false; // respons basi: jangan sentuh state editor
          const msg = (j as { message?: string }).message || `Gagal memuat detail order (HTTP ${res.status}).`;
          reportSyncFailure(msg);
          setEditLoading(false);
          return false;
        }

        const json = await res.json();
        if (isStale()) return false;
        const data = json?.data;
        const order = data?.order;
        if (!order || !Array.isArray(data?.items)) {
          const msg = 'Respons GET detail tidak valid (shape tidak lengkap).';
          reportSyncFailure(msg);
          setEditLoading(false);
          return false;
        }
        // Validasi: order.id cocok, version ≥ 1, status valid
        if (Number(order.id) !== orderId) {
          const msg = 'ID order tidak cocok dengan yang diminta.';
          reportSyncFailure(msg);
          setEditLoading(false);
          return false;
        }
        const version = Number(order.version ?? 1);
        if (!Number.isInteger(version) || version < 1) {
          const msg = 'Versi order tidak valid.';
          reportSyncFailure(msg);
          setEditLoading(false);
          return false;
        }
        const status = String(order.status ?? '').toUpperCase();
        if (status !== 'OPEN' && status !== 'PAID' && status !== 'COMPLETED' && status !== 'VOIDED' && status !== 'BILLED_TO_ROOM') {
          const msg = `Status order tidak dikenal: ${status}`;
          reportSyncFailure(msg);
          setEditLoading(false);
          return false;
        }

        // Simpan items dengan pos_order_items.id (bukan menu_item_id)
        const items = (data.items as Array<Record<string, unknown>>).map((it) => ({
          posOrderItemId: Number(it.id),
          menuItemId: Number(it.menu_item_id),
          quantity: Number(it.quantity),
          notes: typeof it.notes === 'string' ? it.notes : null,
          discount_type: (it.discount_type === 'NOMINAL' || it.discount_type === 'PERCENT')
            ? (it.discount_type as 'NOMINAL' | 'PERCENT')
            : null,
          discount_value: it.discount_value == null ? null : Number(it.discount_value),
          // POS-EDIT-1B.2.2: simpan snapshot harga — tidak diganti harga live,
          // hanya untuk display preview. Backend yang mempertahankan snapshot
          // saat UPDATE item existing (INSERT baru mengambil harga DB).
          unit_price: Number(it.unit_price),
          name: typeof it.item_name_snapshot === 'string' ? it.item_name_snapshot : 'Menu',
          code: typeof it.item_code_snapshot === 'string' ? it.item_code_snapshot : '',
        }));

        const isPaidOrder = (appliedPaidOrderIdRef.current === orderId || localPaidOrderId === orderId);
        const effectiveStatus = isPaidOrder ? 'PAID' : status;
        const effectiveEditMode = effectiveStatus === 'VOIDED' ? 'readonly' : 'edit';
        const resolvedRoomNumber = typeof order.room_number === 'string' && order.room_number.trim() ? order.room_number.trim() : (order.reservation_id != null && roomNumberInitial ? roomNumberInitial : null);
        const rawTbl = typeof order.table_number === 'string' ? order.table_number.trim() : '';
        const effectiveOrderTableNumber = resolvedRoomNumber && (!rawTbl || /^(walk[\s_-]*in|takeaway)$/i.test(rawTbl)) ? resolvedRoomNumber : (typeof order.table_number === 'string' ? order.table_number : null);

        // P3 race guard: draft berubah selama GET sinkronisasi pasca-PUT
        if (preserveSuccess && editDraftRevisionRef.current !== draftRevisionAtStart) {
          setEditingOrder((prev) => (
            prev && prev.orderId === orderId
              ? { ...prev, version: Math.max(prev.version, version), status: effectiveStatus }
              : prev
          ));
          // Rekonsiliasi identitas item baru via snapshot PUT terakhir
          const snapshot = editPutSnapshotRef.current;
          const mapping = mapPutNewItemIds(
            snapshot && snapshot.orderId === orderId ? snapshot : null,
            items,
          );
          if (mapping.ids.size > 0) {
            setEditCart((prev) => {
              if (prev === null) return prev;
              let changed = false;
              const next = prev.map((line) => {
                if (line.orderItemId !== undefined) return line; // id existing: jangan disentuh
                const id = mapping.ids.get(line.localId);
                if (id === undefined) return line;
                changed = true;
                return { ...line, orderItemId: id };
              });
              return changed ? next : prev;
            });
          }
          if (effectiveStatus === 'VOIDED') setEditMode('readonly');
          setEditLoading(false);
          // Pemetaan tidak pasti -> blokir simpan lanjutan
          editServerSnapshotRef.current = null;
          editIdentityUnresolvedRef.current = mapping.unresolved
            ? 'Identitas item baru tidak dapat dipastikan dari respons server, jadi penyimpanan diblokir agar tidak menulis item dengan identitas salah. Draft Anda dipertahankan — muat ulang detail untuk menyinkronkan (draft akan diganti data server).'
            : null;
          setEditIdentityUnresolved(mapping.unresolved
            ? 'Identitas item baru tidak dapat dipastikan dari respons server, jadi penyimpanan diblokir agar tidak menulis item dengan identitas salah. Draft Anda dipertahankan — muat ulang detail untuk menyinkronkan (draft akan diganti data server).'
            : null);
          setEditSyncWarning(
            'Draft Anda berubah saat detail order dimuat ulang, jadi hasil muat ulang server ' +
            'TIDAK diterapkan agar perubahan Anda tidak hilang. Versi order terbaru tetap dipakai. ' +
            (mapping.unresolved
              ? 'Penyimpanan lanjutan diblokir sampai identitas item baru dapat dipastikan.'
              : 'Perubahan lanjutan dapat disimpan dengan tombol Simpan Perubahan.')
          );
          return false;
        }

        setEditingOrder({
          orderId,
          version,
          status: effectiveStatus,
          orderNumber: String(order.order_number ?? ''),
          items,
          tableNumber: effectiveOrderTableNumber,
          guestName: typeof order.guest_name === 'string' ? order.guest_name : null,
          guestPhone: typeof order.guest_phone === 'string' ? order.guest_phone : null,
          orderNotes: typeof order.notes === 'string' ? order.notes : null,
          discountReason: typeof order.discount_reason === 'string' ? order.discount_reason : null,
          orderDiscountType: (order.discount_type === 'NOMINAL' || order.discount_type === 'PERCENT') ? order.discount_type : null,
          orderDiscountValue: order.discount_value == null ? null : Number(order.discount_value),
          // POS-EDIT-1B.4: reservation_id dari GET detail (null = order umum /
          // tidak terikat reservasi) — dipakai onOrderEdited untuk scoping refresh.
          reservationId: order.reservation_id == null ? null : Number(order.reservation_id),
          roomNumber: resolvedRoomNumber,
          svcSnapshotEnabled: order.service_charge_enabled_snapshot === true,
          svcSnapshotPercent: Number(order.service_charge_percent_snapshot) || 0,
          taxSnapshotEnabled: order.tax_enabled_snapshot === true,
          taxSnapshotPercent: Number(order.tax_percent_snapshot) || 0,
        });
        // POS-EDIT-1B.2.2: seed cart edit dari items[] detail (snapshot harga,
        // notes, diskon dipertahankan; tidak diganti harga live).
        seedEditCartFromDetail(items);
        // POS-EDIT-1B.3: seed meta draft dari nilai existing (untuk form input).
        setEditMeta({
          tableNumber: effectiveOrderTableNumber ?? '',
          guestName: typeof order.guest_name === 'string' ? order.guest_name : '',
          guestPhone: typeof order.guest_phone === 'string' ? order.guest_phone : '',
          orderNotes: typeof order.notes === 'string' ? order.notes : '',
          discountReason: typeof order.discount_reason === 'string' ? order.discount_reason : '',
          orderDiscountType: (order.discount_type === 'NOMINAL' || order.discount_type === 'PERCENT')
            ? order.discount_type
            : '',
          orderDiscountInput: order.discount_value == null ? '' : String(order.discount_value),
          svcEnabled: order.service_charge_enabled_snapshot === true,
          taxEnabled: order.tax_enabled_snapshot === true,
        });
        setEditMode(effectiveEditMode);
        editModeRef.current = effectiveEditMode;
        editingOrderRef.current = {
          orderId,
          version,
          status: effectiveStatus,
          orderNumber: String(order.order_number ?? ''),
          items,
          tableNumber: effectiveOrderTableNumber,
          guestName: typeof order.guest_name === 'string' ? order.guest_name : null,
          guestPhone: typeof order.guest_phone === 'string' ? order.guest_phone : null,
          orderNotes: typeof order.notes === 'string' ? order.notes : null,
          discountReason: typeof order.discount_reason === 'string' ? order.discount_reason : null,
          orderDiscountType: (order.discount_type === 'NOMINAL' || order.discount_type === 'PERCENT') ? order.discount_type : null,
          orderDiscountValue: order.discount_value == null ? null : Number(order.discount_value),
          reservationId: order.reservation_id == null ? null : Number(order.reservation_id),
          roomNumber: resolvedRoomNumber,
          svcSnapshotEnabled: order.service_charge_enabled_snapshot === true,
          svcSnapshotPercent: Number(order.service_charge_percent_snapshot) || 0,
          taxSnapshotEnabled: order.tax_enabled_snapshot === true,
          taxSnapshotPercent: Number(order.tax_percent_snapshot) || 0,
        };
        // Key idempotency baru per siklus (bukan key CREATE dari order.idempotency_key)
        editIdempotencyRef.current = null;
        // Draft di-seed ulang dari server → draft = kondisi tersimpan (baseline
        // revisi baru). Snapshot PUT lama tidak relevan lagi.
        editPutSnapshotRef.current = null;
        editSavedRevisionRef.current = editDraftRevisionRef.current;
        setEditSavedRevision(editDraftRevisionRef.current);
        setEditIdentityUnresolved(null);
        editIdentityUnresolvedRef.current = null;
        // P2: jangan clear success bila dipanggil dari saveEditedOrder (sync).
        if (!preserveSuccess) setEditSuccess(null);
        editAmbiguousRef.current = false;
        setEditAmbiguous(false);
        setEditLoading(false);
        reportDirtyToParent();
        reportUnresolvedToParent();
        // Draft sudah sinkron dengan server - bersihkan sync warning bila ada.
        if (preserveSuccess) setEditSyncWarning(null);
        editServerSnapshotRef.current = {
          orderId,
          propertyId,
          orderNumber: String(order.order_number ?? ''),
          status: effectiveStatus,
          version,
          totalAmount: Number.isFinite(Number(order.total_amount)) ? (order.total_amount as number | string) : 0,
          guestName: typeof order.guest_name === 'string' ? order.guest_name : null,
          guestPhone: typeof order.guest_phone === 'string' ? order.guest_phone : null,
          tableNumber: typeof order.table_number === 'string' ? order.table_number : null,
          reservationId: order.reservation_id == null ? null : Number(order.reservation_id),
          epoch,
          draftRevision: draftRevisionAtStart,
          timestamp: Date.now(),
        };
        deferredResolve(true);
        return true;
      } catch (networkErr) {
        editServerSnapshotRef.current = null;
        if (isStale()) return false;
        if (preserveSuccess) {
          setEditSyncWarning('Gagal memuat ulang detail order (network error). Gunakan "Muat Ulang Detail".');
          flagUnresolvedAfterFailedSync();
        } else {
          setEditError('Gagal memuat detail order (network error). Coba lagi.');
        }
        setEditLoading(false);
        console.error('[PosWorkspace] loadOrderDetail network error:', networkErr);
        return false;
      } finally {
        deferredResolve(false);
        // P3c: GET selesai (sukses/gagal/network) → buka blokir simpan lanjutan.
        // Hanya pemilik epoch terbaru yang boleh membersihkan; respons basi
        // tidak boleh membuka blokir milik GET yang lebih baru.
        if (epoch === editDetailEpochRef.current) editDetailInFlightRef.current = false;
      }
    },
    [authFetch, propertyId, seedEditCartFromDetail, flagUnresolvedAfterFailedSync]
  );

  /**
   * POS-EDIT-1B.3: muat ulang detail order yang sedang di-view (untuk
   * ORDER_VERSION_CONFLICT). Menghapus conflict, melakukan GET ulang.
   * GUARD: PUT in-flight → tidak boleh GET (epoch race + state reset).
   */
  const reloadEditDetail = useCallback((): void => {
    if (editSubmittingRef.current) return;
    if (!editingOrder) return;
    setEditConflict(null);
    void loadOrderDetail(editingOrder.orderId);
  }, [editingOrder, loadOrderDetail]);

  /**
   * POS-EDIT-1B (taf1): muat detail order dari Riwayat, lalu pindah ke
   * register. State register tetap ter-mount saat Riwayat tampil,
   * sehingga draft CREATE tidak ter-reset.
   */
  const openEditOrderInRegister = (orderId: number): void => {
    if (editSubmittingRef.current || editSaving || editAmbiguousRef.current || editAmbiguous) {
      alert('Tunggu proses simpan/pembayaran order saat ini selesai sebelum membuka order lain.');
      return;
    }
    // Membuka kembali order yang SAMA yang sedang diedit: pertahankan draft
    // (jangan melakukan reseed diam-diam setelah dialog menyatakan draft dipertahankan).
    if (editingOrder !== null && editingOrder.orderId === orderId) {
      setActiveTab('register');
      return;
    }
    if (editingOrder !== null && editingOrder.orderId !== orderId && hasUnsavedEditChanges) {
      if (!window.confirm(`Ada perubahan draft yang belum disimpan pada order #${editingOrder.orderNumber}. Yakin ingin membuang draft dan membuka order lain?`)) {
        return;
      }
    }
    editPayIntentIdRef.current += 1;
    editPayPendingRef.current = false;
    setEditPayPending(false);
    setActiveTab('register');
    void loadOrderDetail(orderId);
  };

  useEffect(() => {
    if (initialEditOrderId != null && Number.isInteger(initialEditOrderId) && initialEditOrderId > 0 && propertyId !== null) {
      openEditOrderInRegister(initialEditOrderId);
      onConsumedInitialEditOrderId?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEditOrderId, propertyId]);

  const handleCopyOrderRef = useCallback((orderId: number, textToCopy: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(textToCopy);
    }
    setCopiedOrderId(orderId);
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(() => {
        setCopiedOrderId((prev) => (prev === orderId ? null : prev));
      }, 1500);
    }
  }, []);

  /**
   * saveEditedOrder() — PUT /api/pos/orders/:id dengan body dari
   * buildPosOrderEditPayload. Prasyarat:
   *  - editMode === 'edit' (bukan 'readonly')
   *  - editingOrder sudah dimuat (bukan null)
   *  - canEditPos === true
   *
   * POS-EDIT-1B.2.2: items[] FULL-REPLACE dari cart edit aktif:
   *  - buildEditItemsFromCart() mengembalikan undefined bila cart null/kosong
   *    -> items di-omit (tanpa perubahan item, seluruh item existing
   *    dipertahankan backend). Cart edit adalah sumber items[] bila tersedia.
   *  - Item existing: items[].id = pos_order_items.id (snapshot harga
   *    backend dipertahankan); notes/diskon existing WAJIB di-resend
   *    (full-replace, omit != preserve untuk field item).
   *  - Item baru: tanpa id (backend ambil harga DB saat INSERT).
   *  - items=[] DITOLAK oleh builder (throw) - cart edit kosong ->
   *    items di-omit, bukan dikirim sebagai array kosong.
   *  - unit_price TIDAK dikirim; field immutable TIDAK dikirim (builder reject).
   *  - expected_total TIDAK dikirim (preview memakai harga live untuk item
   *    baru; backend menjadi sumber kalkulasi final).
   *
   * Idempotency:
   *  - Key UUID baru dibuat HANYA saat siklus edit pertama (editIdempotencyRef null
   *    atau orderId berbeda) — key PUT TERPISAH dari key CREATE di
   *    order.idempotency_key (yang milik siklus create, bukan edit).
   *  - Retry identik memakai key & bodyJson yang SAMA (snapshot tersimpan).
   *  - 409 IDEMPOTENCY_KEY_CONFLICT → JANGAN otomatis ganti key; tampilkan pesan.
   *  - Network error / 5xx → ambiguous, snapshot DIPERTAHANKAN untuk retry identik.
   *
   * Error handling:
   *  - 409 ORDER_VERSION_CONFLICT → editConflict diisi (reload detail diperlukan).
   *  - 409 PRICING_TOTAL_CHANGED  → editError diisi, JANGAN simpan diam-diam;
   *    snapshot dibuang (ditolak definitif — order tidak bermutasi).
   *  - 409 ORDER_NOT_OPEN / FINANCIAL_LOCK → editMode='readonly', kunci editor;
   *    snapshot dibuang (order terminal — tidak akan bisa di-edit lagi).
   *  - 400/422 → editError pesan validasi aman; snapshot dibuang (validasi
   *    pre-DB, order tidak bermutasi).
   *  - 401/403 → hentikan operasi, kunci editor (izin tidak valid — retry
   *    identik tidak akan mengubah hasil authz).
   *  - 200 + json.data.order.version valid → update editingOrder.version,
   *    bersihkan conflict/error. JSON.stringify menghapus key undefined,
   *    sehingga payload metadata tanpa perubahan = tanpa field = tri-state
   *    preserved (bukan reset ke null).
   *  - 200 + shape MALFORMED → ambiguous: snapshot dipertahankan, retry
   *    identik ("Coba Lagi") akan men-trigger replay backend (key+fingerprint
   *    cocok → 200 replay, tanpa mutasi ulang).
   */
  const saveEditedOrder = useCallback(
    async (): Promise<boolean> => {
      if (editSubmittingRef.current || !editingOrder || propertyId === null) return false;
      if (editMode !== 'edit') return false; // readonly/create tidak boleh simpan
      if (!canEditPos) {
        setEditError('Anda tidak memiliki izin untuk mengedit order POS.');
        return false;
      }
      if (!authFetch) return false;
      // P3b: identitas item baru belum dapat dipastikan → JANGAN simpan
      // (mencegah menulis item dengan identitas salah / duplikat). Pesan dan
      // tombol pemulihan sudah ditampilkan di panel editor.
      if (editIdentityUnresolved !== null) return false;
      if (editIdentityUnresolvedRef.current !== null) return false;
      // P3c: GET sinkronisasi detail masih berjalan → identitas item tersimpan
      // belum dipastikan. Guard SINKRON (ref), tidak bergantung pada render
      // berikutnya yang menonaktifkan tombol.
      if (editDetailInFlightRef.current) return false;

      // ── Bangun payload dengan buildPosOrderEditPayload ────────────────────
      let bodyJson: string;
      let key: string;

      if (editIdempotencyRef.current?.orderId === editingOrder.orderId) {
        // ── RETRY IDENTIK: snapshot (key + bodyJson) dipertahankan ─────────
        // Sebelum memakai snapshot, periksa apakah state saat ini masih
        // IDENTIK dengan state yang snapshot di-representasikan.
        // Bila user mengubah cart/metadata setelah snapshot ambigu (5xx,
        // network error, 200 malformed), payload retry TIDAK BOLEH diam-diam
        // berganti — tampilkan peringatan dan tolak submit sampai reload.
        if (isEditSnapshotStale()) {
          setEditError(
            'Draft (cart atau metadata) telah berubah sejak snapshot terakhir. ' +
            'Muat ulang detail order untuk mulai siklus edit baru (key baru).'
          );
          setEditSaving(false);
          return false;
        }
        // Retry: pakai snapshot yang tersimpan (identik)
        key = editIdempotencyRef.current.key;
        bodyJson = editIdempotencyRef.current.bodyJson;
      } else {
        // Siklus baru: buat key UUID baru
        key = generateUUIDv4();
        try {
          // POS-EDIT-1B.2.2 — items[] FULL-REPLACE dari cart edit:
          //  - Item existing → items[].id = pos_order_items.id (snapshot
          //    harga backend dipertahankan; notes/diskon existing WAJIB
          //    di-resend, bukan di-omit — full-replace, bukan preserve).
          //  - Item baru → TANPA id (backend mengambil harga DB saat INSERT).
          //  - Semua item yang dipertahankan dikirim lengkap.
          //  - items=[] DITOLAK (builder throw; cart kosong = undefined).
          //  - unit_price TIDAK dikirim (backend sumber harga).
          //  - Field immutable (reservation_id, service_charge_enabled,
          //    tax_enabled) TIDAK dikirim (builder reject).
          const items = buildEditItemsFromCart();
          // expected_total: TIDAK dikirim — preview cart edit memakai harga
          // live untuk item baru, sedangkan backend memakai harga DB saat
          // INSERT. Selisih 1 rupiah → 409 PRICING_TOTAL_CHANGED. Backend
          // menjadi sumber kalkulasi final (keputusan POS-EDIT-1B.2.2).
          const payload = buildPosOrderEditPayload(
            {
              property_id: propertyId,
              expected_version: editingOrder.version,
              idempotency_key: key,
              items,
              // Metadata order: dibaca dari editMeta (draft edit lokal) bila
              // tersedia, fallback ke editingOrder (nilai GET detail original).
              // Tri-state: undefined = kolom tidak di-touch.
              table_number: editMeta?.tableNumber !== undefined
                ? (editMeta.tableNumber === '' ? null : editMeta.tableNumber)
                : editingOrder.tableNumber,
              guest_name: editMeta?.guestName !== undefined
                ? (editMeta.guestName === '' ? null : editMeta.guestName)
                : editingOrder.guestName,
              guest_phone: editMeta?.guestPhone !== undefined
                ? (editMeta.guestPhone === '' ? null : editMeta.guestPhone)
                : editingOrder.guestPhone,
              notes: editMeta?.orderNotes !== undefined
                ? (editMeta.orderNotes === '' ? null : editMeta.orderNotes)
                : editingOrder.orderNotes,
              discount_reason: editMeta?.discountReason !== undefined
                ? (editMeta.discountReason === '' ? null : editMeta.discountReason)
                : editingOrder.discountReason,
              // order_discount_type/value dari editMeta (form input)
              order_discount_type: editMeta?.orderDiscountType !== undefined
                ? (editMeta.orderDiscountType === '' || (editMeta.orderDiscountInput ?? '').trim() === ''
                    ? null
                    : editMeta.orderDiscountType as 'NOMINAL' | 'PERCENT')
                : editingOrder.orderDiscountType,
              order_discount_value: editMeta?.orderDiscountInput !== undefined
                ? (() => {
                    const v = editMeta.orderDiscountInput.trim();
                    if (v === '') return null;
                    const n = Number(v);
                    return Number.isSafeInteger(n) && n >= 0 ? n : null;
                  })()
                : editingOrder.orderDiscountValue,
              service_charge_enabled:
                editMeta?.svcEnabled !== undefined && editMeta.svcEnabled !== editingOrder.svcSnapshotEnabled
                  ? editMeta.svcEnabled
                  : undefined,
              tax_enabled:
                editMeta?.taxEnabled !== undefined && editMeta.taxEnabled !== editingOrder.taxSnapshotEnabled
                  ? editMeta.taxEnabled
                  : undefined,
            },
            canDiscountPos
          );
          bodyJson = JSON.stringify(payload);
        } catch (err) {
          setEditError(err instanceof Error ? err.message : 'Payload edit tidak valid.');
          return false;
        }
        // POS-EDIT-1B (P3b): snapshot identitas — isi draft yang BENAR-BENAR
        // dikirim PUT ini (localId per baris) + id item yang sudah dikenal
        // SEBELUM PUT. Dipakai saat GET sinkronisasi menyusul untuk mengaitkan
        // item baru hasil PUT ke pos_order_items.id tanpa menebak dari menu.
        // Retry identik memakai snapshot ini juga (body tidak dibangun ulang).
        const knownIds = new Set<number>();
        for (const it of editingOrder.items ?? []) knownIds.add(it.posOrderItemId);
        for (const line of editCart ?? []) {
          if (line.orderItemId !== undefined) knownIds.add(line.orderItemId);
        }
        editPutSnapshotRef.current = {
          orderId: editingOrder.orderId,
          entries: (editCart ?? []).map((line) => {
            const hasItemDiscount = line.discount_type !== null && line.discount_value !== null;
            return {
              localId: line.localId,
              menuItemId: line.menuItemId,
              orderItemId: line.orderItemId,
              notes: line.notes,
              discount_type: hasItemDiscount ? line.discount_type : null,
              discount_value: hasItemDiscount ? line.discount_value : null,
            };
          }),
          knownIds: [...knownIds],
        };
        editIdempotencyRef.current = { key, bodyJson, orderId: editingOrder.orderId };
      }

      // Revision draft yang benar-benar dikirim (bukan revision saat respons
      // datang): perubahan draft selama PUT tetap dihitung "belum tersimpan".
      const submittedRevision = editDraftRevisionRef.current;

      editSubmittingRef.current = true;
      setEditSaving(true);
      // POS-EDIT-1B (taf2): notifikasi parent request mutatif in-flight.
      reportPendingToParent();

      try {
        const res = await authFetch(`/api/pos/orders/${editingOrder.orderId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: bodyJson,
        });

        if (res.status === 200) {
          const json = await res.json().catch(() => null as unknown as Record<string, unknown>);
          const d = json?.data as
            | { order?: { id?: number; total_amount?: number; version?: number }; replayed?: boolean }
            | undefined;
          const newVersion = Number(d?.order?.version ?? editingOrder.version);
          if (Number(d?.order?.id) === editingOrder.orderId && Number.isInteger(newVersion)) {
            // Sukses: update version, bersihkan conflict/error.
            setEditingOrder((prev) =>
              prev ? { ...prev, version: newVersion } : prev
            );
            if (editingOrderRef.current && editingOrderRef.current.orderId === editingOrder.orderId) {
              editingOrderRef.current = { ...editingOrderRef.current, version: newVersion };
            }
            setEditError(null);
            setEditConflict(null);
            editConflictRef.current = null;
            setEditSaving(false);
            // POS-EDIT-1B.3: catat sukses + versi server; hapus flag ambigu.
            setEditSuccess({
              total_amount: Number(d?.order?.total_amount ?? 0),
              version: newVersion,
              orderNumber: editingOrder.orderNumber,
            });
            editAmbiguousRef.current = false;
            setEditAmbiguous(false);
            // P3b: draft yang barusan dikirim = kondisi tersimpan. Bila draft
            // berubah lagi setelah ini (termasuk selama PUT), revision menjadi
            // lebih besar → UI menawarkan "Simpan Perubahan" pada order yang
            // sama tanpa menghapus status PUT sukses.
            editSavedRevisionRef.current = submittedRevision;
            setEditSavedRevision(submittedRevision);
            setEditIdentityUnresolved(null);
            editIdentityUnresolvedRef.current = null;
            reportUnresolvedToParent();
            reportDirtyToParent();
            // POS-EDIT-1B.4: notifikasi parent sekali — refresh daftar POS orders
            // + bump refresh panel reservasi scoped. TIDAK memanggil onOpenCashPayment.
            onOrderEdited?.({
              orderId: editingOrder.orderId,
              orderNumber: editingOrder.orderNumber,
              total_amount: Number(d?.order?.total_amount ?? 0),
              version: newVersion,
              reservationId: editingOrder.reservationId,
            });
            // POS-EDIT-1B.5: refresh daftar Riwayat Order PosWorkspace
            // (fetchOperationsData di App, punya isStale race guard —
            // respons lama diabaikan bila properti berganti / request lebih baru).
            // TIDAK dipanggil pada path 4xx/5xx/network/200-malformed.
            onRefresh?.();
            // POS-EDIT-1B (P2 — server authoritative sync):
            // Respons PUT hanya memuat {order:{id,total_amount,version}, replayed}
            // — TIDAK memuat items[]. Untuk menyinkronkan editCart/quantity/total
            // dengan state server, panggil loadOrderDetail (GET detail) secara
            // fire-and-forget. Bila GET gagal, PUT tetap dianggap berhasil:
            // kegagalan dilaporkan lewat editSyncWarning (bukan editError),
            // sehingga banner sukses PUT tetap tampil.
            // P3: loadOrderDetail menolak menimpa draft yang berubah selama GET.
            void loadOrderDetail(editingOrder.orderId, true);
            // Siklus edit selesai — buang snapshot; submit berikutnya
            // memakai key UUID baru (siklus baru), bukan replay.
            editIdempotencyRef.current = null;
            return true;
          }
          // Sukses tapi shape tidak valid → ambiguous, pertahankan snapshot.
          setEditError('Server membalas sukses tetapi data order tidak lengkap. Gunakan "Coba Lagi".');
          editAmbiguousRef.current = true;
          setEditAmbiguous(true);
          reportUnresolvedToParent();
          setEditSaving(false);
          return false;
        }

        if (res.status === 409) {
          const errJson = await res.json().catch(() => ({} as Record<string, unknown>));
          const code = String((errJson as { code?: string }).code ?? '');
          const msg = String((errJson as { message?: string }).message ?? '');
          if (code === 'ORDER_VERSION_CONFLICT') {
            // Perlu reload detail — kunci editor sampai reload.
            const conflictObj = { code, message: msg || 'Versi order sudah berubah. Muat ulang detail.' };
            editConflictRef.current = conflictObj;
            setEditConflict(conflictObj);
            setEditError(null);
            editAmbiguousRef.current = false;
            setEditAmbiguous(false);
            reportUnresolvedToParent();
            setEditSaving(false);
            return false;
          }
          if (code === 'PRICING_TOTAL_CHANGED') {
            // Jangan simpan diam-diam — tampilkan perbedaan total.
            setEditError(msg || 'Total order berubah. Periksa kembali harga properti.');
            editConflictRef.current = null;
            setEditConflict(null);
            // Buang snapshot: pengajuan definitif ditolak, boleh submit ulang.
            editIdempotencyRef.current = null;
            editAmbiguousRef.current = false;
            setEditAmbiguous(false);
            reportUnresolvedToParent();
            setEditSaving(false);
            return false;
          }
          if (code === 'IDEMPOTENCY_KEY_CONFLICT') {
            // Jangan otomatis ganti key — snapshot dipertahankan untuk retry identik.
            setEditError(msg || 'Idempotency key sudah dipakai untuk payload berbeda. Gunakan siklus edit baru.');
            editConflictRef.current = null;
            setEditConflict(null);
            setEditSaving(false);
            return false;
          }
          if (code === 'ORDER_NOT_OPEN' || code === 'FINANCIAL_LOCK') {
            // Kunci editor permanen (order sudah terminal / financial lock).
            editModeRef.current = 'readonly';
            setEditMode('readonly');
            setEditError(msg || 'Order tidak dapat diedit (status berubah / terkunci).');
            editConflictRef.current = null;
            setEditConflict(null);
            editIdempotencyRef.current = null;
            editAmbiguousRef.current = false;
            setEditAmbiguous(false);
            reportUnresolvedToParent();
            setEditSaving(false);
            return false;
          }
          // 409 lain (definitif — ditolak server, order tidak bermutasi):
          // buang snapshot agar submit berikutnya memakai key baru.
          setEditError(msg || `Konflik (HTTP 409). ${code}`);
          editIdempotencyRef.current = null;
          editAmbiguousRef.current = false;
          setEditAmbiguous(false);
          reportUnresolvedToParent();
          setEditSaving(false);
          return false;
        }

        if (res.status === 400 || res.status === 422) {
          const errJson = await res.json().catch(() => ({} as Record<string, unknown>));
          const msg = String((errJson as { message?: string }).message ?? 'Data tidak valid.');
          setEditError(msg);
          // Buang snapshot: ditolak definitif, boleh submit ulang dengan key baru.
          editIdempotencyRef.current = null;
          editAmbiguousRef.current = false;
          setEditAmbiguous(false);
          reportUnresolvedToParent();
          setEditSaving(false);
          return false;
        }

        if (res.status === 401 || res.status === 403) {
          const errJson = await res.json().catch(() => ({} as Record<string, unknown>));
          const msg = String((errJson as { message?: string }).message ?? 'Akses ditolak.');
          setEditError(msg);
          // Kunci editor: izin tidak valid, jangan retry.
          editModeRef.current = 'readonly';
          setEditMode('readonly');
          editIdempotencyRef.current = null;
          setEditSaving(false);
          return false;
        }

        if (res.status >= 500) {
          // 5xx → ambiguous: hasil tidak pasti, snapshot DIPERTAHANKAN.
          const errJson = await res.json().catch(() => ({} as Record<string, unknown>));
          const msg = String((errJson as { message?: string }).message ?? `Server error (HTTP ${res.status}).`);
          setEditError(msg + ' Snapshot dipertahankan — gunakan "Coba Lagi" untuk retry identik.');
          // POS-EDIT-1B.3: tandai ambiguous agar UI menampilkan "Coba Lagi".
          editAmbiguousRef.current = true;
          setEditAmbiguous(true);
          reportUnresolvedToParent();
          setEditSaving(false);
          return false;
        }

        // 4xx lain (mis. 404 order tidak ditemukan)
        const errJson = await res.json().catch(() => ({} as Record<string, unknown>));
        const msg = String((errJson as { message?: string }).message ?? `Gagal menyimpan (HTTP ${res.status}).`);
        setEditError(msg);
        editIdempotencyRef.current = null;
        editAmbiguousRef.current = false;
        setEditAmbiguous(false); // error definitif: hapus flag ambigu
        reportUnresolvedToParent();
        setEditSaving(false);
        return false;
      } catch (networkErr) {
        editServerSnapshotRef.current = null;
        // Network error → ambiguous, snapshot DIPERTAHANKAN.
        setEditError('Network error saat menyimpan. Snapshot dipertahankan — gunakan "Coba Lagi".');
        editAmbiguousRef.current = true;
        setEditAmbiguous(true);
        reportUnresolvedToParent();
        setEditSaving(false);
        console.error('[PosWorkspace] saveEditedOrder network error:', networkErr);
        return false;
      } finally {
        editSubmittingRef.current = false;
        if (editSaving) setEditSaving(false);
        // POS-EDIT-1B (taf2): PUT selesai — hapus request pending.
        reportPendingToParent();
      }
    },
    [editMode, editingOrder, propertyId, canEditPos, canDiscountPos, authFetch, editSaving, editMeta, editCart, editIdentityUnresolved, onOrderEdited, onRefresh, buildEditItemsFromCart, loadOrderDetail, onRequestPending]
  );
  /**
   * POS-EDIT-1B (taf2): simpan draft EDIT (bila masih ada perubahan),
   * lalu buka modal pembayaran. Context dibangun dari state server terbaru
   * yang dikonfirmasi eksplisit via await, bukan membaca closure lama.
   */
  const handleEditPay = useCallback(async (): Promise<void> => {
    // 1. Guard sinkron anti double-click
    if (editPayPendingRef.current) return;

    // 2. Pre-await validation
    const currentOrder = editingOrderRef.current;
    if (!currentOrder) return;
    if (editModeRef.current !== 'edit') return;
    if (propertyIdRef.current === null || propertyIdRef.current === undefined) return;
    if (!canEditPos) return;
    if (currentOrder.status !== 'OPEN') return;
    if (editSubmittingRef.current) return;
    if (editDetailInFlightRef.current) return;
    if (editIdentityUnresolvedRef.current !== null) return;
    if (editConflictRef.current !== null) return;
    if (editAmbiguousRef.current) return;

    const targetOrderId = currentOrder.orderId;
    const targetPropertyId = propertyIdRef.current;
    const initialRevision = editDraftRevisionRef.current;
    const isDirty = hasUnsavedEditChanges;
    const payIntentId = ++editPayIntentIdRef.current;

    editPayPendingRef.current = true;
    setEditPayPending(true);

    try {
      if (isDirty) {
        // Draft kotor: simpan draft (PUT) terlebih dahulu
        const saveOk = await saveEditedOrder();
        if (!saveOk || editPayIntentIdRef.current !== payIntentId) return;

        // saveEditedOrder memicu loadOrderDetail(..., true) pasca-PUT.
        // Await promise sinkronisasi secara eksplisit (tanpa polling timer).
        const syncPromise = editDetailPromiseRef.current;
        const syncOk = syncPromise ? await syncPromise : false;
        if (!syncOk || editPayIntentIdRef.current !== payIntentId) return;
      } else {
        // Draft bersih: muat snapshot server terverifikasi untuk order & property ini
        const getOk = await loadOrderDetail(targetOrderId, true);
        if (!getOk || editPayIntentIdRef.current !== payIntentId) return;
      }

      // Validasi post-await (lifecycle, session, property, order, revisi, conflict, status)
      if (editPayIntentIdRef.current !== payIntentId) return;
      if (editModeRef.current !== 'edit') return;
      const latestOrder = editingOrderRef.current;
      if (!latestOrder || latestOrder.orderId !== targetOrderId) return;
      if (propertyIdRef.current !== targetPropertyId) return;
      // Perubahan draft baru selama await membatalkan niat pembayaran
      if (editDraftRevisionRef.current !== initialRevision) return;
      if (latestOrder.status !== 'OPEN') return;
      if (appliedPaidOrderIdRef.current === targetOrderId || localPaidOrderId === targetOrderId) return;
      if (editIdentityUnresolvedRef.current !== null) return;
      if (editConflictRef.current !== null) return;
      if (editAmbiguousRef.current) return;

      // Validasi snapshot server otoritatif
      const snap = editServerSnapshotRef.current;
      if (!snap || snap.orderId !== targetOrderId || snap.propertyId !== targetPropertyId) return;
      if (snap.status !== 'OPEN') return;

      const totalAmountStr = String(snap.totalAmount ?? '').trim();
      const totalAmountNum = Number(totalAmountStr);
      if (!totalAmountStr || !Number.isFinite(totalAmountNum) || totalAmountNum <= 0) return;

      // Bangun context pembayaran dari snapshot server terbaru
      const ctx: PosPayCashOrderContext = {
        propertyId: targetPropertyId,
        orderId: targetOrderId,
        orderNumber: snap.orderNumber,
        totalAmount: totalAmountStr,
        guestName: snap.guestName,
        reservationId: snap.reservationId,
      };

      // Context EDIT tidak boleh menimpa payCtxRef CREATE!
      // Status tidak diubah menjadi PAID hanya karena modal dibuka.
      onOpenCashPayment?.(ctx);
    } finally {
      if (editPayIntentIdRef.current === payIntentId) {
        editPayPendingRef.current = false;
        setEditPayPending(false);
      }
    }
  }, [canEditPos, hasUnsavedEditChanges, saveEditedOrder, loadOrderDetail, onOpenCashPayment, localPaidOrderId]);

  // Effect: signal pembayaran dari App — bila cocok saveResult.order
  // (propertyId EKSAK + orderId EKSAK), tandai order lokal sebagai PAID.
  // Hanya berlaku SATU KALI per order (appliedPaidOrderIdRef).
  useEffect(() => {
    if (!paidOrderId) return;
    // Jangan terapkan dua kali untuk order yang sama.
    if (appliedPaidOrderIdRef.current === paidOrderId.orderId) return;

    const sr = saveResult;
    if (
      sr?.ok &&
      sr.order &&
      sr.order.id === paidOrderId.orderId &&
      // propertyId harus cocok EKSAK (null TIDAK diterima sebagai kecocokan)
      propertyId != null &&
      paidOrderId.propertyId === propertyId &&
      // Jangan buat objek saveResult baru bila sudah PAID
      sr.order.status !== 'PAID'
    ) {
      setLocalPaidOrderId(sr.order.id);
      appliedPaidOrderIdRef.current = sr.order.id;
      setSaveResult({
        ok: true,
        message: `Order ${sr.order.order_number} LUNAS (pembayaran terverifikasi).`,
        order: { ...sr.order, status: 'PAID' },
      });
      return;
    }

    // POS-EDIT-1B (taf2): Branch 2 — order dari Riwayat (propertyId/orderId cocok).
    // Kunci mutasi + sembunyikan Bayar setelah PAID terverifikasi.
    if (
      propertyId != null &&
      paidOrderId.propertyId === propertyId &&
      editingOrder !== null &&
      editingOrder.orderId === paidOrderId.orderId &&
      editingOrder.status !== 'PAID'
    ) {
      setLocalPaidOrderId(paidOrderId.orderId);
      appliedPaidOrderIdRef.current = paidOrderId.orderId;
      if (editingOrderRef.current && editingOrderRef.current.orderId === paidOrderId.orderId) {
        editingOrderRef.current = { ...editingOrderRef.current, status: 'PAID' };
      }
      setEditingOrder((prev) =>
        prev && prev.orderId === paidOrderId.orderId
          ? { ...prev, status: 'PAID' }
          : prev
      );
      editModeRef.current = 'readonly';
      setEditMode('readonly');
      if (editServerSnapshotRef.current?.orderId === paidOrderId.orderId) {
        editServerSnapshotRef.current.status = 'PAID';
      }
      editPayIntentIdRef.current += 1;
      if (editPayPendingRef.current) {
        editPayPendingRef.current = false;
        setEditPayPending(false);
      }
    }
  }, [paidOrderId, saveResult, propertyId, editingOrder]);

  // ── Inisialisasi identitas dari reservasi (hanya saat draft baru) ─────────
  // guestNameInitial mengisi ulang field "Nama Tamu" HANYA saat:
  //   - cart kosong (draft baru, belum ada item)
  //   - snapshot null (tidak ada pengajuan pending/unresolved)
  //   - tidak sedang saving (request tidak in-flight)
  // Nomor kamar & reservation_id TIDAK mengisi field meja/guest; mereka
  // hanya ditampilkan sebagai identitas di header. Jika kondisi di atas
  // tidak terpenuhi, nilai lama dipertahankan agar draft & snapshot tidak
  // berubah.
  useEffect(() => {
    if (guestNameInitial != null && cart.length === 0 && idempotencySnapshotRef.current === null && !saving) {
      setGuestName(guestNameInitial);
    }
  }, [guestNameInitial]);

  // ── Load pricing settings saat propertyId tersedia ─────────────────────────
  // 1. Fetch GET /api/pos/pricing-settings?property_id=<id>.
  // 2. Default svcToggleOn / taxToggleOn mengikuti properti.
  // 3. Bila fetch gagal → status 'error', jangan asumsikan OFF permanen;
  //    cegah submit dengan expected_total (tidak dapat dipercaya).
  // 4. Epoch guard: discard response bila propertyId sudah berubah.
  // fetchPricingSettings dipanggil dari useEffect (propertyId berubah) DAN
  // dari tombol "Muat Ulang" saat pricing status 'error' — logika sama,
  // hanya pemicu berbeda.
  const fetchPricingSettings = useCallback(async (isRefetch = false) => {
    if (propertyId === null) {
      setPricingSettings({ status: 'ready', data: { service_charge_enabled: false, service_charge_percent: 0, tax_enabled: false, tax_percent: 0 } });
      return;
    }
    const epoch = ++pricingFetchEpochRef.current;
    const cached = !isRefetch ? readCachedPricingSettings(propertyId) : null;
    if (cached) {
      setPricingSettings({ status: 'ready', data: cached });
    } else {
      setPricingSettings({ status: 'loading' });
    }
    try {
      const res = await authenticatedFetch(
        `/api/pos/pricing-settings?property_id=${propertyId}`,
      );
      if (epoch !== pricingFetchEpochRef.current) return;
      if (!res.ok) {
        if (cached) return; // tetap gunakan cache jika background refresh gagal
        const errJson = await res.json().catch(() => ({}));
        setPricingSettings({
          status: 'error',
          message: errJson.message || `Gagal memuat pengaturan pricing (HTTP ${res.status})`,
        });
        return;
      }
      const json = await res.json();
      if (epoch !== pricingFetchEpochRef.current) return;
      const data = json?.data;
      const settings: PosPricingSettings = {
        service_charge_enabled: typeof data?.service_charge_enabled === 'boolean' ? data.service_charge_enabled : false,
        service_charge_percent: Number(data?.service_charge_percent) || 0,
        tax_enabled: typeof data?.tax_enabled === 'boolean' ? data.tax_enabled : false,
        tax_percent: Number(data?.tax_percent) || 0,
      };
      writeCachedPricingSettings(propertyId, settings);
      setPricingSettings({ status: 'ready', data: settings });
      // Sinkronkan toggle ke master flag properti:
      // - isRefetch=true (setelah 400 pricing / tombol Muat Ulang) →
      //   SELALU sinkronkan, bahkan saat cart berisi — nilai toggle lama
      //   bisa stale (properti svc/tax ON→OFF di tengah draft aktif).
      // - Initial load (isRefetch=false) → sinkronkan HANYA saat draft kosong.
      const shouldSyncToggles = isRefetch
        ? (!draftLocked && !submittingRef.current && !idempotencySnapshotRef.current?.unresolved)
        : (cart.length === 0 && !idempotencySnapshotRef.current && !saving);
      if (shouldSyncToggles) {
        setSvcToggleOn(settings.service_charge_enabled);
        setTaxToggleOn(settings.tax_enabled);
      }
    } catch (err: unknown) {
      if (epoch !== pricingFetchEpochRef.current) return;
      if (cached) return;
      setPricingSettings({
        status: 'error',
        message: err instanceof Error ? err.message : 'Gagal memuat pengaturan pricing.',
      });
    }
  }, [propertyId, authenticatedFetch]);
  useEffect(() => {
    if (propertyId === null) {
      setPricingSettings({ status: 'ready', data: { service_charge_enabled: false, service_charge_percent: 0, tax_enabled: false, tax_percent: 0 } });
      return;
    }
    if (authFetch) {
      // Initial load (isRefetch=false): toggle hanya sinkron saat draft kosong.
      void fetchPricingSettings(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  // ── Fetch stock locations untuk default gudang stok POS (wajib RCP) ──
  useEffect(() => {
    if (propertyId === null) {
      setStockLocationId('');
      return;
    }
    const fetcher = authFetch ?? authenticatedFetch;
    if (!fetcher) return;
    const epoch = ++stockLocFetchEpochRef.current;
    fetcher(`/api/pos/stock-locations?property_id=${propertyId}`)
      .then(res => res.ok ? res.json() : null)
      .then(json => {
        if (epoch !== stockLocFetchEpochRef.current) return;
        // Backend returns { data: { property_id, locations: [...] } } or { data: [...] }
        const raw = Array.isArray(json?.data?.locations) ? json.data.locations
          : Array.isArray(json?.data) ? json.data
          : Array.isArray(json) ? json
          : [];
        const locRank = (loc: { code?: string; name?: string; location_type?: string }): number => {
          const codeUp = String(loc.code || '').trim().toUpperCase();
          const nameUp = String(loc.name || '').trim().toUpperCase();
          if (codeUp === 'RCP') return 0;
          if (nameUp.startsWith('RECEPTION') || nameUp.startsWith('RCP')) return 1;
          switch (String(loc.location_type || '').toUpperCase()) {
            case 'POS_OUTLET': return 2;
            case 'WAREHOUSE': return 3;
            case 'BAR': return 4;
            case 'KITCHEN': return 5;
            case 'HK_PANTRY': return 6;
            case 'ROOM_MINIBAR': return 7;
            default: return 8;
          }
        };
        const activeLocs = raw
          .filter((l: any) => l.is_active)
          .map((l: any) => ({
            id: Number(l.id),
            name: l.name || '',
            code: l.code || '',
            location_type: l.location_type || '',
            is_active: Boolean(l.is_active),
          }))
          .sort((a: any, b: any) => {
            const diff = locRank(a) - locRank(b);
            return diff !== 0 ? diff : a.id - b.id;
          });
        setStockLocationId((prev) => {
          if (prev && activeLocs.some((l: any) => String(l.id) === prev)) return prev;
          return activeLocs.length > 0 ? String(activeLocs[0].id) : '';
        });
      })
      .catch(() => { /* silent — non-critical, dropdown hanya tampil kosong */ });
  }, [propertyId, authFetch]);

  // Draft baru (cart dikosongkan setelah sukses, lalu user mulai memilih lagi)
  // → siklus pengajuan baru: snapshot/ambiguitas lama tidak berlaku lagi.
  // Reset toggle ke default properti saat draft baru dimulai.
  useEffect(() => {
    if (cart.length > 0 && saveResult?.ok) {
      setSaveResult(null);
      ambiguousRef.current = false;
      setAmbiguous(false);
      idempotencySnapshotRef.current = null;
      if (pricingSettings.status === 'ready') {
        setSvcToggleOn(pricingSettings.data.service_charge_enabled);
        setTaxToggleOn(pricingSettings.data.tax_enabled);
      }
    }
  }, [cart.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Notifikasi parent saat status dirty CREATE atau EDIT berubah (untuk guard close modal / pindah properti).
  useEffect(() => {
    const createDirty = cart.length > 0;
    const editDirty = editingOrder !== null && editDraftRevision > (editSavedRevision ?? 0);
    onCartChange?.(createDirty || editDirty);
  }, [cart, editingOrder, editDraftRevision, editSavedRevision, onCartChange]);

  // Notifikasi request mutatif in-flight gabungan (CREATE + EDIT) ke parent.
  useEffect(() => {
    const isPending = Boolean(saving || editSaving || submittingRef.current || editSubmittingRef.current);
    onRequestPending?.(isPending);
  }, [saving, editSaving, onRequestPending]);

  // Notifikasi status unresolved/ambigu gabungan (CREATE + EDIT) ke parent.
  // Parent memakai ref sinkron: saat unresolved, close/property-switch yang
  // membuang snapshot harus dicegah; Retry tetap bisa digunakan.
  useEffect(() => {
    const isUnresolved = Boolean(
      ambiguous ||
      idempotencySnapshotRef.current?.unresolved === true ||
      editAmbiguous ||
      editAmbiguousRef.current
    );
    onUnresolvedChange?.(isUnresolved);
  }, [ambiguous, editAmbiguous, onUnresolvedChange]);

  const [livePosMenu, setLivePosMenu] = useState<PosMenuItem[] | null>(null);
  const [liveFinishedCategories, setLiveFinishedCategories] = useState<string[] | null>(null);
  const [variantPickerItem, setVariantPickerItem] = useState<PosMenuItem | null>(null);

  // ── CRM Guest Autocomplete, Member Tier & Loyalty Points in POS ────────────
  const [crmGuests, setCrmGuests] = useState<Guest[]>([]);
  const [posLoyaltySettings, setPosLoyaltySettings] = useState<PropertyLoyaltySettings | null>(null);
  const [selectedCrmGuest, setSelectedCrmGuest] = useState<Guest | null>(null);
  const [showGuestSuggest, setShowGuestSuggest] = useState<boolean>(false);
  const [showEditGuestSuggest, setShowEditGuestSuggest] = useState<boolean>(false);
  const [posPointsToRedeem, setPosPointsToRedeem] = useState<number>(0);
  const [posRedeemPointsInput, setPosRedeemPointsInput] = useState<string>('');

  const fetchPosCrmData = useCallback(() => {
    if (propertyId === null) return;
    const fetcher = authFetch ?? authenticatedFetch;
    Promise.resolve(fetcher(`/api/guests?property_id=${propertyId}&limit=1000`))
      .then(async (res) => {
        if (!res || !res.ok || typeof res.json !== 'function') return;
        const json = await res.json().catch(() => null);
        if (Array.isArray(json?.data)) {
          setCrmGuests(json.data as Guest[]);
        }
      })
      .catch(() => {});
    Promise.resolve(fetcher(`/api/guests/loyalty-settings?property_id=${propertyId}`))
      .then(async (res) => {
        if (!res || !res.ok || typeof res.json !== 'function') return;
        const json = await res.json().catch(() => null);
        if (json?.data) {
          setPosLoyaltySettings(json.data as PropertyLoyaltySettings);
        }
      })
      .catch(() => {});
  }, [propertyId, authFetch]);

  useEffect(() => {
    fetchPosCrmData();
  }, [fetchPosCrmData]);

  const effectivePosGuestQuery = useMemo(() => {
    if (pickedGuest?.guest_name) return pickedGuest.guest_name.trim();
    if (reservationId !== null && guestNameInitial) return guestNameInitial.trim();
    return guestName.trim();
  }, [pickedGuest, reservationId, guestNameInitial, guestName]);

  const activeCrmGuest = useMemo<Guest | null>(() => {
    if (crmGuests.length === 0) return null;
    const qLower = effectivePosGuestQuery.toLowerCase();
    if (!qLower) return null;
    if (selectedCrmGuest && selectedCrmGuest.full_name?.trim().toLowerCase() === qLower) {
      return crmGuests.find((g) => g.id === selectedCrmGuest.id) ?? selectedCrmGuest;
    }
    return crmGuests.find((g) => g.full_name?.trim().toLowerCase() === qLower) ?? null;
  }, [crmGuests, effectivePosGuestQuery, selectedCrmGuest]);

  const crmGuestSuggestions = useMemo<Guest[]>(() => {
    const q = guestName.trim().toLowerCase();
    if (!q || crmGuests.length === 0) return [];
    const startsWith: Guest[] = [];
    const includes: Guest[] = [];
    for (const g of crmGuests) {
      const name = String(g.full_name || '').trim().toLowerCase();
      const phone = String(g.phone || '').trim().toLowerCase();
      const code = String(g.guest_code || '').trim().toLowerCase();
      if (name.startsWith(q) || name.split(/\s+/).some((w) => w.startsWith(q))) {
        startsWith.push(g);
      } else if (name.includes(q) || phone.includes(q) || code.includes(q)) {
        includes.push(g);
      }
    }
    return [...startsWith, ...includes].slice(0, 8);
  }, [crmGuests, guestName]);

  const editCrmGuestSuggestions = useMemo<Guest[]>(() => {
    const q = (editMeta?.guestName ?? '').trim().toLowerCase();
    if (!q || crmGuests.length === 0) return [];
    const startsWith: Guest[] = [];
    const includes: Guest[] = [];
    for (const g of crmGuests) {
      const name = String(g.full_name || '').trim().toLowerCase();
      const phone = String(g.phone || '').trim().toLowerCase();
      const code = String(g.guest_code || '').trim().toLowerCase();
      if (name.startsWith(q) || name.split(/\s+/).some((w) => w.startsWith(q))) {
        startsWith.push(g);
      } else if (name.includes(q) || phone.includes(q) || code.includes(q)) {
        includes.push(g);
      }
    }
    return [...startsWith, ...includes].slice(0, 8);
  }, [crmGuests, editMeta?.guestName]);

  const activeEditCrmGuest = useMemo<Guest | null>(() => {
    const q = (editMeta?.guestName ?? '').trim().toLowerCase();
    if (!q || crmGuests.length === 0) return null;
    return crmGuests.find((g) => g.full_name?.trim().toLowerCase() === q) ?? null;
  }, [crmGuests, editMeta?.guestName]);

  useEffect(() => {
    setLivePosMenu(null);
    setLiveFinishedCategories(null);
  }, [posMenu]);

  useEffect(() => {
    if (propertyId === null) return;
    let cancelled = false;
    const fetcher = authFetch ?? authenticatedFetch;
    Promise.resolve(fetcher(`/api/pos/menu?property_id=${propertyId}`))
      .then(async (res) => {
        if (!res || !res.ok || typeof res.json !== 'function') return;
        const json = await res.json().catch(() => null);
        if (cancelled || json?.status !== 'OK') return;
        const rawItems = Array.isArray(json.data?.items) ? (json.data.items as PosMenuItem[]) : null;
        const rawCats = Array.isArray(json.data?.categories) ? (json.data.categories as Array<{ name?: string; product_type?: string | null }>) : null;
        if (rawItems) setLivePosMenu(rawItems);
        if (rawCats) {
          const fgCats = rawCats
            .filter((c) => !c.product_type || String(c.product_type).trim().toUpperCase() === 'FINISHED_GOOD')
            .map((c) => String(c.name ?? '').trim())
            .filter(Boolean);
          setLiveFinishedCategories(fgCats);
        }
      })
      .catch(() => {
        // Fallback ke prop posMenu jika fetch gagal atau di unit test
      });
    return () => {
      cancelled = true;
    };
  }, [propertyId, posMenu, authFetch]);

  const effectivePosMenu = livePosMenu ?? posMenu;

  const sellablePosMenu = useMemo(() => {
    return effectivePosMenu.filter(isSellablePosMenuItem);
  }, [effectivePosMenu]);

  const categories = useMemo(() => {
    if (liveFinishedCategories && liveFinishedCategories.length > 0) {
      const usedInFinishedGoods = new Set<string>();
      sellablePosMenu.forEach((m) => {
        if (m.category_name) usedInFinishedGoods.add(m.category_name);
      });
      const ordered = liveFinishedCategories.filter((c) => usedInFinishedGoods.has(c) || liveFinishedCategories.includes(c));
      return Array.from(new Set(ordered));
    }
    const set = new Set<string>();
    sellablePosMenu.forEach((m) => {
      const catType = m.category_product_type ? String(m.category_product_type).trim().toUpperCase() : 'FINISHED_GOOD';
      if (m.category_name && catType === 'FINISHED_GOOD') {
        set.add(m.category_name);
      }
    });
    return Array.from(set);
  }, [sellablePosMenu, liveFinishedCategories]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sellablePosMenu.filter((item) => {
      const matchSearch =
        q === '' ||
        item.name.toLowerCase().includes(q) ||
        (item.item_code && item.item_code.toLowerCase().includes(q)) ||
        (item.barcode && item.barcode.toLowerCase().includes(q));
      const matchCat = selectedCategory === 'ALL' || item.category_name === selectedCategory;
      return matchSearch && matchCat;
    });
  }, [sellablePosMenu, searchQuery, selectedCategory]);

  /**
   * Draft terkunci saat request pending (`saving`/`busy`) ATAU hasil ambigu —
   * mutasi item/qty/hapus/meja/nama dilarang agar payload yang di-replay
   * (snapshot) tetap identik dengan draft di layar.
   * `busy` (parent) mengunci mutasi draft tetapi TIDAK memblokir Retry —
   * Retry hanya dicek oleh `saving` (request in-flight sendiri).
   */
  const draftLocked = saving || busy || ambiguous;

  const addToCart = (item: PosMenuItem) => {
    if (!isSellablePosMenuItem(item)) return;
    if (draftLocked || submittingRef.current || idempotencySnapshotRef.current?.unresolved) return;
    const targetKey = getCartLineKey(item);
    setCart((prev) => {
      const idx = prev.findIndex((p) => getCartLineKey(p.item) === targetKey);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [...prev, { item, qty: 1 }];
    });
  };

  const handleCatalogItemClick = (item: PosMenuItem) => {
    const isEditSession = editMode !== 'create' && editingOrder !== null;
    if (isEditSession) {
      if (!canMutateEditDraft()) return;
    } else {
      if (draftLocked || submittingRef.current || idempotencySnapshotRef.current?.unresolved) return;
    }
    const itemVariants = Array.isArray(item.variants)
      ? item.variants.filter((v) => v && typeof v.name === 'string' && v.name.trim() !== '')
      : [];
    if (itemVariants.length > 0) {
      setVariantPickerItem(item);
      return;
    }
    if (isEditSession) {
      addNewEditCartLine(item);
    } else {
      addToCart(item);
    }
  };

  const handleSelectVariant = (item: PosMenuItem, variant: PosMenuVariant) => {
    const vName = String(variant.name || '').trim();
    const vPrice = Number(variant.price ?? item.price ?? 0);
    const variantMenuItem: PosMenuItem = {
      ...item,
      name: `${item.name} (${vName})`,
      price: vPrice,
      variant_name: vName,
      item_code: (variant.sku && String(variant.sku).trim()) ? String(variant.sku).trim() : item.item_code,
    };
    const isEditSession = editMode !== 'create' && editingOrder !== null;
    if (isEditSession) {
      if (canMutateEditDraft()) {
        addNewEditCartLine(variantMenuItem);
      }
    } else {
      addToCart(variantMenuItem);
    }
    setVariantPickerItem(null);
  };

  const removeFromCart = (lineKey: string | number) => {
    if (draftLocked || submittingRef.current || idempotencySnapshotRef.current?.unresolved) return;
    const keyStr = String(lineKey);
    setCart((prev) => prev.filter((p) => getCartLineKey(p.item) !== keyStr && String(p.item.id) !== keyStr));
  };

  const updateCartQty = (lineKey: string | number, delta: number) => {
    if (draftLocked || submittingRef.current || idempotencySnapshotRef.current?.unresolved) return;
    const keyStr = String(lineKey);
    setCart((prev) => {
      return prev
        .map((p) => {
          if (getCartLineKey(p.item) === keyStr) {
            const newQty = p.qty + delta;
            return newQty > 0 ? { ...p, qty: newQty } : null;
          }
          return p;
        })
        .filter(Boolean) as PosCartLine[];
    });
  };

  const draftPreview = useMemo(() => {
    // Harga & persen selalu diambil dari pengaturan properti (backend authority).
    // Toggle svc/tax di draft menentukan apakah svc/tax diaktifkan untuk pesanan ini.
    const pricing: PosPricingPreviewParams = {
      serviceChargeEnabled: svcToggleOn,
      serviceChargePercent: pricingSettings.status === 'ready' ? pricingSettings.data.service_charge_percent : 0,
      taxEnabled: taxToggleOn,
      taxPercent: pricingSettings.status === 'ready' ? pricingSettings.data.tax_percent : 0,
    };
    try {
      return { value: previewPosDraft(cart, orderDiscountType, orderDiscountInput, pricing), error: null };
    } catch (err) {
      return { value: null, error: err instanceof Error ? err.message : 'Periksa diskon pesanan.' };
    }
  }, [cart, orderDiscountType, orderDiscountInput, svcToggleOn, taxToggleOn, pricingSettings]);
  const cartSubtotal = draftPreview.value?.gross || 0;
  const hasDiscount =
    (orderDiscountInput.trim() !== '' && Number(orderDiscountInput) > 0) ||
    cart.some(line => line.discountInput && line.discountInput.trim() !== '' && Number(line.discountInput) > 0);
  // ── Guard pricing: blokir submit bila pricing settings belum ready ───────
  //  - 'loading'  → persentase belum diketahui; expected_total tidak valid.
  //  - 'error'    → konfigurasi tidak dapat dipercaya; submit tanpa expected_total
  //                  menghasilkan order dengan total yang kasir tidak ketahui.
  //  - 'ready'    → submit diizinkan.
  // Jika propertyId === null (tanpa API/properti) → pricingSettings default
  // dibuat 'ready' dengan semua flag OFF (backward compat), submit tetap valid.
  const pricingSettingsBlocked =
    propertyId !== null && authFetch !== undefined &&
    pricingSettings.status !== 'ready';
  const canSaveDraft =
    !draftPreview.error &&
    (!hasDiscount || canDiscountPos) &&
    !pricingSettingsBlocked;
  const changeLine = (lineKey: string | number, patch: Partial<Pick<PosCartLine, 'discountType' | 'discountInput' | 'notes'>>) => {
    if (draftLocked || submittingRef.current || idempotencySnapshotRef.current?.unresolved) return;
    const keyStr = String(lineKey);
    setCart(lines => lines.map(line => getCartLineKey(line.item) === keyStr ? {...line, ...patch} : line));
  };
  const canMutateDraft = () => !draftLocked && !submittingRef.current && !idempotencySnapshotRef.current?.unresolved;

  const totalOrdersAmount = useMemo(() => {
    return filteredPosOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  }, [filteredPosOrders]);

  // ── Simpan Pesanan (real API) ──────────────────────────────────────────────
  // Strategi:
  //  1. Draft tanpa snapshot (atau draft berbeda dari snapshot) → bangun
  //     payload, buat UUID key baru, SIMPAN snapshot (key + body terseri +
  //     fingerprint draft) SEBELUM request pertama.
  //  2. Draft sama dengan snapshot → replay snapshot PERSIS (key & body
  //     tidak pernah di-rebuild dari state).
  //  3. Draft berubah sejak snapshot → snapshot lama tidak terpakai
  //     (menghindari 409 fingerprint mismatch) → jalur 1 dengan key baru.
  // Hasil:
  //  - 200/201 + json.data valid → sukses: reset cart, snapshot, key, ambigu.
  //  - 200/201 + json.data MALFORMED → AMBIGU: draft & snapshot TIDAK
  //     dikosongkan — hasil belum pasti.
  //  - Ditolak definitif (4xx) → snapshot dibuang; status ambigu dari
  //     pengajuan sebelumnya TIDAK dihapus oleh penolakan definitif.
  //  - Network error / 5xx → AMBIGU: snapshot & draft dipertahankan.
  const handleSaveOrder = useCallback(async (): Promise<PosSaveOrderResult> => {
    if (submittingRef.current || busy || cart.length === 0 || propertyId === null) return { ok: false };
    // Gate permission diperiksa SEBELUM apapun — termasuk retry:
    // penolakan permission tidak boleh membangun payload baru, tidak boleh
    // menyentuh snapshot, dan tidak boleh mengubah status unresolved.
    if (!canEditPos) {
      setSaveResult({
        ok: false,
        message: 'Anda tidak memiliki izin untuk membuat order POS.',
      });
      return { ok: false };
    }
    if (!authFetch) return { ok: false }; // fallback: no API — should not reach here in modal context
    // Gate pricing: submit (order baru) diblokir saat pricing settings belum
    // 'ready' (loading/error) — expected_total tidak dapat dipercaya.
    // Retry snapshot unresolved TIDAK diblokir: payload & key sudah terkunci
    // sebelum pricing error, hasil pengajuan sebelumnya yang belum diketahui
    // tetap harus bisa di-replay.
    if (pricingSettingsBlocked && !idempotencySnapshotRef.current?.unresolved) {
      setSaveResult({
        ok: false,
        message:
          'Pengaturan pricing properti belum siap — submit diblokir. ' +
          'Muat ulang pengaturan pricing lalu simpan ulang.',
      });
      return { ok: false };
    }
    const snapshot = idempotencySnapshotRef.current;
    const effectiveResId = reservationId ?? pickedGuest?.reservation_id ?? null;
    let key: string, bodyJson: string;
    if (snapshot?.unresolved) {
      if (snapshot.propertyId !== propertyId || snapshot.reservationId !== effectiveResId) {
        setSaveResult({ok: false, message: 'Konteks pesanan berubah. Selesaikan pengajuan sebelumnya yang hasilnya belum diketahui.'});
        return {ok: false};
      }
      key = snapshot.key;
      bodyJson = snapshot.bodyJson;
    } else {
      try {
        const estimatedTotal = draftPreview.value?.total;
        // ── State efektif toggle: sinkronkan dengan properti ──────────────────
        // Jika properti OFF, payload WAJIB mengirim false eksplisit — bukan
        // nilai stale dari svcToggleOn/taxToggleOn yang mungkin masih true
        // dari siklus sebelumnya (mis. admin mengubah setting ON→OFF tanpa
        // re-fetch otomatis). Draft terkunci (unresolved) → snapshot dipertahankan,
        // branch ini hanya berjalan di draft baru (snapshot?.unresolved === false).
        const psSvcOn = pricingSettings.status === 'ready' ? pricingSettings.data.service_charge_enabled : false;
        const psTaxOn = pricingSettings.status === 'ready' ? pricingSettings.data.tax_enabled : false;
        const effectiveSvcToggle = svcToggleOn && psSvcOn;
        const effectiveTaxToggle = taxToggleOn && psTaxOn;
        const payload = buildPosOrderDraft(cart, {
          propertyId, reservationId: effectiveResId, tableNumber,
          guestName: pickedGuest ? pickedGuest.guest_name || '' : guestName,
          guestPhone, notes: orderNotes, discountType: orderDiscountType,
          discountInput: orderDiscountInput, discountReason,
          // Per-order override — kirim eksplisit (klien baru WAJIB true/false).
          // effectiveSvc/effectiveTax menjamin: jika properti OFF → false,
          // sehingga backend tidak akan menerima true saat properti OFF.
          serviceChargeEnabled: effectiveSvcToggle,
          taxEnabled: effectiveTaxToggle,
          // expected_total: nominal yang ditampilkan kasir.
          // Hanya dikirim bila pricing settings sudah siap (persentase dapat dipercaya).
          expectedTotal: pricingSettings.status === 'ready' && estimatedTotal !== undefined
            ? estimatedTotal
            : undefined,
          // location_id: gudang stok yang dipilih kasir (bila ada pilihan).
          // Bila kosong → backend fallback ke default lokasi aktif.
          locationId: stockLocationId ? Number(stockLocationId) : null,
        }, canDiscountPos);
        bodyJson = JSON.stringify(payload);
        const fp = bodyJson;
        key = snapshot?.cartFingerprint === fp ? snapshot.key : generateUUIDv4();
        idempotencySnapshotRef.current = {key, propertyId, reservationId: effectiveResId, bodyJson, cartFingerprint: fp, unresolved: false};
      } catch (err) {
        setSaveResult({ok: false, message: err instanceof Error ? err.message : 'Periksa data pesanan.'});
        return {ok: false};
      }
    }
    // Input validation is complete before publishing pending; failures cannot strand the close guard.
    submittingRef.current = true;
    setSaving(true);
    reportPendingToParent();

    try {
      const res = await authFetch('/api/pos/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: bodyJson,
      });

      if (res.status === 200 || res.status === 201) {
        // Sukses — order ada LANGSUNG di json.data (bukan data.order):
        // create → 201 { status:'SUCCESS', data: <order row> }
        // replay → 200 { status:'REPLAY', data: {...row, items} }
        const json = (await res.json().catch(() => null)) as PosCreateOrderResponse | null;
        const raw = json?.data;
        const totalValue = raw && (raw.total_amount !== undefined && raw.total_amount !== null)
          ? Number(raw.total_amount)
          : NaN;
        // Validasi sukses: id integer positif; order_number/status string
        // tidak kosong setelah trim; total hadir, finite, dan >= 0.
        const valid =
          raw !== null &&
          typeof raw === 'object' &&
          ((res.status === 201 && json?.status === 'SUCCESS') || (res.status === 200 && json?.status === 'REPLAY')) &&
          raw.property_id === propertyId &&
          (raw.reservation_id ?? null) === effectiveResId &&
          Number.isInteger(Number(raw.id)) &&
          Number(raw.id) > 0 &&
          typeof raw.order_number === 'string' &&
          raw.order_number.trim().length > 0 &&
          typeof raw.status === 'string' &&
          raw.status.trim().length > 0 &&
          Number.isFinite(totalValue) &&
          totalValue >= 0;

        if (valid) {
          const createdOrder: PosOrderItem = {
            id: Number(raw!.id),
            order_number: raw!.order_number,
            reservation_id: (typeof raw!.reservation_id === 'number' && raw!.reservation_id > 0) ? raw!.reservation_id : null,
            status: raw!.status,
            total_amount: raw!.total_amount,
            table_number: typeof raw!.table_number === 'string' ? raw!.table_number : undefined,
            guest_name: typeof raw!.guest_name === 'string' ? raw!.guest_name : undefined,
            created_at: typeof raw!.created_at === 'string' ? raw!.created_at : undefined,
            items: Array.isArray(raw!.items) ? (raw!.items as PosOrderItem['items']) : undefined,
          };
          setSaveResult({
            ok: true,
            message: `Order ${createdOrder.order_number} tersimpan (${createdOrder.status}).`,
            order: createdOrder,
          });
          // Bangun context identitas pembayaran dari data order tervalidasi
          // (bukan dari React state/ref yang baru di-set).
          // Context disimpan ke payCtxRef hanya bila belum ada untuk order ini
          // (idempotent: retry replay menghasilkan order sama, context milik
          // pengajuan pertama dipertahankan).
          const effResId = reservationId ?? pickedGuest?.reservation_id ?? null;
          // Kamar tamu terpilih HARUS cocok reservasi order:
          //  - scoped mode → roomNumberInitial (prop dari reservasi)
          //  - header mode + pickedGuest → room_number dari reservasi picked
          //  - pelanggan umum (resId null) → null, jangan fallback
          const effRoomNo =
            effResId != null
              ? (reservationId != null ? roomNumberInitial : pickedGuest?.room_number) ?? null
              : null;
          const effGuestName =
            createdOrder.guest_name ??
            (effResId != null
              ? (reservationId != null ? guestNameInitial : pickedGuest?.guest_name) ?? null
              : null);
          const payContext: PosPayCashOrderContext =
            (!payCtxRef.current || payCtxRef.current.orderId !== createdOrder.id)
              ? {
                  orderId: createdOrder.id,
                  propertyId: propertyId!,
                  orderNumber: createdOrder.order_number,
                  totalAmount: createdOrder.total_amount,
                  guestName: effGuestName,
                  roomNumber: effRoomNo,
                  reservationId: effResId,
                }
              : payCtxRef.current;
          payCtxRef.current = payContext;
          // Sukses nyata: reset draft + snapshot + key + ambigu.
          // Notifikasi unresolved=false LANGSUNG (sinkron, bukan menunggu
          // useEffect) — hanya dipanggil SETELAH sukses terverifikasi.
          ambiguousRef.current = false;
          idempotencySnapshotRef.current = null;
          cartRef.current = [];
          reportUnresolvedToParent();
          reportDirtyToParent();
          setCart([]);
          setGuestPhone(''); setOrderNotes(''); setOrderDiscountType('PERCENT');
          setOrderDiscountInput(''); setDiscountReason('');
          const redeemedPts = posPointsToRedeem;
          const redeemedGuestId = activeCrmGuest?.id ?? null;
          setPosPointsToRedeem(0);
          setPosRedeemPointsInput('');
          if (res.status === 201 && redeemedPts > 0 && redeemedGuestId && propertyId !== null) {
            const fetcher = authFetch ?? authenticatedFetch;
            Promise.resolve(
              fetcher('/api/guests/loyalty-ledger', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  property_id: propertyId,
                  guest_id: redeemedGuestId,
                  entry_type: 'REDEEM',
                  points: redeemedPts,
                  description: `Redeem Poin di POS Resto (${createdOrder.order_number})`,
                  reference_no: createdOrder.order_number,
                }),
              })
            )
              .then(() => fetchPosCrmData())
              .catch(() => {});
          }
          setAmbiguous(false);
          setLocalPaidOrderId(null);
          appliedPaidOrderIdRef.current = null;
          // Reset toggle svc/tax ke default properti (bukan ke OFF paksa)
          // agar draft baru mengikuti pengaturan properti saat ini.
          // TIDAK memanggil setSvcToggleOn/setTaxToggleOn dari dalam updater
          // setPricingSettings (anti-pattern: React tidak menjamin updater
          // dipanggil, dan side-effect di dalam updater dilarang).
          // pricingSettings dari closure adalah state terkini di titik ini.
          if (pricingSettings.status === 'ready') {
            setSvcToggleOn(pricingSettings.data.service_charge_enabled);
            setTaxToggleOn(pricingSettings.data.tax_enabled);
          }
          // Refresh/callback pasca-sukses TIDAK boleh mengubah hasil:
          // order sudah tervalidasi dari respons POST — kegagalan callback
          // (atau pemanggilan apa pun setelahnya) tidak membuat order jadi
          // ambigu dan tidak memicu submit ulang.
          try {
            onOrderCreated?.(createdOrder);
            onRefresh?.();
          } catch (cbErr) {
            console.error('[PosWorkspace] post-success callback failed (order tetap tersimpan):', cbErr);
          }
          return { ok: true, order: createdOrder, payContext };
        } else {
          // Respons sukses tapi shape MALFORMED → hasil belum diketahui.
          // Snapshot ditandai unresolved: draft, key, dan body dipertahankan
          // penuh — retry berikutnya memakai snapshot tersimpan PERSIS.
          if (idempotencySnapshotRef.current) {
            idempotencySnapshotRef.current.unresolved = true;
          }
          // Notifikasi unresolved LANGSUNG (sinkron, bukan menunggu useEffect) —
          // parent aktifkan guard close/switch sebelum pending dilepas di finally.
          ambiguousRef.current = true;
          reportUnresolvedToParent();
          setAmbiguous(true);
          setSaveResult({
            ok: false,
            message:
              'Server membalas sukses tetapi data order tidak lengkap. Hasil belum diketahui — draft dan idempotency key dipertahankan. Gunakan "Coba Lagi" untuk memverifikasi.',
          });
          return { ok: false };
        }
      } else if (res.status === 409) {
        const errData: any = await res.json().catch(() => ({}));
        // ── PRICING_TOTAL_CHANGED: properti di-ubah di tengah, total tidak cocok ─
        // Ditolak definitif oleh backend (bukan ambigu): order TIDAK dibuat.
        // - Bila snapshot unresolved/ambiguous (hasil pengajuan sebelumnya
        //   belum diketahui), JANGAN buang snapshot — idempotency key, payload
        //   asli, dan status locked dipertahankan penuh; kasir tidak boleh
        //   membuat key baru sebelum hasil pengajuan sebelumnya dipastikan
        //   (retry memakai snapshot tersimpan via "Coba Lagi").
        // - Bila snapshot tidak unresolved, kasir boleh memperbarui estimasi
        //   lalu submit ulang dengan key baru setelah snapshot dibuang.
        if (errData.code === 'PRICING_TOTAL_CHANGED' && errData.data?.computed_total !== undefined) {
          const computed = Number(errData.data.computed_total);
          const svcPct = Number(errData.data.service_charge_percent) || 0;
          const taxPct = Number(errData.data.tax_percent) || 0;
          const unresolvedNow = idempotencySnapshotRef.current?.unresolved === true;
          setSaveResult({
            ok: false,
            message:
              'Total order berubah: pengaturan properti mungkin telah diperbarui. ' +
              `Estimasi Anda ${formatIDR(Number(errData.data.expected_total) || 0)}, total server ${formatIDR(computed)}. ` +
              `Service ${svcPct}%, PBJT ${taxPct}%. ` +
              (unresolvedNow
                ? 'Pengajuan sebelumnya belum selesai — hasil belum diketahui, draft tetap terkunci; gunakan "Coba Lagi".'
                : 'Periksa kembali dan simpan ulang.'),
          });
          // Update local pricing state + buang snapshot HANYA bila snapshot
          // tidak unresolved. Bila unresolved, persentase & draft dikunci
          // penuh — tidak boleh berubah sebelum pengajuan sebelumnya selesai.
          if (!unresolvedNow) {
            setPricingSettings(prev => {
              if (prev.status !== 'ready') return prev;
              return {
                status: 'ready',
                data: {
                  ...prev.data,
                  service_charge_percent: typeof errData.data.service_charge_percent === 'number' ? errData.data.service_charge_percent : prev.data.service_charge_percent,
                  tax_percent: typeof errData.data.tax_percent === 'number' ? errData.data.tax_percent : prev.data.tax_percent,
                },
              };
            });
            idempotencySnapshotRef.current = null;
          }
          return { ok: false };
        }
        // ── 409 lain: idempotency key conflict (fingerprint mismatch) ────────
        const unresolvedNow = idempotencySnapshotRef.current?.unresolved === true;
        setSaveResult({
          ok: false,
          message:
            errData.message ||
            (unresolvedNow
              ? 'Idempotency key masih terpakai untuk pengajuan belum terselesaikan — hasil sebelumnya belum diketahui. Draft tetap terkunci; gunakan "Coba Lagi".'
              : 'Konflik: idempotency key sudah dipakai untuk payload berbeda.'),
        });
        if (!unresolvedNow) {
          idempotencySnapshotRef.current = null;
        }
        return { ok: false };
      } else if (res.status === 400 || res.status === 422) {
        const errData: any = await res.json().catch(() => ({}));
        const unresolvedNow = idempotencySnapshotRef.current?.unresolved === true;
        // ── Penolakan pricing spesifik: properti di-OFF-kan saat draft aktif ─
        // Tampilkan alasan jelas, refresh pricing settings agar persentase &
        // flag lokal sinkron, buang snapshot (ditolak definitif — bukan
        // ambigu), pertahankan cart & diskon. Kasir dapat memperbaiki toggle
        // dan submit ulang dengan key baru setelah re-fetch selesai.
        const isPricing400 =
          errData.code === 'SERVICE_CHARGE_NOT_ENABLED_AT_PROPERTY' ||
          errData.code === 'TAX_NOT_ENABLED_AT_PROPERTY';
        if (isPricing400 && !unresolvedNow) {
          setSaveResult({
            ok: false,
            message:
              errData.message ||
              'Pengaturan pricing properti telah berubah. ' +
              'Periksa toggle Service Charge/PBJT lalu simpan ulang.',
          });
          // Re-fetch pricing settings (isRefetch=true):
          // - Set status 'loading' dulu → blokir Simpan/Bayar selama re-fetch.
          // - Sukses: sinkronkan master flag, persentase & toggle ke nilai
          //   properti terbaru (bahkan saat cart berisi — toggle lama bisa stale).
          // - Gagal: status 'error' → submit tetap diblokir; kasir bisa klik
          //   "Muat Ulang" untuk retry manual setelah jaringan pulih.
          // - Epoch guard: respons diabaikan bila propertyId sudah berubah.
          // - Cart, diskon, dan input kasir TIDAK disentuh — tetap tersimpan.
          // - TIDAK ada submit otomatis — kasir memajukan ulang secara manual.
          void fetchPricingSettings(true);
          idempotencySnapshotRef.current = null;
          return { ok: false };
        }
        setSaveResult({
          ok: false,
          message:
            errData.message ||
            (unresolvedNow
              ? 'Permintaan ditolak (HTTP ' + res.status + '), tetapi pengajuan sebelumnya masih belum terselesaikan — hasil belum diketahui. Draft tetap terkunci; gunakan "Coba Lagi".'
              : 'Data order tidak valid. Periksa kembali.'),
        });
        if (!unresolvedNow) {
          idempotencySnapshotRef.current = null;
        }
        return { ok: false };
      } else if (res.status === 401 || res.status === 403) {
        const errData: any = await res.json().catch(() => ({}));
        const unresolvedNow = idempotencySnapshotRef.current?.unresolved === true;
        setSaveResult({
          ok: false,
          message:
            errData.message ||
            (unresolvedNow
              ? 'Akses ditolak (HTTP ' + res.status + '), tetapi pengajuan sebelumnya masih belum terselesaikan — hasil belum diketahui. Draft tetap terkunci; gunakan "Coba Lagi".'
              : 'Anda tidak memiliki akses untuk membuat order POS.'),
        });
        if (!unresolvedNow) {
          idempotencySnapshotRef.current = null;
        }
        return { ok: false };
      } else if (res.status >= 500) {
        // 5xx → hasil tak pasti (order mungkin sudah commit di server).
        // Snapshot ditandai unresolved & draft DIPERTAHANKAN.
        const errData: any = await res.json().catch(() => ({}));
        if (idempotencySnapshotRef.current) {
          idempotencySnapshotRef.current.unresolved = true;
        }
        // Notifikasi unresolved LANGSUNG — guard close/switch aktif sebelum
        // pending dilepas di finally.
        ambiguousRef.current = true;
        reportUnresolvedToParent();
        setAmbiguous(true);
        setSaveResult({
          ok: false,
          message:
            `${errData.message || `Server error (HTTP ${res.status}).`} ` +
            'Hasil penyimpanan belum diketahui — draft dan idempotency key dipertahankan. Gunakan "Coba Lagi".',
        });
        return { ok: false };
      } else {
        // 4xx lain (mis. 404 menu/meja tidak ditemukan) → ditolak definitif.
        const errData: any = await res.json().catch(() => ({}));
        const unresolvedNow = idempotencySnapshotRef.current?.unresolved === true;
        setSaveResult({
          ok: false,
          message:
            errData.message ||
            (unresolvedNow
              ? 'Permintaan ditolak (HTTP ' + res.status + '), tetapi pengajuan sebelumnya masih belum terselesaikan — hasil belum diketahui. Draft tetap terkunci; gunakan "Coba Lagi".'
              : `Gagal menyimpan order (HTTP ${res.status}).`),
        });
        if (!unresolvedNow) {
          idempotencySnapshotRef.current = null;
        }
        return { ok: false };
      }
    } catch (networkErr) {
      // Network error / timeout / abort → hasil tak diketahui.
      // Snapshot ditandai unresolved; draft + (key, body) dipertahankan
      // penuh agar retry memakai payload yang persis sama.
      if (idempotencySnapshotRef.current) {
        idempotencySnapshotRef.current.unresolved = true;
      }
      // Notifikasi unresolved LANGSUNG — guard close/switch aktif sebelum
      // pending dilepas di finally.
      ambiguousRef.current = true;
      reportUnresolvedToParent();
      setAmbiguous(true);
      setSaveResult({
        ok: false,
        message:
          'Hasil penyimpanan belum diketahui. Draft dan idempotency key dipertahankan — gunakan "Coba Lagi" untuk retry.',
      });
      console.error('[PosWorkspace] network/timeout on save order:', networkErr);
      return { ok: false };
    } finally {
      submittingRef.current = false;
      setSaving(false);
      // Lepaskan pending LANGSUNG di tick yang sama (sinkron) — parent (App)
      // memakai ref, jadi guard close/switch terbebas tepat saat request selesai.
      // (useEffect pada `saving` tetap ada sebagai sinkronisasi cadangan.)
      reportPendingToParent();
    }
  }, [busy, cart, propertyId, tableNumber, guestName, reservationId, pickedGuest, authFetch, onOrderCreated, onRefresh, canEditPos, canDiscountPos, guestPhone, orderNotes, orderDiscountType, orderDiscountInput, discountReason, svcToggleOn, taxToggleOn, pricingSettings, draftPreview, stockLocationId]);

  // Retry handler: membaca snapshot (key + body terseri) PERSIS.
  // handleSaveOrder otomatis memilih snapshot bila fingerprint draft cocok;
  // draft yang berubah membuat snapshot lama tidak terpakai dan key baru dibuat.
  const handleRetrySave = useCallback(() => {
    void handleSaveOrder();
  }, [handleSaveOrder]);

  /**
   * "Bayar" — Buka modal pembayaran CASH/QRIS/DEBIT/COMPLIM dari dalam PosWorkspace
   * SECARA LANGSUNG SEBAGAI DRAFT tanpa menyimpan order ke database terlebih dahulu.
   *
   * Alur:
   *  1. Validasi cart & pricing. Jangan simpan ke database dan jangan hapus cart.
   *  2. Buat draft context lengkap dengan draftPayload & callback onDraftPaidSuccess.
   *  3. Buka modal pembayaran (PosPayCashModal) dengan isDraft: true.
   *  4. Bila user membatalkan (klik "Batal" atau close di modal), tidak ada order
   *     yang tersimpan di DB dan keranjang (cart) tetap utuh di PosWorkspace.
   *  5. Order baru disimpan ke DB dan diselesaikan (status: PAID) saat kasir menekan
   *     "Konfirmasi Pembayaran" di dalam PosPayCashModal.
   *  6. Setelah pembayaran terverifikasi sukses, callback onDraftPaidSuccess dipanggil:
   *     cart dibersihkan, status lokal menjadi PAID, dan receipt ditampilkan.
   */
  const handleSaveAndPay = useCallback(() => {
    if (!canEditPos || !canSaveDraft || cart.length === 0 || saving || busy || billingToRoom) {
      return;
    }
    if (pricingSettingsBlocked && !idempotencySnapshotRef.current?.unresolved) {
      setSaveResult({
        ok: false,
        message:
          'Pengaturan pricing properti belum siap — submit diblokir. ' +
          'Muat ulang pengaturan pricing lalu simpan ulang.',
      });
      return;
    }

    if (!propertyId || propertyId <= 0) {
      setSaveResult({ ok: false, message: 'Properti tidak valid.' });
      return;
    }

    const estimatedTotal = draftPreview.value?.total;
    if (estimatedTotal === undefined || estimatedTotal <= 0) {
      setSaveResult({ ok: false, message: 'Total pesanan harus lebih besar dari 0.' });
      return;
    }

    const effectiveResId = reservationId ?? pickedGuest?.reservation_id ?? null;
    const effRoomNo =
      effectiveResId != null
        ? (reservationId != null ? roomNumberInitial : pickedGuest?.room_number) ?? null
        : null;
    const effGuestName =
      (effectiveResId != null
        ? (reservationId != null ? guestNameInitial : pickedGuest?.guest_name) ?? null
        : null) || (pickedGuest ? pickedGuest.guest_name || '' : guestName) || 'Guest';

    const psSvcOn = pricingSettings.status === 'ready' ? pricingSettings.data.service_charge_enabled : false;
    const psTaxOn = pricingSettings.status === 'ready' ? pricingSettings.data.tax_enabled : false;
    const effectiveSvcToggle = svcToggleOn && psSvcOn;
    const effectiveTaxToggle = taxToggleOn && psTaxOn;

    let payload: any;
    try {
      payload = buildPosOrderDraft(cart, {
        propertyId,
        reservationId: effectiveResId,
        tableNumber,
        guestName: pickedGuest ? pickedGuest.guest_name || '' : guestName,
        guestPhone,
        notes: orderNotes,
        discountType: orderDiscountType,
        discountInput: orderDiscountInput,
        discountReason,
        serviceChargeEnabled: effectiveSvcToggle,
        taxEnabled: effectiveTaxToggle,
        expectedTotal: pricingSettings.status === 'ready' && estimatedTotal !== undefined
          ? estimatedTotal
          : undefined,
        locationId: stockLocationId ? Number(stockLocationId) : null,
      }, canDiscountPos);
    } catch (err) {
      setSaveResult({ ok: false, message: err instanceof Error ? err.message : 'Periksa data pesanan.' });
      return;
    }

    const onDraftPaidSuccess = (createdOrder: any) => {
      cartRef.current = [];
      setCart([]);
      setGuestPhone('');
      setOrderNotes('');
      setOrderDiscountType('PERCENT');
      setOrderDiscountInput('');
      setDiscountReason('');
      const redeemedPts = posPointsToRedeem;
      const redeemedGuestId = activeCrmGuest?.id ?? null;
      setPosPointsToRedeem(0);
      setPosRedeemPointsInput('');

      if (redeemedPts > 0 && redeemedGuestId && propertyId !== null) {
        const fetcher = authFetch ?? authenticatedFetch;
        Promise.resolve(
          fetcher('/api/guests/loyalty-ledger', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              property_id: propertyId,
              guest_id: redeemedGuestId,
              entry_type: 'REDEEM',
              points: redeemedPts,
              description: `Redeem Poin di POS Resto (${createdOrder.order_number})`,
              reference_no: createdOrder.order_number,
            }),
          })
        )
          .then(() => fetchPosCrmData())
          .catch(() => {});
      }

      ambiguousRef.current = false;
      idempotencySnapshotRef.current = null;
      reportUnresolvedToParent();
      reportDirtyToParent();

      setSaveResult({
        ok: true,
        message: `Order ${createdOrder.order_number || formatPosOrderDisplayRef(createdOrder.id)} LUNAS (pembayaran terverifikasi).`,
        order: { ...createdOrder, status: 'PAID' },
      });
      setLocalPaidOrderId(createdOrder.id);
      appliedPaidOrderIdRef.current = createdOrder.id;

      try {
        onOrderCreated?.(createdOrder);
        onRefresh?.();
      } catch (cbErr) {
        console.error('[PosWorkspace] onDraftPaidSuccess callback failed:', cbErr);
      }
    };

    const onDraftCreated = (createdOrder: any) => {
      cartRef.current = [];
      setCart([]);
      ambiguousRef.current = false;
      idempotencySnapshotRef.current = null;
      reportUnresolvedToParent();
      reportDirtyToParent();

      setSaveResult({
        ok: true,
        message: `Order ${createdOrder.order_number || formatPosOrderDisplayRef(createdOrder.id)} tersimpan (OPEN). Menunggu pembayaran.`,
        order: createdOrder,
      });

      try {
        onOrderCreated?.(createdOrder);
        onRefresh?.();
      } catch (cbErr) {
        console.error('[PosWorkspace] onDraftCreated callback failed:', cbErr);
      }
    };

    const draftPayContext: PosPayCashOrderContext = {
      orderId: 0,
      propertyId: propertyId!,
      orderNumber: 'Draft Pesanan',
      totalAmount: estimatedTotal,
      guestName: effGuestName,
      roomNumber: effRoomNo,
      reservationId: effectiveResId,
      isDraft: true,
      draftPayload: payload,
      draftKey: generateUUIDv4(),
      onDraftPaidSuccess,
      onDraftCreated,
    };

    if (onOpenCashPayment) {
      onOpenCashPayment(draftPayContext);
    }
  }, [
    canEditPos, canSaveDraft, cart, saving, busy, billingToRoom, pricingSettingsBlocked,
    draftPreview, reservationId, pickedGuest, roomNumberInitial, guestNameInitial, guestName,
    pricingSettings, svcToggleOn, taxToggleOn, propertyId, tableNumber, guestPhone,
    orderNotes, orderDiscountType, orderDiscountInput, discountReason, stockLocationId,
    canDiscountPos, onOpenCashPayment, posPointsToRedeem, activeCrmGuest, authFetch,
    fetchPosCrmData, onOrderCreated, onRefresh, reportDirtyToParent, reportUnresolvedToParent
  ]);

  const handleSaveAndBillToRoom = useCallback(async () => {
    const effectiveResId = reservationId ?? pickedGuest?.reservation_id ?? null;
    if (!effectiveResId || !propertyId) return;

    const result = await handleSaveOrder();
    if (!result.ok) return;

    if (result.order.status === 'OPEN') {
      setBillingToRoom(true);
      try {
        const res = await (authFetch || fetch)(`/api/pos/orders/${result.order.id}/room-charge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: propertyId,
            reservation_id: effectiveResId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && (res.status === 200 || res.status === 201)) {
          setSaveResult({
            ok: true,
            message: `Order ${result.order.order_number} berhasil ditagihkan ke kamar (Folio #${effectiveResId}).`,
            order: { ...result.order, status: 'BILLED_TO_ROOM' },
          });
          setLocalBilledOrderId(result.order.id);
          if (onRefresh) onRefresh();
        } else {
          setSaveResult({
            ok: false,
            message: data.message || 'Gagal menagihkan pesanan ke kamar.',
          });
        }
      } catch (err: any) {
        setSaveResult({
          ok: false,
          message: err.message || 'Terjadi kesalahan jaringan saat menagihkan ke kamar.',
        });
      } finally {
        setBillingToRoom(false);
      }
    } else if (result.order.status === 'BILLED_TO_ROOM') {
      setSaveResult({
        ok: true,
        message: `Order ${result.order.order_number} sudah ditagihkan ke kamar.`,
        order: result.order,
      });
      setLocalBilledOrderId(result.order.id);
    } else {
      setSaveResult({
        ok: false,
        message: `Order ${result.order.order_number} tidak dapat ditagihkan ke kamar (status: ${result.order.status}).`,
      });
    }
  }, [reservationId, pickedGuest, propertyId, handleSaveOrder, authFetch, onRefresh]);

  const handleBillExistingOrderToRoom = useCallback(async (order: PosOrderItem) => {
    const effectiveResId = reservationId ?? pickedGuest?.reservation_id ?? null;
    if (!effectiveResId || !propertyId) return;
    setBillingToRoom(true);
    try {
      const res = await (authFetch || fetch)(`/api/pos/orders/${order.id}/room-charge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          reservation_id: effectiveResId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && (res.status === 200 || res.status === 201)) {
        setSaveResult({
          ok: true,
          message: `Order ${order.order_number} berhasil ditagihkan ke kamar (Folio #${effectiveResId}).`,
          order: { ...order, status: 'BILLED_TO_ROOM' },
        });
        setLocalBilledOrderId(order.id);
        if (onRefresh) onRefresh();
      } else {
        setSaveResult({
          ok: false,
          message: data.message || 'Gagal menagihkan pesanan ke kamar.',
        });
      }
    } catch (err: any) {
      setSaveResult({
        ok: false,
        message: err.message || 'Terjadi kesalahan jaringan saat menagihkan ke kamar.',
      });
    } finally {
      setBillingToRoom(false);
    }
  }, [reservationId, pickedGuest, propertyId, authFetch, onRefresh]);

  const [menuPhotoUrls, setMenuPhotoUrls] = useState<Record<string, string>>({});
  const menuPhotoUrlsRef = useRef<Record<string, string>>({});
  menuPhotoUrlsRef.current = menuPhotoUrls;

  useEffect(() => {
    const activeUrls = new Set<string>();
    for (const item of sellablePosMenu) {
      if (item.has_photo && typeof item.photo_url === 'string' && item.photo_url.trim() !== '') {
        activeUrls.add(item.photo_url);
      }
    }

    let cancelled = false;
    const currentSnapshot = menuPhotoUrlsRef.current;

    for (const existingUrl of Object.keys(currentSnapshot)) {
      if (!activeUrls.has(existingUrl)) {
        const blobUrl = currentSnapshot[existingUrl];
        if (blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(blobUrl); } catch { /* ignore */ }
        }
        setMenuPhotoUrls((prev) => {
          if (!(existingUrl in prev)) return prev;
          const next = { ...prev };
          delete next[existingUrl];
          return next;
        });
      }
    }

    for (const photoUrl of activeUrls) {
      if (currentSnapshot[photoUrl]) continue;
      const fetcher = authFetch ?? authenticatedFetch;
      Promise.resolve(fetcher(photoUrl))
        .then(async (res) => {
          if (!res || !res.ok || typeof res.blob !== 'function') return;
          const blob = await res.blob();
          if (cancelled) return;
          const objectUrl =
            typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
              ? URL.createObjectURL(blob)
              : `blob:mock-${photoUrl}`;
          if (cancelled) {
            if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
            }
            return;
          }
          setMenuPhotoUrls((prev) => {
            if (prev[photoUrl]) {
              if (prev[photoUrl] !== objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
              }
              return prev;
            }
            return { ...prev, [photoUrl]: objectUrl };
          });
        })
        .catch(() => {
          // Produk tanpa foto / gagal muat foto tetap dapat digunakan di POS
        });
    }

    return () => {
      cancelled = true;
    };
  }, [sellablePosMenu, authFetch]);

  useEffect(() => {
    return () => {
      const snapshot = menuPhotoUrlsRef.current;
      for (const blobUrl of Object.values(snapshot)) {
        if (blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(blobUrl); } catch { /* ignore */ }
        }
      }
    };
  }, []);

  const handleDeleteOrder = useCallback(async (order: PosOrderItem) => {
    if (!canEditPos) {
      alert('Anda tidak memiliki izin untuk menghapus order POS.');
      return;
    }
    if (propertyId === null) return;
    if (deletingOrderId !== null || saving || editSaving || submittingRef.current || editSubmittingRef.current) {
      alert('Tunggu proses berjalan selesai sebelum menghapus order.');
      return;
    }
    const displayRef = formatPosOrderDisplayRef(order.id) || order.order_number;
    const statusLabel = String(order.status || 'OPEN').toUpperCase();
    const confirmMsg =
      statusLabel === 'PAID' || statusLabel === 'BILLED_TO_ROOM'
        ? `Hapus order ${displayRef} (${statusLabel})?\nData penjualan/folio terkait akan dibatalkan, kuota complimentary (jika ada) otomatis dikembalikan, dan stok produk dikembalikan ke gudang.`
        : `Hapus order ${displayRef} (${statusLabel})?\nOrder ini akan dihapus dari daftar riwayat.`;
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (!window.confirm(confirmMsg)) return;
    }

    setDeletingOrderId(Number(order.id));
    try {
      const fetcher = authFetch ?? authenticatedFetch;
      const res = await fetcher(`/api/pos/orders/${order.id}?property_id=${propertyId}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const targetId = Number(order.id);
        setDeletedOrderIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
        if (editingOrderRef.current?.orderId === targetId) {
          setEditMode('create');
          setEditingOrder(null);
          setEditCart(null);
          setEditMeta(null);
          setEditError(null);
          setEditConflict(null);
          setEditSuccess(null);
          setEditAmbiguous(false);
          setEditSyncWarning(null);
          setEditIdentityUnresolved(null);
          setEditSavedRevision(null);
          editingOrderRef.current = null;
          editModeRef.current = 'create';
        }
        setSaveResult((prev) => (prev?.order?.id === targetId ? null : prev));
        onRefresh?.();
      } else {
        alert(json?.message || `Gagal menghapus order ${displayRef}.`);
      }
    } catch (err: any) {
      alert(err?.message || `Gagal menghapus order ${displayRef}.`);
    } finally {
      setDeletingOrderId(null);
    }
  }, [canEditPos, propertyId, deletingOrderId, saving, editSaving, authFetch, onRefresh]);

  const [batchVoiding, setBatchVoiding] = useState<boolean>(false);

  const handleBatchVoidOpenOrders = useCallback(async () => {
    if (!canEditPos) {
      alert('Anda tidak memiliki izin untuk membatalkan order POS.');
      return;
    }
    if (propertyId === null) return;
    const count = prosesOrdersCount;
    if (count === 0) {
      alert('Tidak ada pesanan berstatus Proses (OPEN) untuk dibatalkan.');
      return;
    }
    const confirmed = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(
          `Apakah Anda yakin ingin membatalkan semua ${count} pesanan berstatus Proses (OPEN)?\n\n` +
          `Seluruh pesanan tersebut akan dibatalkan (VOIDED) dan dikeluarkan dari daftar pesanan aktif.`
        )
      : true;
    if (!confirmed) return;

    setBatchVoiding(true);
    try {
      const fetcher = authFetch ?? authenticatedFetch;
      const res = await fetcher(`/api/pos/orders/batch-void-open?property_id=${propertyId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.status === 'SUCCESS') {
        const voidedCount = Number(json.count ?? count);
        const voidedIds = Array.isArray(json.voided_orders) ? json.voided_orders.map((o: any) => Number(o.id)).filter(Boolean) : [];
        if (voidedIds.length > 0) {
          setDeletedOrderIds((prev) => [...prev, ...voidedIds]);
        }
        alert(`Berhasil membatalkan ${voidedCount} pesanan berstatus Proses.`);
        onRefresh?.();
      } else {
        alert(json.message || 'Gagal membatalkan pesanan terbuka.');
      }
    } catch (err: any) {
      alert(err?.message || 'Terjadi kesalahan saat membatalkan pesanan terbuka.');
    } finally {
      setBatchVoiding(false);
    }
  }, [canEditPos, propertyId, prosesOrdersCount, authFetch, onRefresh]);

  const activeOrderFilterSummary = useMemo(() => {
    const dateLabel =
      orderDatePreset === 'TODAY'
        ? 'Hari Ini'
        : orderDatePreset === 'YESTERDAY'
          ? 'Kemarin'
          : orderDatePreset === 'LAST_7_DAYS'
            ? '7 Hari Terakhir'
            : orderDatePreset === 'THIS_MONTH'
              ? 'Bulan Ini'
              : orderDatePreset === 'LAST_MONTH'
                ? 'Bulan Lalu'
                : orderDatePreset === 'CUSTOM'
                  ? 'Sesuaikan'
                  : '';
    const statusLabel =
      orderStatusTab === 'PROSES'
        ? 'Proses'
        : orderStatusTab === 'SELESAI'
          ? 'Selesai'
          : '';
    const parts = [dateLabel, statusLabel].filter(Boolean);
    return parts.join(' · ');
  }, [orderDatePreset, orderStatusTab]);

  const kpiCardsSection = (
    <div className="shrink-0 grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-xs">
        <div className="text-xs text-gray-500 font-medium">Menu Aktif</div>
        <div className="text-xl sm:text-2xl font-black text-gray-900 mt-0.5">{sellablePosMenu.length}</div>
        <div className="text-[11px] text-gray-400 mt-0.5">Item makanan &amp; minuman</div>
      </div>
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-xs">
        <div className="text-xs text-gray-500 font-medium">Total Pesanan</div>
        <div className="text-xl sm:text-2xl font-black text-purple-700 mt-0.5">{filteredPosOrders.length}</div>
        <div className="text-[11px] text-gray-400 mt-0.5">
          {activeOrderFilterSummary ? `Order tercatat (${activeOrderFilterSummary})` : 'Order tercatat'}
        </div>
      </div>
      <div className="bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-xs">
        <div className="text-xs text-gray-500 font-medium">Total Transaksi POS</div>
        <div className="text-xl sm:text-2xl font-black text-emerald-700 mt-0.5">{formatIDR(totalOrdersAmount)}</div>
        <div className="text-[11px] text-gray-400 mt-0.5">
          {activeOrderFilterSummary ? `Akumulasi penjualan (${activeOrderFilterSummary})` : 'Akumulasi penjualan'}
        </div>
      </div>
    </div>
  );

  const viewSelectorTabsSection = (
    <div className="shrink-0 flex items-center justify-between gap-2 border-b border-gray-200 pb-2 flex-wrap">
      <div className="flex gap-1.5">
        <button
          type="button"
          title="Kasir & Menu POS"
          aria-label="Kasir & Menu POS"
          onClick={() => setActiveTab('register')}
          className={`inline-flex items-center justify-center p-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'register'
              ? 'bg-purple-900 text-white shadow-xs'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h7v7H3V3zm11 0h7v7h-7V3zM3 14h7v7H3v-7zm11 0h7v7h-7v-7z" />
          </svg>
          <span className="sr-only">Kasir &amp; Menu POS</span>
        </button>
        <button
          type="button"
          title={`Riwayat Order (${filteredPosOrders.length})`}
          aria-label={`Riwayat Order (${filteredPosOrders.length})`}
          onClick={() => {
            // Guard: blokir bila request in-flight atau draft EDIT belum disimpan
            if (editSubmittingRef.current || editDetailInFlightRef.current) {
              alert('Tunggu request selesai sebelum berpindah tab.'); return;
            }
            if (editingOrder !== null && hasUnsavedEditChanges) {
              if (!confirm('Ada perubahan edit yang belum disimpan. Draft dipertahankan — lanjutkan?')) return;
            }
            setActiveTab('orders');
          }}
          className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'orders'
              ? 'bg-purple-900 text-white shadow-xs'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 7h6m-6 4h4" />
          </svg>
          <span className="sr-only">Riwayat Order (</span>
          <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
            activeTab === 'orders' ? 'bg-purple-700 text-white' : 'bg-purple-50 text-purple-800'
          }`}>{filteredPosOrders.length}</span>
          <span className="sr-only">)</span>
        </button>
      </div>

      {(reservationId != null || (onCreateDemoOrder && !busy)) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {reservationId != null && (
            <>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                {reservationLabel || `Reservasi #${reservationId}`}
              </span>
              {guestNameInitial && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-stone-50 text-stone-700 border border-stone-200">
                  Tamu: {guestNameInitial}
                </span>
              )}
              {roomNumberInitial && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                  Kamar {roomNumberInitial}
                </span>
              )}
            </>
          )}
          {onCreateDemoOrder && !busy && (
            <button
              type="button"
              onClick={onCreateDemoOrder}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              [Demo] Buat Order Contoh
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3 pb-6 lg:pb-0 lg:h-full lg:overflow-hidden">
      {activeTab === 'register' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start lg:items-stretch lg:flex-1 lg:min-h-0 lg:overflow-hidden">
          {/* Left: KPI + Tabs + Search/Filter + Menu Picker (8 cols on desktop for 5 horizontal cards per row) */}
          <div className="lg:col-span-8 flex flex-col gap-3 lg:h-full lg:min-h-0 lg:overflow-hidden">
            {/* KPI Stats */}
            {kpiCardsSection}

            {/* View Selector Tabs */}
            {viewSelectorTabsSection}

            {/* Search & Category Filter */}
            <div className="shrink-0 bg-white border border-gray-200 rounded-2xl p-3.5 shadow-xs space-y-2.5">
              <div className="relative">
                <svg className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  placeholder="Cari menu F&B..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-gray-50 border border-gray-300 rounded-xl focus:ring-2 focus:ring-purple-500 focus:outline-hidden"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 max-h-[5.5rem] overflow-y-auto pr-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('ALL')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    selectedCategory === 'ALL'
                      ? 'bg-purple-800 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  Semua
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-purple-800 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Menu Grid (5 Kartu Horizontal per Baris) */}
            <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
                {filteredMenu.map((item) => {
                  const isEditSession = editMode !== 'create' && editingOrder !== null;
                  const catalogLocked = isEditSession ? !canMutateEditDraft() : draftLocked;
                  const itemVariants = Array.isArray(item.variants)
                    ? item.variants.filter((v) => v && typeof v.name === 'string' && v.name.trim() !== '')
                    : [];
                  return (
                  <div
                    key={item.id}
                    onClick={() => handleCatalogItemClick(item)}
                    className={`bg-white border border-gray-200 hover:border-purple-300 hover:shadow-md rounded-xl p-2.5 flex flex-col justify-between transition-all group ${
                      catalogLocked ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <div>
                      {item.has_photo && item.photo_url && menuPhotoUrls[item.photo_url] && (
                        <div className="mb-2 w-full h-20 rounded-lg overflow-hidden bg-gray-100 border border-gray-200">
                          <img
                            src={menuPhotoUrls[item.photo_url]}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                          {item.category_name || 'F&B'}
                        </span>
                        {itemVariants.length > 0 && (
                          <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                            {itemVariants.length} Varian
                          </span>
                        )}
                      </div>
                      <h4 className="font-bold text-xs text-gray-900 mt-1.5 group-hover:text-purple-900 transition-colors leading-snug line-clamp-2">
                        {item.name}
                      </h4>
                      {item.item_code && (
                        <div className="text-[10px] text-gray-400 font-mono mt-0.5 truncate">{item.item_code}</div>
                      )}
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-gray-100 flex items-center justify-between gap-1">
                      <span className="font-extrabold text-xs text-gray-900 truncate">
                        {formatIDR(Number(item.price))}
                      </span>
                      <button
                        type="button"
                        className="p-1 rounded-lg bg-gray-100 group-hover:bg-purple-100 text-gray-600 group-hover:text-purple-800 transition-colors shrink-0"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" />
                        </svg>
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Cart / Order Slip (4 cols on desktop) */}
          <div className="lg:col-span-4 bg-white border border-gray-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between lg:h-full lg:max-h-full lg:min-h-0 lg:overflow-hidden gap-3">
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            {editingOrder !== null ? (
              <div className="flex flex-col flex-1 min-h-0 overflow-hidden">

              <div className="bg-white flex flex-col flex-1 min-h-0 overflow-hidden">
                {/* Header Slip Pesanan (Edit Mode — seragam dengan Gambar 3) */}
                <div className="shrink-0 pb-2.5 border-b border-gray-100 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h3 className="font-bold text-sm text-gray-900">Slip Pesanan</h3>
                    <span className="font-mono font-bold text-purple-900 text-xs bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-md">
                      {formatPosOrderDisplayRef(editingOrder.orderId) || editingOrder.orderNumber}
                    </span>
                    <span className="sr-only">{editingOrder.orderNumber}</span>
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      editingOrder.status === 'PAID'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : editingOrder.status === 'BILLED_TO_ROOM'
                          ? 'bg-sky-50 text-sky-700 border-sky-200'
                          : editMode === 'readonly'
                            ? 'bg-gray-100 text-gray-600 border-gray-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}>
                      {editingOrder.status === 'PAID' ? 'LUNAS' : editingOrder.status}
                    </span>
                    <span className="text-[11px] text-gray-400">v{editingOrder.version}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs bg-purple-50 text-purple-700 font-semibold px-2 py-0.5 rounded-full">
                      {(editCart ?? []).reduce((c, l) => c + l.quantity, 0)} Items
                    </span>
                    {/* Navigasi TIDAK dikunci saat editLoading: GET detail yang
                        masih berjalan dibatalkan lewat epoch guard
                        (closeEditorView menaikkan editDetailEpochRef), bukan
                        dengan menonaktifkan tombol Batal/Kembali. */}
                    <button
                      type="button"
                      aria-label="Batalkan edit pesanan"
                      title="Batalkan edit pesanan"
                      onClick={closeEditorView}
                      disabled={editSaving}
                      className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-sm font-bold border border-gray-300 bg-white text-gray-600 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3 my-2">

                  {/* ── Konflik 409 (ORDER_VERSION_CONFLICT) ───────────────── */}
                  {editConflict && (
                    <div role="alert" className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-800 space-y-2">
                      <p className="font-semibold">⚠ {editConflict.message}</p>
                      <p>Detail order sudah berubah di server. Muat ulang untuk melanjutkan.</p>
                      <button
                        type="button"
                        onClick={reloadEditDetail}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs cursor-pointer"
                      >
                        Muat Ulang Detail
                      </button>
                    </div>
                  )}

                  {/* ── Error definitif / ambiguous ────────────────────────── */}
                  {!editConflict && editError && (
                    <div role="alert" className={`rounded-xl p-3 text-xs space-y-2 border ${
                      editAmbiguous
                        ? 'bg-orange-50 border-orange-300 text-orange-800'
                        : 'bg-red-50 border-red-300 text-red-800'
                    }`}>
                      <p className="font-semibold">{editError}</p>
                      {editAmbiguous && (
                        <button
                          type="button"
                          onClick={() => void saveEditedOrder()}
                          disabled={editSaving}
                          className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs cursor-pointer disabled:opacity-40"
                        >
                          Coba Lagi (retry identik)
                        </button>
                      )}
                      {(editError.includes('Muat ulang') || editError.includes('total')) && !editAmbiguous && (
                        <button
                          type="button"
                          onClick={reloadEditDetail}
                          className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-bold text-xs cursor-pointer"
                        >
                          Muat Ulang Detail
                        </button>
                      )}
                    </div>
                  )}

                  {/* ── Identitas item tidak dapat dipastikan (P3b) ─────────── */}
                  {editIdentityUnresolved && (
                    <div role="alert" className="bg-red-50 border border-red-300 rounded-xl p-3 text-xs text-red-800 space-y-2">
                      <p className="font-semibold">⛔ {editIdentityUnresolved}</p>
                      <button
                        type="button"
                        onClick={reloadEditDetail}
                        className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-bold text-xs cursor-pointer"
                      >
                        Muat Ulang Detail
                      </button>
                    </div>
                  )}

                  {/* ── Sukses ─────────────────────────────────────────────── */}
                  {!editError && !editConflict && editSuccess && (
                    <div role="status" className="bg-emerald-50 border border-emerald-300 rounded-xl p-3 text-xs text-emerald-800 space-y-2">
                      <p className="font-semibold">
                        ✓ Order {editSuccess.orderNumber} berhasil disimpan — versi {editSuccess.version}
                      </p>
                      <p>Total versi server: <strong>{formatIDR(editSuccess.total_amount)}</strong></p>
                      <p className="text-emerald-600">
                        Order tidak dibuat baru; pembayaran tidak diproses otomatis.
                      </p>
                      {hasUnsavedEditChanges && !editIdentityUnresolved && (
                        <p className="text-amber-800 border-t border-emerald-200 pt-1.5 font-semibold">
                          ● Ada perubahan draft SETELAH penyimpanan terakhir — perubahan ini belum tersimpan.
                          {editLoading
                            ? ' Sinkronisasi detail masih berjalan; simpan lanjutan diaktifkan setelah sinkronisasi selesai.'
                            : ' Gunakan tombol "Simpan Perubahan" untuk menyimpan ke order yang sama.'}
                        </p>
                      )}
                      {editSyncWarning && (
                        <p className="text-amber-700 border-t border-emerald-200 pt-1.5 font-medium">
                          ⚠ {editSyncWarning}
                        </p>
                      )}
                    </div>
                  )}

                  {/* ── Detail order (Slip Pesanan Editable) ── */}
                  {!editConflict && (
                    <div className={`space-y-2.5 ${editSaving ? 'opacity-60 pointer-events-none' : ''}`}>

                      {/* Metadata editable (hanya editMode='edit') */}
                      {editMode === 'edit' && editMeta && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          <div>
                            <label className="block text-[10px] uppercase font-bold text-gray-500 mb-0.5">
                              {editingOrder.reservationId != null || editingOrder.roomNumber != null || reservationId != null ? (
                                <>Nomor Kamar <span className="sr-only">Meja</span></>
                              ) : (
                                'Nomor Meja'
                              )}
                            </label>
                            <input
                              type="text"
                              maxLength={20}
                              value={editMeta.tableNumber}
                              onChange={e => updateEditMeta({ tableNumber: e.target.value })}
                              className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg p-1.5"
                              placeholder={
                                editingOrder.reservationId != null || editingOrder.roomNumber != null || reservationId != null
                                  ? 'Contoh: 104'
                                  : 'Contoh: Meja 1'
                              }
                            />
                          </div>
                          <div className="relative">
                            <label className="block text-[10px] uppercase font-bold text-gray-500 mb-0.5">Nama Tamu</label>
                            <input
                              type="text"
                              maxLength={100}
                              value={editMeta.guestName}
                              onFocus={() => setShowEditGuestSuggest(true)}
                              onBlur={() => setTimeout(() => setShowEditGuestSuggest(false), 180)}
                              onChange={e => {
                                updateEditMeta({ guestName: e.target.value });
                                setShowEditGuestSuggest(true);
                              }}
                              className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg p-1.5"
                              placeholder="Ketik nama tamu (rekomendasi CRM)..."
                            />
                            {showEditGuestSuggest && editCrmGuestSuggestions.length > 0 && (
                              <div className="absolute left-0 right-0 z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-emerald-200 bg-white shadow-lg divide-y divide-gray-100">
                                {editCrmGuestSuggestions.map((g) => {
                                  const tierLabel = g.loyalty_tier_name || g.loyalty_tier || 'BRONZE';
                                  const pts = Number(g.loyalty_points || 0);
                                  return (
                                    <button
                                      key={g.id}
                                      type="button"
                                      onMouseDown={(ev) => {
                                        ev.preventDefault();
                                        updateEditMeta({
                                          guestName: g.full_name,
                                          guestPhone: g.phone ? String(g.phone) : editMeta.guestPhone,
                                        });
                                        setShowEditGuestSuggest(false);
                                      }}
                                      className="w-full text-left px-2.5 py-1.5 hover:bg-emerald-50/70 transition-colors flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div className="text-[11px] font-bold text-gray-900 truncate">{g.full_name}</div>
                                        <div className="text-[10px] text-gray-500 truncate">
                                          {g.phone || 'Tanpa No. HP'} {g.city ? `· ${g.city}` : ''}
                                        </div>
                                      </div>
                                      <div className="shrink-0 flex flex-col items-end gap-0.5">
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                                          {tierLabel}
                                        </span>
                                        <span className="text-[10px] font-semibold text-emerald-700">
                                          {pts.toLocaleString('id-ID')} Poin
                                        </span>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-gray-600 mb-0.5">Nomor WhatsApp untuk struk (opsional) — No. WhatsApp</label>
                            <input
                              type="tel"
                              maxLength={50}
                              value={editMeta.guestPhone}
                              onChange={e => updateEditMeta({ guestPhone: e.target.value })}
                              className="w-full text-xs border border-gray-200 rounded-lg p-2"
                              placeholder="08… atau +62…"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-gray-600 mb-0.5">Catatan pesanan (opsional) — Catatan Order</label>
                            <input
                              type="text"
                              maxLength={1000}
                              value={editMeta.orderNotes}
                              onChange={e => updateEditMeta({ orderNotes: e.target.value })}
                              className="w-full text-xs border border-gray-200 rounded-lg p-2"
                              placeholder="Catatan pesanan (opsional)"
                            />
                          </div>
                          {activeEditCrmGuest && (
                            <div className="sm:col-span-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-emerald-950">{activeEditCrmGuest.full_name}</span>
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-100 text-amber-900 border border-amber-300">
                                    Member {activeEditCrmGuest.loyalty_tier_name || activeEditCrmGuest.loyalty_tier || 'BRONZE'}
                                  </span>
                                  <span className="text-[11px] text-emerald-800 font-semibold">
                                    · {Number(activeEditCrmGuest.loyalty_points || 0).toLocaleString('id-ID')} Poin
                                  </span>
                                </div>
                              </div>
                              {canDiscountPos && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {Number(activeEditCrmGuest.tier_discount_pct || 0) > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const pct = Number(activeEditCrmGuest.tier_discount_pct || 0);
                                        const tierName = activeEditCrmGuest.loyalty_tier_name || activeEditCrmGuest.loyalty_tier || 'Member';
                                        updateEditMeta({
                                          orderDiscountType: 'PERCENT',
                                          orderDiscountInput: String(pct),
                                          discountReason: `Diskon Member Tier ${tierName} (${pct}%)`,
                                        });
                                      }}
                                      className="px-2 py-1 rounded-md text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer"
                                    >
                                      Pakai Diskon Member ({Number(activeEditCrmGuest.tier_discount_pct)}%)
                                    </button>
                                  )}
                                  {Number(activeEditCrmGuest.loyalty_points || 0) > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const availPts = Math.max(0, Math.floor(Number(activeEditCrmGuest.loyalty_points || 0)));
                                        const ptVal = Math.max(1, Number(posLoyaltySettings?.point_value_idr || 350));
                                        const nominalRp = availPts * ptVal;
                                        updateEditMeta({
                                          orderDiscountType: 'NOMINAL',
                                          orderDiscountInput: String(Math.round(nominalRp)),
                                          discountReason: `Tukar ${availPts} Poin Loyalitas CRM (${activeEditCrmGuest.full_name})`,
                                        });
                                      }}
                                      className="px-2 py-1 rounded-md text-[11px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer"
                                    >
                                      Pakai Poin ({Number(activeEditCrmGuest.loyalty_points || 0)} Poin)
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Metadata read-only (hanya saat VOIDED atau saat conflict) */}
                      {editMode === 'readonly' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600 space-y-1">
                          <div><strong className="text-gray-500">Meja:</strong> {editingOrder.tableNumber ?? 'Takeaway'}</div>
                          <div><strong className="text-gray-500">Nama Tamu:</strong> {editingOrder.guestName ?? 'Walk-in Guest'}</div>
                          <div><strong className="text-gray-500">No. WhatsApp:</strong> {editingOrder.guestPhone ?? '—'}</div>
                          <div><strong className="text-gray-500">Catatan:</strong> {editingOrder.orderNotes ?? '—'}</div>
                          <div><strong className="text-gray-500">Alasan Diskon:</strong> {editingOrder.discountReason ?? '—'}</div>
                          <div>
                            <strong className="text-gray-500">Diskon Order:</strong>{' '}
                            {editingOrder.orderDiscountType
                              ? `${editingOrder.orderDiscountType} ${editingOrder.orderDiscountValue ?? 0}`
                              : '—'}
                          </div>
                        </div>
                      )}

                      {/* ── Cart items (seragam dengan Slip Pesanan Gambar 3) ── */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-bold text-gray-700 uppercase tracking-wide">
                            Item Pesanan ({(editCart ?? []).length})
                          </h3>
                        </div>

                        {(editCart ?? []).length === 0 ? (
                          <div className="py-6 text-center text-xs text-gray-400">
                            Klik item menu di samping untuk menambahkan pesanan.
                          </div>
                        ) : (editCart ?? []).map((line, idx) => {
                          const editNoteKey = `edit-${line.localId || line.orderItemId || idx}`;
                          const showEditNote = Boolean((line.notes ?? '').trim() !== '' || expandedNoteKeys[editNoteKey]);
                          return (
                          <div
                            key={line.orderItemId ?? `new-${line.menuItemId}-${idx}`}
                            className="px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-1.5 flex-nowrap">
                              <div className="flex items-center gap-1 flex-1 min-w-0">
                                <span className="font-semibold text-xs text-gray-800 truncate" title={line.name}>
                                  {line.name}
                                </span>
                                {line.orderItemId === undefined && (
                                  <span className="text-[9px] px-1 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200 font-semibold shrink-0">BARU</span>
                                )}
                              </div>

                              {/* Diskon item inline */}
                              {editMode === 'edit' && !editSaving && !editConflict && canDiscountPos && (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <div className="flex items-center w-14 min-w-0 border border-gray-200 rounded-md bg-white overflow-hidden">
                                    <span className="px-1 py-0.5 text-[10px] font-semibold text-gray-500 bg-gray-50 border-r border-gray-200 select-none shrink-0">
                                      {(line.discount_type ?? 'PERCENT') === 'NOMINAL' ? 'Rp' : '%'}
                                    </span>
                                    <input
                                      aria-label={`Nilai diskon item ${line.name}`}
                                      type="number"
                                      min={0}
                                      max={(line.discount_type ?? 'PERCENT') === 'PERCENT' ? 100 : undefined}
                                      value={line.discount_value ?? ''}
                                      onChange={e => {
                                        const raw = e.target.value;
                                        if (raw.trim() === '') {
                                          updateEditCartItemMeta(idx, {
                                            discount_type: null,
                                            discount_value: null,
                                          });
                                        } else {
                                          updateEditCartItemMeta(idx, {
                                            discount_type: line.discount_type ?? 'PERCENT',
                                            discount_value: Number(raw),
                                          });
                                        }
                                      }}
                                      placeholder="0"
                                      className="w-full min-w-0 px-1 py-0.5 text-[11px] bg-white focus:outline-hidden"
                                    />
                                  </div>
                                  <select
                                    aria-label={`Satuan diskon item ${line.name}`}
                                    value={line.discount_type ?? 'PERCENT'}
                                    onChange={e => {
                                      const v = e.target.value;
                                      const nextType: 'NOMINAL' | 'PERCENT' | null =
                                        (v === 'NOMINAL' || v === 'Rp')
                                          ? 'NOMINAL'
                                          : (v === 'PERCENT' || v === '%')
                                            ? 'PERCENT'
                                            : null;
                                      updateEditCartItemMeta(idx, {
                                        discount_type: nextType,
                                      });
                                    }}
                                    className="w-11 shrink-0 border border-gray-200 rounded-md px-1 py-0.5 text-[11px] font-medium bg-white"
                                  >
                                    <option value="NOMINAL">Rp</option>
                                    <option value="PERCENT">%</option>
                                  </select>
                                </div>
                              )}

                              {/* Qty control */}
                              {editMode === 'edit' && !editSaving && !editConflict ? (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => updateEditCartQuantity(idx, -1)}
                                    disabled={line.quantity <= 1}
                                    className="w-5 h-5 flex items-center justify-center rounded border border-gray-300 bg-white text-gray-700 font-bold text-xs hover:bg-gray-100 disabled:opacity-30 cursor-pointer"
                                    aria-label="Kurangi jumlah"
                                  >−</button>
                                  <span className="w-8 text-center text-xs font-bold text-gray-900">{line.quantity}</span>
                                  <button
                                    type="button"
                                    onClick={() => updateEditCartQuantity(idx, 1)}
                                    className="w-5 h-5 flex items-center justify-center rounded border border-gray-300 bg-white text-gray-700 font-bold text-xs hover:bg-gray-100 cursor-pointer"
                                    aria-label="Tambah jumlah"
                                  >+</button>
                                </div>
                              ) : (
                                <span className="text-xs font-bold text-gray-900 shrink-0">× {line.quantity}</span>
                              )}

                              {/* Total baris */}
                              <span
                                data-edit-line-total={line.name}
                                className="font-bold text-xs text-gray-900 tabular-nums shrink-0 text-right min-w-[4.25rem]"
                              >
                                {editPreview?.lines[idx]
                                  ? formatIDR(editPreview.lines[idx].net)
                                  : formatIDR(line.unit_price * line.quantity)}
                              </span>

                              {/* Toggle catatan item */}
                              {editMode === 'edit' && !editSaving && !editConflict && (
                                <button
                                  type="button"
                                  title={showEditNote ? 'Sembunyikan catatan item' : 'Tambah / edit catatan item'}
                                  onClick={() => setExpandedNoteKeys(prev => ({ ...prev, [editNoteKey]: !showEditNote }))}
                                  className={`w-5 h-5 flex items-center justify-center rounded transition-colors shrink-0 cursor-pointer ${
                                    (line.notes ?? '').trim() !== ''
                                      ? 'text-purple-700 bg-purple-50 hover:bg-purple-100'
                                      : 'text-gray-400 hover:text-gray-600 hover:bg-gray-100'
                                  }`}
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                  </svg>
                                </button>
                              )}

                              {/* Hapus item (selalu tampil di mode edit agar semua item bisa dihapus/diganti) */}
                              {editMode === 'edit' && !editSaving && !editConflict && (
                                <button
                                  type="button"
                                  aria-label={`Hapus item ${line.name}`}
                                  title="Hapus item"
                                  onClick={() => removeEditCartLine(idx)}
                                  className="w-5 h-5 flex items-center justify-center rounded text-red-500 hover:text-red-700 hover:bg-red-50 text-sm font-bold leading-none shrink-0 cursor-pointer"
                                >
                                  ×
                                </button>
                              )}
                            </div>

                            {/* Catatan item selebar baris */}
                            {editMode === 'edit' && !editSaving && !editConflict ? (
                              <input
                                aria-label={`Catatan item ${line.name}`}
                                type="text"
                                maxLength={1000}
                                value={line.notes ?? ''}
                                onChange={e => updateEditCartItemMeta(idx, { notes: e.target.value || null })}
                                placeholder="Catatan item (opsional)"
                                className={showEditNote ? 'w-full border border-gray-200 rounded-md px-2 py-0.5 bg-white text-[11px]' : 'sr-only'}
                              />
                            ) : (
                              (line.notes || line.discount_type) ? (
                                <div className="text-[11px] text-gray-500 space-y-0.5">
                                  {line.notes && <p><strong className="text-gray-400">Catatan:</strong> {line.notes}</p>}
                                  {line.discount_type && (
                                    <p><strong className="text-gray-400">Diskon:</strong> {line.discount_type} {line.discount_value ?? 0}{line.discount_type === 'PERCENT' ? '%' : ' IDR'}</p>
                                  )}
                                </div>
                              ) : null
                            )}
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Footer Slip Pesanan EDIT (seragam dengan Gambar 3) */}
                <div className="shrink-0 pt-3 border-t border-gray-100 bg-white space-y-2">
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>Subtotal</span>
                    <span>{formatIDR(editPreview?.subtotal ?? 0)}</span>
                  </div>

                  {editMode === 'edit' && editMeta && canDiscountPos && (
                    <div className="space-y-2">
                      <div>
                        <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
                          <span className="shrink-0">Diskon pesanan</span>
                          <div className="flex items-center border border-gray-200 rounded bg-white px-2 py-1 flex-1">
                            <span className="text-xs text-gray-500 mr-1 select-none font-normal">
                              {editMeta.orderDiscountType === 'NOMINAL' ? 'Rp' : '%'}
                            </span>
                            <input
                              aria-label="Nilai diskon pesanan edit"
                              type="number"
                              min={0}
                              max={(editMeta.orderDiscountType || 'PERCENT') === 'PERCENT' ? 100 : undefined}
                              value={editMeta.orderDiscountInput}
                              onChange={e => {
                                const val = e.target.value;
                                if (val.trim() === '') {
                                  updateEditMeta({ orderDiscountType: '', orderDiscountInput: '' });
                                } else {
                                  const effType = (editMeta.orderDiscountType || 'PERCENT') as 'NOMINAL' | 'PERCENT';
                                  updateEditMeta({ orderDiscountType: effType, orderDiscountInput: val });
                                }
                              }}
                              placeholder="0"
                              className="w-full text-xs outline-none bg-transparent font-normal"
                            />
                          </div>
                          <select
                            aria-label="Satuan diskon pesanan edit"
                            value={editMeta.orderDiscountType || 'PERCENT'}
                            onChange={e => {
                              const v = e.target.value;
                              const nextType: 'NOMINAL' | 'PERCENT' = (v === 'NOMINAL' || v === 'Rp') ? 'NOMINAL' : 'PERCENT';
                              updateEditMeta({ orderDiscountType: nextType });
                            }}
                            className="w-16 border border-gray-200 rounded p-1 text-xs bg-white font-normal"
                          >
                            <option value="NOMINAL">Rp</option>
                            <option value="PERCENT">%</option>
                          </select>
                        </label>
                      </div>
                      <div>
                        <label className="sr-only">Alasan Diskon</label>
                        <input
                          aria-label="Alasan diskon pesanan"
                          type="text"
                          maxLength={100}
                          value={editMeta.discountReason}
                          onChange={e => updateEditMeta({ discountReason: e.target.value })}
                          placeholder="Alasan diskon (opsional)"
                          className="w-full border border-gray-200 rounded p-2 text-xs"
                        />
                      </div>
                      <p className="text-[11px] text-gray-500">Diskon pesanan dihitung setelah diskon setiap baris.</p>
                    </div>
                  )}

                  {editPreview && (
                    <>
                      <div className="flex justify-between text-xs text-gray-500">
                        <span>Diskon item</span>
                        <span>{formatIDR(editPreview.itemDiscount)}</span>
                      </div>
                      <div className="flex justify-between text-xs text-gray-500">
                        <span>Diskon pesanan</span>
                        <span>{formatIDR(editPreview.orderDiscount)}</span>
                      </div>
                    </>
                  )}

                  {/* Interactive Service Charge & PBJT checkboxes (seperti Gambar 3) */}
                  {(() => {
                    const effSvcOn = editMeta?.svcEnabled !== undefined ? editMeta.svcEnabled : editingOrder.svcSnapshotEnabled;
                    const effTaxOn = editMeta?.taxEnabled !== undefined ? editMeta.taxEnabled : editingOrder.taxSnapshotEnabled;
                    const effSvcPct = editingOrder.svcSnapshotPercent > 0
                      ? editingOrder.svcSnapshotPercent
                      : (pricingSettings.status === 'ready' && pricingSettings.data.service_charge_percent > 0 ? pricingSettings.data.service_charge_percent : 10);
                    const effTaxPct = editingOrder.taxSnapshotPercent > 0
                      ? editingOrder.taxSnapshotPercent
                      : (pricingSettings.status === 'ready' && pricingSettings.data.tax_percent > 0 ? pricingSettings.data.tax_percent : 10);
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={effSvcOn}
                              disabled={editMode !== 'edit' || editSaving || editConflict !== null}
                              onChange={e => updateEditMeta({ svcEnabled: e.target.checked })}
                              className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                              aria-label="Aktifkan Service Charge edit"
                            />
                            <span>
                              Service Charge <span className="text-gray-400">({effSvcPct}%)</span>
                            </span>
                          </label>
                          <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={effTaxOn}
                              disabled={editMode !== 'edit' || editSaving || editConflict !== null}
                              onChange={e => updateEditMeta({ taxEnabled: e.target.checked })}
                              className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                              aria-label="Aktifkan PBJT edit"
                            />
                            <span>
                              PBJT <span className="text-gray-400">({effTaxPct}%)</span>
                            </span>
                          </label>
                        </div>
                        {editPreview && editPreview.serviceCharge > 0 && (
                          <div className="flex justify-between text-xs text-gray-500">
                            <span>Service Charge ({effSvcPct}%)</span>
                            <span>{formatIDR(editPreview.serviceCharge)}</span>
                          </div>
                        )}
                        {editPreview && editPreview.tax > 0 && (
                          <div className="flex justify-between text-xs text-gray-500">
                            <span>PBJT ({effTaxPct}%)</span>
                            <span>{formatIDR(editPreview.tax)}</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="flex justify-between items-center text-sm font-bold text-gray-900 pt-1">
                    <span>Total perkiraan</span>
                    <span>{formatIDR(editPreview?.total ?? 0)}</span>
                  </div>

                  {/* Blok: semua item dihapus */}
                  {!editConflict && editCart !== null && editCart.length === 0 && editMode === 'edit' && (
                    <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
                      Semua item dihapus. Tambahkan minimal 1 item menu di kiri sebelum menyimpan, atau hapus pesanan ini.
                    </div>
                  )}

                  {/* Aksi Simpan & Bayar berdampingan di bawah rincian total */}
                  {editMode === 'edit' && !editConflict && (
                    <div className="flex gap-2 pt-2 border-t border-gray-100">
                      {(!editSuccess || hasUnsavedEditChanges) && (
                        <button
                          type="button"
                          onClick={() => void saveEditedOrder()}
                          disabled={editSaving || editLoading || editConflict !== null || editIdentityUnresolved !== null || (editCart !== null && editCart.length === 0)}
                          className="flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shadow-xs cursor-pointer"
                        >
                          {editSaving ? 'Menyimpan…' : (hasUnsavedEditChanges ? 'Simpan Perubahan' : 'Simpan')}
                        </button>
                      )}
                      {onOpenCashPayment && editingOrder !== null && editingOrder.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={() => void handleEditPay()}
                          disabled={editSaving || editLoading || editPayPending || editIdentityUnresolved !== null || editAmbiguous}
                          className="flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-emerald-800 hover:bg-emerald-900 text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors shadow-xs cursor-pointer"
                        >
                          {editPayPending ? 'Menunggu simpan…' : 'Bayar'}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Loading detail */}
                  {editLoading && (
                    <div className="text-xs text-gray-500 flex items-center gap-2">
                      <span className="w-4 h-4 border-2 border-purple-300 border-t-purple-900 rounded-full animate-spin" />
                      Memuat detail order…
                    </div>
                  )}
                </div>
              </div>

              </div>
            ) : (
              <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
                <div className="shrink-0 flex items-center justify-between border-b border-gray-100 pb-2.5">
                  <h3 className="font-bold text-sm text-gray-900">Slip Pesanan</h3>
                  <span className="text-xs bg-purple-50 text-purple-700 font-semibold px-2 py-0.5 rounded-full">
                    {cart.reduce((c, l) => c + l.qty, 0)} Items
                  </span>
                </div>

                {/* Area isi tengah Slip Pesanan CREATE yang dapat digulir */}
                <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3 my-2">
                {/* Table & Guest Form — terkunci saat pending/ambigu agar
                     payload replay tetap identik dengan snapshot */}
                <div className={`space-y-2 ${draftLocked ? 'opacity-60' : ''}`}>
                  {/* ── Mode POS header: pilih tamu menginap ATAU pelanggan manual ── */}
                  {showGuestPicker && !pickedGuest && (
                    <div>
                      <label className="text-[10px] uppercase font-bold text-gray-500 block mb-1">Tamu</label>
                      <GuestPicker
                        propertyId={propertyId!}
                        authFetch={authFetch}
                        disabled={draftLocked}
                        onGuestSelected={(g) => {
                          // Guard: jangan ubah pickedGuest/nama/konteks saat
                          // draft ter-lock atau request sedang in-flight.
                          if (draftLocked || submittingRef.current) return;
                          setPickedGuest(g);
                          setGuestPhone(g.guest_phone ? String(g.guest_phone) : '');
                          // Set guest_name dari reservasi — hanya bila draft masih kosong
                          // (tidak menyentuh draft yang sudah ada).
                          if (cart.length === 0 && idempotencySnapshotRef.current === null && !saving) {
                            setGuestName(g.guest_name || '');
                          }
                        }}
                      />
                    </div>
                  )}

                  {/* ── Tamu reservasi dipilih: identitas read-only ── */}
                  {showGuestPicker && pickedGuest && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-gray-500">Tamu Terhubung</span>
                        <button
                          type="button"
                          onClick={() => {if (canMutateDraft()) {setPickedGuest(null); setGuestPhone('');}}}
                          disabled={draftLocked}
                          className="text-[10px] text-gray-400 hover:text-gray-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Hapus
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                          Kamar {pickedGuest.room_number || '-'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-stone-50 text-stone-700 border border-stone-200">
                          {pickedGuest.guest_name || 'Tamu'}
                        </span>
                        {pickedGuest.reservation_id && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-800 border border-purple-200">
                            Res #{String(pickedGuest.reservation_id)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ── Form input: Nomor Meja (hanya saat pelanggan manual) + Nama Tamu ── */}
                  <div className="grid grid-cols-2 gap-2">
                    {/* Nomor Meja (manual) ATAU Kamar readonly (reservasi scoped/header) */}
                    {reservationId != null ? (
                      // Dari reservasi asal (scoped): Kamar readonly memakai roomNumberInitial
                      <div>
                        <label className="text-[10px] uppercase font-bold text-gray-500">Kamar</label>
                        <input
                          type="text"
                          value={roomNumberInitial ?? ''}
                          readOnly
                          disabled
                          className="w-full text-xs bg-gray-100 border border-gray-200 rounded-lg p-1.5 mt-0.5 text-gray-500 cursor-not-allowed"
                        />
                      </div>
                    ) : showGuestPicker && pickedGuest ? (
                      // Dari header dengan tamu terpilih: Kamar readonly memakai pickedGuest.room_number
                      <div>
                        <label className="text-[10px] uppercase font-bold text-gray-500">Kamar</label>
                        <input
                          type="text"
                          value={pickedGuest.room_number || ''}
                          readOnly
                          disabled
                          className="w-full text-xs bg-gray-100 border border-gray-200 rounded-lg p-1.5 mt-0.5 text-gray-500 cursor-not-allowed"
                        />
                      </div>
                    ) : (
                      // Pelanggan manual: Nomor Meja editable
                      <div>
                        <label className="text-[10px] uppercase font-bold text-gray-500">Nomor Meja</label>
                        <input
                          type="text"
                          value={tableNumber}
                          onChange={(e) => {if (canMutateDraft()) setTableNumber(e.target.value);}}
                          disabled={draftLocked}
                          placeholder="Contoh: Meja 1"
                          className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg p-1.5 mt-0.5"
                        />
                      </div>
                    )}
                    {/* Nama Tamu — read-only bila reservasi terhubung (header/scoped),
                        input biasa dengan rekomendasi autocomplete CRM bila pelanggan manual */}
                    {(showGuestPicker && pickedGuest) || reservationId != null ? (
                      <div>
                        <label className="text-[10px] uppercase font-bold text-gray-500">Nama Tamu</label>
                        <input
                          type="text"
                          value={pickedGuest ? (pickedGuest.guest_name ?? '') : (guestNameInitial ?? guestName)}
                          readOnly
                          disabled
                          className="w-full text-xs bg-gray-100 border border-gray-200 rounded-lg p-1.5 mt-0.5 text-gray-500 cursor-not-allowed"
                        />
                      </div>
                    ) : (
                      <div className="relative">
                        <label className="text-[10px] uppercase font-bold text-gray-500">Nama Tamu</label>
                        <input
                          type="text"
                          value={guestName}
                          onFocus={() => setShowGuestSuggest(true)}
                          onBlur={() => setTimeout(() => setShowGuestSuggest(false), 180)}
                          onChange={(e) => {
                            if (canMutateDraft()) {
                              setGuestName(e.target.value);
                              setShowGuestSuggest(true);
                            }
                          }}
                          disabled={draftLocked}
                          placeholder="Ketik nama tamu (rekomendasi CRM)..."
                          className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg p-1.5 mt-0.5"
                        />
                        {showGuestSuggest && !draftLocked && crmGuestSuggestions.length > 0 && (
                          <div className="absolute left-0 right-0 z-30 mt-1 max-h-52 overflow-y-auto rounded-lg border border-emerald-200 bg-white shadow-lg divide-y divide-gray-100">
                            <div className="px-2.5 py-1 bg-emerald-50/70 text-[10px] font-bold uppercase tracking-wider text-emerald-800 flex items-center justify-between">
                              <span>Rekomendasi Tamu CRM</span>
                              <span>{crmGuestSuggestions.length} cocok</span>
                            </div>
                            {crmGuestSuggestions.map((g) => {
                              const tierLabel = g.loyalty_tier_name || g.loyalty_tier || 'BRONZE';
                              const tierDisc = Number(g.tier_discount_pct || 0);
                              const pts = Number(g.loyalty_points || 0);
                              return (
                                <button
                                  key={g.id}
                                  type="button"
                                  onMouseDown={(ev) => {
                                    ev.preventDefault();
                                    if (!canMutateDraft()) return;
                                    setSelectedCrmGuest(g);
                                    setGuestName(g.full_name || '');
                                    if (g.phone) {
                                      setGuestPhone(String(g.phone));
                                    }
                                    setShowGuestSuggest(false);
                                  }}
                                  className="w-full text-left px-2.5 py-1.5 hover:bg-emerald-50/70 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-gray-900 truncate">{g.full_name}</div>
                                    <div className="text-[10px] text-gray-500 truncate">
                                      {g.phone || 'Tanpa No. WA'} {g.city ? `· ${g.city}` : ''}
                                    </div>
                                  </div>
                                  <div className="shrink-0 flex flex-col items-end gap-0.5">
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                                      {tierLabel}{tierDisc > 0 ? ` (${tierDisc}%)` : ''}
                                    </span>
                                    <span className="text-[10px] font-semibold text-emerald-700">
                                      {pts.toLocaleString('id-ID')} Poin
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Kartu Member CRM & Poin Loyalitas di POS */}
                  {activeCrmGuest && (
                    <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-emerald-950 truncate">{activeCrmGuest.full_name}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-100 text-amber-900 border border-amber-300">
                              Member {activeCrmGuest.loyalty_tier_name || activeCrmGuest.loyalty_tier || 'BRONZE'}
                            </span>
                            {Number(activeCrmGuest.tier_discount_pct || 0) > 0 && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                                Diskon {Number(activeCrmGuest.tier_discount_pct)}%
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-emerald-800 mt-0.5">
                            Saldo Poin: <span className="font-bold">{Number(activeCrmGuest.loyalty_points || 0).toLocaleString('id-ID')} Poin</span>
                            {' '}
                            <span className="text-emerald-700/80">
                              (Setara {formatIDR(Number(activeCrmGuest.loyalty_points || 0) * Number(posLoyaltySettings?.point_value_idr || 350))})
                            </span>
                          </div>
                        </div>
                        {selectedCrmGuest && !pickedGuest && reservationId === null && (
                          <button
                            type="button"
                            disabled={draftLocked}
                            onClick={() => {
                              if (!canMutateDraft()) return;
                              setSelectedCrmGuest(null);
                              setPosPointsToRedeem(0);
                              setPosRedeemPointsInput('');
                            }}
                            className="text-[10px] text-gray-500 hover:text-red-600 px-1.5 py-0.5 rounded border border-gray-200 bg-white"
                            title="Lepas tautan member CRM"
                          >
                            Reset
                          </button>
                        )}
                      </div>

                      {canDiscountPos && (
                        <div className="pt-1 border-t border-emerald-200/70 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {Number(activeCrmGuest.tier_discount_pct || 0) > 0 && (
                              <button
                                type="button"
                                disabled={draftLocked}
                                onClick={() => {
                                  if (!canMutateDraft()) return;
                                  const pct = Number(activeCrmGuest.tier_discount_pct || 0);
                                  const tierName = activeCrmGuest.loyalty_tier_name || activeCrmGuest.loyalty_tier || 'Member';
                                  setOrderDiscountType('PERCENT');
                                  setOrderDiscountInput(String(pct));
                                  setDiscountReason(`Diskon Member Tier ${tierName} (${pct}%)`);
                                  setPosPointsToRedeem(0);
                                }}
                                className="px-2 py-1 rounded-md text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer disabled:opacity-40"
                              >
                                Pakai Diskon Member ({Number(activeCrmGuest.tier_discount_pct)}%)
                              </button>
                            )}

                            {Number(activeCrmGuest.loyalty_points || 0) > 0 && (
                              <div className="flex items-center gap-1 flex-1 min-w-[180px]">
                                <input
                                  type="number"
                                  min={1}
                                  max={Number(activeCrmGuest.loyalty_points || 0)}
                                  value={posRedeemPointsInput}
                                  disabled={draftLocked}
                                  onChange={(e) => setPosRedeemPointsInput(e.target.value)}
                                  placeholder={`Jml poin (maks ${Number(activeCrmGuest.loyalty_points || 0)})`}
                                  className="w-28 text-[11px] bg-white border border-emerald-300 rounded-md px-2 py-1"
                                />
                                <button
                                  type="button"
                                  disabled={draftLocked}
                                  onClick={() => {
                                    if (!canMutateDraft()) return;
                                    const availPts = Math.max(0, Math.floor(Number(activeCrmGuest.loyalty_points || 0)));
                                    const ptVal = Math.max(1, Number(posLoyaltySettings?.point_value_idr || 350));
                                    const maxNeededPts = cartSubtotal > 0 ? Math.min(availPts, Math.ceil(cartSubtotal / ptVal)) : availPts;
                                    const rawReq = Math.floor(Number(posRedeemPointsInput || 0));
                                    const ptsToUse = rawReq > 0 ? Math.min(rawReq, maxNeededPts) : maxNeededPts;
                                    if (ptsToUse <= 0) return;
                                    const nominalRp = Math.min(cartSubtotal > 0 ? cartSubtotal : ptsToUse * ptVal, ptsToUse * ptVal);
                                    setPosRedeemPointsInput(String(ptsToUse));
                                    setPosPointsToRedeem(ptsToUse);
                                    setOrderDiscountType('NOMINAL');
                                    setOrderDiscountInput(String(Math.round(nominalRp)));
                                    setDiscountReason(`Tukar ${ptsToUse} Poin Loyalitas CRM (${activeCrmGuest.full_name})`);
                                  }}
                                  className="px-2 py-1 rounded-md text-[11px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                                >
                                  Pakai Poin
                                </button>
                              </div>
                            )}
                          </div>
                          {posPointsToRedeem > 0 && (
                            <div className="text-[10px] font-semibold text-emerald-900 bg-emerald-100/80 px-2 py-1 rounded flex items-center justify-between">
                              <span>
                                Akan memotong <strong>{posPointsToRedeem.toLocaleString('id-ID')} Poin</strong> saat pesanan disimpan
                              </span>
                              <button
                                type="button"
                                disabled={draftLocked}
                                onClick={() => {
                                  if (!canMutateDraft()) return;
                                  setPosPointsToRedeem(0);
                                  setPosRedeemPointsInput('');
                                  setOrderDiscountInput('');
                                  setDiscountReason('');
                                }}
                                className="text-red-700 hover:underline font-bold ml-2"
                              >
                                Batal Poin
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-gray-600">Nomor WhatsApp untuk struk (opsional)
                    <input type="tel" maxLength={50} value={guestPhone} disabled={draftLocked}
                      onChange={e => {if (canMutateDraft()) setGuestPhone(e.target.value);}}
                      placeholder="08… atau +62…" className="block mt-1 w-full text-xs border border-gray-200 rounded-lg p-2" />
                  </label>
                  <label className="block text-xs font-semibold text-gray-600">Catatan pesanan (opsional)
                    <textarea maxLength={1000} rows={2} value={orderNotes} disabled={draftLocked}
                      onChange={e => {if (canMutateDraft()) setOrderNotes(e.target.value);}}
                      className="block mt-1 w-full text-xs border border-gray-200 rounded-lg p-2" />
                  </label>
                </div>

                {/* Cart Items */}
                <div className="space-y-1.5">
                  {cart.length === 0 ? (
                    <div className="py-8 text-center text-xs text-gray-400">
                      Klik item menu di samping untuk menambahkan pesanan.
                    </div>
                  ) : (
                    cart.map(({ item, qty, discountType = 'PERCENT', discountInput = '', notes = '' }, lineIndex) => {
                      const lineKey = getCartLineKey(item);
                      const createNoteKey = `create-${lineKey}`;
                      const showCreateNote = Boolean((notes ?? '').trim() !== '' || expandedNoteKeys[createNoteKey]);
                      return (
                      <div
                        key={lineKey}
                        className="px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1.5 flex-nowrap">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-gray-800 truncate" title={item.name}>{item.name}</div>
                          </div>

                          {canDiscountPos && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              {/* Input angka diskon langsung (placeholder 0, default satuan %).
                                  Nilai kosong / 0 = tanpa diskon. Normalisasi leading-zero
                                  (01→1, 0050→50) dilakukan pada onChange. */}
                              <div className="flex items-center border border-gray-200 rounded-md bg-white px-1.5 py-0.5 w-14">
                                <span className="text-[10px] text-gray-500 mr-0.5 select-none shrink-0">
                                  {discountType === 'PERCENT' ? '%' : 'Rp'}
                                </span>
                                <input
                                  aria-label={`Nilai diskon ${item.name}`}
                                  type="text"
                                  inputMode={discountType === 'PERCENT' ? 'decimal' : 'numeric'}
                                  value={discountInput}
                                  disabled={draftLocked}
                                  onFocus={() => { /* select-on-focus via select-all */ (document.activeElement as HTMLInputElement | null)?.select?.(); }}
                                  onChange={e => {
                                    if (!canMutateDraft()) return;
                                    const t = (discountType || 'PERCENT') as PosDiscountType;
                                    const val = normalizeDiscountInput(e.target.value, t);
                                    changeLine(lineKey, { discountType: t, discountInput: val });
                                  }}
                                  className="w-full min-w-0 text-[11px] outline-none bg-transparent"
                                  placeholder="0"
                                />
                              </div>
                              <select
                                aria-label={`Satuan diskon ${item.name}`}
                                value={discountType === 'PERCENT' ? '%' : 'Rp'}
                                disabled={draftLocked}
                                onChange={e => {
                                  if (!canMutateDraft()) return;
                                  const newType: PosDiscountType = e.target.value === '%' ? 'PERCENT' : 'NOMINAL';
                                  const currentType = (discountType || 'PERCENT') as PosDiscountType;
                                  if (newType !== currentType) {
                                    changeLine(lineKey, { discountType: newType, discountInput: '' });
                                  } else {
                                    changeLine(lineKey, { discountType: newType });
                                  }
                                }}
                                className="w-11 shrink-0 border border-gray-200 rounded-md px-1 py-0.5 text-[11px] bg-white"
                              >
                                <option value="Rp">Rp</option>
                                <option value="%">%</option>
                              </select>
                            </div>
                          )}

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Kurangi jumlah ${item.name}`}
                              onClick={() => updateCartQty(lineKey, -1)}
                              disabled={draftLocked}
                              className="w-5 h-5 flex items-center justify-center rounded border border-gray-300 bg-white text-gray-700 font-bold hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                              -
                            </button>
                            <span className="font-bold w-5 text-center text-gray-900">{qty}</span>
                            <button
                              type="button"
                              aria-label={`Tambah jumlah ${item.name}`}
                              onClick={() => updateCartQty(lineKey, 1)}
                              disabled={draftLocked}
                              className="w-5 h-5 flex items-center justify-center rounded border border-gray-300 bg-white text-gray-700 font-bold hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                              +
                            </button>
                          </div>

                          <span
                            data-line-total={item.name}
                            className="font-bold text-gray-900 tabular-nums shrink-0 text-right min-w-[4.25rem]"
                          >
                            {draftPreview.value
                              ? formatIDR(draftPreview.value.lines[lineIndex].net)
                              : formatIDR(Number(item.price) * qty)}
                          </span>

                          <button
                            type="button"
                            title={showCreateNote ? 'Sembunyikan catatan item' : 'Tambah / edit catatan item'}
                            onClick={() => setExpandedNoteKeys(prev => ({ ...prev, [createNoteKey]: !showCreateNote }))}
                            disabled={draftLocked}
                            className={`w-5 h-5 flex items-center justify-center rounded transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                              (notes ?? '').trim() !== ''
                                ? 'text-purple-700 bg-purple-50 hover:bg-purple-100'
                                : 'text-gray-400 hover:text-gray-600 hover:bg-gray-100'
                            }`}
                          >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            aria-label={`Hapus item ${item.name}`}
                            title="Hapus item"
                            onClick={() => removeFromCart(lineKey)}
                            disabled={draftLocked}
                            className="w-5 h-5 flex items-center justify-center rounded text-red-500 hover:text-red-700 hover:bg-red-50 text-sm font-bold leading-none shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            ×
                          </button>
                        </div>

                        <input
                          aria-label={`Catatan ${item.name}`}
                          type="text"
                          maxLength={1000}
                          value={notes}
                          disabled={draftLocked}
                          onChange={e => changeLine(lineKey, {notes: e.target.value})}
                          placeholder="Catatan item (opsional)"
                          className={showCreateNote ? 'w-full border border-gray-200 rounded-md px-2 py-0.5 bg-white text-[11px]' : 'sr-only'}
                        />
                      </div>
                      );
                    })
                  )}
                </div>
                </div>

              </div>
            )}
            </div>

            {/* Total & Checkout (CREATE only — disembunyikan saat membuka order existing) */}
            {editingOrder === null && (
            <div className="shrink-0 border-t border-gray-100 pt-3 space-y-2">
              <div className="flex justify-between text-xs text-gray-500">
                <span>Subtotal</span>
                <span>{formatIDR(cartSubtotal)}</span>
              </div>
              {canDiscountPos && <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
                  <span className="shrink-0">Diskon pesanan</span>
                  {/* Input angka diskon langsung + pilihan satuan Rp / %.
                      Nilai kosong / 0 = tanpa diskon. Keputusan #7: toggle
                      satuan me-reset nilai ke kosong. */}
                  <div className="flex items-center border border-gray-200 rounded bg-white px-2 py-1 flex-1">
                    <span className="text-xs text-gray-500 mr-1 select-none font-normal">
                      {orderDiscountType === 'PERCENT' ? '%' : 'Rp'}
                    </span>
                    <input
                      aria-label="Nilai diskon pesanan"
                      type="text"
                      inputMode={orderDiscountType === 'PERCENT' ? 'decimal' : 'numeric'}
                      value={orderDiscountInput}
                      disabled={draftLocked}
                      onFocus={() => { (document.activeElement as HTMLInputElement | null)?.select?.(); }}
                      onChange={e => {
                        if (!canMutateDraft()) return;
                        const t = (orderDiscountType || 'PERCENT') as PosDiscountType;
                        const val = normalizeDiscountInput(e.target.value, t);
                        // Set discountType eksplisit saat user mengetik nilai agar
                        // effectiveDiscount mengenali diskon (type='' + input='1000'
                        // tidak aktif bila type tidak diset).
                        setOrderDiscountType(t);
                        setOrderDiscountInput(val);
                      }}
                      className="w-full text-xs outline-none bg-transparent font-normal"
                      placeholder="0"
                    />
                  </div>
                  <select
                    aria-label="Satuan diskon pesanan"
                    value={orderDiscountType === 'PERCENT' ? '%' : 'Rp'}
                    disabled={draftLocked}
                    onChange={e => {
                      if (!canMutateDraft()) return;
                      const newType: PosDiscountType = e.target.value === '%' ? 'PERCENT' : 'NOMINAL';
                      setOrderDiscountType(newType);
                      // Keputusan #7: reset nilai hanya saat satuan benar-benar berubah.
                      if (newType !== (orderDiscountType || 'PERCENT')) {
                        setOrderDiscountInput('');
                      }
                    }}
                    className="w-16 border border-gray-200 rounded p-1 text-xs bg-white font-normal"
                  >
                    <option value="Rp">Rp</option>
                    <option value="%">%</option>
                  </select>
                </label>
                <input aria-label="Alasan diskon pesanan" type="text" maxLength={100} value={discountReason} disabled={draftLocked}
                  onChange={e => {if (canMutateDraft()) setDiscountReason(e.target.value);}} placeholder="Alasan diskon (opsional)"
                  className="w-full border border-gray-200 rounded p-2 text-xs" />
                <p className="text-[11px] text-gray-500">Diskon pesanan dihitung setelah diskon setiap baris.</p>
              </div>}
              {draftPreview.value && <>
                <div className="flex justify-between text-xs text-gray-500"><span>Diskon item</span><span>{formatIDR(draftPreview.value.itemDiscount)}</span></div>
                <div className="flex justify-between text-xs text-gray-500"><span>Diskon pesanan</span><span>{formatIDR(draftPreview.value.orderDiscount)}</span></div>
              </>}

              {/* ── Per-order Service Charge & PBJT toggles ──────────────────────
                  Terlihat di blok "Total & Checkout", di atas "Total perkiraan".
                  - Properti ON  → toggle aktif, kasir dapat ON/OFF
                  - Properti OFF → toggle terlihat abu-abu (disabled), selalu OFF
                  - draftLocked / pending / ambiguous → toggle terkunci
                  - Persentase selalu dari pengaturan properti (backend authority). */}
              {authFetch && propertyId !== null && (
                <div className={`space-y-1.5 ${draftLocked ? 'opacity-60' : ''}`}>
                  {/* Loading / error state */}
                  {pricingSettings.status === 'loading' && (
                    <p className="text-[11px] text-gray-400">
                      Memuat pengaturan pricing… submit diblokir hingga selesai.
                    </p>
                  )}
                  {pricingSettings.status === 'error' && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-amber-700">
                        {pricingSettings.message} — submit diblokir hingga pengaturan berhasil dimuat.
                      </p>
                      <button
                        type="button"
                        className="text-[11px] text-forest-700 underline underline-offset-2 hover:text-forest-900"
                        onClick={() => { void fetchPricingSettings(true); }}
                      >
                        Muat Ulang
                      </button>
                    </div>
                  )}

                  {pricingSettings.status === 'ready' && (() => {
                    const ps = pricingSettings.data;
                    return (
                    <div className="flex items-center justify-between gap-2">
                      {/* Service Charge */}
                      <label
                        className={`flex items-center gap-1.5 text-xs font-medium ${
                          !ps.service_charge_enabled
                            ? 'text-gray-400 cursor-not-allowed'
                            : 'text-gray-700 cursor-pointer'
                        }`}
                        title={
                          !ps.service_charge_enabled
                            ? 'Service charge tidak diaktifkan di pengaturan properti'
                            : `Service charge per pesanan (${ps.service_charge_percent ?? 0}%)`
                        }
                      >
                        <input
                          type="checkbox"
                          checked={svcToggleOn && !!ps.service_charge_enabled}
                          disabled={
                            draftLocked ||
                            !ps.service_charge_enabled
                          }
                          onChange={e => { if (canMutateDraft()) setSvcToggleOn(e.target.checked); }}
                          className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                          aria-label="Aktifkan Service Charge per pesanan"
                        />
                        <span>
                          Service Charge
                          {ps.service_charge_percent > 0 && (
                            <span className="text-gray-400"> ({ps.service_charge_percent}%)</span>
                          )}
                        </span>
                      </label>

                      {/* PBJT */}
                      <label
                        className={`flex items-center gap-1.5 text-xs font-medium ${
                          !ps.tax_enabled
                            ? 'text-gray-400 cursor-not-allowed'
                            : 'text-gray-700 cursor-pointer'
                        }`}
                        title={
                          !ps.tax_enabled
                            ? 'PBJT tidak diaktifkan di pengaturan properti'
                            : `PBJT per pesanan (${ps.tax_percent ?? 0}%)`
                        }
                      >
                        <input
                          type="checkbox"
                          checked={taxToggleOn && !!ps.tax_enabled}
                          disabled={
                            draftLocked ||
                            !ps.tax_enabled
                          }
                          onChange={e => { if (canMutateDraft()) setTaxToggleOn(e.target.checked); }}
                          className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                          aria-label="Aktifkan PBJT per pesanan"
                        />
                        <span>
                          PBJT
                          {ps.tax_percent > 0 && (
                            <span className="text-gray-400"> ({ps.tax_percent}%)</span>
                          )}
                        </span>
                      </label>
                    </div>
                  );})()}

                  {/* Estimasi Service Charge & PBJT */}
                  {draftPreview.value && ((draftPreview.value.serviceCharge > 0) || (draftPreview.value.tax > 0)) && (
                    <>
                      {draftPreview.value.serviceCharge > 0 && (
                        <div className="flex justify-between text-xs text-gray-500">
                          <span>Service Charge{pricingSettings.status === 'ready' && pricingSettings.data.service_charge_percent > 0 ? ` (${pricingSettings.data.service_charge_percent}%)` : ''}</span>
                          <span>{formatIDR(draftPreview.value.serviceCharge)}</span>
                        </div>
                      )}
                      {draftPreview.value.tax > 0 && (
                        <div className="flex justify-between text-xs text-gray-500">
                          <span>PBJT{pricingSettings.status === 'ready' && pricingSettings.data.tax_percent > 0 ? ` (${pricingSettings.data.tax_percent}%)` : ''}</span>
                          <span>{formatIDR(draftPreview.value.tax)}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="flex justify-between items-center text-sm font-black text-gray-900">
                <span>Total perkiraan</span>
                <span>{draftPreview.value ? formatIDR(draftPreview.value.total) : '—'}</span>
              </div>
              {draftPreview.error && <p role="alert" className="text-xs text-red-700">{draftPreview.error}</p>}
              {!canDiscountPos && hasDiscount && <div className="space-y-1 text-xs text-red-700">
                <p>Izin diskon tidak tersedia. Hapus diskon untuk menyimpan pesanan biasa.</p>
                <button type="button" disabled={draftLocked} className="underline font-semibold" onClick={() => {
                  if (!canMutateDraft()) return;
                  setCart(lines => lines.map(line => ({...line, discountType: 'PERCENT' as PosDiscountType, discountInput: ''})));
                  setOrderDiscountType('PERCENT'); setOrderDiscountInput(''); setDiscountReason('');
                }}>Hapus semua diskon</button>
              </div>}
              {draftPreview.value?.total === 0 && cart.length > 0 && <p className="text-xs text-amber-700">Total nol belum dapat dibayar.</p>}
              {!authFetch && (
                <div className="flex items-center gap-1.5 text-[11px] text-amber-700">
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 font-semibold">DEMO</span>
                  <span>Simulasi cart — tidak tersimpan, tidak dibayar, tidak diposting ke folio.</span>
                </div>
              )}
                {/* CREATE buttons — hanya saat mode CREATE */}
                {editingOrder === null && (
                <>
                    {/* Real save action — replace demo alert when authFetch is provided */}
                    {authFetch ? (
                      <>
                        {!canEditPos && (
                          <p className="text-[11px] text-stone-500 mb-1">
                            Anda tidak memiliki izin untuk membuat order POS.
                          </p>
                        )}
                        {/* Dua tombol: "Simpan Pesanan" (OPEN saja) + "Bayar"
                            (OPEN → langsung CASH payment) bila onOpenCashPayment tersedia.
                            Kedua tombol disabled saat saving/busy/draft kosong/
                            tidak ada izin edit. */}
                        <div className="flex gap-2 flex-wrap">
                          <button
                            type="button"
                            disabled={!canEditPos || !canSaveDraft || cart.length === 0 || saving || busy || billingToRoom}
                            onClick={() => void handleSaveOrder()}
                            className={`flex-1 min-w-[120px] py-2.5 rounded-xl ${
                              onOpenCashPayment
                                ? 'bg-emerald-700 hover:bg-emerald-600'
                                : 'bg-emerald-800 hover:bg-emerald-700'
                            } disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer`}
                          >
                            {saving ? 'Menyimpan…' : 'Simpan Pesanan'}
                          </button>
                          {(reservationId != null || pickedGuest?.reservation_id != null) && (
                            <button
                              type="button"
                              disabled={!canEditPos || !canSaveDraft || draftPreview.value?.total === 0 || cart.length === 0 || saving || busy || billingToRoom}
                              onClick={() => void handleSaveAndBillToRoom()}
                              className="flex-1 min-w-[140px] py-2.5 rounded-xl bg-blue-800 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer"
                            >
                              {billingToRoom ? 'Menagihkan…' : 'Tagihkan ke Kamar'}
                            </button>
                          )}
                          {onOpenCashPayment && (
                            <button
                              type="button"
                              disabled={!canEditPos || !canSaveDraft || draftPreview.value?.total === 0 || cart.length === 0 || saving || busy || billingToRoom}
                              onClick={() => void handleSaveAndPay()}
                              className="flex-1 min-w-[100px] py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer"
                            >
                              {saving ? 'Menyimpan…' : 'Bayar'}
                            </button>
                          )}
                        </div>
                      {(ambiguous || saveResult) && (
                        <div
                          className={`rounded-lg p-2 text-[11px] font-medium ${
                            saveResult?.ok
                              ? 'bg-emerald-50 border border-emerald-300 text-emerald-800'
                              : 'bg-red-50 border border-red-200 text-red-800'
                          }`}
                        >
                           {ambiguous && (
                             <>
                               <p className="font-semibold mb-1">Hasil penyimpanan belum diketahui</p>
                               <p className="mb-2">
                                 Draft &amp; idempotency key terkunci dan tidak dapat diubah —
                                 hanya tombol "Coba Lagi" yang dapat menyelesaikan keadaan ini.
                                 Gunakan tombol di bawah untuk mengirim ulang dengan key &amp;
                                 payload yang sama (aman — tidak membuat order duplikat).
                                 Draft baru dapat dibuat HANYA SETELAH replay sukses terverifikasi.
                               </p>
                             </>
                           )}
                           {saveResult && <p>{saveResult.message}</p>}
                           {(ambiguous || !saveResult?.ok) && (
                              <button
                                type="button"
                                onClick={handleRetrySave}
                                disabled={saving || !canEditPos}
                                className="mt-2 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded text-[11px] font-bold cursor-pointer"
                              >
                               Coba Lagi
                             </button>
                           )}
                            {/* Bayar — hanya untuk order sukses + izin edit + callback tersedia */}
                            {saveResult?.ok && saveResult.order && canEditPos && onOpenCashPayment &&
                              propertyId != null &&
                              payCtxRef.current &&
                              payCtxRef.current.orderId === saveResult.order.id &&
                              saveResult.order.status === 'OPEN' &&
                              localPaidOrderId !== saveResult.order.id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    // Pakai context tersimpan (bukan state UI saat ini)
                                    // agar identitas pembayaran stabil.
                                    onOpenCashPayment(payCtxRef.current!);
                                  }}
                                  className="mt-2 px-2.5 py-1 bg-emerald-800 hover:bg-emerald-700 text-white rounded text-[11px] font-bold cursor-pointer"
                                >
                                  Bayar
                                </button>
                              )}
                            {/* Tagihkan ke Kamar — untuk order OPEN yang terikat reservasi */}
                            {saveResult?.ok && saveResult.order && canEditPos &&
                              (reservationId != null || pickedGuest?.reservation_id != null) &&
                              saveResult.order.status === 'OPEN' && (
                                <button
                                  type="button"
                                  disabled={billingToRoom}
                                  onClick={() => void handleBillExistingOrderToRoom(saveResult.order!)}
                                  className="mt-2 ml-2 px-2.5 py-1 bg-blue-800 hover:bg-blue-700 disabled:opacity-50 text-white rounded text-[11px] font-bold cursor-pointer"
                                >
                                  {billingToRoom ? 'Menagihkan…' : 'Tagihkan ke Kamar'}
                                </button>
                              )}
                            {/* Indikator Ditagihkan ke Kamar */}
                            {saveResult?.ok && saveResult.order && (saveResult.order.status === 'BILLED_TO_ROOM' || localBilledOrderId === saveResult.order.id) && (
                              <div className="mt-2 text-[11px] font-semibold text-blue-700">
                                ✓ Ditagihkan ke Kamar — tercatat di folio
                              </div>
                            )}
                            {/* Indikator order sudah LUNAS (lokal atau dari signal App) */}
                            {saveResult?.ok && saveResult.order && localPaidOrderId === saveResult.order.id && (
                              <div className="mt-2 text-[11px] font-semibold text-emerald-700">
                                ✓ LUNAS — pembayaran terverifikasi
                              </div>
                            )}
                        </div>
                      )}                </>
                  ) : (
                    <button
                      type="button"
                      disabled={cart.length === 0 || busy}
                      onClick={() => {
                        alert(`[DEMO] Pesanan ${tableNumber} untuk ${guestName} sebesar ${formatIDR(cartSubtotal)} (simulasi, tidak tersimpan/diposting).`);
                        setCart([]);
                      }}
                      className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold text-xs sm:text-sm transition-colors shadow-xs cursor-pointer"
                    >
                      [Demo] Bayar
                    </button>
                  )}


                </>
              )}
            </div>
            )}
          </div>
        </div>
      ) : (
        /* Orders History — POS-EDIT-1B.3 */
        <div className="flex flex-col flex-1 min-h-0 gap-3 lg:overflow-hidden">
          {kpiCardsSection}
          {viewSelectorTabsSection}

          {/* POS-EDIT-1B (taf1): banner bila editor aktif di register */}
          {editingOrder !== null && (
            <div className="shrink-0 rounded-lg p-3 bg-purple-50 border border-purple-200 text-purple-800 text-xs flex items-center justify-between gap-2">
              <span>Order <b>{editingOrder.orderNumber}</b> sedang di-edit di tab Kasir.</span>
              <button
                type="button"
                onClick={() => setActiveTab('register')}
                className="shrink-0 px-3 py-1 rounded bg-purple-700 hover:bg-purple-600 text-white font-bold text-xs cursor-pointer"
              >
                Lanjutkan Edit di Kasir
              </button>
            </div>
          )}


          {/* ── Tabel Riwayat (disembunyikan saat editor terbuka) ───────────── */}
            <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs flex flex-col flex-1 min-h-0">
              <div className="p-3 border-b border-gray-200 bg-gray-50/50 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[16rem]">
                  <div className="relative flex-1 max-w-xs min-w-[12rem]">
                    <input
                      type="text"
                      value={orderFilterQuery}
                      onChange={(e) => setOrderFilterQuery(e.target.value)}
                      placeholder="Cari nomor order (mis. POS-000112), tamu, meja..."
                      className="w-full text-xs sm:text-sm pl-8 pr-3 py-1.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-1 focus:ring-purple-600 bg-white"
                    />
                    <svg className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </div>

                  {/* Filter Tanggal (Gambar 2) */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowDateFilterMenu((v) => !v)}
                      className="inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs cursor-pointer min-w-[9.5rem]"
                    >
                      <span>
                        {orderDatePreset === 'ALL'
                          ? 'Semua Tanggal'
                          : orderDatePreset === 'TODAY'
                          ? 'Hari Ini'
                          : orderDatePreset === 'YESTERDAY'
                          ? 'Kemarin'
                          : orderDatePreset === 'LAST_7_DAYS'
                          ? '7 Hari Terakhir'
                          : orderDatePreset === 'THIS_MONTH'
                          ? 'Bulan Ini'
                          : orderDatePreset === 'LAST_MONTH'
                          ? 'Bulan Lalu'
                          : 'Sesuaikan'}
                      </span>
                      <svg className="w-3.5 h-3.5 text-gray-400 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {showDateFilterMenu && (
                      <div className="absolute left-0 mt-1.5 w-48 rounded-xl bg-white border border-gray-200 shadow-lg p-1.5 z-30 space-y-0.5">
                        {([
                          { id: 'ALL', label: 'Semua Tanggal' },
                          { id: 'TODAY', label: 'Hari Ini' },
                          { id: 'YESTERDAY', label: 'Kemarin' },
                          { id: 'LAST_7_DAYS', label: '7 Hari Terakhir' },
                          { id: 'THIS_MONTH', label: 'Bulan Ini' },
                          { id: 'LAST_MONTH', label: 'Bulan Lalu' },
                          { id: 'CUSTOM', label: 'Sesuaikan' },
                        ] as const).map((opt) => {
                          const active = orderDatePreset === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setOrderDatePreset(opt.id);
                                setShowDateFilterMenu(false);
                              }}
                              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-left transition-colors cursor-pointer ${
                                active
                                  ? 'bg-purple-600 text-white font-semibold'
                                  : 'text-gray-700 hover:bg-gray-100'
                              }`}
                            >
                              <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0">
                                {active && (
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                  </svg>
                                )}
                              </span>
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {orderDatePreset === 'CUSTOM' && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <input
                        type="date"
                        aria-label="Dari tanggal"
                        value={orderCustomDateFrom}
                        onChange={(e) => setOrderCustomDateFrom(e.target.value)}
                        className="px-2 py-1 rounded-lg border border-gray-300 bg-white text-xs text-gray-700"
                      />
                      <span className="text-gray-400">–</span>
                      <input
                        type="date"
                        aria-label="Sampai tanggal"
                        value={orderCustomDateTo}
                        onChange={(e) => setOrderCustomDateTo(e.target.value)}
                        className="px-2 py-1 rounded-lg border border-gray-300 bg-white text-xs text-gray-700"
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRefreshOrdersTab()}
                    disabled={refreshingOrdersList}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs cursor-pointer disabled:opacity-50"
                    title="Segarkan daftar riwayat pesanan POS"
                  >
                    <svg
                      className={`w-3.5 h-3.5 text-gray-500 ${refreshingOrdersList ? 'animate-spin' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h5M20 20v-5h-5M4 9a9 9 0 0114.65-3.65L20 7M20 15a9 9 0 01-14.65 3.65L4 17" />
                    </svg>
                    <span>{refreshingOrdersList ? 'Memuat...' : 'Segarkan'}</span>
                  </button>

                  {(orderFilterQuery || orderDatePreset !== 'ALL' || orderStatusTab !== 'ALL') && (
                    <button
                      type="button"
                      onClick={() => {
                        setOrderFilterQuery('');
                        setOrderDatePreset('ALL');
                        setOrderCustomDateFrom('');
                        setOrderCustomDateTo('');
                        setOrderStatusTab('ALL');
                        setShowDateFilterMenu(false);
                      }}
                      className="text-xs text-gray-500 hover:text-gray-700 underline cursor-pointer"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>

                {/* Sub-tab Proses (OPEN) & Selesai (PAID / BILLED_TO_ROOM) + Tombol Batalkan Semua */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center rounded-xl bg-gray-200/70 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setOrderStatusTab('ALL')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        orderStatusTab === 'ALL'
                          ? 'bg-white text-purple-900 shadow-2xs'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      Semua ({searchAndDateFilteredOrders.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderStatusTab('PROSES')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        orderStatusTab === 'PROSES'
                          ? 'bg-amber-500 text-white shadow-2xs'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      Proses ({prosesOrdersCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderStatusTab('SELESAI')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        orderStatusTab === 'SELESAI'
                          ? 'bg-emerald-600 text-white shadow-2xs'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      Selesai ({selesaiOrdersCount})
                    </button>
                  </div>

                  {canEditPos && orderStatusTab === 'PROSES' && prosesOrdersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleBatchVoidOpenOrders()}
                      disabled={batchVoiding || deletingOrderId !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 transition-all cursor-pointer disabled:opacity-50 shadow-2xs"
                      title="Batalkan semua pesanan berstatus Proses (OPEN)"
                    >
                      {batchVoiding ? (
                        <span className="w-3.5 h-3.5 border-2 border-red-400 border-t-red-700 rounded-full animate-spin" />
                      ) : (
                        <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      )}
                      <span>Batalkan Semua ({prosesOrdersCount})</span>
                    </button>
                  )}
                </div>
              </div>
              {ordersFetchError && (
                <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-2">
                  <span>⚠ {ordersFetchError}</span>
                  <button
                    type="button"
                    onClick={() => void handleRefreshOrdersTab()}
                    className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-900 font-bold cursor-pointer"
                  >
                    Coba Lagi
                  </button>
                </div>
              )}
              <div className="overflow-x-auto lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-gray-50/80 border-b border-gray-200 text-gray-600 font-semibold uppercase text-[11px] tracking-wider">
                    <tr>
                      <th className="py-3 px-4">Nomor Order</th>
                      <th className="py-3 px-4">Meja</th>
                      <th className="py-3 px-4">Nama Tamu</th>
                      <th className="py-3 px-4 text-right">Total (IDR)</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredPosOrders.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-gray-400">
                          {orderFilterQuery || orderDatePreset !== 'ALL' || orderStatusTab !== 'ALL'
                            ? 'Tidak ada order yang cocok dengan filter.'
                            : 'Belum ada order POS tercatat.'}
                        </td>
                      </tr>
                    ) : (
                      filteredPosOrders.map((order) => {
                        const statusUpper = String(order.status || 'PAID').toUpperCase();
                        const badgeClass =
                          statusUpper === 'PAID'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : statusUpper === 'OPEN'
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : statusUpper === 'BILLED_TO_ROOM'
                                ? 'bg-sky-100 text-sky-800 border-sky-300'
                                : 'bg-stone-100 text-stone-600 border-stone-200';
                        const isDeletingThis = deletingOrderId === Number(order.id);
                        const displayRef = formatPosOrderDisplayRef(order.id) || order.order_number;
                        return (
                        <tr key={order.id} className="hover:bg-gray-50/60 transition-colors">
                          <td className="py-3 px-4">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label={order.order_number || displayRef}
                                onClick={() => void openEditOrderInRegister(order.id)}
                                disabled={editLoading || isDeletingThis}
                                title={order.order_number}
                                className="font-mono font-semibold text-purple-900 hover:underline hover:text-purple-700 text-xs sm:text-sm cursor-pointer disabled:opacity-40 disabled:no-underline"
                              >
                                {displayRef}
                              </button>
                              {order.order_number && order.order_number !== displayRef && (
                                <span className="sr-only">{order.order_number}</span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleCopyOrderRef(Number(order.id), displayRef)}
                                title={copiedOrderId === Number(order.id) ? 'Tersalin!' : `Salin ${displayRef}`}
                                aria-label={`Salin nomor order ${displayRef}`}
                                className="inline-flex items-center justify-center w-5 h-5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
                              >
                                {copiedOrderId === Number(order.id) ? (
                                  <svg className="w-3.5 h-3.5 text-emerald-600" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                  </svg>
                                ) : (
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                    <rect x="9" y="9" width="11" height="11" rx="2" ry="2" />
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                                  </svg>
                                )}
                              </button>
                            </div>
                            {(order.booking_bid || order.transaction_no) && (
                              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                {order.booking_bid && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 py-0.2 rounded">
                                    <span>{order.booking_bid}</span>
                                    <CopyCodeButton value={order.booking_bid} iconClassName="w-3 h-3" title={`Salin ${order.booking_bid}`} />
                                  </span>
                                )}
                                {order.transaction_no && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-mono text-gray-500">
                                    <span>{order.transaction_no}</span>
                                    <CopyCodeButton value={order.transaction_no} iconClassName="w-3 h-3" title={`Salin ${order.transaction_no}`} />
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-gray-700">
                            {order.table_number || 'Takeaway'}
                          </td>
                          <td className="py-3 px-4 font-medium text-gray-900">
                            {order.guest_name || 'Walk-in Guest'}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-gray-900">
                            {formatIDR(Number(order.total_amount || 0))}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badgeClass}`}>
                              {statusUpper}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => onPrintReceipt?.(Number(order.id))}
                                disabled={isDeletingThis}
                                aria-label={`Print struk thermal ${displayRef}`}
                                title="Print Struk Thermal (80mm)"
                                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-purple-700 hover:text-purple-900 hover:bg-purple-50 border border-transparent hover:border-purple-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6v-8z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                onClick={() => void openEditOrderInRegister(order.id)}
                                disabled={editLoading || isDeletingThis}
                                aria-label={`Ubah order ${displayRef}`}
                                title="Ubah / Lihat detail transaksi"
                                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border border-transparent hover:border-emerald-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                              </button>
                              {canEditPos && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteOrder(order)}
                                  disabled={isDeletingThis || deletingOrderId !== null || editLoading}
                                  aria-label={`Hapus order ${displayRef}`}
                                  title="Hapus order & kembalikan stok"
                                  className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-red-600 hover:text-red-700 hover:bg-red-50 border border-transparent hover:border-red-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  {isDeletingThis ? (
                                    <span className="w-3.5 h-3.5 border-2 border-red-300 border-t-red-700 rounded-full animate-spin" />
                                  ) : (
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                    </svg>
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {editLoading && (
                <div className="px-4 py-2 border-t border-gray-100 text-xs text-gray-500 flex items-center gap-2">
                  <span className="w-3 h-3 border-2 border-purple-300 border-t-purple-900 rounded-full animate-spin" />
                  Memuat detail…
                </div>
              )}
            </div>
        </div>
      )}

      {/* Popup Ringkasan Pilih Varian Produk di POS */}
      {variantPickerItem && (
        <div
          className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setVariantPickerItem(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pilih varian ${variantPickerItem.name}`}
            className="bg-white border border-gray-200 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3 bg-purple-50/40">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-purple-100 text-purple-800">
                    {variantPickerItem.category_name || 'Produk Jadi'}
                  </span>
                  {variantPickerItem.item_code && (
                    <span className="text-[11px] font-mono text-gray-400">
                      {variantPickerItem.item_code}
                    </span>
                  )}
                </div>
                <h3 className="text-base font-black text-gray-900 mt-1">
                  {variantPickerItem.name}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Pilih varian untuk dimasukkan ke pesanan:
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariantPickerItem(null)}
                className="w-8 h-8 rounded-xl border border-gray-200 bg-white text-gray-500 hover:text-gray-900 hover:bg-gray-50 flex items-center justify-center text-sm font-bold cursor-pointer shrink-0"
                aria-label="Tutup pilihan varian"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-2 max-h-80 overflow-y-auto">
              {(variantPickerItem.variants ?? [])
                .filter((v) => v && typeof v.name === 'string' && v.name.trim() !== '')
                .map((variant, idx) => (
                  <button
                    key={`${variant.name}-${idx}`}
                    type="button"
                    onClick={() => handleSelectVariant(variantPickerItem, variant)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 hover:border-purple-400 hover:bg-purple-50/60 bg-white flex items-center justify-between gap-3 transition-all cursor-pointer group text-left shadow-2xs"
                  >
                    <div>
                      <div className="font-bold text-sm text-gray-900 group-hover:text-purple-900">
                        {variant.name}
                      </div>
                      {variant.sku && (
                        <div className="text-[11px] font-mono text-gray-400 mt-0.5">
                          SKU: {variant.sku}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-extrabold text-sm text-emerald-800">
                        {formatIDR(Number(variant.price ?? variantPickerItem.price ?? 0))}
                      </span>
                      <span className="w-7 h-7 rounded-lg bg-purple-100 text-purple-800 group-hover:bg-purple-800 group-hover:text-white flex items-center justify-center text-sm font-bold transition-colors">
                        +
                      </span>
                    </div>
                  </button>
                ))}
            </div>

            <div className="px-4 py-3 bg-gray-50 border-t border-gray-100 flex justify-end">
              <button
                type="button"
                onClick={() => setVariantPickerItem(null)}
                className="px-4 py-1.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
