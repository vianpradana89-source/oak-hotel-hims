import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ReceiptText,
  Landmark,
  QrCode,
  UtensilsCrossed,
  Settings,
  RefreshCw,
  Download,
  ExternalLink,
  Printer,
  Search,
  User,
  Phone,
  Camera,
  Plus,
  Pencil,
  CreditCard,
  Save,
  Info,
  X,
  Check,
  GripVertical,
  ArrowLeft,
  ArrowRight,
  Trash2,
  Coffee,
  Clock,
} from 'lucide-react';
import { OrderSoundSettingsSection } from './OrderSoundSettingsSection';

interface DokuWorkspaceProps {
  propertyId: number | null;
  propertyName?: string;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
}

type DokuMainTab = 'transaksi' | 'settlement' | 'qr_kamar' | 'qr_meja' | 'katalog_menu' | 'pengaturan';
type DokuSettingsSubTab = 'kredensial' | 'metode' | 'cara_menghubungkan';

export interface TableQrRow {
  id: number;
  property_id: number;
  table_number: string;
  area_name: string;
  capacity: number;
  qr_token: string;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface CurationCategory {
  id: number;
  name: string;
  product_type: string;
  is_visible_in_room_dining: boolean;
  in_room_dining_sort_order?: number;
  total_items: number;
  visible_items: number;
}

interface CurationItem {
  id: number;
  name: string;
  item_code: string;
  category_id: number | null;
  category_name: string | null;
  category_visible_in_room_dining: boolean;
  price: number;
  has_photo: boolean;
  photo_url?: string | null;
  is_visible_in_room_dining: boolean;
  description: string;
}

interface DokuChannelDef {
  code: string;
  label: string;
  group: 'QRIS' | 'VIRTUAL_ACCOUNT' | 'EMONEY' | 'CARD';
  posMethod: 'QRIS' | 'TRANSFER' | 'DEBIT';
}

interface DokuSettingsData {
  property_id: number;
  is_enabled: boolean;
  environment: 'SANDBOX' | 'PRODUCTION';
  client_id: string;
  has_secret_key: boolean;
  secret_key_valid_format?: boolean;
  secret_key_masked: string;
  enabled_channels: string[];
  channel_catalog: DokuChannelDef[];
  room_order_hours_enabled?: boolean;
  room_order_open_time?: string;
  room_order_close_time?: string;
  room_order_force_closed?: boolean;
  room_order_closed_message?: string;
  room_order_is_open_now?: boolean;
  table_order_hours_enabled?: boolean;
  table_order_open_time?: string;
  table_order_close_time?: string;
  table_order_force_closed?: boolean;
  table_order_closed_message?: string;
  table_order_is_open_now?: boolean;
  current_time_wib?: string;
  updated_by: string | null;
  updated_at: string | null;
}

interface DokuTransactionItem {
  id: number;
  property_id: number;
  pos_order_id: number | null;
  pos_display_ref: string | null;
  reservation_id: number | null;
  table_number?: string | null;
  room_number: string | null;
  guest_name: string | null;
  guest_phone: string | null;
  outlet_name: string;
  bid: string | null;
  invoice_number: string;
  payment_url: string | null;
  payment_channel: string;
  pos_payment_method: string;
  amount: number;
  status: string;
  environment: string;
  paid_at: string | null;
  created_at: string;
}

interface DokuSettlementRow {
  paid_date_wib: string;
  transaction_count: number;
  total_amount: number;
  status: string;
  items: Array<{
    id: number;
    invoice_number: string;
    pos_order_id: number | null;
    room_number: string | null;
    guest_name: string | null;
    payment_channel: string;
    amount: number;
    paid_at: string;
  }>;
}

interface RoomQrRow {
  room_id: number;
  room_number: string;
  room_status: string;
  room_type_name: string;
  qr_token: string;
  qr_active: boolean;
  reservation_id: number | null;
  guest_name: string | null;
  guest_phone: string | null;
  check_in: string | null;
  check_out: string | null;
  bid: string | null;
}

function formatRp(val: number | string | null | undefined): string {
  const n = Math.round(Number(val || 0));
  return `Rp ${n.toLocaleString('id-ID')}`;
}

function formatWibDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function defaultDateRange(): { start: string; end: string } {
  const now = new Date();
  const end = now.toISOString().slice(0, 10);
  const prev = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const start = prev.toISOString().slice(0, 10);
  return { start, end };
}

export const DokuWorkspace: React.FC<DokuWorkspaceProps> = ({
  propertyId,
  propertyName = 'OAK LAWANG',
  authFetch,
}) => {
  const [activeTab, setActiveTab] = useState<DokuMainTab>('transaksi');
  const [settingsSubTab, setSettingsSubTab] = useState<DokuSettingsSubTab>('kredensial');

  const initDates = useMemo(() => defaultDateRange(), []);
  const [startDate, setStartDate] = useState<string>(initDates.start);
  const [endDate, setEndDate] = useState<string>(initDates.end);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  // Transactions state
  const [txLoading, setTxLoading] = useState(false);
  const [txSummary, setTxSummary] = useState({
    success_amount: 0,
    success_count: 0,
    failed_amount: 0,
    failed_count: 0,
    pending_amount: 0,
    pending_count: 0,
  });
  const [transactions, setTransactions] = useState<DokuTransactionItem[]>([]);
  const [syncingTxId, setSyncingTxId] = useState<number | null>(null);

  // Settlements state
  const [settlementLoading, setSettlementLoading] = useState(false);
  const [settlementSummary, setSettlementSummary] = useState({
    total_amount: 0,
    total_transactions: 0,
    total_days: 0,
  });
  const [settlements, setSettlements] = useState<DokuSettlementRow[]>([]);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  // Room QR state
  const [roomsQr, setRoomsQr] = useState<RoomQrRow[]>([]);
  const [roomsQrLoading, setRoomsQrLoading] = useState(false);
  const [roomSearch, setRoomSearch] = useState('');
  const [selectedPrintRoom, setSelectedPrintRoom] = useState<RoomQrRow | null>(null);

  // Table QR state (Restoran, Gazebo, Kolam, Area Publik)
  const [tablesQr, setTablesQr] = useState<TableQrRow[]>([]);
  const [tablesQrLoading, setTablesQrLoading] = useState(false);
  const [tableSearch, setTableSearch] = useState('');
  const [tableAreaFilter, setTableAreaFilter] = useState<string>('ALL');
  const [selectedPrintTable, setSelectedPrintTable] = useState<TableQrRow | null>(null);
  const [editingTableModal, setEditingTableModal] = useState<TableQrRow | null | 'NEW'>(null);
  const [tableFormDraft, setTableFormDraft] = useState({
    table_number: '',
    area_name: 'Restoran Indoor',
    capacity: 4,
    is_active: true,
    sort_order: 0,
  });
  const [tableSaving, setTableSaving] = useState(false);

  // Menu Curation state
  const [curationCategories, setCurationCategories] = useState<CurationCategory[]>([]);
  const [curationItems, setCurationItems] = useState<CurationItem[]>([]);
  const [curationLoading, setCurationLoading] = useState(false);
  const [curationSearch, setCurationSearch] = useState('');
  const [curationCategoryFilter, setCurationCategoryFilter] = useState<number | 'ALL'>('ALL');
  const [showHiddenCategories, setShowHiddenCategories] = useState(false);
  const [editingDescItemId, setEditingDescItemId] = useState<number | null>(null);
  const [descDraft, setDescDraft] = useState('');
  const [editingPriceItemId, setEditingPriceItemId] = useState<number | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const [priceSaving, setPriceSaving] = useState(false);
  const [draggedCategoryIndex, setDraggedCategoryIndex] = useState<number | null>(null);
  const [dragOverCategoryIndex, setDragOverCategoryIndex] = useState<number | null>(null);
  const [isReorderingCategories, setIsReorderingCategories] = useState(false);
  const [uploadingPhotoItemId, setUploadingPhotoItemId] = useState<number | null>(null);

  // Settings state
  const [settings, setSettings] = useState<DokuSettingsData | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [isEnabledDraft, setIsEnabledDraft] = useState(true);
  const [envDraft, setEnvDraft] = useState<'SANDBOX' | 'PRODUCTION'>('SANDBOX');
  const [clientIdDraft, setClientIdDraft] = useState('');
  const [secretKeyDraft, setSecretKeyDraft] = useState('');
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [channelsDraft, setChannelsDraft] = useState<string[]>([]);
  const [roomHoursEnabledDraft, setRoomHoursEnabledDraft] = useState(true);
  const [roomOpenTimeDraft, setRoomOpenTimeDraft] = useState('07:00');
  const [roomCloseTimeDraft, setRoomCloseTimeDraft] = useState('22:00');
  const [roomForceClosedDraft, setRoomForceClosedDraft] = useState(false);
  const [roomClosedMsgDraft, setRoomClosedMsgDraft] = useState('');
  const [tableHoursEnabledDraft, setTableHoursEnabledDraft] = useState(true);
  const [tableOpenTimeDraft, setTableOpenTimeDraft] = useState('07:00');
  const [tableCloseTimeDraft, setTableCloseTimeDraft] = useState('22:00');
  const [tableForceClosedDraft, setTableForceClosedDraft] = useState(false);
  const [tableClosedMsgDraft, setTableClosedMsgDraft] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://hims.oaklawang.com';
  const webhookUrl = `${originUrl}/api/webhooks/doku/pos`;

  // ── Fetchers ───────────────────────────────────────────────────────────────
  const loadSettings = useCallback(async () => {
    if (!propertyId) return;
    setSettingsLoading(true);
    try {
      const res = await authFetch(`/api/doku/settings?property_id=${propertyId}`);
      const json = await res.json();
      if (res.ok && json.data) {
        const d: DokuSettingsData = json.data;
        setSettings(d);
        setIsEnabledDraft(d.is_enabled);
        setEnvDraft(d.environment);
        setClientIdDraft(d.client_id);
        setSecretKeyDraft('');
        setChannelsDraft(d.enabled_channels || []);
        setRoomHoursEnabledDraft(d.room_order_hours_enabled ?? true);
        setRoomOpenTimeDraft(d.room_order_open_time || '07:00');
        setRoomCloseTimeDraft(d.room_order_close_time || '22:00');
        setRoomForceClosedDraft(Boolean(d.room_order_force_closed));
        setRoomClosedMsgDraft(d.room_order_closed_message || '');
        setTableHoursEnabledDraft(d.table_order_hours_enabled ?? true);
        setTableOpenTimeDraft(d.table_order_open_time || '07:00');
        setTableCloseTimeDraft(d.table_order_close_time || '22:00');
        setTableForceClosedDraft(Boolean(d.table_order_force_closed));
        setTableClosedMsgDraft(d.table_order_closed_message || '');
      }
    } catch {
      // ignore
    } finally {
      setSettingsLoading(false);
    }
  }, [propertyId, authFetch]);

  const loadTransactions = useCallback(async (silent: unknown = false) => {
    if (!propertyId) return;
    const isSilent = silent === true;
    if (!isSilent) setTxLoading(true);
    try {
      const q = new URLSearchParams({
        property_id: String(propertyId),
        start_date: startDate,
        end_date: endDate,
      });
      if (searchQuery.trim()) q.set('search', searchQuery.trim());
      if (statusFilter) q.set('status', statusFilter);

      const res = await authFetch(`/api/doku/transactions?${q.toString()}`);
      const json = await res.json();
      if (res.ok && json.data) {
        setTxSummary(json.data.summary);
        setTransactions(json.data.transactions || []);
      }
    } catch {
      // ignore
    } finally {
      if (!isSilent) setTxLoading(false);
    }
  }, [propertyId, startDate, endDate, searchQuery, statusFilter, authFetch]);

  const loadSettlements = useCallback(async (silent: unknown = false) => {
    if (!propertyId) return;
    const isSilent = silent === true;
    if (!isSilent) setSettlementLoading(true);
    try {
      const q = new URLSearchParams({
        property_id: String(propertyId),
        start_date: startDate,
        end_date: endDate,
      });
      if (searchQuery.trim()) q.set('search', searchQuery.trim());

      const res = await authFetch(`/api/doku/settlements?${q.toString()}`);
      const json = await res.json();
      if (res.ok && json.data) {
        setSettlementSummary(json.data.summary);
        setSettlements(json.data.settlements || []);
      }
    } catch {
      // ignore
    } finally {
      if (!isSilent) setSettlementLoading(false);
    }
  }, [propertyId, startDate, endDate, searchQuery, authFetch]);

  const loadRoomsQr = useCallback(async () => {
    if (!propertyId) return;
    setRoomsQrLoading(true);
    try {
      const res = await authFetch(`/api/doku/room-qr?property_id=${propertyId}`);
      const json = await res.json();
      if (res.ok && Array.isArray(json.data)) {
        setRoomsQr(json.data);
      }
    } catch {
      // ignore
    } finally {
      setRoomsQrLoading(false);
    }
  }, [propertyId, authFetch]);

  const loadTablesQr = useCallback(async () => {
    if (!propertyId) return;
    setTablesQrLoading(true);
    try {
      const res = await authFetch(`/api/doku/table-qr?property_id=${propertyId}`);
      const json = await res.json();
      if (res.ok && Array.isArray(json.data)) {
        setTablesQr(json.data);
      }
    } catch {
      // ignore
    } finally {
      setTablesQrLoading(false);
    }
  }, [propertyId, authFetch]);

  const loadMenuCuration = useCallback(async () => {
    if (!propertyId) return;
    setCurationLoading(true);
    try {
      const res = await authFetch(`/api/doku/menu-curation?property_id=${propertyId}`);
      const json = await res.json();
      if (res.ok && json.data) {
        setCurationCategories(json.data.categories || []);
        setCurationItems(json.data.items || []);
      }
    } catch {
      // ignore
    } finally {
      setCurationLoading(false);
    }
  }, [propertyId, authFetch]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (activeTab === 'transaksi') loadTransactions();
    else if (activeTab === 'settlement') loadSettlements();
    else if (activeTab === 'qr_kamar') loadRoomsQr();
    else if (activeTab === 'qr_meja') loadTablesQr();
    else if (activeTab === 'katalog_menu') loadMenuCuration();
  }, [activeTab, loadTransactions, loadSettlements, loadRoomsQr, loadTablesQr, loadMenuCuration]);

  // Auto-refresh real-time di latar belakang setiap 5 detik tanpa perlu klik Cek Status
  useEffect(() => {
    if (activeTab !== 'transaksi' && activeTab !== 'settlement') return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (activeTab === 'transaksi') void loadTransactions(true);
      else if (activeTab === 'settlement') void loadSettlements(true);
    }, 12000);
    return () => clearInterval(timer);
  }, [activeTab, loadTransactions, loadSettlements]);

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleSaveOperatingHoursOnly = async () => {
    if (!propertyId) return;
    setSettingsSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/doku/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          room_order_hours_enabled: roomHoursEnabledDraft,
          room_order_open_time: roomOpenTimeDraft,
          room_order_close_time: roomCloseTimeDraft,
          room_order_force_closed: roomForceClosedDraft,
          room_order_closed_message: roomClosedMsgDraft.trim(),
          table_order_hours_enabled: tableHoursEnabledDraft,
          table_order_open_time: tableOpenTimeDraft,
          table_order_close_time: tableCloseTimeDraft,
          table_order_force_closed: tableForceClosedDraft,
          table_order_closed_message: tableClosedMsgDraft.trim(),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({ type: 'success', text: 'Jam operasional pemesanan QR berhasil disimpan.' });
        await loadSettings();
      } else {
        setFeedback({ type: 'error', text: json.message || 'Gagal menyimpan jam operasional.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menyimpan jam operasional.' });
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!propertyId) return;
    setSettingsSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/doku/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          is_enabled: isEnabledDraft,
          environment: envDraft,
          client_id: clientIdDraft.trim(),
          secret_key: secretKeyDraft.trim() || undefined,
          enabled_channels: channelsDraft,
          room_order_hours_enabled: roomHoursEnabledDraft,
          room_order_open_time: roomOpenTimeDraft,
          room_order_close_time: roomCloseTimeDraft,
          room_order_force_closed: roomForceClosedDraft,
          room_order_closed_message: roomClosedMsgDraft.trim(),
          table_order_hours_enabled: tableHoursEnabledDraft,
          table_order_open_time: tableOpenTimeDraft,
          table_order_close_time: tableCloseTimeDraft,
          table_order_force_closed: tableForceClosedDraft,
          table_order_closed_message: tableClosedMsgDraft.trim(),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({ type: 'success', text: 'Pengaturan DOKU berhasil disimpan.' });
        setSecretKeyDraft('');
        await loadSettings();
      } else {
        setFeedback({ type: 'error', text: json.message || 'Gagal menyimpan pengaturan DOKU.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menyimpan pengaturan DOKU.' });
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleSyncOrSimulateTx = async (tx: DokuTransactionItem, simulateSuccess = false) => {
    if (!propertyId) return;
    setSyncingTxId(tx.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/doku/transactions/${tx.id}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          simulate_success: simulateSuccess,
          payment_channel: tx.payment_channel || 'QRIS',
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({ type: 'success', text: json.message || 'Sinkronisasi berhasil.' });
        await loadTransactions();
      } else {
        setFeedback({ type: 'error', text: json.message || 'Gagal menyinkronkan transaksi.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menyinkronkan transaksi.' });
    } finally {
      setSyncingTxId(null);
    }
  };

  const handleExportCsv = () => {
    if (activeTab === 'transaksi') {
      const headers = ['Outlet/Kamar', 'BID / Order', 'Invoice Number', 'Nama Tamu', 'Waktu Order (WIB)', 'Uang Masuk (WIB)', 'Metode', 'Nominal', 'Status'];
      const rows = transactions.map((t) => [
        t.table_number
          ? (t.table_number.toLowerCase().startsWith('meja') ? t.table_number : `Meja ${t.table_number}`)
          : t.room_number
          ? `Kamar ${t.room_number}`
          : (t.outlet_name || 'POS'),
        t.pos_display_ref || t.bid || '-',
        t.invoice_number,
        t.guest_name || '-',
        formatWibDateTime(t.created_at),
        formatWibDateTime(t.paid_at),
        t.payment_channel,
        String(t.amount),
        t.status,
      ]);
      const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `DOKU-Transaksi-${startDate}-${endDate}.csv`;
      a.click();
    } else if (activeTab === 'settlement') {
      const headers = ['Tanggal Uang Masuk (WIB)', 'Jumlah Transaksi', 'Total Pembayaran Berhasil', 'Status'];
      const rows = settlements.map((s) => [
        s.paid_date_wib,
        String(s.transaction_count),
        String(s.total_amount),
        'BERHASIL (SUCCESS)',
      ]);
      const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `DOKU-Settlement-${startDate}-${endDate}.csv`;
      a.click();
    }
  };

  const toggleChannel = (code: string) => {
    setChannelsDraft((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleToggleCategoryVisibility = async (cat: CurationCategory) => {
    if (!propertyId) return;
    const nextVal = !cat.is_visible_in_room_dining;
    if (!nextVal && curationCategoryFilter === cat.id && !showHiddenCategories) {
      setCurationCategoryFilter('ALL');
    }
    try {
      const res = await authFetch(`/api/doku/menu-curation/category/${cat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          is_visible_in_room_dining: nextVal,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({ type: 'success', text: json.message });
        await loadMenuCuration();
      }
    } catch {}
  };

  const handleMoveCategoryOrder = async (index: number, direction: -1 | 1) => {
    if (!propertyId) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= curationCategories.length) return;
    const nextList = [...curationCategories];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(targetIndex, 0, moved);
    setCurationCategories(nextList);

    try {
      const res = await authFetch(`/api/doku/menu-curation/categories/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          category_ids: nextList.map((c) => c.id),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({ type: 'success', text: json.message || 'Urutan posisi kategori diperbarui.' });
      }
    } catch {}
  };

  const handleCategoryDragStart = (e: React.DragEvent, index: number) => {
    setDraggedCategoryIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const handleCategoryDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverCategoryIndex !== index) {
      setDragOverCategoryIndex(index);
    }
  };

  const handleCategoryDragEnd = () => {
    setDraggedCategoryIndex(null);
    setDragOverCategoryIndex(null);
  };

  const handleCategoryDrop = async (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    const sourceIndex = draggedCategoryIndex;
    setDraggedCategoryIndex(null);
    setDragOverCategoryIndex(null);
    if (sourceIndex === null || sourceIndex === targetIndex || !propertyId) return;

    const nextList = [...curationCategories];
    const [moved] = nextList.splice(sourceIndex, 1);
    nextList.splice(targetIndex, 0, moved);
    setCurationCategories(nextList);
    setIsReorderingCategories(true);

    try {
      const res = await authFetch(`/api/doku/menu-curation/categories/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          category_ids: nextList.map((c) => c.id),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          text: `Posisi kategori "${moved.name}" berhasil dipindahkan ke urutan #${targetIndex + 1}.`,
        });
      } else {
        setFeedback({ type: 'error', text: json.message || 'Gagal menyimpan urutan kategori' });
        await loadMenuCuration();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menyimpan urutan kategori' });
      await loadMenuCuration();
    } finally {
      setIsReorderingCategories(false);
    }
  };

  const handleStartEditPrice = (item: CurationItem) => {
    setEditingPriceItemId(item.id);
    setPriceDraft(item.price ? Number(item.price).toLocaleString('id-ID') : '0');
  };

  const handleCancelEditPrice = () => {
    setEditingPriceItemId(null);
    setPriceDraft('');
  };

  const handleSaveItemPrice = async (itemId: number) => {
    if (!propertyId) return;
    const numericPrice = Math.round(Number(priceDraft.replace(/[^\d]/g, '')) || 0);
    if (numericPrice < 0) {
      setFeedback({ type: 'error', text: 'Harga tidak boleh negatif' });
      return;
    }
    setPriceSaving(true);
    try {
      const res = await authFetch(`/api/doku/menu-curation/item/${itemId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId, price: numericPrice }),
      });
      const json = await res.json();
      if (res.ok) {
        setCurationItems((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, price: numericPrice } : it))
        );
        setEditingPriceItemId(null);
        setFeedback({
          type: 'success',
          text: `Harga berhasil diperbarui menjadi ${formatRp(numericPrice)}. Tersinkronisasi ke Master Produk & POS.`,
        });
      } else {
        setFeedback({ type: 'error', text: json.message || 'Gagal menyimpan harga' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menyimpan harga' });
    } finally {
      setPriceSaving(false);
    }
  };

  const handleToggleItemVisibility = async (item: CurationItem) => {
    if (!propertyId) return;
    const nextVal = !item.is_visible_in_room_dining;
    try {
      const res = await authFetch(`/api/doku/menu-curation/item/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          is_visible_in_room_dining: nextVal,
        }),
      });
      if (res.ok) {
        setCurationItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, is_visible_in_room_dining: nextVal } : it))
        );
      }
    } catch {}
  };

  const handleSaveItemDescription = async (itemId: number) => {
    if (!propertyId) return;
    try {
      const res = await authFetch(`/api/doku/menu-curation/item/${itemId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          description: descDraft.trim(),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        setCurationItems((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, description: descDraft.trim() } : it))
        );
        setEditingDescItemId(null);
        setFeedback({ type: 'success', text: json.message || 'Deskripsi menu disimpan.' });
      }
    } catch {}
  };

  const handleUploadItemPhoto = async (itemId: number, file: File) => {
    if (!propertyId) return;
    setUploadingPhotoItemId(itemId);
    try {
      const formData = new FormData();
      formData.append('photo', file);
      formData.append('property_id', String(propertyId));
      const res = await authFetch(`/api/pos/menu/items/${itemId}/photo?property_id=${propertyId}`, {
        method: 'POST',
        body: formData,
      });
      if (res.ok) {
        setFeedback({ type: 'success', text: 'Foto menu berhasil diunggah.' });
        await loadMenuCuration();
      } else {
        const j = await res.json().catch(() => ({}));
        setFeedback({ type: 'error', text: j.message || 'Gagal mengunggah foto menu.' });
      }
    } finally {
      setUploadingPhotoItemId(null);
    }
  };

  // Kategori yang berstatus Tampil
  const visibleCategories = useMemo(() => {
    return curationCategories.filter((c) => c.is_visible_in_room_dining);
  }, [curationCategories]);

  // Kategori untuk dropdown: jika showHiddenCategories aktif tampilkan semua, jika tidak hanya yang tampil
  const dropdownCategories = useMemo(() => {
    return showHiddenCategories ? curationCategories : visibleCategories;
  }, [curationCategories, visibleCategories, showHiddenCategories]);

  // Total produk dari kategori yang berstatus tampil
  const visibleCurationItemsCount = useMemo(() => {
    return curationItems.filter((it) => it.category_visible_in_room_dining).length;
  }, [curationItems]);

  // Auto-reset filter jika kategori yang sedang dipilih ternyata disembunyikan dan mode tampilkan tersembunyi tidak aktif
  useEffect(() => {
    if (!showHiddenCategories && curationCategoryFilter !== 'ALL') {
      const isStillVisible = visibleCategories.some((c) => c.id === curationCategoryFilter);
      if (!isStillVisible) {
        setCurationCategoryFilter('ALL');
      }
    }
  }, [showHiddenCategories, curationCategoryFilter, visibleCategories]);

  const filteredCurationItems = useMemo(() => {
    return curationItems.filter((it) => {
      // Sembunyikan produk jika kategorinya disembunyikan dan opsi tampilkan kategori disembunyikan tidak dicentang
      if (!showHiddenCategories && !it.category_visible_in_room_dining) {
        return false;
      }
      if (curationCategoryFilter !== 'ALL' && it.category_id !== curationCategoryFilter) {
        return false;
      }
      if (curationSearch.trim()) {
        const q = curationSearch.trim().toLowerCase();
        return (
          it.name.toLowerCase().includes(q) ||
          (it.category_name || '').toLowerCase().includes(q) ||
          (it.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [curationItems, curationCategoryFilter, curationSearch, showHiddenCategories]);

  const filteredRoomsQr = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    if (!q) return roomsQr;
    return roomsQr.filter(
      (r) =>
        String(r.room_number || '').toLowerCase().includes(q) ||
        String(r.room_type_name || '').toLowerCase().includes(q) ||
        String(r.guest_name || '').toLowerCase().includes(q)
    );
  }, [roomsQr, roomSearch]);

  const handlePrintRoomQr = (room?: RoomQrRow) => {
    const targetRooms = room ? [room] : filteredRoomsQr;
    if (targetRooms.length === 0) return;
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;

    const cardsHtml = targetRooms
      .map((r) => {
        const orderUrl = `${originUrl}/order/room/${encodeURIComponent(r.qr_token)}`;
        const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=10&data=${encodeURIComponent(orderUrl)}`;
        return `
          <div class="qr-card">
            <div class="brand">${propertyName}</div>
            <div class="subtitle">IN-ROOM DINING & F&B SERVICE</div>
            <div class="room-badge">KAMAR ${r.room_number}</div>
            <div class="room-type">${r.room_type_name || ''}</div>
            <div class="qr-box">
              <img src="${qrImgUrl}" alt="QR Kamar ${r.room_number}" />
            </div>
            <div class="instruction-title">PESAN MAKANAN & MINUMAN DARI KAMAR</div>
            <div class="instruction-text">
              1. Scan QR Code ini menggunakan kamera HP Anda<br/>
              2. Pilih menu makanan & minuman favorit Anda<br/>
              3. Bayar praktis via QRIS / Virtual Account (DOKU)<br/>
              4. Pesanan langsung diantar ke Kamar ${r.room_number}
            </div>
            <div class="url-hint">${orderUrl}</div>
          </div>
        `;
      })
      .join('');

    win.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Cetak QR In-Room Dining - ${propertyName}</title>
          <style>
            body { font-family: 'Segoe UI', Arial, sans-serif; background: #f8fafc; margin: 0; padding: 24px; color: #0f172a; }
            .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 24px; }
            .qr-card {
              background: #ffffff;
              border: 2px solid #14532d;
              border-radius: 20px;
              padding: 24px 20px;
              text-align: center;
              page-break-inside: avoid;
              box-shadow: 0 4px 12px rgba(0,0,0,0.06);
            }
            .brand { font-size: 20px; font-weight: 800; color: #14532d; letter-spacing: 1px; }
            .subtitle { font-size: 11px; font-weight: 700; color: #a16207; letter-spacing: 1.5px; margin-top: 2px; }
            .room-badge {
              display: inline-block;
              margin-top: 14px;
              background: #14532d;
              color: #ffffff;
              font-size: 22px;
              font-weight: 800;
              padding: 6px 22px;
              border-radius: 999px;
            }
            .room-type { font-size: 12px; color: #64748b; margin-top: 4px; font-weight: 600; }
            .qr-box {
              margin: 16px auto;
              width: 220px;
              height: 220px;
              border: 2px dashed #cbd5e1;
              border-radius: 16px;
              display: flex;
              align-items: center;
              justify-content: center;
              padding: 8px;
            }
            .qr-box img { width: 100%; height: 100%; object-fit: contain; }
            .instruction-title { font-size: 13px; font-weight: 800; color: #0f172a; margin-top: 8px; }
            .instruction-text {
              font-size: 11.5px;
              color: #334155;
              line-height: 1.6;
              margin-top: 8px;
              text-align: left;
              background: #f8fafc;
              padding: 10px 14px;
              border-radius: 10px;
            }
            .url-hint { font-size: 9px; color: #94a3b8; margin-top: 10px; word-break: break-all; }
            @media print {
              body { background: #fff; padding: 0; }
              .no-print { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="no-print" style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;">
            <strong>Preview Kartu QR In-Room Dining (${targetRooms.length} Kamar)</strong>
            <button onclick="window.print()" style="background:#14532d;color:#fff;border:none;padding:10px 20px;border-radius:8px;font-weight:700;cursor:pointer;">
              Cetak Sekarang
            </button>
          </div>
          <div class="grid">${cardsHtml}</div>
        </body>
      </html>
    `);
    win.document.close();
  };

  const tableAreas = useMemo(() => {
    const s = new Set<string>();
    tablesQr.forEach((t) => {
      if (t.area_name && t.area_name.trim()) s.add(t.area_name.trim());
    });
    return Array.from(s);
  }, [tablesQr]);

  const filteredTablesQr = useMemo(() => {
    let list = tablesQr;
    if (tableAreaFilter !== 'ALL') {
      list = list.filter((t) => t.area_name === tableAreaFilter);
    }
    const q = tableSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        String(t.table_number || '').toLowerCase().includes(q) ||
        String(t.area_name || '').toLowerCase().includes(q)
    );
  }, [tablesQr, tableAreaFilter, tableSearch]);

  const handleOpenAddTable = () => {
    setTableFormDraft({
      table_number: '',
      area_name: 'Restoran Indoor',
      capacity: 4,
      is_active: true,
      sort_order: tablesQr.length + 1,
    });
    setEditingTableModal('NEW');
  };

  const handleOpenEditTable = (t: TableQrRow) => {
    setTableFormDraft({
      table_number: t.table_number,
      area_name: t.area_name || 'Restoran Indoor',
      capacity: t.capacity || 4,
      is_active: t.is_active,
      sort_order: t.sort_order || 0,
    });
    setEditingTableModal(t);
  };

  const handleSaveTableForm = async () => {
    if (!propertyId || !tableFormDraft.table_number.trim()) return;
    setTableSaving(true);
    try {
      if (editingTableModal === 'NEW') {
        const res = await authFetch(`/api/doku/table-qr`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: propertyId,
            table_number: tableFormDraft.table_number.trim(),
            area_name: tableFormDraft.area_name.trim(),
            capacity: Number(tableFormDraft.capacity) || 4,
            is_active: tableFormDraft.is_active,
            sort_order: Number(tableFormDraft.sort_order) || 0,
          }),
        });
        if (res.ok) {
          setEditingTableModal(null);
          await loadTablesQr();
        } else {
          const err = await res.json();
          alert(err.message || 'Gagal menambahkan meja');
        }
      } else if (editingTableModal && typeof editingTableModal === 'object') {
        const res = await authFetch(`/api/doku/table-qr/${editingTableModal.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: propertyId,
            table_number: tableFormDraft.table_number.trim(),
            area_name: tableFormDraft.area_name.trim(),
            capacity: Number(tableFormDraft.capacity) || 4,
            is_active: tableFormDraft.is_active,
            sort_order: Number(tableFormDraft.sort_order) || 0,
          }),
        });
        if (res.ok) {
          setEditingTableModal(null);
          await loadTablesQr();
        } else {
          const err = await res.json();
          alert(err.message || 'Gagal memperbarui meja');
        }
      }
    } catch (e: any) {
      alert(e?.message || 'Terjadi kesalahan saat menyimpan data meja');
    } finally {
      setTableSaving(false);
    }
  };

  const handleToggleTableActive = async (t: TableQrRow) => {
    if (!propertyId) return;
    try {
      await authFetch(`/api/doku/table-qr/${t.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          is_active: !t.is_active,
        }),
      });
      await loadTablesQr();
    } catch {
      // ignore
    }
  };

  const handleRegenerateTableQr = async (t: TableQrRow) => {
    if (!propertyId) return;
    if (!window.confirm(`Yakin ingin membuat ulang QR Code untuk ${t.table_number}? QR Code lama yang sudah dicetak tidak akan bisa digunakan lagi.`)) {
      return;
    }
    try {
      const res = await authFetch(`/api/doku/table-qr/${t.id}/regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_id: propertyId }),
      });
      if (res.ok) {
        await loadTablesQr();
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteTable = async (t: TableQrRow) => {
    if (!propertyId) return;
    if (!window.confirm(`Yakin ingin menghapus ${t.table_number}?`)) return;
    try {
      const res = await authFetch(`/api/doku/table-qr/${t.id}?property_id=${propertyId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await loadTablesQr();
      } else {
        const err = await res.json();
        alert(err.message || 'Gagal menghapus meja');
      }
    } catch {
      // ignore
    }
  };

  const handlePrintTableQr = (table?: TableQrRow) => {
    const targetTables = table ? [table] : filteredTablesQr;
    if (targetTables.length === 0) return;
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;

    const cardsHtml = targetTables
      .map((t) => {
        const orderUrl = `${originUrl}/order/table/${encodeURIComponent(t.qr_token)}`;
        const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=10&data=${encodeURIComponent(orderUrl)}`;
        return `
          <div class="qr-card">
            <div class="brand">${propertyName}</div>
            <div class="subtitle">DINE-IN & RESTAURANT ORDERING</div>
            <div class="table-badge">${t.table_number}</div>
            <div class="area-tag">${t.area_name || 'Restoran'} • Kapasitas ${t.capacity || 4} Orang</div>
            <div class="qr-box">
              <img src="${qrImgUrl}" alt="QR ${t.table_number}" />
            </div>
            <div class="instruction-title">PESAN MAKANAN & MINUMAN DARI MEJA</div>
            <div class="instruction-text">
              1. Scan QR Code ini menggunakan kamera HP Anda<br/>
              2. Pilih menu makanan & minuman favorit Anda<br/>
              3. Pilih Bayar via QRIS (DOKU) atau Bayar di Kasir Resto<br/>
              4. Pesanan langsung disajikan hangat ke meja Anda
            </div>
            <div class="url-hint">${orderUrl}</div>
          </div>
        `;
      })
      .join('');

    win.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Cetak QR Meja & Area - ${propertyName}</title>
          <style>
            body { font-family: 'Segoe UI', Arial, sans-serif; background: #f8fafc; margin: 0; padding: 24px; color: #0f172a; }
            .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 24px; }
            .qr-card {
              background: #ffffff;
              border: 2px solid #14532d;
              border-radius: 20px;
              padding: 24px 20px;
              text-align: center;
              page-break-inside: avoid;
              box-shadow: 0 4px 12px rgba(0,0,0,0.06);
            }
            .brand { font-size: 20px; font-weight: 800; color: #14532d; letter-spacing: 1px; }
            .subtitle { font-size: 11px; font-weight: 700; color: #a16207; letter-spacing: 1.5px; margin-top: 2px; }
            .table-badge {
              display: inline-block;
              margin-top: 14px;
              background: #14532d;
              color: #ffffff;
              font-size: 22px;
              font-weight: 800;
              padding: 6px 22px;
              border-radius: 999px;
            }
            .area-tag { font-size: 12px; color: #64748b; margin-top: 4px; font-weight: 600; }
            .qr-box {
              margin: 16px auto;
              width: 220px;
              height: 220px;
              border: 2px dashed #cbd5e1;
              border-radius: 16px;
              display: flex;
              align-items: center;
              justify-content: center;
              padding: 8px;
            }
            .qr-box img { width: 100%; height: 100%; object-fit: contain; }
            .instruction-title { font-size: 13px; font-weight: 800; color: #0f172a; margin-top: 8px; }
            .instruction-text {
              font-size: 11.5px;
              color: #334155;
              line-height: 1.6;
              margin-top: 8px;
              text-align: left;
              background: #f8fafc;
              padding: 10px 14px;
              border-radius: 10px;
            }
            .url-hint { font-size: 9px; color: #94a3b8; margin-top: 10px; word-break: break-all; }
            @media print {
              body { background: #fff; padding: 0; }
              .no-print { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="no-print" style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;">
            <strong>Preview Kartu QR Meja & Area (${targetTables.length} Lokasi)</strong>
            <button onclick="window.print()" style="background:#14532d;color:#fff;border:none;padding:10px 20px;border-radius:8px;font-weight:700;cursor:pointer;">
              Cetak Sekarang
            </button>
          </div>
          <div class="grid">${cardsHtml}</div>
        </body>
      </html>
    `);
    win.document.close();
  };

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-6" data-no-uppercase="true">
      {/* Header DOKU */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#E1251B] text-white font-black text-xs flex flex-col items-center justify-center leading-none shadow-sm select-none">
            <span>DO</span>
            <span>KU</span>
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">DOKU</h1>
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              {propertyName} • Payment Gateway & In-Room Dining QR
            </p>
          </div>
        </div>

        {/* Navigation Pills */}
        <div className="inline-flex flex-wrap items-center gap-1.5 bg-slate-100 p-1.5 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('transaksi')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'transaksi'
                ? 'bg-[#14532d] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <ReceiptText className="w-3.5 h-3.5" />
            <span>Transaksi</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settlement')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'settlement'
                ? 'bg-[#14532d] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <Landmark className="w-3.5 h-3.5" />
            <span>Settlement</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('qr_kamar')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'qr_kamar'
                ? 'bg-[#14532d] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>QR Kamar</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('qr_meja')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'qr_meja'
                ? 'bg-[#14532d] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <Coffee className="w-3.5 h-3.5" />
            <span>QR Meja & Area</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('katalog_menu')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'katalog_menu'
                ? 'bg-[#14532d] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>Katalog Menu QR</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pengaturan')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all ${
              activeTab === 'pengaturan'
                ? 'bg-[#14532d] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Pengaturan</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl text-sm font-medium border flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold underline ml-4"
          >
            Tutup
          </button>
        </div>
      )}

      {/* =====================================================================
          TAB 1: TRANSAKSI
         ===================================================================== */}
      {activeTab === 'transaksi' && (
        <div className="space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Transaksi</h2>
            <p className="text-xs text-slate-500">
              Monitoring real-time pembayaran DOKU dari pemesanan makanan kamar (In-Room Dining QR) & POS.
            </p>
          </div>

          {/* Ringkasan Rincian */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm max-w-xl">
            <div className="flex items-center justify-between mb-4">
              <span className="text-sm font-bold text-slate-800">Rincian</span>
              <button
                type="button"
                onClick={() => setStatusFilter('')}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Lihat semua
              </button>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'SUCCESS' ? '' : 'SUCCESS')}
                className={`text-left pl-3 border-l-4 border-emerald-500 py-1 rounded-r-lg transition ${
                  statusFilter === 'SUCCESS' ? 'bg-emerald-50/70' : ''
                }`}
              >
                <div className="text-[11px] font-bold text-emerald-600 uppercase">
                  SUCCESS ({txSummary.success_count})
                </div>
                <div className="text-lg font-bold text-slate-900 mt-0.5">
                  {formatRp(txSummary.success_amount)}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'FAILED' ? '' : 'FAILED')}
                className={`text-left pl-3 border-l-4 border-rose-500 py-1 rounded-r-lg transition ${
                  statusFilter === 'FAILED' ? 'bg-rose-50/70' : ''
                }`}
              >
                <div className="text-[11px] font-bold text-rose-600 uppercase">
                  FAILED ({txSummary.failed_count})
                </div>
                <div className="text-lg font-bold text-slate-900 mt-0.5">
                  {formatRp(txSummary.failed_amount)}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'PENDING' ? '' : 'PENDING')}
                className={`text-left pl-3 border-l-4 border-amber-500 py-1 rounded-r-lg transition ${
                  statusFilter === 'PENDING' ? 'bg-amber-50/70' : ''
                }`}
              >
                <div className="text-[11px] font-bold text-amber-600 uppercase">
                  PENDING ({txSummary.pending_count})
                </div>
                <div className="text-lg font-bold text-slate-900 mt-0.5">
                  {formatRp(txSummary.pending_amount)}
                </div>
              </button>
            </div>
          </div>

          {/* Filter & Tabel Transaksi */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari BID, invoice, kamar, atau tamu..."
                    className="w-64 pl-3 pr-8 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <span className="text-xs text-slate-400">-</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadTransactions}
                  disabled={txLoading}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${txLoading ? 'animate-spin' : ''}`} />
                  <span>{txLoading ? 'Memuat...' : 'Sinkronkan'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={transactions.length === 0}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
              </div>
            </div>

            {transactions.length === 0 ? (
              <div className="py-16 px-4 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <ReceiptText className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-slate-800">Belum ada transaksi DOKU</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Transaksi In-Room Dining (QR Kamar) dan POS yang dibayar melalui DOKU akan muncul secara otomatis di sini.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('qr_kamar')}
                    className="px-4 py-2 rounded-xl bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 flex items-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Buka QR Kamar (In-Room Dining)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('pengaturan')}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Pengaturan DOKU</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                      <th className="py-3 px-4">Outlet / Kamar</th>
                      <th className="py-3 px-4">No. Order / BID</th>
                      <th className="py-3 px-4">Invoice Number</th>
                      <th className="py-3 px-4">Tamu</th>
                      <th className="py-3 px-4">Waktu (GMT+7)</th>
                      <th className="py-3 px-4">Uang Masuk (GMT+7)</th>
                      <th className="py-3 px-4">Metode</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {transactions.map((tx) => {
                      const st = String(tx.status || '').toUpperCase();
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/80">
                          <td className="py-3 px-4 font-semibold text-slate-800">
                            {tx.table_number
                              ? (tx.table_number.toLowerCase().startsWith('meja') ? tx.table_number : `Meja ${tx.table_number}`)
                              : tx.room_number
                              ? `Kamar ${tx.room_number}`
                              : tx.outlet_name}
                          </td>
                          <td className="py-3 px-4 font-mono text-emerald-800 font-bold">
                            {tx.pos_display_ref || tx.bid || '-'}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-700">{tx.invoice_number}</td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-800">{tx.guest_name || '-'}</div>
                            {tx.guest_phone && (
                              <div className="text-[11px] text-slate-400">{tx.guest_phone}</div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600">{formatWibDateTime(tx.created_at)}</td>
                          <td className="py-3 px-4 text-slate-600">{formatWibDateTime(tx.paid_at)}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                                tx.payment_channel === 'CASHIER'
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {tx.payment_channel === 'CASHIER' ? 'KASIR' : tx.payment_channel}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-slate-900">
                            {formatRp(tx.amount)}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                st === 'SUCCESS'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : st === 'WAITING_CASHIER'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : st === 'FAILED' || st === 'EXPIRED'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {st === 'SUCCESS' && tx.payment_channel === 'CASHIER'
                                ? 'LUNAS KASIR'
                                : st === 'WAITING_CASHIER'
                                ? 'MENUNGGU KASIR'
                                : st}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-1.5">
                            {tx.payment_channel === 'CASHIER' ? (
                              st === 'SUCCESS' ? (
                                <span className="text-[11px] font-bold text-emerald-700">✓ Lunas Kasir</span>
                              ) : (
                                <span className="text-[11px] font-semibold text-amber-700">Bayar di Kasir</span>
                              )
                            ) : (
                              <>
                                {st !== 'SUCCESS' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={syncingTxId === tx.id}
                                      onClick={() => handleSyncOrSimulateTx(tx, false)}
                                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      Cek Status
                                    </button>
                                    {String(tx.environment).toUpperCase() !== 'PRODUCTION' && (
                                      <button
                                        type="button"
                                        disabled={syncingTxId === tx.id}
                                        onClick={() => handleSyncOrSimulateTx(tx, true)}
                                        className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800"
                                        title="Simulasikan pembayaran berhasil di mode Sandbox"
                                      >
                                        ✓ Simulasi Lunas
                                      </button>
                                    )}
                                  </>
                                )}
                                {tx.payment_url && st === 'PENDING' && (
                                  <a
                                    href={tx.payment_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-block px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold hover:bg-slate-200"
                                  >
                                    Link Bayar ↗
                                  </a>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="px-4 py-3 border-t border-slate-100 text-xs text-slate-400">
              {transactions.length} transaksi
            </div>
          </div>
        </div>
      )}
      {/* =====================================================================
          TAB 2: SETTLEMENT
         ===================================================================== */}
      {activeTab === 'settlement' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Settlement Report</h2>
              <p className="text-xs text-slate-500">
                Ringkasan pembayaran DOKU berhasil berdasarkan tanggal uang masuk WIB.
              </p>
            </div>
            <a
              href={
                envDraft === 'PRODUCTION'
                  ? 'https://dashboard.doku.com/bo/dashboard'
                  : 'https://sandbox.doku.com/bo/dashboard'
              }
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-sm"
            >
              <span>Buka Settlement DOKU</span>
              <span>↗</span>
            </a>
          </div>

          <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 text-xs text-slate-700 flex items-start gap-3">
            <Landmark className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <strong>Cocokkan pencairan bank di DOKU.</strong> Daftar ini merangkum pembayaran berhasil di OAK HIMS, bukan konfirmasi bahwa dana sudah masuk rekening. Nomor batch resmi, biaya MDR, jadwal pencairan, dan laporan bank tersedia di dashboard DOKU pada <strong>Reports → Settlements</strong>.
            </div>
          </div>

          {/* 3 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div className="text-[11px] font-bold text-slate-400 uppercase">
                TOTAL PEMBAYARAN BERHASIL
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {formatRp(settlementSummary.total_amount)}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div className="text-[11px] font-bold text-slate-400 uppercase">
                TRANSAKSI BERHASIL
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {settlementSummary.total_transactions}
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div className="text-[11px] font-bold text-slate-400 uppercase">
                TANGGAL UANG MASUK
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {settlementSummary.total_days} hari
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari BID, invoice, atau kamar..."
                  className="w-64 px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <span className="text-xs text-slate-400">-</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadSettlements}
                  disabled={settlementLoading}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${settlementLoading ? 'animate-spin' : ''}`} />
                  <span>{settlementLoading ? 'Memuat...' : 'Sinkronkan'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={settlements.length === 0}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
              </div>
            </div>

            {settlements.length === 0 ? (
              <div className="py-16 px-4 text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <Landmark className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-slate-800">Belum ada pembayaran berhasil</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Pembayaran DOKU yang sudah berhasil dan memiliki waktu uang masuk akan dikelompokkan di sini.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                      <th className="py-3 px-4">Tanggal Uang Masuk (WIB)</th>
                      <th className="py-3 px-4">Jumlah Transaksi</th>
                      <th className="py-3 px-4">Total Pembayaran Berhasil</th>
                      <th className="py-3 px-4">Status Pembayaran</th>
                      <th className="py-3 px-4 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {settlements.map((row) => (
                      <React.Fragment key={row.paid_date_wib}>
                        <tr className="hover:bg-slate-50">
                          <td className="py-3.5 px-4 font-bold text-slate-900">{row.paid_date_wib}</td>
                          <td className="py-3.5 px-4 font-semibold text-slate-700">
                            {row.transaction_count} transaksi
                          </td>
                          <td className="py-3.5 px-4 font-bold text-emerald-800">
                            {formatRp(row.total_amount)}
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                              SUCCESS
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedDate(
                                  expandedDate === row.paid_date_wib ? null : row.paid_date_wib
                                )
                              }
                              className="text-xs font-semibold text-emerald-800 hover:underline"
                            >
                              {expandedDate === row.paid_date_wib ? 'Sembunyikan' : 'Lihat Rincian'}
                            </button>
                          </td>
                        </tr>
                        {expandedDate === row.paid_date_wib && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={5} className="p-4">
                              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="bg-slate-100 text-[11px] font-bold text-slate-600">
                                      <th className="py-2 px-3">Invoice</th>
                                      <th className="py-2 px-3">No. Order POS</th>
                                      <th className="py-2 px-3">Kamar / Tamu</th>
                                      <th className="py-2 px-3">Metode</th>
                                      <th className="py-2 px-3 text-right">Nominal</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {row.items.map((it) => (
                                      <tr key={it.id}>
                                        <td className="py-2 px-3 font-mono">{it.invoice_number}</td>
                                        <td className="py-2 px-3 font-mono font-bold text-emerald-800">
                                          {it.pos_order_id
                                            ? `POS-${String(it.pos_order_id).padStart(6, '0')}`
                                            : '-'}
                                        </td>
                                        <td className="py-2 px-3">
                                          {it.room_number ? `Kamar ${it.room_number}` : ''} •{' '}
                                          {it.guest_name || '-'}
                                        </td>
                                        <td className="py-2 px-3">{it.payment_channel}</td>
                                        <td className="py-2 px-3 text-right font-bold">
                                          {formatRp(it.amount)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="px-4 py-3 border-t border-slate-100 text-xs text-slate-400">
              {settlementSummary.total_days} tanggal • {settlementSummary.total_transactions} transaksi berhasil
            </div>
          </div>
        </div>
      )}
      {/* =====================================================================
          TAB 3: QR KAMAR (IN-ROOM DINING)
         ===================================================================== */}
      {activeTab === 'qr_kamar' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                QR Code Pemesanan Makanan per Kamar (In-Room Dining)
              </h2>
              <p className="text-xs text-slate-500">
                Setiap kamar memiliki QR statis permanen. Otomatis mengenali Nama Tamu & Nomor WhatsApp dari kamar yang sedang Check-In.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadRoomsQr}
                disabled={roomsQrLoading}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${roomsQrLoading ? 'animate-spin' : ''}`} />
                <span>Segarkan</span>
              </button>
              <button
                type="button"
                onClick={() => handlePrintRoomQr()}
                disabled={filteredRoomsQr.length === 0}
                className="px-4 py-2 rounded-xl bg-[#14532d] text-white text-xs font-semibold hover:bg-emerald-900 shadow-sm flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Semua QR Kamar ({filteredRoomsQr.length})</span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-3">
              <input
                type="text"
                value={roomSearch}
                onChange={(e) => setRoomSearch(e.target.value)}
                placeholder="Cari nomor kamar, tipe kamar, atau nama tamu..."
                className="w-72 px-3.5 py-2 text-xs rounded-xl border border-slate-200"
              />
              <span className="text-xs text-slate-500">
                Total: <strong>{filteredRoomsQr.length}</strong> kamar aktif
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRoomsQr.map((rm) => {
                const orderUrl = `${originUrl}/order/room/${encodeURIComponent(rm.qr_token)}`;
                const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=6&data=${encodeURIComponent(orderUrl)}`;
                const isCheckedIn = Boolean(rm.reservation_id);

                return (
                  <div
                    key={rm.room_id}
                    className="rounded-2xl border border-slate-200 p-4 flex flex-col justify-between gap-3 hover:border-emerald-700/50 transition bg-white"
                  >
                    <div className="flex items-start gap-3.5">
                      <img
                        src={qrImgUrl}
                        alt={`QR Kamar ${rm.room_number}`}
                        className="w-20 h-20 rounded-xl border border-slate-200 p-1 shrink-0 bg-white"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-base font-extrabold text-slate-900">
                            Kamar {rm.room_number}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isCheckedIn
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {isCheckedIn ? 'CHECKED IN' : 'KOSONG'}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-slate-500">
                          {rm.room_type_name || 'Standard Room'}
                        </div>

                        {isCheckedIn ? (
                          <div className="mt-2 p-2 rounded-lg bg-emerald-50/70 border border-emerald-200/70 text-[11px] space-y-0.5">
                            <div className="font-bold text-emerald-950 truncate flex items-center gap-1.5">
                              <User className="w-3 h-3 shrink-0" />
                              <span className="truncate">{rm.guest_name}</span>
                            </div>
                            <div className="text-emerald-800 flex items-center gap-1.5">
                              <Phone className="w-3 h-3 shrink-0" />
                              <span>WA: {rm.guest_phone || 'Belum diisi'}</span>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2 p-2 rounded-lg bg-slate-50 text-[11px] text-slate-400">
                            Belum ada tamu Check-In aktif di kamar ini.
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <a
                        href={orderUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 text-center py-2 px-3 rounded-xl bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 flex items-center justify-center gap-1.5"
                      >
                        <UtensilsCrossed className="w-3.5 h-3.5" />
                        <span>Buka Halaman Order Tamu</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handlePrintRoomQr(rm)}
                        className="py-2 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                        title="Cetak QR Kamar Ini"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Cetak QR</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedPrintRoom(rm)}
                        className="py-2 px-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-center"
                        title="Lihat Detail QR"
                      >
                        <Search className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {/* =====================================================================
          TAB 3A: QR MEJA & AREA RESTORAN (DINE-IN)
         ===================================================================== */}
      {activeTab === 'qr_meja' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                QR Code Pemesanan Meja & Area Restoran (Dine-In)
              </h2>
              <p className="text-xs text-slate-500">
                QR Code meja makan, gazebo, dan spot publik. Tamu dapat langsung memesan & bayar via QRIS atau kasir tanpa perlu check-in kamar.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadTablesQr}
                disabled={tablesQrLoading}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${tablesQrLoading ? 'animate-spin' : ''}`} />
                <span>Segarkan</span>
              </button>
              <button
                type="button"
                onClick={handleOpenAddTable}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-sm flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Meja / Spot</span>
              </button>
              <button
                type="button"
                onClick={() => handlePrintTableQr()}
                disabled={filteredTablesQr.length === 0}
                className="px-4 py-2 rounded-xl bg-[#14532d] text-white text-xs font-semibold hover:bg-emerald-900 shadow-sm flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Semua QR Meja ({filteredTablesQr.length})</span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Cari nomor meja atau nama area..."
                  className="w-64 px-3.5 py-2 text-xs rounded-xl border border-slate-200"
                />
                <select
                  value={tableAreaFilter}
                  onChange={(e) => setTableAreaFilter(e.target.value)}
                  className="px-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  <option value="ALL">Semua Area</option>
                  {tableAreas.map((area) => (
                    <option key={area} value={area}>
                      {area}
                    </option>
                  ))}
                </select>
              </div>
              <span className="text-xs text-slate-500">
                Total: <strong>{filteredTablesQr.length}</strong> meja / spot terdaftar
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTablesQr.map((t) => {
                const orderUrl = `${originUrl}/order/table/${encodeURIComponent(t.qr_token)}`;
                const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=6&data=${encodeURIComponent(
                  orderUrl
                )}`;

                return (
                  <div
                    key={t.id}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition bg-white ${
                      t.is_active
                        ? 'border-slate-200 hover:border-emerald-700/50'
                        : 'border-slate-200 opacity-60 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      <img
                        src={qrImgUrl}
                        alt={`QR ${t.table_number}`}
                        className="w-20 h-20 rounded-xl border border-slate-200 p-1 shrink-0 bg-white"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-base font-extrabold text-slate-900">
                            {t.table_number}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleTableActive(t)}
                            title="Klik untuk mengubah status aktif/nonaktif"
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer transition ${
                              t.is_active
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                            }`}
                          >
                            {t.is_active ? 'AKTIF' : 'NONAKTIF'}
                          </button>
                        </div>
                        <div className="text-xs font-semibold text-emerald-800 mt-0.5">
                          {t.area_name || 'Restoran'}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-2">
                          <span>Kapasitas: <strong>{t.capacity} Kursi</strong></span>
                          <span>•</span>
                          <span>Urutan: #{t.sort_order}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                      <a
                        href={orderUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 text-center py-2 px-2.5 rounded-xl bg-emerald-800 text-white text-[11px] font-semibold hover:bg-emerald-900 flex items-center justify-center gap-1"
                      >
                        <UtensilsCrossed className="w-3 h-3" />
                        <span>Buka Order Tamu</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handlePrintTableQr(t)}
                        className="py-2 px-2.5 rounded-xl border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                        title="Cetak QR Meja Ini"
                      >
                        <Printer className="w-3 h-3" />
                        <span>Cetak</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedPrintTable(t)}
                        className="py-2 px-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
                        title="Lihat Detail QR"
                      >
                        <Search className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEditTable(t)}
                        className="py-2 px-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
                        title="Ubah Data Meja"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRegenerateTableQr(t)}
                        className="py-2 px-2 rounded-xl border border-slate-200 text-amber-700 hover:bg-amber-50"
                        title="Regenerate Token QR"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTable(t)}
                        className="py-2 px-2 rounded-xl border border-slate-200 text-rose-600 hover:bg-rose-50"
                        title="Hapus Meja"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {/* =====================================================================
          TAB 3B: KURASI KATALOG MENU KAMAR (VISIBILITAS, FOTO & DESKRIPSI)
         ===================================================================== */}
      {activeTab === 'katalog_menu' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Kurasi Katalog Menu Web Pemesanan Kamar (In-Room Dining)
              </h2>
              <p className="text-xs text-slate-500">
                Atur kategori dan produk mana saja yang boleh tampil di web pemesanan tamu, serta lengkapi foto dan deskripsi hidangan.
              </p>
            </div>
            <button
              type="button"
              onClick={loadMenuCuration}
              disabled={curationLoading}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${curationLoading ? 'animate-spin' : ''}`} />
              <span>{curationLoading ? 'Memuat...' : 'Segarkan Katalog'}</span>
            </button>
          </div>

          {/* 1. Panel Toggle & Urutan Posisi Kategori */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-800">
                  1. Urutan Posisi & Filter Kategori di Website Pemesanan Kamar
                </h3>
                <p className="text-xs text-slate-500">
                  Klik dan tahan kartu kategori (drag & drop) atau gunakan tombol panah untuk mengatur urutan posisi di web pemesanan tamu.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isReorderingCategories && (
                  <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1 animate-pulse">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Menyimpan urutan...
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold text-xs">
                  {visibleCategories.length} Tampil
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-bold text-xs">
                  {curationCategories.length - visibleCategories.length} Disembunyikan
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 pt-1">
              {curationCategories.map((cat, idx) => {
                const active = cat.is_visible_in_room_dining;
                const isDragging = draggedCategoryIndex === idx;
                const isOver = dragOverCategoryIndex === idx;
                return (
                  <div
                    key={cat.id}
                    draggable
                    onDragStart={(e) => handleCategoryDragStart(e, idx)}
                    onDragOver={(e) => handleCategoryDragOver(e, idx)}
                    onDragEnd={handleCategoryDragEnd}
                    onDrop={(e) => handleCategoryDrop(e, idx)}
                    className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 transition select-none cursor-grab active:cursor-grabbing ${
                      isDragging
                        ? 'opacity-40 scale-95 border-dashed border-emerald-600 bg-emerald-100/50'
                        : isOver
                        ? 'border-2 border-emerald-600 bg-emerald-50 scale-[1.02] shadow-md'
                        : active
                        ? 'border-emerald-700/60 bg-emerald-50/40 hover:border-emerald-700'
                        : 'border-slate-200 bg-slate-50 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0 cursor-grab" />
                          <span className="px-2 py-0.5 rounded-md bg-emerald-900 text-amber-200 text-[10px] font-extrabold">
                            #{idx + 1}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {cat.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          {cat.visible_items} dari {cat.total_items} produk aktif
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleCategoryVisibility(cat);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition ${
                          active
                            ? 'bg-[#14532d] text-white'
                            : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                        }`}
                      >
                        {active ? '✓ Tampil' : 'Disembunyikan'}
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-200/70">
                      <span className="text-[10px] font-semibold text-slate-400">
                        Atur Posisi:
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveCategoryOrder(idx, -1);
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                          title="Geser ke Kiri / Maju"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === curationCategories.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveCategoryOrder(idx, 1);
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                          title="Geser ke Kanan / Mundur"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2. Tabel Produk, Deskripsi & Foto */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={curationSearch}
                  onChange={(e) => setCurationSearch(e.target.value)}
                  placeholder="Cari nama makanan, minuman, atau deskripsi..."
                  className="w-72 px-3.5 py-2 text-xs rounded-xl border border-slate-200"
                />
                <select
                  value={curationCategoryFilter}
                  onChange={(e) =>
                    setCurationCategoryFilter(
                      e.target.value === 'ALL' ? 'ALL' : Number(e.target.value)
                    )
                  }
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
                >
                  <option value="ALL">
                    {showHiddenCategories
                      ? `Semua Kategori Termasuk Disembunyikan (${curationItems.length})`
                      : `Semua Kategori Tampil (${visibleCurationItemsCount})`}
                  </option>
                  {dropdownCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.total_items}){!c.is_visible_in_room_dining ? ' — (Disembunyikan)' : ''}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 transition">
                  <input
                    type="checkbox"
                    checked={showHiddenCategories}
                    onChange={(e) => setShowHiddenCategories(e.target.checked)}
                    className="rounded text-emerald-700 focus:ring-emerald-700 w-3.5 h-3.5 cursor-pointer"
                  />
                  <span>Tampilkan Kategori Disembunyikan</span>
                </label>
              </div>
              <span className="text-xs text-slate-500">
                Menampilkan <strong>{filteredCurationItems.length}</strong> produk
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <th className="py-3 px-4">Foto</th>
                    <th className="py-3 px-4">Nama Menu & Kategori</th>
                    <th className="py-3 px-4">Harga</th>
                    <th className="py-3 px-4">Deskripsi di Web Pemesanan Tamu</th>
                    <th className="py-3 px-4 text-center">Tampil di QR Kamar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredCurationItems.map((it) => {
                    const effectiveVisible =
                      it.is_visible_in_room_dining && it.category_visible_in_room_dining;
                    return (
                      <tr key={it.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 w-36">
                          <div className="flex items-center gap-2.5">
                            {it.has_photo && it.photo_url ? (
                              <img
                                src={it.photo_url}
                                alt={it.name}
                                className="w-14 h-14 rounded-xl object-cover border border-slate-200 bg-slate-100 shrink-0 shadow-2xs"
                              />
                            ) : (
                              <div className="w-14 h-14 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                                <Camera className="w-5 h-5" />
                              </div>
                            )}
                            <label className="inline-flex flex-col items-start cursor-pointer">
                              <span className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 shadow-2xs">
                                {uploadingPhotoItemId === it.id ? (
                                  <span>Upload...</span>
                                ) : it.has_photo ? (
                                  <>
                                    <Camera className="w-3 h-3" />
                                    <span>Ganti</span>
                                  </>
                                ) : (
                                  <>
                                    <Plus className="w-3 h-3" />
                                    <span>Upload Foto</span>
                                  </>
                                )}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleUploadItemPhoto(it.id, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{it.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {it.category_name || 'Tanpa Kategori'} •{' '}
                            <span className="font-mono">{it.item_code}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-bold text-emerald-900 whitespace-nowrap">
                          {editingPriceItemId === it.id ? (
                            <div className="flex items-center gap-1">
                              <div className="relative">
                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 pointer-events-none">
                                  Rp
                                </span>
                                <input
                                  type="text"
                                  autoFocus
                                  value={priceDraft}
                                  onChange={(e) => {
                                    const raw = e.target.value.replace(/[^\d]/g, '');
                                    setPriceDraft(raw ? Number(raw).toLocaleString('id-ID') : '');
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveItemPrice(it.id);
                                    } else if (e.key === 'Escape') {
                                      handleCancelEditPrice();
                                    }
                                  }}
                                  className="w-28 pl-7 pr-2 py-1 text-xs font-bold text-slate-900 bg-white border border-emerald-600 rounded-lg shadow-2xs focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                                  placeholder="0"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => handleSaveItemPrice(it.id)}
                                disabled={priceSaving}
                                className="p-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50 cursor-pointer shadow-2xs"
                                title="Simpan Harga (Enter)"
                              >
                                {priceSaving ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={handleCancelEditPrice}
                                disabled={priceSaving}
                                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                                title="Batal (Esc)"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartEditPrice(it)}
                              className="group flex items-center gap-1.5 font-bold text-emerald-900 hover:text-emerald-700 hover:bg-emerald-50 px-2 py-1 -mx-2 rounded-lg transition cursor-pointer text-left"
                              title="Klik untuk ubah harga (tersinkron ke Master Produk & POS)"
                            >
                              <span>{formatRp(it.price)}</span>
                              <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 transition" />
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4 min-w-[280px]">
                          {editingDescItemId === it.id ? (
                            <div className="space-y-1.5">
                              <textarea
                                rows={2}
                                value={descDraft}
                                onChange={(e) => setDescDraft(e.target.value)}
                                placeholder="Tulis deskripsi makanan yang menggugah selera..."
                                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-emerald-700 focus:outline-none"
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleSaveItemDescription(it.id)}
                                  className="px-3 py-1 rounded-lg bg-[#14532d] text-white text-[11px] font-bold"
                                >
                                  Simpan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingDescItemId(null)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] text-slate-600"
                                >
                                  Batal
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-slate-600 italic">
                                {it.description || 'Menggunakan deskripsi kuliner otomatis'}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDescItemId(it.id);
                                  setDescDraft(it.description || '');
                                }}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 shrink-0 flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Ubah Deskripsi</span>
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          {!it.category_visible_in_room_dining ? (
                            <span className="text-[11px] text-slate-400">
                              Kategori Disembunyikan
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleItemVisibility(it)}
                              className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                                effectiveVisible
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {effectiveVisible ? '✓ Ditampilkan' : 'Disembunyikan'}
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
      )}
      {/* =====================================================================
          TAB 4: PENGATURAN (SESUAI GAMBAR 1)
         ===================================================================== */}
      {activeTab === 'pengaturan' && (
        <div className="space-y-6">
          {/* Suara Notifikasi Pesanan Masuk (Volume, Pengulangan, & Uji Suara) */}
          <OrderSoundSettingsSection />

          {/* Pengaturan Jam Operasional Pemesanan QR (Kamar & Meja Restoran Terpisah) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Clock className="w-5 h-5 text-[#14532d]" />
                  <span>Jam Operasional Pemesanan QR Restoran (WIB)</span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Atur jam buka & tutup pemesanan mandiri tamu secara terpisah untuk <strong>QR Kamar (In-Room Dining)</strong> dan <strong>QR Meja Restoran</strong>.
                  {settings?.current_time_wib ? ` Waktu server saat ini: ${settings.current_time_wib} WIB.` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveOperatingHoursOnly}
                disabled={settingsSaving || settingsLoading}
                className="px-5 py-2.5 rounded-xl bg-[#14532d] text-white text-xs font-bold hover:bg-emerald-900 disabled:opacity-50 shadow-sm flex items-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{settingsSaving ? 'Menyimpan...' : 'Simpan Jam Operasional'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* KARTU 1: QR KAMAR (IN-ROOM DINING) */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>1. QR Kamar (In-Room Dining)</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          !roomForceClosedDraft && (settings?.room_order_is_open_now ?? true)
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-100 text-rose-800 border border-rose-200'
                        }`}
                      >
                        {!roomForceClosedDraft && (settings?.room_order_is_open_now ?? true)
                          ? '● Sedang Buka'
                          : '● Sedang Tutup'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Batasi waktu pemesanan makanan/minuman dari QR di dalam kamar tamu.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRoomHoursEnabledDraft(!roomHoursEnabledDraft)}
                    className={`w-12 h-6 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer ${
                      roomHoursEnabledDraft ? 'bg-emerald-700' : 'bg-slate-300'
                    }`}
                    title="Aktifkan pembatasan jam operasional QR Kamar"
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                        roomHoursEnabledDraft ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Jam Buka (WIB)
                    </label>
                    <input
                      type="time"
                      value={roomOpenTimeDraft}
                      disabled={!roomHoursEnabledDraft}
                      onChange={(e) => setRoomOpenTimeDraft(e.target.value || '07:00')}
                      className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Jam Tutup / Last Order (WIB)
                    </label>
                    <input
                      type="time"
                      value={roomCloseTimeDraft}
                      disabled={!roomHoursEnabledDraft}
                      onChange={(e) => setRoomCloseTimeDraft(e.target.value || '22:00')}
                      className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 disabled:opacity-50"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-white border border-slate-200">
                  <div>
                    <div className="text-xs font-bold text-slate-800">Tutup Sementara (Force Close)</div>
                    <div className="text-[11px] text-slate-500">
                      Aktifkan jika dapur sedang penuh/istirahat meskipun masih di jam buka.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={roomForceClosedDraft}
                    onChange={(e) => setRoomForceClosedDraft(e.target.checked)}
                    className="w-4 h-4 rounded text-rose-600 focus:ring-rose-500 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Pesan Kustom Saat Tutup (Opsional)
                  </label>
                  <input
                    type="text"
                    value={roomClosedMsgDraft}
                    onChange={(e) => setRoomClosedMsgDraft(e.target.value)}
                    placeholder={`Default: Jam operasional pemesanan pukul ${roomOpenTimeDraft} – ${roomCloseTimeDraft} WIB`}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800"
                  />
                </div>
              </div>

              {/* KARTU 2: QR MEJA RESTORAN (DINE-IN) */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>2. QR Meja Restoran (Dine-In)</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          !tableForceClosedDraft && (settings?.table_order_is_open_now ?? true)
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-100 text-rose-800 border border-rose-200'
                        }`}
                      >
                        {!tableForceClosedDraft && (settings?.table_order_is_open_now ?? true)
                          ? '● Sedang Buka'
                          : '● Sedang Tutup'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Batasi waktu pemesanan dari QR di meja restoran, gazebo, atau area kolam.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTableHoursEnabledDraft(!tableHoursEnabledDraft)}
                    className={`w-12 h-6 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer ${
                      tableHoursEnabledDraft ? 'bg-emerald-700' : 'bg-slate-300'
                    }`}
                    title="Aktifkan pembatasan jam operasional QR Meja"
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                        tableHoursEnabledDraft ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Jam Buka (WIB)
                    </label>
                    <input
                      type="time"
                      value={tableOpenTimeDraft}
                      disabled={!tableHoursEnabledDraft}
                      onChange={(e) => setTableOpenTimeDraft(e.target.value || '07:00')}
                      className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Jam Tutup / Last Order (WIB)
                    </label>
                    <input
                      type="time"
                      value={tableCloseTimeDraft}
                      disabled={!tableHoursEnabledDraft}
                      onChange={(e) => setTableCloseTimeDraft(e.target.value || '22:00')}
                      className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-900 disabled:opacity-50"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-white border border-slate-200">
                  <div>
                    <div className="text-xs font-bold text-slate-800">Tutup Sementara (Force Close)</div>
                    <div className="text-[11px] text-slate-500">
                      Aktifkan jika restoran/meja sedang ditutup sementara untuk umum.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={tableForceClosedDraft}
                    onChange={(e) => setTableForceClosedDraft(e.target.checked)}
                    className="w-4 h-4 rounded text-rose-600 focus:ring-rose-500 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Pesan Kustom Saat Tutup (Opsional)
                  </label>
                  <input
                    type="text"
                    value={tableClosedMsgDraft}
                    onChange={(e) => setTableClosedMsgDraft(e.target.value)}
                    placeholder={`Default: Jam operasional pemesanan pukul ${tableOpenTimeDraft} – ${tableCloseTimeDraft} WIB`}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-6">
          {/* Top Bar */}
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                <CreditCard className="w-5 h-5 text-[#14532d]" />
                <span>Payment Gateway (DOKU)</span>
              </div>
              <div className="text-xs text-slate-500 uppercase mt-0.5">{propertyName}</div>
            </div>
            <button
              type="button"
              onClick={handleSaveSettings}
              disabled={settingsSaving || settingsLoading}
              className="px-5 py-2.5 rounded-xl bg-[#14532d] text-white text-xs font-bold hover:bg-emerald-900 disabled:opacity-50 shadow-sm flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              <span>{settingsSaving ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </div>

          {/* Toggle Aktifkan DOKU */}
          <div className="flex items-center justify-between px-4 py-3.5 rounded-xl border border-slate-200 bg-slate-50/50">
            <div>
              <div className="text-sm font-semibold text-slate-800">Aktifkan DOKU</div>
              <div className="text-xs text-slate-500">
                Aktifkan pembayaran otomatis DOKU untuk pemesanan makanan dari QR Kamar (In-Room Dining).
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsEnabledDraft(!isEnabledDraft)}
              className={`w-12 h-6 rounded-full transition-colors p-0.5 ${
                isEnabledDraft ? 'bg-emerald-700' : 'bg-slate-300'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                  isEnabledDraft ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
            <Info className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              Masukkan Client ID dan Secret Key akun DOKU, pilih mode serta metode pembayaran, lalu klik <strong>Simpan</strong>.
            </span>
          </div>

          {/* Sub-Tabs */}
          <div className="inline-flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSettingsSubTab('kredensial')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                settingsSubTab === 'kredensial'
                  ? 'bg-[#14532d] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kredensial DOKU
            </button>
            <button
              type="button"
              onClick={() => setSettingsSubTab('metode')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                settingsSubTab === 'metode'
                  ? 'bg-[#14532d] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Metode Pembayaran
            </button>
            <button
              type="button"
              onClick={() => setSettingsSubTab('cara_menghubungkan')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                settingsSubTab === 'cara_menghubungkan'
                  ? 'bg-[#14532d] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cara Menghubungkan
            </button>
          </div>

          {/* SUB-TAB 1: KREDENSIAL DOKU */}
          {settingsSubTab === 'kredensial' && (
            <div className="max-w-lg space-y-4 pt-1">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Mode</label>
                <select
                  value={envDraft}
                  onChange={(e) =>
                    setEnvDraft(e.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX')
                  }
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-amber-50/30 font-medium text-slate-800 focus:outline-none focus:border-emerald-700"
                >
                  <option value="SANDBOX">Sandbox (Uji Coba / Simulasi — sandbox.doku.com)</option>
                  <option value="PRODUCTION">Production (uang sungguhan — dashboard.doku.com)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Client ID</label>
                <input
                  type="text"
                  value={clientIdDraft}
                  onChange={(e) => setClientIdDraft(e.target.value)}
                  placeholder="Client ID dari akun DOKU (Contoh: BRN-0212-...)"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-amber-50/30 font-mono text-slate-800 focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Secret Key</label>
                {settings?.has_secret_key && settings.secret_key_valid_format === false && (
                  <div className="mb-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold">
                    ⚠️ Perhatian: Secret Key yang tersimpan saat ini tidak diawali <code>SK-</code> (kemungkinan tertimpa autofill password browser). Silakan tempelkan ulang Secret Key DOKU asli (<code>SK-...</code>) di bawah lalu klik <strong>Simpan</strong>.
                  </div>
                )}
                <div className="relative">
                  <input
                    type={showSecretKey ? 'text' : 'password'}
                    name="doku_api_secret_key_field"
                    autoComplete="new-password"
                    data-lpignore="true"
                    value={secretKeyDraft}
                    onChange={(e) => setSecretKeyDraft(e.target.value)}
                    placeholder={
                      settings?.has_secret_key
                        ? `Tersimpan (${settings.secret_key_masked}) — Ketik baru (SK-...) untuk mengganti`
                        : 'Secret Key dari akun DOKU (Contoh: SK-...)'
                    }
                    className="w-full pl-3.5 pr-16 py-2.5 text-xs rounded-xl border border-slate-200 bg-amber-50/30 font-mono text-slate-800 focus:outline-none focus:border-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecretKey(!showSecretKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                  >
                    {showSecretKey ? 'Sembunyikan' : 'Lihat'}
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Secret Key disimpan aman di database server dan tidak ditampilkan kembali secara terbuka.
                </p>
              </div>
            </div>
          )}

          {/* SUB-TAB 2: METODE PEMBAYARAN */}
          {settingsSubTab === 'metode' && (
            <div className="space-y-4 pt-1">
              <p className="text-xs text-slate-600">
                Pilih metode pembayaran DOKU yang diaktifkan saat tamu memesan makanan dari QR Kamar:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {(settings?.channel_catalog || []).map((ch) => {
                  const checked = channelsDraft.includes(ch.code);
                  return (
                    <label
                      key={ch.code}
                      className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition ${
                        checked
                          ? 'border-emerald-700 bg-emerald-50/40'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleChannel(ch.code)}
                        className="rounded text-emerald-700 focus:ring-emerald-700"
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-800">{ch.label}</div>
                        <div className="text-[10px] font-mono text-slate-400">{ch.code}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* SUB-TAB 3: CARA MENGHUBUNGKAN */}
          {settingsSubTab === 'cara_menghubungkan' && (
            <div className="space-y-4 max-w-2xl pt-1 text-xs text-slate-700">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-bold text-slate-900">
                  1. Salin Webhook / Notification URL OAK HIMS Ini:
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={webhookUrl}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(webhookUrl);
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 2000);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-emerald-800 text-white font-semibold hover:bg-emerald-900"
                  >
                    {copiedUrl ? '✓ Tersalin' : 'Salin URL'}
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 leading-relaxed">
                <div className="font-bold text-slate-900">
                  2. Langkah di Dashboard DOKU ({envDraft === 'SANDBOX' ? 'sandbox.doku.com' : 'dashboard.doku.com'}):
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-600">
                  <li>
                    Buka menu <strong>Settings → API Keys</strong>, lalu salin <strong>Client ID</strong> (diawali <code>BRN-...</code>) dan <strong>Secret Key</strong> (diawali <code>SK-...</code>) ke tab <strong>Kredensial DOKU</strong> di atas.
                  </li>
                  <li>
                    Buka menu <strong>Settings → Notification / Webhook URL</strong> (untuk Jokul Checkout / QRIS / Virtual Account), lalu tempelkan URL Webhook di atas: <code>{webhookUrl}</code>.
                  </li>
                  <li>
                    Klik tombol <strong>Simpan</strong> di kanan atas halaman ini.
                  </li>
                </ol>
              </div>
            </div>
          )}
        </div>
        </div>
      )}

      {/* Modal Preview QR Kamar Individual */}
      {selectedPrintRoom && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 text-center space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-800">
                QR Code In-Room Dining — Kamar {selectedPrintRoom.room_number}
              </span>
              <button
                type="button"
                onClick={() => setSelectedPrintRoom(null)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 border-2 border-emerald-900 rounded-2xl space-y-2">
              <div className="text-base font-extrabold text-emerald-900">{propertyName}</div>
              <div className="inline-block px-4 py-1 rounded-full bg-emerald-900 text-white text-sm font-bold">
                KAMAR {selectedPrintRoom.room_number}
              </div>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(
                  `${originUrl}/order/room/${selectedPrintRoom.qr_token}`
                )}`}
                alt="QR Kamar"
                className="w-48 h-48 mx-auto"
              />
              <div className="text-xs text-slate-600 font-medium">
                Scan untuk memesan makanan & minuman langsung ke Kamar {selectedPrintRoom.room_number}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePrintRoomQr(selectedPrintRoom)}
                className="flex-1 py-2.5 rounded-xl bg-emerald-800 text-white text-xs font-bold hover:bg-emerald-900 flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Kartu QR</span>
              </button>
              <a
                href={`${originUrl}/order/room/${encodeURIComponent(selectedPrintRoom.qr_token)}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5"
              >
                <span>Buka Link Order</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview QR Meja / Area Individual */}
      {selectedPrintTable && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 text-center space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-800">
                QR Code Dine-In — {selectedPrintTable.table_number}
              </span>
              <button
                type="button"
                onClick={() => setSelectedPrintTable(null)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 border-2 border-emerald-900 rounded-2xl space-y-2">
              <div className="text-base font-extrabold text-emerald-900">{propertyName}</div>
              <div className="inline-block px-4 py-1 rounded-full bg-emerald-900 text-white text-sm font-bold">
                {selectedPrintTable.table_number}
              </div>
              <div className="text-xs font-semibold text-emerald-800">
                {selectedPrintTable.area_name || 'Restoran'} • Kapasitas {selectedPrintTable.capacity} Orang
              </div>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(
                  `${originUrl}/order/table/${selectedPrintTable.qr_token}`
                )}`}
                alt="QR Meja"
                className="w-48 h-48 mx-auto"
              />
              <div className="text-xs text-slate-600 font-medium">
                Scan untuk memesan makanan & minuman langsung dari meja / spot ini
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePrintTableQr(selectedPrintTable)}
                className="flex-1 py-2.5 rounded-xl bg-emerald-800 text-white text-xs font-bold hover:bg-emerald-900 flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Kartu QR</span>
              </button>
              <a
                href={`${originUrl}/order/table/${encodeURIComponent(selectedPrintTable.qr_token)}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5"
              >
                <span>Buka Link Order</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tambah / Ubah Meja & Spot */}
      {editingTableModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {editingTableModal === 'NEW' ? 'Tambah Meja / Spot Baru' : `Ubah Data ${tableFormDraft.table_number}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingTableModal(null)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nomor / Nama Meja atau Spot <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={tableFormDraft.table_number}
                  onChange={(e) => setTableFormDraft({ ...tableFormDraft, table_number: e.target.value })}
                  placeholder="Contoh: Meja 09, Gazebo 03, Poolside 01"
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Area / Lokasi
                </label>
                <input
                  type="text"
                  list="table-area-datalist"
                  value={tableFormDraft.area_name}
                  onChange={(e) => setTableFormDraft({ ...tableFormDraft, area_name: e.target.value })}
                  placeholder="Pilih atau ketik nama area..."
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200"
                />
                <datalist id="table-area-datalist">
                  <option value="Restoran Indoor" />
                  <option value="Restoran Outdoor" />
                  <option value="Gazebo" />
                  <option value="Area Kolam (Poolside)" />
                  <option value="Lounge & Bar" />
                  <option value="Rooftop" />
                </datalist>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Kapasitas (Kursi)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={tableFormDraft.capacity}
                    onChange={(e) => setTableFormDraft({ ...tableFormDraft, capacity: Number(e.target.value) || 1 })}
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Urutan Tampil
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tableFormDraft.sort_order}
                    onChange={(e) => setTableFormDraft({ ...tableFormDraft, sort_order: Number(e.target.value) || 0 })}
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="table-active-check"
                  checked={tableFormDraft.is_active}
                  onChange={(e) => setTableFormDraft({ ...tableFormDraft, is_active: e.target.checked })}
                  className="rounded text-emerald-800 focus:ring-emerald-700 w-4 h-4 cursor-pointer"
                />
                <label htmlFor="table-active-check" className="font-semibold text-slate-700 cursor-pointer">
                  Meja / Spot Aktif (dapat menerima pesanan tamu)
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingTableModal(null)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveTableForm}
                disabled={tableSaving || !tableFormDraft.table_number.trim()}
                className="px-4 py-2 text-xs font-bold rounded-xl bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {tableSaving ? 'Menyimpan...' : 'Simpan Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
