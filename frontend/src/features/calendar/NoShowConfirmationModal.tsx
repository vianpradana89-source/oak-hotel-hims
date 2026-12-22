import React, { useState, useEffect } from 'react';
import { UserX, AlertTriangle, Banknote, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { authenticatedFetch as authFetch } from '../../lib/authenticatedFetch';
import { useAuth } from '../auth/AuthContext';

export interface NoShowConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  propertyId: number;
  reservationId: number;
  bid: string;
  guestName: string;
  roomNumber?: string | null;
  roomTypeName?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  totalPrice: number;
  amountPaid: number;
  availableDepositBalance?: number;
  onSuccess: (updatedReservation?: any) => void;
}

type PenaltyMode = 'ONE_NIGHT' | 'FULL_PAID' | 'CUSTOM' | 'WAIVE';

const QUICK_REASONS = [
  'Tamu tidak hadir hingga batas waktu check-in (No-Show)',
  'Nomor telepon / WhatsApp tamu tidak dapat dihubungi',
  'Tamu batal hadir di hari H tanpa konfirmasi sebelumnya',
];

export const NoShowConfirmationModal: React.FC<NoShowConfirmationModalProps> = ({
  isOpen,
  onClose,
  propertyId,
  reservationId,
  bid,
  guestName,
  roomNumber,
  roomTypeName,
  checkIn,
  checkOut,
  totalPrice,
  amountPaid,
  availableDepositBalance = 0,
  onSuccess,
}) => {
  const { user } = useAuth();
  const actorName = user?.full_name || user?.username || 'Front Office';

  // Compute stay nights & 1-night rate
  const nights = (() => {
    if (!checkIn || !checkOut) return 1;
    const d1 = new Date(`${String(checkIn).slice(0, 10)}T00:00:00`);
    const d2 = new Date(`${String(checkOut).slice(0, 10)}T00:00:00`);
    const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
    return Math.max(1, Number.isFinite(diff) ? diff : 1);
  })();

  const oneNightRate = Math.round(Math.max(0, totalPrice) / nights);
  const totalFundsHeld = Math.max(0, amountPaid) + Math.max(0, availableDepositBalance);
  const defaultOneNightClaim =
    totalFundsHeld > 0 ? Math.min(oneNightRate, totalFundsHeld) : oneNightRate;

  const [penaltyMode, setPenaltyMode] = useState<PenaltyMode>(() =>
    totalFundsHeld > 0 ? 'ONE_NIGHT' : 'WAIVE'
  );
  const [customAmountStr, setCustomAmountStr] = useState<string>(String(defaultOneNightClaim || 0));
  const [paymentMethod, setPaymentMethod] = useState<string>(() =>
    availableDepositBalance > 0 && amountPaid <= 0 ? 'DEPOSIT' : 'AUTO'
  );
  const [reason, setReason] = useState<string>(QUICK_REASONS[0]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const held = Math.max(0, amountPaid) + Math.max(0, availableDepositBalance);
      setPenaltyMode(held > 0 ? 'ONE_NIGHT' : 'WAIVE');
      setCustomAmountStr(String(held > 0 ? Math.min(oneNightRate, held) : oneNightRate));
      setPaymentMethod(availableDepositBalance > 0 && amountPaid <= 0 ? 'DEPOSIT' : 'AUTO');
      setReason(QUICK_REASONS[0]);
      setErrorMsg(null);
    }
  }, [isOpen, amountPaid, availableDepositBalance, oneNightRate]);

  if (!isOpen) return null;

  const effectivePenaltyAmount = (() => {
    if (penaltyMode === 'WAIVE') return 0;
    if (penaltyMode === 'ONE_NIGHT') return defaultOneNightClaim;
    if (penaltyMode === 'FULL_PAID') return totalFundsHeld > 0 ? totalFundsHeld : totalPrice;
    const parsed = Math.round(Number(String(customAmountStr).replace(/[^0-9]/g, '')) || 0);
    return Math.max(0, parsed);
  })();

  const handleConfirm = async () => {
    if (penaltyMode === 'CUSTOM' && effectivePenaltyAmount <= 0) {
      setErrorMsg('Masukkan nominal penalti lebih dari Rp 0, atau pilih opsi Tanpa Penalti.');
      return;
    }

    try {
      setSubmitting(true);
      setErrorMsg(null);

      const res = await authFetch(`/api/reservations/${reservationId}/no-show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          penalty_mode: penaltyMode,
          penalty_amount: effectivePenaltyAmount,
          payment_method: paymentMethod,
          reason: reason.trim() || QUICK_REASONS[0],
          actor_name: actorName,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || json?.status === 'ERROR') {
        throw new Error(json?.message || 'Gagal memproses status No-Show.');
      }

      onSuccess(json?.data);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Terjadi kesalahan saat menandai No-Show.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-900 via-amber-800 to-stone-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center">
              <UserX className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Tandai Tamu No-Show (Tidak Hadir)</h3>
              <p className="text-[11px] text-amber-200/90 font-mono">
                {bid} • {roomNumber ? `Kamar ${roomNumber}` : roomTypeName || 'Kamar'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="text-amber-200 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto text-xs">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Ringkasan Reservasi & Keuangan */}
          <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-stone-500">Nama Tamu</span>
              <span className="font-bold text-stone-900">{guestName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-500">Jadwal Menginap</span>
              <span className="font-semibold text-stone-800">
                {String(checkIn || '').slice(0, 10)} s/d {String(checkOut || '').slice(0, 10)} ({nights} malam)
              </span>
            </div>
            <div className="border-t border-stone-200/80 pt-2 grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-lg bg-white border border-stone-200/70">
                <div className="text-[10px] text-stone-500">Total Tagihan</div>
                <div className="font-bold text-stone-900 mt-0.5">
                  Rp {totalPrice.toLocaleString('id-ID')}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-200/70">
                <div className="text-[10px] text-emerald-700">Pembayaran / DP</div>
                <div className="font-bold text-emerald-900 mt-0.5">
                  Rp {amountPaid.toLocaleString('id-ID')}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-teal-50/70 border border-teal-200/70">
                <div className="text-[10px] text-teal-700">Saldo Deposit</div>
                <div className="font-bold text-teal-900 mt-0.5">
                  Rp {availableDepositBalance.toLocaleString('id-ID')}
                </div>
              </div>
            </div>
          </div>

          {/* Pilihan Kebijakan Penalti No-Show */}
          <div className="space-y-2">
            <label className="block font-bold text-stone-800">
              Kebijakan Penalti &amp; Pemasukan No-Show:
            </label>

            {/* Opsi 1: Klaim Penalti 1 Malam */}
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${
                penaltyMode === 'ONE_NIGHT'
                  ? 'bg-amber-50/90 border-amber-400 ring-1 ring-amber-400'
                  : 'bg-white border-stone-200 hover:bg-stone-50'
              }`}
            >
              <input
                type="radio"
                name="no_show_penalty_mode"
                checked={penaltyMode === 'ONE_NIGHT'}
                onChange={() => setPenaltyMode('ONE_NIGHT')}
                className="mt-0.5 accent-amber-700"
              />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-stone-900">
                    Klaim Penalti 1 Malam Pertama (Standar Hotel)
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                    + Rp {defaultOneNightClaim.toLocaleString('id-ID')}
                  </span>
                </div>
                <p className="text-[11px] text-stone-600 mt-0.5">
                  Mengakui biaya 1 malam pertama sebagai Pendapatan Penalti No-Show di Laporan Pemasukan &amp; Laba Rugi.
                </p>
              </div>
            </label>

            {/* Opsi 2: Klaim Seluruh DP / Pembayaran Masuk */}
            {totalFundsHeld > 0 && (
              <label
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${
                  penaltyMode === 'FULL_PAID'
                    ? 'bg-amber-50/90 border-amber-400 ring-1 ring-amber-400'
                    : 'bg-white border-stone-200 hover:bg-stone-50'
                }`}
              >
                <input
                  type="radio"
                  name="no_show_penalty_mode"
                  checked={penaltyMode === 'FULL_PAID'}
                  onChange={() => setPenaltyMode('FULL_PAID')}
                  className="mt-0.5 accent-amber-700"
                />
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-stone-900">
                      Klaim Seluruh DP / Dana Masuk (100% Hangus / Non-Refundable)
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                      + Rp {totalFundsHeld.toLocaleString('id-ID')}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-600 mt-0.5">
                    Seluruh pembayaran / deposit yang telah diterima hangus dan dibukukan 100% sebagai Pendapatan Hotel.
                  </p>
                </div>
              </label>
            )}

            {/* Opsi 3: Nominal Kustom */}
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${
                penaltyMode === 'CUSTOM'
                  ? 'bg-amber-50/90 border-amber-400 ring-1 ring-amber-400'
                  : 'bg-white border-stone-200 hover:bg-stone-50'
              }`}
            >
              <input
                type="radio"
                name="no_show_penalty_mode"
                checked={penaltyMode === 'CUSTOM'}
                onChange={() => setPenaltyMode('CUSTOM')}
                className="mt-0.5 accent-amber-700"
              />
              <div className="flex-1 space-y-2">
                <div className="font-bold text-stone-900">Nominal Penalti Kustom</div>
                {penaltyMode === 'CUSTOM' && (
                  <div className="flex items-center gap-2">
                    <span className="text-stone-500 font-bold">Rp</span>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={customAmountStr}
                      onChange={(e) => setCustomAmountStr(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      placeholder="Masukkan nominal penalti..."
                    />
                  </div>
                )}
              </div>
            </label>

            {/* Opsi 4: Tanpa Penalti (Waive / Non-Guaranteed) */}
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-all ${
                penaltyMode === 'WAIVE'
                  ? 'bg-stone-100 border-stone-400 ring-1 ring-stone-400'
                  : 'bg-white border-stone-200 hover:bg-stone-50'
              }`}
            >
              <input
                type="radio"
                name="no_show_penalty_mode"
                checked={penaltyMode === 'WAIVE'}
                onChange={() => setPenaltyMode('WAIVE')}
                className="mt-0.5 accent-stone-700"
              />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-stone-900">
                    Tanpa Penalti / Bebaskan Biaya (Rp 0)
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-stone-200 text-stone-700">
                    Rp 0
                  </span>
                </div>
                <p className="text-[11px] text-stone-600 mt-0.5">
                  Cocok untuk reservasi belum bayar (*Pay at Hotel*) atau pembebasan penalti kebijakan khusus.
                </p>
              </div>
            </label>
          </div>

          {/* Metode Sumber Dana Penalti (jika ada penalti > 0) */}
          {effectivePenaltyAmount > 0 && (
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                  <Banknote className="w-4 h-4 text-emerald-700" />
                  <span>Metode Pencatatan Pemasukan Penalti:</span>
                </span>
                <span className="font-extrabold text-emerald-800">
                  Rp {effectivePenaltyAmount.toLocaleString('id-ID')}
                </span>
              </div>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-emerald-300 bg-white text-stone-800 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="AUTO">Otomatis (Sesuai Metode Pembayaran DP Tamu)</option>
                {availableDepositBalance > 0 && (
                  <option value="DEPOSIT">
                    Potong dari Saldo Deposit Kamar (Tersedia Rp{' '}
                    {availableDepositBalance.toLocaleString('id-ID')})
                  </option>
                )}
                <option value="CASH">Tunai (Cash FO)</option>
                <option value="TRANSFER">Transfer Bank</option>
                <option value="QRIS">QRIS / E-Wallet</option>
                <option value="DEBIT_CARD">Kartu Debit / EDC</option>
                <option value="CREDIT_CARD">Kartu Kredit</option>
              </select>
            </div>
          )}

          {/* Alasan / Catatan No-Show */}
          <div className="space-y-1.5">
            <label className="block font-bold text-stone-800">Catatan / Alasan No-Show:</label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REASONS.map((qr) => (
                <button
                  key={qr}
                  type="button"
                  onClick={() => setReason(qr)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer ${
                    reason === qr
                      ? 'bg-amber-100 border-amber-400 text-amber-950'
                      : 'bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  {qr}
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Tuliskan keterangan No-Show..."
              className="w-full px-3 py-2 rounded-xl border border-stone-300 text-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-600"
            />
          </div>

          {/* Info Pelepasan Inventori */}
          <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Pelepasan Kamar Otomatis:</strong> Kamar{' '}
              <strong>{roomNumber || roomTypeName || ''}</strong> akan otomatis dilepas dari blokir
              inventori dan kembali berstatus <strong>Vacant Clean</strong> agar siap dijual kembali.
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-semibold text-xs transition-colors cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>
              {submitting
                ? 'Memproses No-Show...'
                : effectivePenaltyAmount > 0
                ? `Konfirmasi No-Show & Klaim Rp ${effectivePenaltyAmount.toLocaleString('id-ID')}`
                : 'Konfirmasi Tamu No-Show'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
