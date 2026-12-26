import React, { useState, useMemo } from 'react';
import {
  LoadingState,
  ErrorState,
  EmptyState,
  LaporanDropdown,
  TablePaginationFooter,
  paginateRows,
  type ReportPageSize,
  formatIdr,
  formatNumber,
} from './laporanUi';
import {
  IconBadgePercent,
  IconBarChart3,
  IconBedDouble,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconFileText,
  IconGift,
  IconGlobe,
  IconLayers,
  IconPackage,
  IconReceipt,
  IconRows2,
  IconSearch,
  IconUsers,
  IconXCircle,
} from './LaporanIcons';
import {
  BuktiBayarModal,
  BuktiBayarThumbnailCell,
  type BuktiBayarModalInfo,
  ColumnFilterHeader,
  type ColumnFilterState,
  type SortDirection,
  SubViewDibatalkan,
  SubViewLaporanPpn,
  SubViewOvernightVsDayUse,
  SubViewPenjualanLabaRugi,
  SubViewRekapItem,
  SubViewSumberPenjualan,
  SubViewSumberTransaksi,
  SubViewTipePelanggan,
} from './penjualanSubViews';
import type {
  AnalyticsHubData,
  FinancialsData,
  PosItemSaleRow,
  RoomSaleRow,
} from './laporanTypes';
import type { LaporanError } from './useLaporanWorkspace';

export type SalesReportMode =
  | 'rincian_penjualan'
  | 'penjualan_kamar'
  | 'overnight_vs_dayuse'
  | 'penjualan_item'
  | 'penjualan_minibar'
  | 'sumber_penjualan'
  | 'sumber_transaksi'
  | 'laba_rugi'
  | 'dibatalkan'
  | 'rekap_item'
  | 'tipe_pelanggan'
  | 'ppn'
  | 'complimentary_only'
  | 'discounted_only';

export const SALES_MODE_OPTIONS: {
  value: SalesReportMode;
  label: string;
  icon: React.ReactNode;
}[] = [
  {
    value: 'rincian_penjualan',
    label: 'Laporan Rincian Penjualan',
    icon: <IconFileText className="w-3.5 h-3.5" />,
  },
  {
    value: 'penjualan_kamar',
    label: 'Laporan Penjualan Kamar',
    icon: <IconBedDouble className="w-3.5 h-3.5" />,
  },
  {
    value: 'overnight_vs_dayuse',
    label: 'Laporan Overnight vs Day Use',
    icon: <IconBedDouble className="w-3.5 h-3.5" />,
  },
  {
    value: 'penjualan_item',
    label: 'Laporan Penjualan Item',
    icon: <IconPackage className="w-3.5 h-3.5" />,
  },
  {
    value: 'penjualan_minibar',
    label: 'Laporan Penjualan Minibar',
    icon: <IconPackage className="w-3.5 h-3.5" />,
  },
  {
    value: 'sumber_penjualan',
    label: 'Laporan Sumber Penjualan',
    icon: <IconGlobe className="w-3.5 h-3.5" />,
  },
  {
    value: 'sumber_transaksi',
    label: 'Laporan Sumber Transaksi',
    icon: <IconLayers className="w-3.5 h-3.5" />,
  },
  {
    value: 'laba_rugi',
    label: 'Laporan Laba/Rugi',
    icon: <IconBarChart3 className="w-3.5 h-3.5" />,
  },
  {
    value: 'dibatalkan',
    label: 'Laporan Dibatalkan & No-Show',
    icon: <IconXCircle className="w-3.5 h-3.5" />,
  },
  {
    value: 'rekap_item',
    label: 'Laporan Rekap Item',
    icon: <IconPackage className="w-3.5 h-3.5" />,
  },
  {
    value: 'tipe_pelanggan',
    label: 'Laporan Penjualan per Tipe Pelanggan',
    icon: <IconUsers className="w-3.5 h-3.5" />,
  },
  {
    value: 'ppn',
    label: 'Laporan PPN',
    icon: <IconReceipt className="w-3.5 h-3.5" />,
  },
  {
    value: 'complimentary_only',
    label: 'Khusus Complimentary / Free',
    icon: <IconGift className="w-3.5 h-3.5" />,
  },
  {
    value: 'discounted_only',
    label: 'Khusus Transaksi Diskon',
    icon: <IconBadgePercent className="w-3.5 h-3.5" />,
  },
];

export interface LaporanTabPenjualanProps {
  data: AnalyticsHubData | null;
  financials?: FinancialsData | null;
  loading: boolean;
  error: LaporanError | null;
  onRetry: () => void;
  subView?: SalesReportMode;
  onSubViewChange?: (mode: SalesReportMode) => void;
}

interface UnifiedSaleRow {
  key: string;
  source: 'POS' | 'KAMAR' | 'MINIBAR';
  bookingOrOrderNo: string;
  txDate: string;
  txDisplayDate: string;
  customerName: string;
  itemName: string;
  roomLabel: string;
  durationOrQty: string;
  grossTotal: number;
  netTotal: number;
  roomRate: number;
  discountAmount: number;
  amountPaid: number;
  statusBadge: string;
  paymentMethod: string;
  attachmentId: number | null;
  paymentEvidenceId: number | null;
  otaVoucherId: number | null;
  buktiBayarPath: string | null;
  reservationId: number | null;
  hpp: number;
  unitPrice: number;
  profit: number;
  isComplimentary: boolean;
  estimatedCompValue: number;
}

interface GroupedSaleRow {
  groupKey: string;
  source: 'POS' | 'KAMAR' | 'MINIBAR' | 'MIXED';
  bookingOrOrderNo: string;
  txDate: string;
  txDisplayDate: string;
  customerName: string;
  summaryItemName: string;
  roomLabel: string;
  durationOrQty: string;
  grossTotal: number;
  netTotal: number;
  roomRate: number;
  discountAmount: number;
  amountPaid: number;
  statusBadge: string;
  paymentMethod: string;
  attachmentId: number | null;
  paymentEvidenceId: number | null;
  otaVoucherId: number | null;
  buktiBayarPath: string | null;
  reservationId: number | null;
  hpp: number;
  unitPrice: number;
  profit: number;
  isComplimentary: boolean;
  estimatedCompValue: number;
  items: UnifiedSaleRow[];
}

function buildGroupedSaleRows(rows: UnifiedSaleRow[], mode: SalesReportMode): GroupedSaleRow[] {
  const map = new Map<string, UnifiedSaleRow[]>();

  for (const r of rows) {
    let groupKey = '';
    if (mode === 'penjualan_item' || mode === 'penjualan_minibar') {
      const cleanRoom = r.roomLabel && r.roomLabel !== '-' ? r.roomLabel.trim() : '';
      if (cleanRoom) {
        groupKey = `${r.bookingOrOrderNo || 'NO_BID'}__${cleanRoom}`;
      } else {
        groupKey = r.bookingOrOrderNo || r.key;
      }
    } else {
      groupKey = r.bookingOrOrderNo || r.key;
    }

    if (!map.has(groupKey)) {
      map.set(groupKey, []);
    }
    map.get(groupKey)!.push(r);
  }

  const result: GroupedSaleRow[] = [];

  for (const [groupKey, items] of map.entries()) {
    const first = items[0];
    const isSingle = items.length === 1;

    let grossTotal = 0;
    let netTotal = 0;
    let discountAmount = 0;
    let amountPaid = 0;
    let hpp = 0;
    let profit = 0;
    let estimatedCompValue = 0;
    let isComplimentary = true;

    for (const it of items) {
      grossTotal += it.grossTotal;
      netTotal += it.netTotal;
      discountAmount += it.discountAmount;
      amountPaid += it.amountPaid;
      hpp += it.hpp;
      profit += it.profit;
      estimatedCompValue += it.estimatedCompValue;
      if (!it.isComplimentary) isComplimentary = false;
    }

    const hasRoom = items.some((it) => it.source === 'KAMAR');
    const hasPos = items.some((it) => it.source === 'POS');
    const hasMinibar = items.some((it) => it.source === 'MINIBAR');
    let source: 'POS' | 'KAMAR' | 'MINIBAR' | 'MIXED' = first.source;
    if (hasRoom && (hasPos || hasMinibar)) {
      source = 'MIXED';
    } else if (hasPos && hasMinibar) {
      source = 'MIXED';
    }

    const uniqueRooms = Array.from(
      new Set(items.map((it) => it.roomLabel).filter((l) => l && l !== '-'))
    );
    let roomLabel = first.roomLabel;
    if (uniqueRooms.length > 1) {
      roomLabel = `${uniqueRooms.length} Kamar (${uniqueRooms.join(', ')})`;
    } else if (uniqueRooms.length === 1) {
      roomLabel = uniqueRooms[0];
    }

    let summaryItemName = first.itemName;
    if (!isSingle) {
      if (mode === 'penjualan_item' || mode === 'penjualan_minibar') {
        const cleanedNames = items.map((it) => it.itemName.replace(/^\[Minibar\]\s*/, ''));
        if (cleanedNames.length <= 2) {
          summaryItemName = cleanedNames.join(' + ');
        } else {
          summaryItemName = `${cleanedNames[0]} (+${items.length - 1} item lainnya)`;
        }
      } else if (mode === 'penjualan_kamar') {
        summaryItemName = `${items.length} Kamar (${uniqueRooms.join(', ') || 'Reservasi Grup'})`;
      } else {
        const roomCount = items.filter((it) => it.source === 'KAMAR').length;
        const posCount = items.filter((it) => it.source === 'POS' || it.source === 'MINIBAR').length;
        if (roomCount > 0 && posCount > 0) {
          summaryItemName = `${roomCount} Kamar + ${posCount} Item POS/Minibar`;
        } else if (roomCount > 0) {
          summaryItemName = `${roomCount} Kamar`;
        } else {
          summaryItemName = `${posCount} Item Pesanan`;
        }
      }
    }

    let durationOrQty = first.durationOrQty;
    if (!isSingle) {
      if (mode === 'penjualan_item' || mode === 'penjualan_minibar') {
        const totalItemsCount = items.reduce((sum, it) => {
          const match = /(\d+)\s*item/.exec(it.durationOrQty);
          return sum + (match ? parseInt(match[1], 10) : 1);
        }, 0);
        durationOrQty = `${totalItemsCount} item`;
      } else if (mode === 'penjualan_kamar') {
        durationOrQty = `${items.length} kamar`;
      } else {
        durationOrQty = `${items.length} rincian`;
      }
    }

    const uniqueStatuses = Array.from(new Set(items.map((it) => it.statusBadge)));
    const statusBadge = uniqueStatuses.length === 1 ? uniqueStatuses[0] : first.statusBadge;

    const uniquePayMethods = Array.from(new Set(items.map((it) => it.paymentMethod)));
    const paymentMethod = uniquePayMethods.length === 1 ? uniquePayMethods[0] : uniquePayMethods.join(', ');

    const itemWithEvidence =
      items.find(
        (it) =>
          it.paymentEvidenceId ||
          it.attachmentId ||
          it.otaVoucherId ||
          (it.buktiBayarPath && it.buktiBayarPath.trim())
      ) || first;

    result.push({
      groupKey,
      source,
      bookingOrOrderNo: first.bookingOrOrderNo,
      txDate: first.txDate,
      txDisplayDate: first.txDisplayDate,
      customerName: first.customerName,
      summaryItemName,
      roomLabel,
      durationOrQty,
      grossTotal,
      netTotal,
      roomRate: first.roomRate,
      discountAmount,
      amountPaid,
      statusBadge,
      paymentMethod,
      attachmentId: itemWithEvidence.attachmentId,
      paymentEvidenceId: itemWithEvidence.paymentEvidenceId,
      otaVoucherId: itemWithEvidence.otaVoucherId,
      buktiBayarPath: itemWithEvidence.buktiBayarPath,
      reservationId: first.reservationId,
      hpp,
      unitPrice: first.unitPrice,
      profit,
      isComplimentary,
      estimatedCompValue,
      items,
    });
  }

  return result;
}

function formatShortStatusBadge(source: 'POS' | 'KAMAR', rawStatus: string, isComp: boolean): string {
  if (isComp) return 'COMP';
  const u = String(rawStatus || '').toUpperCase();
  if (source === 'KAMAR') {
    if (u === 'CHECKED_OUT' || u === 'CO') return 'CO';
    if (u === 'CHECKED_IN' || u === 'CI') return 'CI';
    return 'BO';
  }
  if (u === 'PAID' || u === 'COMPLETED' || u === 'CLOSED' || u === 'SELESAI') return 'Selesai';
  if (u === 'PARTIAL' || u === 'PARTIALLY_PAID') return 'Sebagian';
  if (u === 'UNPAID') return 'Belum Bayar';
  return rawStatus || 'Selesai';
}

function extractPrimaryOrderNoForCopy(raw: string): string {
  const s = String(raw || '').trim();
  const parts = s.split('•').map((p) => p.trim()).filter(Boolean);
  return parts[0] || s;
}

function formatCompactOrderNo(raw: string): string {
  const s = String(raw || '').trim();
  const parts = s.split('•').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]} • ${parts[1]}`;
  }
  const m = /^POS-(\d{4})(\d{4})-([0-9a-fA-F]{4,8})/i.exec(s);
  if (m) {
    return `POS-${m[1].slice(2)}${m[2]}-${m[3].slice(0, 4).toUpperCase()}`;
  }
  if (s.length > 22) {
    return `${s.slice(0, 14)}…${s.slice(-4)}`;
  }
  return s || '-';
}

export const LaporanTabPenjualan: React.FC<LaporanTabPenjualanProps> = ({
  data,
  financials,
  loading,
  error,
  onRetry,
  subView,
  onSubViewChange,
}) => {
  const [internalMode, setInternalMode] = useState<SalesReportMode>('rincian_penjualan');
  const reportMode = subView ?? internalMode;
  const setReportMode = onSubViewChange ?? setInternalMode;

  const [isGroupedView, setIsGroupedView] = useState<boolean>(true);
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(new Set());

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedBid, setCopiedBid] = useState<string | null>(null);
  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilterState>>({});
  const [activeSortCol, setActiveSortCol] = useState<{ col: string; dir: SortDirection } | null>(
    null
  );
  const [buktiModal, setBuktiModal] = useState<BuktiBayarModalInfo | null>(null);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<ReportPageSize>(20);

  if (loading && !data) return <LoadingState label="Memuat data penjualan..." />;
  if (error && !data) return <ErrorState message={error.message} onRetry={onRetry} />;
  if (!data) return <EmptyState title="Belum ada data" message="Pilih periode untuk memuat laporan." />;

  const posItems: PosItemSaleRow[] = data.pos_item_sales || [];
  const roomSales: RoomSaleRow[] = data.room_sales || [];
  const cancelledBookings = data.cancelled_bookings || [];

  const unifiedPosRows: UnifiedSaleRow[] = posItems.map((i) => {
    const qty = Number(i.quantity) || 1;
    const unitPrice = Number(i.unit_price) || 0;
    const disc = Number(i.discount_amount) || 0;
    const netTotal = Number(i.line_total) || 0;
    const grossTotal = netTotal + disc;
    const hpp = Number(i.total_hpp) || 0;
    const isComp = Boolean(i.is_complimentary);
    const uStatus = String(i.payment_status || '').toUpperCase();
    const isUnpaid = uStatus === 'UNPAID';
    const amountPaid = isComp ? 0 : isUnpaid ? 0 : netTotal;
    const profit = isComp ? 0 : amountPaid - hpp;
    const isMinibar = String(i.sale_source || '').toUpperCase() === 'MINIBAR';
    const statusBadge = formatShortStatusBadge('POS', i.payment_status, isComp);

    return {
      key: `${isMinibar ? 'mb' : 'pos'}-${i.order_item_id}`,
      source: isMinibar ? 'MINIBAR' : 'POS',
      bookingOrOrderNo: i.booking_or_order_no,
      txDate: i.tx_date,
      txDisplayDate: i.tx_datetime || i.tx_date,
      customerName: i.customer_name || (isMinibar ? 'Tamu Kamar' : 'Walk-In POS'),
      itemName: `${isMinibar ? '[Minibar] ' : ''}${i.item_name} (x${qty})`,
      roomLabel: i.room_or_table && i.room_or_table !== '-' ? i.room_or_table : '-',
      durationOrQty: `${qty} item`,
      grossTotal,
      netTotal,
      roomRate: unitPrice,
      discountAmount: disc,
      amountPaid,
      statusBadge,
      paymentMethod: i.payment_method || 'Cash',
      attachmentId: i.attachment_id ?? null,
      paymentEvidenceId: i.payment_evidence_id ?? null,
      otaVoucherId: (i as any).ota_voucher_id ?? null,
      buktiBayarPath: i.bukti_bayar_path ?? null,
      reservationId: i.reservation_id ?? null,
      hpp,
      unitPrice,
      profit,
      isComplimentary: isComp,
      estimatedCompValue: isComp ? qty * unitPrice : 0,
    };
  });

  const unifiedRoomRows: UnifiedSaleRow[] = roomSales.map((r) => {
    const netTotal = Number(r.total_price) || 0;
    const disc = Number(r.discount_amount) || 0;
    const isComp = Boolean(r.is_complimentary);
    const grossTotal = isComp ? netTotal : netTotal + disc;
    const paidRaw = Number(r.amount_paid) || 0;
    const remRaw = Number(r.remaining_balance) || 0;
    const isOtaCollect = String(r.payment_method || '').toUpperCase().includes('OTA COLLECT');
    const amountPaid = isComp
      ? 0
      : remRaw <= 0 || isOtaCollect
      ? netTotal
      : paidRaw > 0
      ? Math.min(netTotal, paidRaw)
      : 0;
    const nights = Number(r.period_nights ?? r.nights) || 1;
    const totalStayNights = Number(r.total_stay_nights ?? r.nights) || nights;
    const stayUpper = String(r.stay_type || '').toUpperCase();
    const isDayUse = stayUpper.includes('DAY') || stayUpper.includes('SHORT');
    const roomRate = isDayUse
      ? grossTotal
      : Number(r.room_rate) > 0
      ? Number(r.room_rate)
      : nights > 0
      ? Math.round(grossTotal / nights)
      : grossTotal;
    const durationLabel = isDayUse
      ? 'Day Use'
      : nights < totalStayNights
      ? `${nights} malam (dari ${totalStayNights} mlm)`
      : `${nights} malam`;
    const roomLabel =
      r.room_number && r.room_number !== '-'
        ? `${r.room_number} ${r.room_type_name} (${r.room_number})`
        : r.room_type_name || '-';
    const statusBadge = formatShortStatusBadge('KAMAR', r.reservation_status, isComp);

    return {
      key: `room-${r.reservation_id}`,
      source: 'KAMAR',
      bookingOrOrderNo: r.booking_code,
      txDate: r.tx_date,
      txDisplayDate: r.tx_datetime || r.tx_date,
      customerName: r.guest_name || 'Tamu Hotel',
      itemName: '-',
      roomLabel,
      durationOrQty: durationLabel,
      grossTotal,
      netTotal,
      roomRate,
      discountAmount: disc,
      amountPaid,
      statusBadge,
      paymentMethod: r.payment_method || 'Cash',
      attachmentId: r.attachment_id ?? null,
      paymentEvidenceId: r.payment_evidence_id ?? null,
      otaVoucherId: r.ota_voucher_id ?? null,
      buktiBayarPath: r.bukti_bayar_path ?? null,
      reservationId: r.reservation_id ?? null,
      hpp: 0,
      unitPrice: roomRate,
      profit: isComp ? 0 : netTotal,
      isComplimentary: isComp,
      estimatedCompValue: Number(r.estimated_comp_value) || 0,
    };
  });

  // Period-wide Complimentary & Discount KPI numbers (always consistent across Kamar & POS)
  const allCompRoomCount = unifiedRoomRows.filter((r) => r.isComplimentary).length;
  const allCompPosCount = unifiedPosRows.filter((r) => r.isComplimentary).length;
  const allCompTotalCount = allCompRoomCount + allCompPosCount;
  const allCompEstValue =
    unifiedRoomRows
      .filter((r) => r.isComplimentary)
      .reduce((s, r) => s + r.estimatedCompValue, 0) +
    unifiedPosRows
      .filter((r) => r.isComplimentary)
      .reduce((s, r) => s + r.estimatedCompValue, 0);

  const discSummary = data.discount_summary;
  const roomDiscountTotal =
    discSummary?.room_discount_total ??
    unifiedRoomRows.reduce((s, r) => s + r.discountAmount, 0);
  const posDiscountTotal =
    discSummary?.pos_discount_total ??
    unifiedPosRows.reduce((s, r) => s + r.discountAmount, 0);
  const totalDiscountAmount =
    discSummary?.total_discount_amount ?? roomDiscountTotal + posDiscountTotal;

  const showRoomRateCol = false;

  // Delegate specialized sub-views (4 through 11)
  if (reportMode === 'overnight_vs_dayuse') {
    return <SubViewOvernightVsDayUse roomSales={roomSales} showRoomRateCol={false} />;
  }
  if (reportMode === 'sumber_penjualan') {
    return <SubViewSumberPenjualan roomSales={roomSales} />;
  }
  if (reportMode === 'sumber_transaksi') {
    return <SubViewSumberTransaksi roomSales={roomSales} posItems={posItems} />;
  }
  if (reportMode === 'laba_rugi') {
    return (
      <SubViewPenjualanLabaRugi
        roomSales={roomSales}
        posItems={posItems}
        financials={financials}
      />
    );
  }
  if (reportMode === 'dibatalkan') {
    return <SubViewDibatalkan cancelled={cancelledBookings} />;
  }
  if (reportMode === 'rekap_item') {
    return <SubViewRekapItem roomSales={roomSales} posItems={posItems} />;
  }
  if (reportMode === 'tipe_pelanggan') {
    return <SubViewTipePelanggan roomSales={roomSales} posItems={posItems} />;
  }
  if (reportMode === 'ppn') {
    return <SubViewLaporanPpn data={data} />;
  }

  // Table-based views: rincian_penjualan, penjualan_kamar, penjualan_item, penjualan_minibar, complimentary_only, discounted_only
  let modeRows: UnifiedSaleRow[] = [];
  if (reportMode === 'penjualan_item') {
    modeRows = unifiedPosRows.filter((r) => r.source === 'POS');
  } else if (reportMode === 'penjualan_minibar') {
    modeRows = unifiedPosRows.filter((r) => r.source === 'MINIBAR');
  } else if (reportMode === 'penjualan_kamar') {
    modeRows = unifiedRoomRows;
  } else if (reportMode === 'complimentary_only') {
    modeRows = [...unifiedRoomRows, ...unifiedPosRows].filter((r) => r.isComplimentary);
  } else if (reportMode === 'discounted_only') {
    modeRows = [...unifiedRoomRows, ...unifiedPosRows].filter((r) => r.discountAmount > 0);
  } else {
    modeRows = [...unifiedRoomRows, ...unifiedPosRows];
  }

  const getColumnDisplayValue = (r: UnifiedSaleRow, colKey: string): string => {
    switch (colKey) {
      case 'bookingOrOrderNo':
        return r.bookingOrOrderNo || '-';
      case 'txDate':
        return r.txDisplayDate || r.txDate || '-';
      case 'customerName':
        return r.customerName || '-';
      case 'itemName':
        return r.itemName || '-';
      case 'roomLabel':
        return r.roomLabel || '-';
      case 'durationOrQty':
        return r.durationOrQty || '-';
      case 'grossTotal':
        return formatIdr(r.grossTotal);
      case 'roomRate':
        return r.source === 'KAMAR' ? formatIdr(r.roomRate) : '-';
      case 'discountAmount':
        return r.discountAmount > 0 ? formatIdr(r.discountAmount) : '-';
      case 'amountPaid':
        return formatIdr(r.amountPaid);
      case 'statusBadge':
        return r.statusBadge || '-';
      case 'paymentMethod':
        return r.paymentMethod || '-';
      case 'buktiBayar':
        return r.paymentEvidenceId || r.attachmentId || (r as any).otaVoucherId || (r.buktiBayarPath && r.buktiBayarPath.trim())
          ? 'Ada Bukti'
          : 'Tanpa Bukti';
      case 'hpp':
        return r.hpp > 0 ? formatIdr(r.hpp) : 'Rp 0';
      case 'unitPrice':
        return formatIdr(r.unitPrice);
      case 'profit':
        return formatIdr(r.profit);
      default:
        return '-';
    }
  };

  const handleApplyColFilter = (
    colKey: string,
    selected: Set<string> | undefined,
    sortDir: SortDirection
  ) => {
    setColumnFilters((prev) => ({
      ...prev,
      [colKey]: { selectedValues: selected, sortDir },
    }));
    if (sortDir) {
      setActiveSortCol({ col: colKey, dir: sortDir });
    } else if (activeSortCol?.col === colKey) {
      setActiveSortCol(null);
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredRows = modeRows
    .filter((r) => {
      if (q) {
        const hit =
          r.bookingOrOrderNo.toLowerCase().includes(q) ||
          r.customerName.toLowerCase().includes(q) ||
          r.itemName.toLowerCase().includes(q) ||
          r.roomLabel.toLowerCase().includes(q) ||
          r.paymentMethod.toLowerCase().includes(q);
        if (!hit) return false;
      }
      for (const [colKey, state] of Object.entries(columnFilters)) {
        if (state.selectedValues !== undefined) {
          const val = getColumnDisplayValue(r, colKey);
          if (!state.selectedValues.has(val)) return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (!activeSortCol || !activeSortCol.dir) {
        return b.txDisplayDate.localeCompare(a.txDisplayDate);
      }
      const { col, dir } = activeSortCol;
      const numericCols = new Set([
        'grossTotal',
        'roomRate',
        'discountAmount',
        'amountPaid',
        'hpp',
        'unitPrice',
        'profit',
      ]);
      if (numericCols.has(col)) {
        const na = Number((a as any)[col]) || 0;
        const nb = Number((b as any)[col]) || 0;
        return dir === 'asc' ? na - nb : nb - na;
      }
      const va = getColumnDisplayValue(a, col);
      const vb = getColumnDisplayValue(b, col);
      return dir === 'asc' ? va.localeCompare(vb, 'id-ID') : vb.localeCompare(va, 'id-ID');
    });

  const commercialRows = filteredRows.filter((r) => !r.isComplimentary);
  const totalTxCount = filteredRows.length;
  const totalNetAmount = commercialRows.reduce((s, r) => s + r.netTotal, 0);
  const totalPaidAmount = commercialRows.reduce((s, r) => s + r.amountPaid, 0);
  const totalHppAmount = filteredRows.reduce((s, r) => s + r.hpp, 0);
  const totalProfitAmount = commercialRows.reduce((s, r) => s + r.profit, 0);
  const isFiltered = Boolean(q) || Object.keys(columnFilters).length > 0 || reportMode !== 'rincian_penjualan';
  const displayedDiscountTotal = isFiltered
    ? commercialRows.reduce((s, r) => s + r.discountAmount, 0)
    : totalDiscountAmount;
  const totalGrossAmount = totalNetAmount + displayedDiscountTotal;
  const totalUnpaidAmount = Math.max(0, totalNetAmount - totalPaidAmount);
  const displayedCompCount = isFiltered
    ? filteredRows.filter((r) => r.isComplimentary).length
    : allCompTotalCount;
  const displayedCompEstValue = isFiltered
    ? filteredRows.filter((r) => r.isComplimentary).reduce((s, r) => s + r.estimatedCompValue, 0)
    : allCompEstValue;

  const handleCopyBid = (bid: string) => {
    const cleanToCopy = extractPrimaryOrderNoForCopy(bid);
    if (navigator?.clipboard) {
      void navigator.clipboard.writeText(cleanToCopy);
    }
    setCopiedBid(bid);
    setTimeout(() => setCopiedBid((prev) => (prev === bid ? null : prev)), 1500);
  };

  const isPosItemOnlyView = reportMode === 'penjualan_item' || reportMode === 'penjualan_minibar';
  const isRoomOnlyView = reportMode === 'penjualan_kamar';
  const isGroupableMode =
    reportMode === 'penjualan_item' ||
    reportMode === 'penjualan_minibar' ||
    reportMode === 'penjualan_kamar' ||
    reportMode === 'rincian_penjualan' ||
    reportMode === 'complimentary_only' ||
    reportMode === 'discounted_only';

  const toggleGroupExpand = (key: string) => {
    setExpandedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleExpandAll = () => {
    setExpandedGroupKeys(new Set(groupedRows.map((g) => g.groupKey)));
  };

  const handleCollapseAll = () => {
    setExpandedGroupKeys(new Set());
  };

  const groupedRows = useMemo(() => {
    if (!isGroupedView || !isGroupableMode) return [];
    const groups = buildGroupedSaleRows(filteredRows, reportMode);

    if (activeSortCol && activeSortCol.dir) {
      const { col, dir } = activeSortCol;
      const numericCols = new Set([
        'grossTotal',
        'roomRate',
        'discountAmount',
        'amountPaid',
        'hpp',
        'unitPrice',
        'profit',
      ]);
      groups.sort((a, b) => {
        if (numericCols.has(col)) {
          const na = Number((a as any)[col]) || 0;
          const nb = Number((b as any)[col]) || 0;
          return dir === 'asc' ? na - nb : nb - na;
        }
        const va = String((a as any)[col] || '');
        const vb = String((b as any)[col] || '');
        return dir === 'asc' ? va.localeCompare(vb, 'id-ID') : vb.localeCompare(va, 'id-ID');
      });
    }
    return groups;
  }, [filteredRows, isGroupedView, isGroupableMode, reportMode, activeSortCol]);

  const colVals = (colKey: string) => modeRows.map((r) => getColumnDisplayValue(r, colKey));
  const { paginatedRows: paginatedFlatRows, safePage: safeFlatPage } = paginateRows(
    filteredRows,
    page,
    pageSize
  );
  const { paginatedRows: paginatedGroupRows, safePage: safeGroupPage } = paginateRows(
    groupedRows,
    page,
    pageSize
  );

  const activeSafePage = isGroupedView && isGroupableMode ? safeGroupPage : safeFlatPage;
  const activeTotalFiltered =
    isGroupedView && isGroupableMode ? groupedRows.length : filteredRows.length;
  const activeTotalAll =
    isGroupedView && isGroupableMode ? groupedRows.length : modeRows.length;

  return (
    <div className="space-y-4 min-w-0">
      {/* Top Search & Optional Mode Switcher (if not rendered in parent leftSlot) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {!subView && (
            <LaporanDropdown<SalesReportMode>
              value={reportMode}
              options={SALES_MODE_OPTIONS}
              onChange={(m) => {
                setReportMode(m);
                setPage(1);
                setExpandedGroupKeys(new Set());
              }}
              variant="primary"
            />
          )}

          {isGroupableMode && (
            <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  setIsGroupedView(true);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
                  isGroupedView
                    ? 'bg-white text-emerald-800 shadow-xs border border-slate-200/80 font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Kelompokkan transaksi kamar / booking yang sama ke dalam 1 baris ringkas dengan rincian accordion"
              >
                <IconLayers className="w-3.5 h-3.5 text-emerald-700" />
                <span>Ringkas per Transaksi</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsGroupedView(false);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
                  !isGroupedView
                    ? 'bg-white text-emerald-800 shadow-xs border border-slate-200/80 font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Tampilkan semua baris data secara terpisah tanpa pengelompokan"
              >
                <IconRows2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Semua Baris ({totalTxCount})</span>
              </button>
            </div>
          )}

          {isGroupableMode && isGroupedView && (
            <div className="hidden sm:flex items-center gap-1 text-[11px] text-slate-600 bg-white border border-slate-200 px-2 py-1 rounded-lg">
              <button
                type="button"
                onClick={handleExpandAll}
                className="hover:text-emerald-700 font-medium cursor-pointer"
                title="Buka seluruh rincian transaksi"
              >
                Buka Semua
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={handleCollapseAll}
                className="hover:text-rose-700 font-medium cursor-pointer"
                title="Tutup seluruh rincian transaksi"
              >
                Tutup Semua
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md justify-end">
          <div className="w-full relative">
            <IconSearch className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Cari No. Booking, pelanggan, item, kamar..."
              className="w-full border border-slate-300 bg-white rounded-lg pl-9 pr-3.5 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
            />
          </div>

          {Object.keys(columnFilters).some(
            (k) => columnFilters[k]?.selectedValues !== undefined || columnFilters[k]?.sortDir
          ) && (
            <button
              type="button"
              onClick={() => {
                setColumnFilters({});
                setActiveSortCol(null);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer whitespace-nowrap"
            >
              Reset Filter Kolom
            </button>
          )}
        </div>
      </div>

      {/* 8 KPI Cards (Total Transaksi, Total Biaya, Total Diskon, Jumlah Bayar, Sisa Piutang, Total HPP, Total Laba, Complimentary) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-8 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="text-[11px] text-slate-500 font-medium truncate">Total Transaksi</div>
          <div className="text-lg font-extrabold text-slate-900 mt-1 tabular-nums truncate">
            {formatNumber(isGroupedView && isGroupableMode ? groupedRows.length : totalTxCount)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5 truncate">
            {isGroupedView && isGroupableMode
              ? `Ringkas (${formatNumber(totalTxCount)} baris rincian)`
              : `${formatNumber(totalTxCount)} baris data`}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="text-[11px] text-slate-500 font-medium truncate">Total Biaya</div>
          <div className="text-lg font-extrabold text-emerald-700 mt-1 tabular-nums truncate">
            {formatIdr(totalGrossAmount)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5 truncate">
            Net: {formatIdr(totalNetAmount)} (setelah diskon)
          </div>
        </div>
        <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="flex items-center gap-1 text-[11px] text-purple-800 font-semibold">
            <IconBadgePercent className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Total Diskon</span>
          </div>
          <div className="text-base font-extrabold text-purple-900 mt-1 tabular-nums truncate">
            {formatIdr(displayedDiscountTotal)}
          </div>
          <div className="text-[10px] text-purple-700 mt-0.5 truncate">
            {isFiltered
              ? 'Diskon data terpilih'
              : `Kmr: ${formatIdr(roomDiscountTotal)} • POS: ${formatIdr(posDiscountTotal)}`}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="text-[11px] text-slate-500 font-medium truncate">Jumlah Bayar</div>
          <div className="text-lg font-extrabold text-emerald-700 mt-1 tabular-nums truncate">
            {formatIdr(totalPaidAmount)}
          </div>
          <div className="text-[10px] text-emerald-600 mt-0.5 truncate">
            Sudah Diterima / Lunas
          </div>
        </div>
        <div className="bg-amber-50/60 border border-amber-300 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="text-[11px] text-amber-800 font-semibold truncate">Sisa Piutang</div>
          <div className="text-lg font-extrabold text-amber-900 mt-1 tabular-nums truncate">
            {formatIdr(totalUnpaidAmount)}
          </div>
          <div className="text-[10px] text-amber-700 mt-0.5 truncate">
            Belum Bayar / Piutang
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="text-[11px] text-slate-500 font-medium truncate">Total HPP</div>
          <div className="text-lg font-extrabold text-orange-600 mt-1 tabular-nums truncate">
            {formatIdr(totalHppAmount)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="text-[11px] text-slate-500 font-medium truncate">Total Laba</div>
          <div className="text-lg font-extrabold text-blue-700 mt-1 tabular-nums truncate">
            {formatIdr(totalProfitAmount)}
          </div>
        </div>
        <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3.5 shadow-xs min-w-0">
          <div className="flex items-center gap-1 text-[11px] text-amber-800 font-semibold">
            <IconGift className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Complimentary</span>
          </div>
          <div className="text-base font-extrabold text-amber-900 mt-1 tabular-nums truncate">
            {displayedCompCount} transaksi
          </div>
          <div className="text-[10px] text-amber-700 mt-0.5 truncate">
            {isFiltered
              ? `Terpilih: ${displayedCompCount} (Est. ${formatIdr(displayedCompEstValue)})`
              : `Kmr: ${allCompRoomCount} • POS: ${allCompPosCount} (Est. ${formatIdr(allCompEstValue)})`}
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto max-h-[560px] overflow-y-auto min-h-[280px]">
          {isPosItemOnlyView ? (
            /* Gambar 14: Laporan Penjualan Item Table */
            <table className="min-w-full text-xs divide-y divide-slate-200">
              <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <tr>
                  <ColumnFilterHeader
                    columnKey="bookingOrOrderNo"
                    label="No. Booking"
                    allValues={colVals('bookingOrOrderNo')}
                    activeSelected={columnFilters.bookingOrOrderNo?.selectedValues}
                    activeSort={
                      activeSortCol?.col === 'bookingOrOrderNo' ? activeSortCol.dir : null
                    }
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="txDate"
                    label="Tanggal"
                    allValues={colVals('txDate')}
                    activeSelected={columnFilters.txDate?.selectedValues}
                    activeSort={activeSortCol?.col === 'txDate' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="customerName"
                    label="Pelanggan"
                    allValues={colVals('customerName')}
                    activeSelected={columnFilters.customerName?.selectedValues}
                    activeSort={activeSortCol?.col === 'customerName' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="roomLabel"
                    label="Kamar / Meja"
                    allValues={colVals('roomLabel')}
                    activeSelected={columnFilters.roomLabel?.selectedValues}
                    activeSort={activeSortCol?.col === 'roomLabel' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="itemName"
                    label="Item"
                    allValues={colVals('itemName')}
                    activeSelected={columnFilters.itemName?.selectedValues}
                    activeSort={activeSortCol?.col === 'itemName' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="hpp"
                    label="HPP"
                    align="right"
                    allValues={colVals('hpp')}
                    activeSelected={columnFilters.hpp?.selectedValues}
                    activeSort={activeSortCol?.col === 'hpp' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="unitPrice"
                    label="Harga Jual"
                    align="right"
                    allValues={colVals('unitPrice')}
                    activeSelected={columnFilters.unitPrice?.selectedValues}
                    activeSort={activeSortCol?.col === 'unitPrice' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="profit"
                    label="Profit"
                    align="right"
                    allValues={colVals('profit')}
                    activeSelected={columnFilters.profit?.selectedValues}
                    activeSort={activeSortCol?.col === 'profit' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="amountPaid"
                    label="Total"
                    align="right"
                    allValues={colVals('amountPaid')}
                    activeSelected={columnFilters.amountPaid?.selectedValues}
                    activeSort={activeSortCol?.col === 'amountPaid' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="paymentMethod"
                    label="Metode Bayar"
                    allValues={colVals('paymentMethod')}
                    activeSelected={columnFilters.paymentMethod?.selectedValues}
                    activeSort={
                      activeSortCol?.col === 'paymentMethod' ? activeSortCol.dir : null
                    }
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="buktiBayar"
                    label="Bukti Bayar"
                    allValues={colVals('buktiBayar')}
                    activeSelected={columnFilters.buktiBayar?.selectedValues}
                    activeSort={activeSortCol?.col === 'buktiBayar' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {activeTotalFiltered === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-10 text-center text-slate-400">
                      Tidak ada data penjualan item pada filter ini
                    </td>
                  </tr>
                ) : isGroupedView && isGroupableMode ? (
                  paginatedGroupRows.map((groupRow) => {
                    const hasSubRows = groupRow.items.length > 1;
                    const isExpanded = expandedGroupKeys.has(groupRow.groupKey);

                    return (
                      <React.Fragment key={groupRow.groupKey}>
                        <tr
                          className={`hover:bg-slate-50/80 transition-colors ${
                            hasSubRows && isExpanded ? 'bg-emerald-50/25' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 font-mono text-[11px] text-blue-700 font-semibold whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {hasSubRows ? (
                                <button
                                  type="button"
                                  onClick={() => toggleGroupExpand(groupRow.groupKey)}
                                  title={isExpanded ? 'Tutup rincian item' : 'Buka rincian item'}
                                  className="p-1 -ml-1 rounded hover:bg-slate-200/80 text-slate-500 hover:text-emerald-700 transition-colors cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <IconChevronDown className="w-3.5 h-3.5 text-emerald-700" />
                                  ) : (
                                    <IconChevronRight className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-4 inline-block shrink-0" />
                              )}
                              <button
                                type="button"
                                onClick={() => handleCopyBid(groupRow.bookingOrOrderNo)}
                                title="Salin No. Booking"
                                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                              >
                                {copiedBid === groupRow.bookingOrOrderNo ? (
                                  <IconCheck className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <IconCopy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <span title={groupRow.bookingOrOrderNo}>
                                {formatCompactOrderNo(groupRow.bookingOrOrderNo)}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {groupRow.txDisplayDate}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-blue-700">
                            {groupRow.customerName}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap font-medium">
                            {groupRow.roomLabel}
                          </td>
                          <td className="py-2.5 px-3 text-slate-800">
                            {hasSubRows ? (
                              <button
                                type="button"
                                onClick={() => toggleGroupExpand(groupRow.groupKey)}
                                className="flex items-center gap-1.5 text-left font-semibold text-slate-800 hover:text-emerald-700 cursor-pointer group"
                                title="Klik untuk melihat rincian item"
                              >
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0 group-hover:bg-emerald-100">
                                  {groupRow.items.length} item
                                </span>
                                <span className="truncate max-w-[280px]">
                                  {groupRow.summaryItemName}
                                </span>
                              </button>
                            ) : (
                              <span>{groupRow.summaryItemName}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-orange-600">
                            {groupRow.hpp > 0 ? formatIdr(groupRow.hpp) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">
                            {formatIdr(groupRow.netTotal)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-blue-600 font-semibold">
                            {formatIdr(groupRow.profit)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums text-emerald-700">
                            {formatIdr(groupRow.amountPaid)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{groupRow.paymentMethod}</td>
                          <td className="py-1.5 px-3">
                            <BuktiBayarThumbnailCell
                              info={{
                                bookingOrOrderNo: groupRow.bookingOrOrderNo,
                                txDate: groupRow.txDisplayDate,
                                customerName: groupRow.customerName,
                                roomLabel: groupRow.roomLabel,
                                itemLabel: groupRow.summaryItemName,
                                totalAmount: groupRow.grossTotal,
                                amountPaid: groupRow.amountPaid,
                                paymentMethod: groupRow.paymentMethod,
                                statusLabel: groupRow.statusBadge,
                                propertyId: data.property_id,
                                reservationId: groupRow.reservationId,
                                attachmentId: groupRow.attachmentId,
                                paymentEvidenceId: groupRow.paymentEvidenceId,
                                otaVoucherId: groupRow.otaVoucherId,
                                buktiBayarPath: groupRow.buktiBayarPath,
                              }}
                              onOpenModal={setBuktiModal}
                            />
                          </td>
                        </tr>

                        {/* Expandable Sub-rows */}
                        {hasSubRows &&
                          isExpanded &&
                          groupRow.items.map((child, idx) => (
                            <tr
                              key={child.key}
                              className="bg-slate-50/75 hover:bg-slate-100/70 border-l-2 border-emerald-500 transition-colors text-[11px]"
                            >
                              <td className="py-2 px-3 font-mono text-[10px] text-slate-400 whitespace-nowrap pl-8">
                                ↳ item #{idx + 1}
                              </td>
                              <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                {child.txDisplayDate}
                              </td>
                              <td className="py-2 px-3 text-slate-500">
                                {child.customerName}
                              </td>
                              <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                {child.roomLabel}
                              </td>
                              <td className="py-2 px-3 text-slate-800 font-medium pl-4">
                                {child.itemName}
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums text-orange-600">
                                {child.hpp > 0 ? formatIdr(child.hpp) : '-'}
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums text-slate-600">
                                {formatIdr(child.unitPrice)}
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums text-blue-600 font-medium">
                                {formatIdr(child.profit)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold tabular-nums text-emerald-700">
                                {formatIdr(child.amountPaid)}
                              </td>
                              <td className="py-2 px-3 text-slate-500">
                                {child.paymentMethod}
                              </td>
                              <td className="py-1.5 px-3">
                                <span className="text-slate-300">-</span>
                              </td>
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })
                ) : (
                  paginatedFlatRows.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-blue-700 font-semibold whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyBid(row.bookingOrOrderNo)}
                            title="Salin No. Booking"
                            className="text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            {copiedBid === row.bookingOrOrderNo ? (
                              <IconCheck className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <IconCopy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <span title={row.bookingOrOrderNo}>
                            {formatCompactOrderNo(row.bookingOrOrderNo)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {row.txDisplayDate}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-blue-700">
                        {row.customerName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {row.roomLabel}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800">{row.itemName}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-orange-600">
                        {row.hpp > 0 ? formatIdr(row.hpp) : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">
                        {formatIdr(row.unitPrice)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-blue-600 font-semibold">
                        {formatIdr(row.profit)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold tabular-nums text-emerald-700">
                        {formatIdr(row.amountPaid)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{row.paymentMethod}</td>
                      <td className="py-1.5 px-3">
                        <BuktiBayarThumbnailCell
                          info={{
                            bookingOrOrderNo: row.bookingOrOrderNo,
                            txDate: row.txDisplayDate,
                            customerName: row.customerName,
                            roomLabel: row.roomLabel,
                            itemLabel: row.itemName,
                            totalAmount: row.grossTotal,
                            amountPaid: row.amountPaid,
                            paymentMethod: row.paymentMethod,
                            statusLabel: row.statusBadge,
                            propertyId: data.property_id,
                            reservationId: row.reservationId,
                            attachmentId: row.attachmentId,
                            paymentEvidenceId: row.paymentEvidenceId,
                            otaVoucherId: (row as any).otaVoucherId,
                            buktiBayarPath: row.buktiBayarPath,
                          }}
                          onOpenModal={setBuktiModal}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            /* Gambar 4 & Gambar 15: Exact 14-Column Order (or 13-Column when Room-only) */
            <table className="min-w-full text-xs divide-y divide-slate-200">
              <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <tr>
                  <ColumnFilterHeader
                    columnKey="bookingOrOrderNo"
                    label="No. Booking"
                    allValues={colVals('bookingOrOrderNo')}
                    activeSelected={columnFilters.bookingOrOrderNo?.selectedValues}
                    activeSort={
                      activeSortCol?.col === 'bookingOrOrderNo' ? activeSortCol.dir : null
                    }
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="txDate"
                    label="Tanggal"
                    allValues={colVals('txDate')}
                    activeSelected={columnFilters.txDate?.selectedValues}
                    activeSort={activeSortCol?.col === 'txDate' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="customerName"
                    label="Pelanggan"
                    allValues={colVals('customerName')}
                    activeSelected={columnFilters.customerName?.selectedValues}
                    activeSort={activeSortCol?.col === 'customerName' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  {!isRoomOnlyView && (
                    <ColumnFilterHeader
                      columnKey="itemName"
                      label="Item"
                      allValues={colVals('itemName')}
                      activeSelected={columnFilters.itemName?.selectedValues}
                      activeSort={activeSortCol?.col === 'itemName' ? activeSortCol.dir : null}
                      onApply={handleApplyColFilter}
                    />
                  )}
                  <ColumnFilterHeader
                    columnKey="roomLabel"
                    label="Room"
                    allValues={colVals('roomLabel')}
                    activeSelected={columnFilters.roomLabel?.selectedValues}
                    activeSort={activeSortCol?.col === 'roomLabel' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="durationOrQty"
                    label="Durasi/Qty"
                    allValues={colVals('durationOrQty')}
                    activeSelected={columnFilters.durationOrQty?.selectedValues}
                    activeSort={
                      activeSortCol?.col === 'durationOrQty' ? activeSortCol.dir : null
                    }
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="grossTotal"
                    label="Total Biaya"
                    align="right"
                    allValues={colVals('grossTotal')}
                    activeSelected={columnFilters.grossTotal?.selectedValues}
                    activeSort={activeSortCol?.col === 'grossTotal' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  {showRoomRateCol && (
                    <ColumnFilterHeader
                      columnKey="roomRate"
                      label="Room Rate"
                      align="right"
                      allValues={colVals('roomRate')}
                      activeSelected={columnFilters.roomRate?.selectedValues}
                      activeSort={activeSortCol?.col === 'roomRate' ? activeSortCol.dir : null}
                      onApply={handleApplyColFilter}
                    />
                  )}
                  <ColumnFilterHeader
                    columnKey="discountAmount"
                    label="Diskon"
                    align="right"
                    allValues={colVals('discountAmount')}
                    activeSelected={columnFilters.discountAmount?.selectedValues}
                    activeSort={
                      activeSortCol?.col === 'discountAmount' ? activeSortCol.dir : null
                    }
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="amountPaid"
                    label="Jumlah Bayar"
                    align="right"
                    allValues={colVals('amountPaid')}
                    activeSelected={columnFilters.amountPaid?.selectedValues}
                    activeSort={activeSortCol?.col === 'amountPaid' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="statusBadge"
                    label="Status"
                    align="center"
                    allValues={colVals('statusBadge')}
                    activeSelected={columnFilters.statusBadge?.selectedValues}
                    activeSort={activeSortCol?.col === 'statusBadge' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="paymentMethod"
                    label="Metode Bayar"
                    allValues={colVals('paymentMethod')}
                    activeSelected={columnFilters.paymentMethod?.selectedValues}
                    activeSort={
                      activeSortCol?.col === 'paymentMethod' ? activeSortCol.dir : null
                    }
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="buktiBayar"
                    label="Bukti Bayar"
                    allValues={colVals('buktiBayar')}
                    activeSelected={columnFilters.buktiBayar?.selectedValues}
                    activeSort={activeSortCol?.col === 'buktiBayar' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="hpp"
                    label="HPP"
                    align="right"
                    allValues={colVals('hpp')}
                    activeSelected={columnFilters.hpp?.selectedValues}
                    activeSort={activeSortCol?.col === 'hpp' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                  <ColumnFilterHeader
                    columnKey="profit"
                    label="Laba"
                    align="right"
                    allValues={colVals('profit')}
                    activeSelected={columnFilters.profit?.selectedValues}
                    activeSort={activeSortCol?.col === 'profit' ? activeSortCol.dir : null}
                    onApply={handleApplyColFilter}
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                {activeTotalFiltered === 0 ? (
                  <tr>
                    <td
                      colSpan={(isRoomOnlyView ? 13 : 14) + (showRoomRateCol ? 1 : 0)}
                      className="py-10 text-center text-slate-400"
                    >
                      Tidak ada data penjualan pada filter ini
                    </td>
                  </tr>
                ) : isGroupedView && isGroupableMode ? (
                  paginatedGroupRows.map((groupRow) => {
                    const hasSubRows = groupRow.items.length > 1;
                    const isExpanded = expandedGroupKeys.has(groupRow.groupKey);

                    return (
                      <React.Fragment key={groupRow.groupKey}>
                        <tr
                          className={`hover:bg-slate-50/80 transition-colors ${
                            hasSubRows && isExpanded ? 'bg-emerald-50/25' : ''
                          }`}
                        >
                          {/* 1. No. Booking */}
                          <td className="py-2.5 px-3 font-mono text-[11px] text-blue-700 font-semibold whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {hasSubRows ? (
                                <button
                                  type="button"
                                  onClick={() => toggleGroupExpand(groupRow.groupKey)}
                                  title={isExpanded ? 'Tutup rincian' : 'Buka rincian'}
                                  className="p-1 -ml-1 rounded hover:bg-slate-200/80 text-slate-500 hover:text-emerald-700 transition-colors cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <IconChevronDown className="w-3.5 h-3.5 text-emerald-700" />
                                  ) : (
                                    <IconChevronRight className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-4 inline-block shrink-0" />
                              )}
                              <button
                                type="button"
                                onClick={() => handleCopyBid(groupRow.bookingOrOrderNo)}
                                title="Salin No. Booking"
                                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                              >
                                {copiedBid === groupRow.bookingOrOrderNo ? (
                                  <IconCheck className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <IconCopy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <span title={groupRow.bookingOrOrderNo}>
                                {formatCompactOrderNo(groupRow.bookingOrOrderNo)}
                              </span>
                            </div>
                          </td>

                          {/* 2. Tanggal */}
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {groupRow.txDisplayDate}
                          </td>

                          {/* 3. Pelanggan */}
                          <td className="py-2.5 px-3 font-semibold text-blue-700 whitespace-nowrap">
                            {groupRow.customerName}
                          </td>

                          {/* 4. Item (hidden in Room-only view per Gambar 15) */}
                          {!isRoomOnlyView && (
                            <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">
                              {hasSubRows ? (
                                <button
                                  type="button"
                                  onClick={() => toggleGroupExpand(groupRow.groupKey)}
                                  className="flex items-center gap-1.5 text-left font-semibold text-slate-800 hover:text-emerald-700 cursor-pointer group"
                                  title="Klik untuk melihat rincian transaksi"
                                >
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0 group-hover:bg-emerald-100">
                                    {groupRow.items.length} rincian
                                  </span>
                                  <span className="truncate max-w-[220px]">
                                    {groupRow.summaryItemName}
                                  </span>
                                </button>
                              ) : (
                                <span>{groupRow.summaryItemName}</span>
                              )}
                            </td>
                          )}

                          {/* 5. Room */}
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap font-medium">
                            {isRoomOnlyView && hasSubRows ? (
                              <button
                                type="button"
                                onClick={() => toggleGroupExpand(groupRow.groupKey)}
                                className="flex items-center gap-1.5 text-left font-semibold text-blue-700 hover:text-emerald-700 cursor-pointer group"
                                title="Klik untuk melihat rincian kamar"
                              >
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 shrink-0 group-hover:bg-blue-100">
                                  {groupRow.items.length} kamar
                                </span>
                                <span className="truncate max-w-[220px]">
                                  {groupRow.roomLabel}
                                </span>
                              </button>
                            ) : (
                              <span>{groupRow.roomLabel}</span>
                            )}
                          </td>

                          {/* 6. Durasi/Qty */}
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {groupRow.durationOrQty}
                          </td>

                          {/* 7. Total Biaya */}
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                            {formatIdr(groupRow.grossTotal)}
                          </td>

                          {/* 7b. Room Rate (Total Biaya / Malam, hanya ditampilkan jika periode > 1 hari) */}
                          {showRoomRateCol && (
                            <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                              {groupRow.source === 'KAMAR' ? formatIdr(groupRow.roomRate) : '-'}
                            </td>
                          )}

                          {/* 8. Diskon */}
                          <td className="py-2.5 px-3 text-right tabular-nums text-purple-700 whitespace-nowrap">
                            {groupRow.discountAmount > 0 ? formatIdr(groupRow.discountAmount) : '-'}
                          </td>

                          {/* 9. Jumlah Bayar */}
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums text-emerald-700 whitespace-nowrap">
                            {formatIdr(groupRow.amountPaid)}
                          </td>

                          {/* 10. Status (BO / CI / CO / Selesai / COMP) */}
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span
                              className={`inline-block text-[10px] px-2.5 py-0.5 rounded font-bold ${
                                groupRow.statusBadge === 'COMP'
                                  ? 'bg-amber-100 text-amber-800'
                                  : groupRow.statusBadge === 'CO' || groupRow.statusBadge === 'Selesai'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : groupRow.statusBadge === 'CI'
                                  ? 'bg-blue-100 text-blue-800'
                                  : groupRow.statusBadge === 'Sebagian' ||
                                    groupRow.statusBadge === 'PARTIAL'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {groupRow.statusBadge}
                            </span>
                          </td>

                          {/* 11. Metode Bayar */}
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {groupRow.paymentMethod}
                          </td>

                          {/* 12. Bukti Bayar */}
                          <td className="py-1.5 px-3 whitespace-nowrap">
                            <BuktiBayarThumbnailCell
                              info={{
                                bookingOrOrderNo: groupRow.bookingOrOrderNo,
                                txDate: groupRow.txDisplayDate,
                                customerName: groupRow.customerName,
                                roomLabel: groupRow.roomLabel,
                                itemLabel: groupRow.summaryItemName,
                                totalAmount: groupRow.grossTotal,
                                amountPaid: groupRow.amountPaid,
                                paymentMethod: groupRow.paymentMethod,
                                statusLabel: groupRow.statusBadge,
                                propertyId: data.property_id,
                                reservationId: groupRow.reservationId,
                                attachmentId: groupRow.attachmentId,
                                paymentEvidenceId: groupRow.paymentEvidenceId,
                                otaVoucherId: groupRow.otaVoucherId,
                                buktiBayarPath: groupRow.buktiBayarPath,
                              }}
                              onOpenModal={setBuktiModal}
                            />
                          </td>

                          {/* 13. HPP */}
                          <td className="py-2.5 px-3 text-right tabular-nums text-orange-600 whitespace-nowrap">
                            {formatIdr(groupRow.hpp)}
                          </td>

                          {/* 14. Laba */}
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums text-blue-600 whitespace-nowrap">
                            {formatIdr(groupRow.profit)}
                          </td>
                        </tr>

                        {/* Expandable Sub-rows */}
                        {hasSubRows &&
                          isExpanded &&
                          groupRow.items.map((child, idx) => (
                            <tr
                              key={child.key}
                              className="bg-slate-50/75 hover:bg-slate-100/70 border-l-2 border-emerald-500 transition-colors text-[11px]"
                            >
                              <td className="py-2 px-3 font-mono text-[10px] text-slate-400 whitespace-nowrap pl-8">
                                ↳ {child.source === 'KAMAR' ? `kamar #${idx + 1}` : `item #${idx + 1}`}
                              </td>
                              <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                {child.txDisplayDate}
                              </td>
                              <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                {child.customerName}
                              </td>
                              {!isRoomOnlyView && (
                                <td className="py-2 px-3 text-slate-800 font-medium pl-4 whitespace-nowrap">
                                  {child.itemName}
                                </td>
                              )}
                              <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                                {child.roomLabel}
                              </td>
                              <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                {child.durationOrQty}
                              </td>
                              <td className="py-2 px-3 text-right font-medium tabular-nums text-emerald-700 whitespace-nowrap">
                                {formatIdr(child.grossTotal)}
                              </td>
                              {showRoomRateCol && (
                                <td className="py-2 px-3 text-right font-medium tabular-nums text-slate-500 whitespace-nowrap">
                                  {child.source === 'KAMAR' ? formatIdr(child.roomRate) : '-'}
                                </td>
                              )}
                              <td className="py-2 px-3 text-right tabular-nums text-purple-700 whitespace-nowrap">
                                {child.discountAmount > 0 ? formatIdr(child.discountAmount) : '-'}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                                {formatIdr(child.amountPaid)}
                              </td>
                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                <span
                                  className={`inline-block text-[9px] px-2 py-0.5 rounded font-bold ${
                                    child.statusBadge === 'COMP'
                                      ? 'bg-amber-100 text-amber-800'
                                      : child.statusBadge === 'CO' || child.statusBadge === 'Selesai'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : child.statusBadge === 'CI'
                                      ? 'bg-blue-100 text-blue-800'
                                      : child.statusBadge === 'Sebagian' ||
                                        child.statusBadge === 'PARTIAL'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {child.statusBadge}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                                {child.paymentMethod}
                              </td>
                              <td className="py-1.5 px-3 whitespace-nowrap">
                                <span className="text-slate-300">-</span>
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums text-orange-600 whitespace-nowrap">
                                {child.hpp > 0 ? formatIdr(child.hpp) : '-'}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold tabular-nums text-blue-600 whitespace-nowrap">
                                {formatIdr(child.profit)}
                              </td>
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })
                ) : (
                  paginatedFlatRows.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/80 transition-colors">
                      {/* 1. No. Booking */}
                      <td className="py-2.5 px-3 font-mono text-[11px] text-blue-700 font-semibold whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyBid(row.bookingOrOrderNo)}
                            title="Salin No. Booking"
                            className="text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            {copiedBid === row.bookingOrOrderNo ? (
                              <IconCheck className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <IconCopy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <span title={row.bookingOrOrderNo}>
                            {formatCompactOrderNo(row.bookingOrOrderNo)}
                          </span>
                        </div>
                      </td>

                      {/* 2. Tanggal */}
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {row.txDisplayDate}
                      </td>

                      {/* 3. Pelanggan */}
                      <td className="py-2.5 px-3 font-semibold text-blue-700 whitespace-nowrap">
                        {row.customerName}
                      </td>

                      {/* 4. Item (hidden in Room-only view per Gambar 15) */}
                      {!isRoomOnlyView && (
                        <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">
                          {row.itemName}
                        </td>
                      )}

                      {/* 5. Room */}
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {row.roomLabel}
                      </td>

                      {/* 6. Durasi/Qty */}
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {row.durationOrQty}
                      </td>

                      {/* 7. Total Biaya */}
                      <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatIdr(row.grossTotal)}
                      </td>

                      {/* 7b. Room Rate (Total Biaya / Malam, hanya ditampilkan jika periode > 1 hari) */}
                      {showRoomRateCol && (
                        <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                          {row.source === 'KAMAR' ? formatIdr(row.roomRate) : '-'}
                        </td>
                      )}

                      {/* 8. Diskon */}
                      <td className="py-2.5 px-3 text-right tabular-nums text-purple-700 whitespace-nowrap">
                        {row.discountAmount > 0 ? formatIdr(row.discountAmount) : '-'}
                      </td>

                      {/* 9. Jumlah Bayar */}
                      <td className="py-2.5 px-3 text-right font-bold tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatIdr(row.amountPaid)}
                      </td>

                      {/* 10. Status (BO / CI / CO / Selesai / COMP) */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-block text-[10px] px-2.5 py-0.5 rounded font-bold ${
                            row.statusBadge === 'COMP'
                              ? 'bg-amber-100 text-amber-800'
                              : row.statusBadge === 'CO' || row.statusBadge === 'Selesai'
                              ? 'bg-emerald-100 text-emerald-800'
                              : row.statusBadge === 'CI'
                              ? 'bg-blue-100 text-blue-800'
                              : row.statusBadge === 'Sebagian' || row.statusBadge === 'PARTIAL'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {row.statusBadge}
                        </span>
                      </td>

                      {/* 11. Metode Bayar */}
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {row.paymentMethod}
                      </td>

                      {/* 12. Bukti Bayar */}
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <BuktiBayarThumbnailCell
                          info={{
                            bookingOrOrderNo: row.bookingOrOrderNo,
                            txDate: row.txDisplayDate,
                            customerName: row.customerName,
                            roomLabel: row.roomLabel,
                            itemLabel: row.itemName,
                            totalAmount: row.grossTotal,
                            amountPaid: row.amountPaid,
                            paymentMethod: row.paymentMethod,
                            statusLabel: row.statusBadge,
                            propertyId: data.property_id,
                            reservationId: row.reservationId,
                            attachmentId: row.attachmentId,
                            paymentEvidenceId: row.paymentEvidenceId,
                            otaVoucherId: (row as any).otaVoucherId,
                            buktiBayarPath: row.buktiBayarPath,
                          }}
                          onOpenModal={setBuktiModal}
                        />
                      </td>

                      {/* 13. HPP */}
                      <td className="py-2.5 px-3 text-right tabular-nums text-orange-600 whitespace-nowrap">
                        {formatIdr(row.hpp)}
                      </td>

                      {/* 14. Laba */}
                      <td className="py-2.5 px-3 text-right font-bold tabular-nums text-blue-600 whitespace-nowrap">
                        {formatIdr(row.profit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
        <TablePaginationFooter
          totalFiltered={activeTotalFiltered}
          totalAll={activeTotalAll}
          page={activeSafePage}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>

      {/* Modal Bukti Bayar */}
      <BuktiBayarModal info={buktiModal} onClose={() => setBuktiModal(null)} />
    </div>
  );
};
