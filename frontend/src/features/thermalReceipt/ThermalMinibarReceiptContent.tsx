/**
 * Thermal Receipt — Minibar Receipt Component
 *
 * Renders a clean thermal-print layout for confirmed minibar consumption.
 * Width controlled via CSS class: thermal-receipt--58 or thermal-receipt--80
 *
 * FORMAT KHUSUS OPERASIONAL:
 * - Menampilkan identitas hotel & logo resmi
 * - Menampilkan rincian kamar, nama tamu, waktu, dan staf FO
 * - Menampilkan item minibar yang dikonsumsi beserta kuantitas & harga satuan
 * - Menampilkan total tagihan & metode penyelesaian (Deposit / Bayar Langsung / Tagih ke Kamar)
 * - Menampilkan status LUNAS atau MASUK TAGIHAN KAMAR
 * - TANPA KOLOM TANDA TANGAN (sesuai instruksi & efisiensi operasional)
 */
import type { ThermalWidth, PropertyBrandingInfo } from './thermalReceiptTypes';
import {
  formatHotelDateTimeIndonesian,
  formatHotelCurrency,
  formatPaymentMethod,
} from './thermalReceiptFormatters';

export interface MinibarReceiptItem {
  menu_item_id?: number;
  name: string;
  sku?: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

export interface MinibarReceiptData {
  taskId: number;
  roomNumber?: string | null;
  guestName?: string | null;
  reservationId?: number | null;
  confirmedAt?: string | null;
  confirmedBy?: string | null;
  confirmedRole?: string | null;
  settlementMode?: 'DEPOSIT' | 'DIRECT_PAY' | 'FOLIO' | string;
  paymentMethod?: string | null;
  totalAmount: number;
  depositAppliedAmount?: number;
  directPaidAmount?: number;
  remainingDepositBalance?: number | null;
  items: MinibarReceiptItem[];
  stockLocationCode?: string;
  notes?: string | null;
}

interface Props {
  property: PropertyBrandingInfo;
  receipt: MinibarReceiptData;
  width: ThermalWidth;
  printedBy: string;
  printedAt: string;
}

function ThermalRow({
  label,
  value,
  bold = false,
  mono = false,
}: {
  label: string;
  value: string;
  bold?: boolean;
  mono?: boolean;
}) {
  return (
    <div className={`thermal-row${bold ? ' thermal-row--bold' : ''}${mono ? ' thermal-row--mono' : ''}`}>
      <span className="thermal-label">{label}</span>
      <span className="thermal-value">{value}</span>
    </div>
  );
}

export default function ThermalMinibarReceiptContent({
  property,
  receipt,
  width,
  printedBy,
  printedAt,
}: Props) {
  const isDeposit = receipt.settlementMode === 'DEPOSIT';
  const isDirectPay = receipt.settlementMode === 'DIRECT_PAY';
  const isFolio = receipt.settlementMode === 'FOLIO';

  const settlementLabel = isDeposit
    ? 'Potong Deposit Kamar'
    : isDirectPay
    ? `Bayar Langsung FO (${formatPaymentMethod(receipt.paymentMethod || 'CASH')})`
    : 'Tagihan Reservasi (Folio)';

  const statusText = isFolio ? 'MASUK TAGIHAN KAMAR' : 'LUNAS (PAID)';

  const items = Array.isArray(receipt.items) ? receipt.items : [];

  return (
    <div className={`thermal-receipt thermal-receipt--${width}`}>
      {/* ── Header ── */}
      <div className="thermal-header">
        {property.logoUrl && (
          <img src={property.logoUrl} alt="Logo" className="thermal-logo" />
        )}
        <div className="thermal-hotel-name">{property.displayName || 'OAK LAWANG'}</div>
        {property.tagline && (
          <div className="thermal-hotel-tagline">{property.tagline}</div>
        )}
        {property.address && (
          <div className="thermal-hotel-address">{property.address}</div>
        )}
        {property.phone && (
          <div className="thermal-hotel-phone">Telp: {property.phone}</div>
        )}
      </div>

      <div className="thermal-divider" />

      {/* ── Title ── */}
      <div className="thermal-title">NOTA KONSUMSI MINIBAR</div>

      {/* ── Metadata Info ── */}
      <div className="thermal-section">
        <ThermalRow
          label="No. Transaksi"
          value={`MB-${receipt.roomNumber ? `${receipt.roomNumber}-` : ''}${receipt.taskId}`}
          mono
        />
        {receipt.reservationId && (
          <ThermalRow label="No. Reservasi" value={`#${receipt.reservationId}`} mono />
        )}
        <ThermalRow
          label="Kamar"
          value={receipt.roomNumber ? `Kamar ${receipt.roomNumber}` : '—'}
          bold
        />
        <ThermalRow
          label="Tamu"
          value={receipt.guestName || 'Tamu Menginap'}
          bold
        />
        <ThermalRow
          label="Waktu"
          value={formatHotelDateTimeIndonesian(receipt.confirmedAt || printedAt)}
        />
        <ThermalRow
          label="Petugas FO"
          value={
            receipt.confirmedBy &&
            receipt.confirmedBy.trim() !== '' &&
            receipt.confirmedBy.trim().toLowerCase() !== 'front office'
              ? receipt.confirmedBy.trim()
              : printedBy
          }
        />
      </div>

      <div className="thermal-divider" />

      {/* ── Items List ── */}
      <div className="thermal-section">
        {items.length === 0 ? (
          <div className="thermal-row">
            <span className="thermal-label">Konsumsi Minibar</span>
            <span className="thermal-value">{formatHotelCurrency(receipt.totalAmount)}</span>
          </div>
        ) : (
          items.map((it, idx) => {
            const unitPrice = Number(it.unit_price || 0);
            const qty = Number(it.quantity || 1);
            const subtotal = Number(it.subtotal || qty * unitPrice);

            return (
              <div key={idx} className="thermal-item">
                <div className="thermal-item-name font-bold">
                  {it.name}
                </div>
                <div className="thermal-row thermal-row--mono">
                  <span className="thermal-item-qty">
                    {qty} x {formatHotelCurrency(unitPrice)}
                  </span>
                  <span className="thermal-value">
                    {formatHotelCurrency(subtotal)}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="thermal-divider" />

      {/* ── Total & Settlement Summary ── */}
      <div className="thermal-section">
        <div className="thermal-row thermal-row--total">
          <span className="thermal-label">Total Minibar</span>
          <span className="thermal-value thermal-value--total">
            {formatHotelCurrency(receipt.totalAmount)}
          </span>
        </div>

        <ThermalRow label="Metode Bayar" value={settlementLabel} bold />

        {isDeposit && receipt.remainingDepositBalance != null && (
          <ThermalRow
            label="Sisa Deposit"
            value={formatHotelCurrency(receipt.remainingDepositBalance)}
            mono
          />
        )}

        {isDirectPay && receipt.directPaidAmount != null && (
          <ThermalRow
            label="Jumlah Diterima"
            value={formatHotelCurrency(receipt.directPaidAmount || receipt.totalAmount)}
            mono
          />
        )}

        {isFolio && (
          <div className="thermal-note">
            Ditagihkan bersama tagihan kamar saat check-out.
          </div>
        )}
      </div>

      <div className="thermal-divider" />

      {/* ── Status Badge ── */}
      <div className="thermal-status">{statusText}</div>

      {/* ── Footer (Tanpa Kolom TTD) ── */}
      <div className="thermal-footer">
        <div className="thermal-footer-text">
          Dicetak oleh: <strong>{printedBy}</strong>
        </div>
        <div className="thermal-footer-text">
          {formatHotelDateTimeIndonesian(printedAt)}
        </div>
        <div className="thermal-footer-message">
          Terima kasih atas kunjungan Anda
        </div>
      </div>
    </div>
  );
}
