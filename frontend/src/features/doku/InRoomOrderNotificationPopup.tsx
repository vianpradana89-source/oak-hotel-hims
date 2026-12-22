import React, { useState, useEffect } from 'react';
import {
  Bell,
  BedDouble,
  CheckCircle2,
  Clock,
  MessageCircle,
  Phone,
  Printer,
  UtensilsCrossed,
  Volume2,
  X,
} from 'lucide-react';
import {
  playOrderNotificationSound,
  stopOrderNotificationSound,
} from './orderSoundNotification';
import { OrderSoundSettingsSection } from './OrderSoundSettingsSection';

export interface InRoomOrderNotificationItem {
  id: number;
  doku_tx_id: number;
  pos_order_id: number | null;
  pos_display_ref: string;
  invoice_number: string;
  room_number: string;
  table_number?: string | null;
  area_name?: string | null;
  order_type?: 'ROOM' | 'TABLE';
  payment_status?: string;
  guest_name: string;
  guest_phone: string;
  amount: number;
  service_amount: number;
  tax_amount: number;
  service_charge_percent: number;
  tax_percent: number;
  order_notes: string | null;
  payment_channel: string;
  paid_at: string;
  created_at: string;
  confirmed_at: string | null;
  confirmed_by: string | null;
  delivered_at?: string | null;
  delivered_by?: string | null;
  property_name: string;
  property_address: string;
  property_phone: string;
  items: Array<{
    name: string;
    quantity: number;
    unit_price: number;
    subtotal: number;
    notes: string | null;
  }>;
}

interface InRoomOrderNotificationPopupProps {
  notification: InRoomOrderNotificationItem | null;
  confirming?: boolean;
  delivering?: boolean;
  onConfirmAndClose: (notif: InRoomOrderNotificationItem) => void;
  onDeliverAndClose?: (notif: InRoomOrderNotificationItem) => void;
  onClose: () => void;
}

function formatRp(amount: number): string {
  return 'Rp ' + Math.round(Number(amount || 0)).toLocaleString('id-ID');
}

function formatDateTimeWib(iso: string | null | undefined): string {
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

function normalizeWaPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('62')) return digits;
  return '62' + digits;
}

export function printInRoomOrderReceipt(notif: InRoomOrderNotificationItem): void {
  const subtotal = (notif.items || []).reduce((acc, it) => acc + Number(it.subtotal || 0), 0);
  const itemsHtml = (notif.items || [])
    .map(
      (it) => `
      <div style="margin-bottom:6px;">
        <div style="font-weight:700;">${it.name}</div>
        <div style="display:flex;justify-content:space-between;font-size:11px;">
          <span>${it.quantity} x ${formatRp(it.unit_price)}</span>
          <span style="font-weight:700;">${formatRp(it.subtotal)}</span>
        </div>
        ${it.notes ? `<div style="font-size:10px;font-style:italic;">Catatan: ${it.notes}</div>` : ''}
      </div>`
    )
    .join('');

  const locationLabel = notif.table_number
    ? (/^meja\s+/i.test(notif.table_number.trim()) ? notif.table_number.toUpperCase() : `MEJA ${notif.table_number.toUpperCase()}`)
    : `KAMAR ${notif.room_number}`;

  const isReceiptCashierPending = notif.payment_status === 'WAITING_CASHIER' || (notif.payment_channel === 'CASHIER' && notif.payment_status !== 'SUCCESS');
  const isReceiptCashierPaid = notif.payment_channel === 'CASHIER' && notif.payment_status === 'SUCCESS';
  const receiptPaymentStatusLabel = isReceiptCashierPending
    ? 'BELUM LUNAS (BAYAR DI KASIR)'
    : isReceiptCashierPaid
    ? 'LUNAS (DIBAYAR DI KASIR)'
    : `${notif.payment_channel || 'QRIS'} (LUNAS)`;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Struk ${notif.pos_display_ref} - ${locationLabel}</title>
  <style>
    @page { size: 80mm auto; margin: 4mm; }
    body {
      font-family: 'Courier New', Courier, monospace;
      width: 72mm;
      margin: 0 auto;
      color: #000;
      font-size: 12px;
      line-height: 1.35;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .line { border-top: 1px dashed #000; margin: 8px 0; }
    .row { display: flex; justify-content: space-between; margin: 2px 0; }
  </style>
</head>
<body>
  <div class="center bold" style="font-size:14px;">${notif.property_name || 'OAK LAWANG'}</div>
  <div class="center bold" style="font-size:12px;">${notif.table_number ? 'OAK RESTAURANT (DINE-IN)' : 'OAK RESTAURANT (IN-ROOM DINING)'}</div>
  ${notif.property_address ? `<div class="center" style="font-size:10px;">${notif.property_address}</div>` : ''}
  <div class="line"></div>
  <div class="row"><span>NO. ORDER</span><span class="bold">${notif.pos_display_ref}</span></div>
  <div class="row"><span>LOKASI</span><span class="bold">${locationLabel}</span></div>
  <div class="row"><span>PEMESAN</span><span class="bold">${notif.guest_name}</span></div>
  ${notif.guest_phone ? `<div class="row"><span>WA TAMU</span><span>${notif.guest_phone}</span></div>` : ''}
  <div class="row"><span>WAKTU</span><span>${formatDateTimeWib(notif.paid_at || notif.created_at)}</span></div>
  <div class="row"><span>METODE</span><span class="bold">${notif.payment_channel === 'CASHIER' ? 'KASIR RESTORAN' : (notif.payment_channel || 'QRIS')}</span></div>
  <div class="row"><span>STATUS</span><span class="bold">${receiptPaymentStatusLabel}</span></div>
  <div class="line"></div>
  ${itemsHtml}
  ${notif.order_notes ? `<div class="line"></div><div style="font-size:11px;"><strong>Catatan:</strong> ${notif.order_notes}</div>` : ''}
  <div class="line"></div>
  <div class="row"><span>SUBTOTAL</span><span>${formatRp(subtotal)}</span></div>
  ${notif.service_amount > 0 ? `<div class="row"><span>SERVICE (${notif.service_charge_percent}%)</span><span>${formatRp(notif.service_amount)}</span></div>` : ''}
  ${notif.tax_amount > 0 ? `<div class="row"><span>PBJT (${notif.tax_percent}%)</span><span>${formatRp(notif.tax_amount)}</span></div>` : ''}
  <div class="line"></div>
  <div class="row bold" style="font-size:14px;"><span>${isReceiptCashierPending ? 'TOTAL TAGIHAN' : 'TOTAL LUNAS'}</span><span>${formatRp(notif.amount)}</span></div>
  <div class="line"></div>
  <div class="center" style="font-size:10px;margin-top:8px;">Terima kasih — Pesanan ${locationLabel}</div>
  <script>
    window.onload = function() {
      window.focus();
      window.print();
    };
  </script>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=420,height=680');
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
  }
}

export const InRoomOrderNotificationPopup: React.FC<InRoomOrderNotificationPopupProps> = ({
  notification,
  confirming = false,
  delivering = false,
  onConfirmAndClose,
  onDeliverAndClose,
  onClose,
}) => {
  const [showSoundPopover, setShowSoundPopover] = useState(false);

  useEffect(() => {
    if (notification && !notification.confirmed_at) {
      playOrderNotificationSound();
    }
    return () => {
      stopOrderNotificationSound();
    };
  }, [notification?.doku_tx_id, notification?.confirmed_at]);

  if (!notification) return null;

  const handleClose = () => {
    stopOrderNotificationSound();
    onClose();
  };

  const handleConfirm = (notif: InRoomOrderNotificationItem) => {
    stopOrderNotificationSound();
    onConfirmAndClose(notif);
  };

  const handleDeliver = (notif: InRoomOrderNotificationItem) => {
    stopOrderNotificationSound();
    if (onDeliverAndClose) onDeliverAndClose(notif);
  };

  const subtotal = (notification.items || []).reduce(
    (acc, it) => acc + Number(it.subtotal || 0),
    0
  );
  const locationText = notification.table_number
    ? (/^meja\s+/i.test(notification.table_number.trim()) ? notification.table_number : `Meja ${notification.table_number}`)
    : `Kamar ${notification.room_number}`;
  const isCashierPending = notification.payment_status === 'WAITING_CASHIER' || (notification.payment_channel === 'CASHIER' && notification.payment_status !== 'SUCCESS');
  const isCashierPaid = notification.payment_channel === 'CASHIER' && notification.payment_status === 'SUCCESS';
  const paymentMethodLabel = notification.payment_channel === 'CASHIER' ? 'KASIR RESTORAN' : (notification.payment_channel || 'QRIS');

  const waDest = normalizeWaPhone(notification.guest_phone);
  const itemSummaryText = (notification.items || [])
    .map((it) => `- ${it.quantity}x ${it.name}`)
    .join('\n');
  const waMessage = encodeURIComponent(
    `Halo Bapak/Ibu *${notification.guest_name}* di *${locationText}*,\n\n` +
      `Pesanan OAK Restaurant Anda (*${notification.pos_display_ref}*) telah kami terima${
        isCashierPending
          ? ' (Menunggu Pembayaran di Kasir Restoran)'
          : isCashierPaid
          ? ' dan *LUNAS (Dibayar di Kasir)*'
          : ' dan *LUNAS*'
      }:\n` +
      `${itemSummaryText}\n` +
      `Total: *${formatRp(notification.amount)}*\n\n` +
      `Pesanan Anda sedang disiapkan oleh dapur kami untuk segera diantar ke ${locationText}. Terima kasih.`
  );
  const waUrl = waDest ? `https://wa.me/${waDest}?text=${waMessage}` : '';

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in-0 duration-150"
      data-no-uppercase="true"
    >
      <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border-2 border-[#c5a880] overflow-hidden">
        {/* Header Hijau Emas OAK */}
        <div className="bg-gradient-to-r from-[#0d261b] via-[#143527] to-[#1d4935] text-white px-5 py-4 flex items-center justify-between gap-3 border-b-2 border-[#c5a880]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#c5a880]/20 border border-[#c5a880] flex items-center justify-center shrink-0">
              <UtensilsCrossed className="w-5 h-5 text-[#ebd5b3]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {isCashierPending ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-500/35 border border-amber-300/60 text-[10px] font-extrabold text-amber-200 uppercase tracking-wider">
                    🟡 MENUNGGU BAYAR KASIR • {paymentMethodLabel}
                  </span>
                ) : isCashierPaid ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-300/50 text-[10px] font-extrabold text-emerald-200 uppercase tracking-wider">
                    ✓ LUNAS KASIR • {paymentMethodLabel}
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-300/50 text-[10px] font-extrabold text-emerald-200 uppercase tracking-wider">
                    ✓ LUNAS • {paymentMethodLabel}
                  </span>
                )}
                {notification.delivered_at ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/35 border border-emerald-300/60 text-[10px] font-extrabold text-emerald-100">
                    ✓ Sudah Diantar
                  </span>
                ) : notification.confirmed_at ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-400/25 border border-sky-300/50 text-[10px] font-bold text-sky-100">
                    Sedang Disiapkan
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-400/25 border border-amber-300/50 text-[10px] font-extrabold text-amber-200 flex items-center gap-1">
                    <Bell className="w-3 h-3" />
                    <span>Pesanan Baru</span>
                  </span>
                )}
              </div>
              <h3 className="text-base sm:text-lg font-extrabold text-white truncate mt-0.5">
                {notification.table_number
                  ? `Pesanan Makanan — ${locationText}${notification.area_name ? ` (${notification.area_name})` : ''}`
                  : `Pesanan Makanan — Kamar ${notification.room_number}`}
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSoundPopover((prev) => !prev)}
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition ${
                showSoundPopover
                  ? 'bg-amber-400 text-slate-900 font-bold shadow-md'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title="Pengaturan Suara Notifikasi (Volume & Berapa Kali Bunyi)"
            >
              <Volume2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              title="Tutup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Sound Settings Dropdown / Drawer */}
        {showSoundPopover && (
          <div className="border-b-2 border-emerald-800 bg-slate-50 p-3">
            <OrderSoundSettingsSection compact />
          </div>
        )}

        {/* Body Informasi Tamu & Kamar/Meja */}
        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          <div className="bg-[#faf8f2] rounded-2xl p-3.5 border border-[#e5dec9] grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-400">
                {notification.table_number ? 'Meja & Pemesan' : 'Kamar & Tamu'}
              </div>
              <div className="text-sm font-extrabold text-[#143527] flex items-center gap-1.5 mt-0.5">
                {notification.table_number ? (
                  <UtensilsCrossed className="w-4 h-4 text-[#c5a880] shrink-0" />
                ) : (
                  <BedDouble className="w-4 h-4 text-[#c5a880] shrink-0" />
                )}
                <span>
                  {locationText}
                </span>
              </div>
              <div className="font-bold text-slate-800 mt-0.5">{notification.guest_name}</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase text-slate-400">No. Order & Waktu</div>
              <div className="font-mono text-sm font-extrabold text-[#143527] mt-0.5">
                {notification.pos_display_ref}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 flex items-center justify-end gap-1">
                <Clock className="w-3 h-3" />
                <span>{formatDateTimeWib(notification.paid_at)}</span>
              </div>
            </div>
          </div>

          {/* Baris Aksi Cepat: Cetak Struk (Ikon Print) & Nomor WhatsApp Konfirmasi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => printInRoomOrderReceipt(notification)}
              className="px-3.5 py-2.5 rounded-2xl border-2 border-[#143527] bg-white hover:bg-[#f3f0e6] text-[#143527] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition shadow-2xs"
            >
              <Printer className="w-4 h-4 text-[#143527]" />
              <span>Cetak Struk ({notification.pos_display_ref})</span>
            </button>

            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2.5 rounded-2xl border-2 border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition shadow-2xs"
              >
                <MessageCircle className="w-4 h-4 text-emerald-700" />
                <span>WA: {notification.guest_phone}</span>
              </a>
            ) : (
              <div className="px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-slate-500 text-xs font-semibold flex items-center justify-center gap-1.5">
                <Phone className="w-3.5 h-3.5" />
                <span>No. WA: {notification.guest_phone || 'Tidak tersedia'}</span>
              </div>
            )}
          </div>

          {/* Daftar Menu yang Dipesan */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex justify-between">
              <span>Rincian Hidangan Dipesan</span>
              <span>{(notification.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0)} Porsi</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto px-3.5 py-2">
              {(notification.items || []).map((it, idx) => (
                <div key={idx} className="py-2 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-extrabold text-slate-900">
                      {it.quantity}x {it.name}
                    </div>
                    {it.notes && (
                      <div className="text-[11px] italic text-amber-800 mt-0.5">
                        Catatan: {it.notes}
                      </div>
                    )}
                  </div>
                  <div className="font-bold text-slate-800 shrink-0">
                    {formatRp(it.subtotal)}
                  </div>
                </div>
              ))}
            </div>

            {notification.order_notes && (
              <div className="px-3.5 py-2 bg-amber-50/70 border-t border-amber-200/70 text-xs text-amber-900">
                <strong>Catatan Kamar:</strong> {notification.order_notes}
              </div>
            )}

            <div className="bg-[#faf9f5] px-3.5 py-2.5 border-t border-slate-200 space-y-1 text-xs">
              <div className="flex justify-between text-slate-500">
                <span>Subtotal</span>
                <span>{formatRp(subtotal)}</span>
              </div>
              {notification.service_amount > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>Service Charge ({notification.service_charge_percent}%)</span>
                  <span>{formatRp(notification.service_amount)}</span>
                </div>
              )}
              {notification.tax_amount > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>PBJT ({notification.tax_percent}%)</span>
                  <span>{formatRp(notification.tax_amount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-extrabold text-[#143527] pt-1 border-t border-slate-200">
                <span>
                  {isCashierPending
                    ? 'Total Tagihan (Belum Lunas)'
                    : isCashierPaid
                    ? 'Total Dibayar (LUNAS KASIR)'
                    : 'Total Dibayar (LUNAS)'}
                </span>
                <span>{formatRp(notification.amount)}</span>
              </div>
            </div>
          </div>

          {notification.confirmed_at && (
            <div className="px-3.5 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0" />
              <span>
                Dikonfirmasi ke tamu pada <strong>{formatDateTimeWib(notification.confirmed_at)}</strong>
                {notification.confirmed_by ? ` oleh ${notification.confirmed_by}` : ''}.
              </span>
            </div>
          )}

          {notification.delivered_at && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Sudah diantar ke {locationText} pada{' '}
                <strong>{formatDateTimeWib(notification.delivered_at)}</strong>
                {notification.delivered_by ? ` oleh ${notification.delivered_by}` : ''}.
              </span>
            </div>
          )}

          {/* Tombol Aksi Bertahap: (1) OK Konfirmasi -> (2) Pesanan Sudah Diantar -> (3) Tutup */}
          {!notification.confirmed_at ? (
            <button
              type="button"
              disabled={confirming}
              onClick={() => handleConfirm(notification)}
              className="w-full py-3.5 rounded-2xl bg-[#143527] hover:bg-emerald-950 text-white text-sm font-extrabold shadow-lg cursor-pointer transition flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4 text-[#c5a880]" />
              <span>
                {confirming
                  ? 'Memproses Konfirmasi...'
                  : isCashierPending
                  ? 'Terima Pembayaran di Kasir & Buat Pesanan'
                  : 'OK — Konfirmasi Pesanan ke Tamu'}
              </span>
            </button>
          ) : !notification.delivered_at ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={delivering}
                onClick={() => handleDeliver(notification)}
                className="sm:col-span-2 py-3.5 px-4 rounded-2xl bg-[#143527] hover:bg-emerald-950 text-white text-xs sm:text-sm font-extrabold shadow-lg cursor-pointer transition flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <UtensilsCrossed className="w-4 h-4 text-[#c5a880]" />
                <span>
                  {delivering
                    ? 'Memperbarui Status...'
                    : `Pesanan Sudah Diantar ke ${locationText}`}
                </span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="py-3.5 px-4 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer transition"
              >
                Tutup
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="w-full py-3.5 rounded-2xl bg-[#143527] hover:bg-emerald-950 text-white text-sm font-extrabold shadow-lg cursor-pointer transition flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-[#c5a880]" />
              <span>OK (Tutup)</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
