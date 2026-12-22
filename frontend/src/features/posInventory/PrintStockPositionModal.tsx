/**
 * OAK HIMS — MP-04B Print Stock Position Modal
 * Pratinjau & Cetak Laporan Posisi Saldo Stok & Valuasi Persediaan per Hari Ini
 * Mendukung cetak A4 Landscape multi-halaman dengan ringkasan per satuan dan blok tanda tangan.
 */

import { useMemo } from 'react';
import type {
  InventoryValuationItem,
  InventoryValuationSummary,
} from './posInventoryTypes';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  items: InventoryValuationItem[];
  summary: InventoryValuationSummary | null;
  selectedLocationName: string;
  selectedSublocation: string;
  selectedCategory: string;
  stockStatusFilter: string;
}

function formatIDR(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return 'Rp 0';
  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (!Number.isFinite(num)) return 'Rp 0';
  return 'Rp ' + Math.round(num).toLocaleString('id-ID');
}

function formatQty(value: number | string): string {
  const num = typeof value === 'string' ? parseFloat(value) || 0 : value || 0;
  return num.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

function getTodayJakartaWIBString(): string {
  try {
    const now = new Date();
    const dateFormatted = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    return `${dateFormatted} WIB`;
  } catch {
    return `${new Date().toLocaleDateString('id-ID')} WIB`;
  }
}

export default function PrintStockPositionModal({
  isOpen,
  onClose,
  items,
  summary,
  selectedLocationName,
  selectedSublocation,
  selectedCategory,
  stockStatusFilter,
}: Props) {
  const printTimestamp = useMemo(() => getTodayJakartaWIBString(), []);

  // Ringkasan per Satuan Dasar (Base Unit)
  const totalsByUnit = useMemo(() => {
    const map = new Map<string, { totalQty: number; count: number }>();
    for (const item of items) {
      const u = item.base_unit_code || 'UNIT';
      const existing = map.get(u) || { totalQty: 0, count: 0 };
      existing.totalQty += parseFloat(item.quantity) || 0;
      existing.count += 1;
      map.set(u, existing);
    }
    return Array.from(map.entries())
      .map(([unit, data]) => ({ unit, totalQty: data.totalQty, count: data.count }))
      .sort((a, b) => b.totalQty - a.totalQty);
  }, [items]);

  // Total valuasi terhitung dari baris yang difilter
  const filteredTotalValuation = useMemo(() => {
    return items.reduce((acc, it) => {
      const val = it.total_value ? parseFloat(it.total_value as any) || 0 : 0;
      return acc + val;
    }, 0);
  }, [items]);

  const handlePrint = () => {
    window.print();
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="print-stock-position-modal"
      className="oak-stock-print-modal-backdrop fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto"
    >
      {/* Print Stylesheet */}
      <style>{`
        @page {
          size: A4 landscape;
          margin: 10mm 12mm;
        }
        @media print {
          html,
          body {
            width: auto !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body *:not(:has(#oak-stock-position-printable)):not(#oak-stock-position-printable):not(#oak-stock-position-printable *) {
            display: none !important;
          }
          body *:has(#oak-stock-position-printable),
          .oak-stock-print-modal-backdrop,
          .oak-stock-print-modal-dialog,
          .oak-stock-print-modal-body {
            position: static !important;
            display: block !important;
            width: 100% !important;
            max-width: none !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: transparent !important;
            transform: none !important;
          }
          .oak-stock-print-toolbar {
            display: none !important;
          }
          #oak-stock-position-printable,
          #oak-stock-position-printable * {
            visibility: visible !important;
          }
          #oak-stock-position-printable {
            position: static !important;
            display: block !important;
            width: 100% !important;
            max-width: none !important;
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
            box-shadow: none !important;
            border: none !important;
          }
          .oak-stock-print-table {
            width: 100% !important;
            border-collapse: collapse !important;
            page-break-inside: auto !important;
            break-inside: auto !important;
          }
          .oak-stock-print-table thead {
            display: table-header-group !important;
          }
          .oak-stock-print-table tbody {
            display: table-row-group !important;
          }
          .oak-stock-print-table tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .oak-stock-print-table th,
          .oak-stock-print-table td {
            padding-top: 4px !important;
            padding-bottom: 4px !important;
          }
          .oak-stock-signature-block {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
            margin-top: 14px !important;
            padding-top: 6px !important;
          }
          .oak-stock-signature-spacer {
            height: 44px !important;
          }
        }
      `}</style>

      <div className="oak-stock-print-modal-dialog bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Toolbar (hidden when printing) */}
        <div className="oak-stock-print-toolbar px-6 py-4 bg-[#1b4332] text-white flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold tracking-wide">
              Pratinjau Cetak — Posisi Saldo Stok &amp; Valuasi Persediaan
            </h3>
            <p className="text-[11px] text-emerald-100/90 mt-0.5">
              Menampilkan {items.length} item • Lokasi: {selectedLocationName} • Snapshot: {printTimestamp}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              data-testid="print-stock-position-btn"
              className="px-4 py-1.5 rounded-xl bg-[#d4af37] hover:bg-[#c59f2d] text-gray-950 text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
            >
              Cetak / Simpan PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              data-testid="close-stock-position-modal-btn"
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
            >
              Tutup ✕
            </button>
          </div>
        </div>

        {/* Modal Body / Printable Sheet */}
        <div className="oak-stock-print-modal-body p-6 overflow-y-auto flex-1 bg-stone-100">
          <div
            id="oak-stock-position-printable"
            data-testid="stock-position-printable-sheet"
            className="bg-white p-8 rounded-xl border border-gray-300 shadow-xs text-gray-900 max-w-5xl mx-auto"
          >
            {/* Header Document */}
            <div className="text-center border-b-2 border-gray-800 pb-3 mb-4">
              <div className="text-lg font-black tracking-wide text-gray-900 uppercase">
                OAK LAWANG HOTEL &amp; RESORT
              </div>
              <div className="text-base font-extrabold text-gray-900 mt-0.5">
                LAPORAN POSISI SALDO STOK &amp; VALUASI PERSEDIAAN
              </div>
              <div className="text-xs font-bold text-gray-800 mt-1">
                Lokasi: {selectedLocationName}
                {selectedSublocation !== 'ALL' && ` • Tempat Penyimpanan: ${selectedSublocation}`}
              </div>
              <div className="text-[11px] font-semibold text-gray-600 mt-0.5">
                Kondisi Data: Per {printTimestamp}
              </div>
            </div>

            {/* Sub-header Filter Indicators */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-xs bg-gray-50 border border-gray-200 rounded-lg p-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  <strong>Kategori:</strong> {selectedCategory === 'ALL' ? 'Semua Kategori' : selectedCategory}
                </span>
                <span>•</span>
                <span>
                  <strong>Status Stok:</strong>{' '}
                  {stockStatusFilter === 'ALL'
                    ? 'Semua Status'
                    : stockStatusFilter === 'SAFE'
                    ? 'Aman (≥ 10)'
                    : stockStatusFilter === 'LOW'
                    ? 'Menipis (< 10)'
                    : 'Habis (0)'}
                </span>
              </div>
              <div className="text-gray-500 font-medium">
                Total Tercatat: <strong>{items.length}</strong> Item
              </div>
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-3 gap-3 mb-4">
              <div className="border border-gray-300 rounded p-2.5 bg-gray-50/50">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Total Item SKU</div>
                <div className="text-base font-extrabold text-gray-900 mt-0.5">{items.length} Item</div>
              </div>
              <div className="border border-gray-300 rounded p-2.5 bg-gray-50/50">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Total Kuantitas Fisik</div>
                <div className="text-base font-extrabold text-[#1b4332] mt-0.5">
                  {summary ? formatQty(summary.total_quantity) : formatQty(items.reduce((s, it) => s + (parseFloat(it.quantity) || 0), 0))} Unit
                </div>
              </div>
              <div className="border border-gray-300 rounded p-2.5 bg-gray-50/50">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Total Valuasi Persediaan</div>
                <div className="text-base font-extrabold text-gray-900 mt-0.5">
                  {formatIDR(filteredTotalValuation || summary?.total_valuation_value || 0)}
                </div>
              </div>
            </div>

            {/* Data Table */}
            <table className="oak-stock-print-table w-full text-left text-xs border border-gray-800">
              <thead>
                <tr className="bg-gray-100 border-b border-gray-800 text-[11px] font-extrabold text-gray-900">
                  <th className="border-r border-gray-800 px-2 py-2 text-center w-[4%]">No</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 w-[11%]">Kode SKU</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 w-[25%]">Nama Produk</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 w-[13%]">Kategori</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 w-[12%]">Lokasi Gudang</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 w-[11%]">Tempat Simpan</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 text-right w-[8%]">Saldo Stok</th>
                  <th className="border-r border-gray-800 px-2 py-2 text-center w-[5%]">Satuan</th>
                  <th className="border-r border-gray-800 px-2.5 py-2 text-right w-[11%]">Biaya Satuan</th>
                  <th className="px-2.5 py-2 text-right w-[12%]">Total Valuasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-300">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-gray-500">
                      Tidak ada data saldo stok pada filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  items.map((it, idx) => {
                    const qty = parseFloat(it.quantity) || 0;
                    return (
                      <tr key={`${it.product_id}-${it.location_id}`} className="border-b border-gray-300">
                        <td className="border-r border-gray-300 px-2 py-1.5 text-center text-[10px] font-mono">
                          {idx + 1}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 font-mono text-[11px]">
                          {it.product_item_code || `#${it.product_id}`}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 font-bold">
                          {it.product_name}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 text-gray-700">
                          {it.category_name || '-'}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 text-gray-800 font-medium">
                          {it.location_name}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 text-gray-700">
                          {it.storage_sublocation ? `📍 ${it.storage_sublocation}` : '-'}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 text-right font-extrabold">
                          {formatQty(qty)}
                        </td>
                        <td className="border-r border-gray-300 px-2 py-1.5 text-center font-semibold text-[11px]">
                          {it.base_unit_code}
                        </td>
                        <td className="border-r border-gray-300 px-2.5 py-1.5 text-right font-medium">
                          {it.unit_cost !== null && it.unit_cost !== undefined && it.cost_status !== 'UNKNOWN'
                            ? formatIDR(it.unit_cost)
                            : '-'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-black">
                          {it.total_value !== null && it.total_value !== undefined && it.cost_status !== 'UNKNOWN'
                            ? formatIDR(it.total_value)
                            : '-'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Summary Per Base Unit */}
            {totalsByUnit.length > 0 && (
              <div className="mt-4 border border-gray-400 rounded p-3 bg-gray-50/60">
                <div className="text-[11px] font-extrabold text-gray-800 mb-1.5">
                  Ringkasan Kuantitas Stok Fisik per Satuan Dasar:
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  {totalsByUnit.map((u) => (
                    <div
                      key={u.unit}
                      className="border border-gray-300 bg-white px-2.5 py-1.5 rounded flex items-center justify-between"
                    >
                      <span className="font-extrabold text-gray-900">{u.unit}:</span>
                      <span>
                        <strong>{formatQty(u.totalQty)}</strong> ({u.count} item)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Signature Block */}
            <div className="oak-stock-signature-block mt-10 pt-4 grid grid-cols-2 gap-8 text-center text-xs">
              <div>
                <div className="font-bold text-gray-900">Dibuat Oleh (Admin / Logistik)</div>
                <div className="oak-stock-signature-spacer h-20" />
                <div className="font-semibold text-gray-800">( ............................................ )</div>
              </div>
              <div>
                <div className="font-bold text-gray-900">Mengetahui (Head of Dept / GM)</div>
                <div className="oak-stock-signature-spacer h-20" />
                <div className="font-semibold text-gray-800">( ............................................ )</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
