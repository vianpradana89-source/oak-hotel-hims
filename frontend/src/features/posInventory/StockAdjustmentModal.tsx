/**
 * OAK HIMS — MP-04B Stock Adjustment Modal
 * Form Penyesuaian Stok (IN / OUT) dengan proteksi saldo non-negatif
 */

import { useState, useEffect, useMemo, type FormEvent } from 'react';
import { Settings, Pencil, Trash2, Plus, Check, X, RotateCcw } from 'lucide-react';
import {
  submitStockAdjustment,
  fetchStockAdjustmentReasons,
  saveStockAdjustmentReasons,
} from './posInventoryApi';
import {
  STOCK_ADJUSTMENT_REASONS,
  type StockLocation,
  type StockAdjustmentReasonCode,
  type StockAdjustmentReasonOption,
} from './posInventoryTypes';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  propertyId: number;
  locations?: StockLocation[];
  initialItem?: {
    product_id: number;
    product_name: string;
    location_id: number;
    location_name: string;
    current_quantity: string;
    base_unit_code: string;
  } | null;
  onSuccess: () => void;
}

function formatQty(value: number | string): string {
  const num = typeof value === 'string' ? parseFloat(value) || 0 : value || 0;
  return num.toLocaleString('id-ID', { maximumFractionDigits: 3 });
}

function getLocalStorageReasonsKey(propertyId: number): string {
  return `oak_stock_adjustment_reasons_prop_${propertyId || 1}`;
}

export default function StockAdjustmentModal({
  isOpen,
  onClose,
  propertyId,
  initialItem,
  onSuccess,
}: Props) {
  const [adjustmentType, setAdjustmentType] = useState<'OUT' | 'IN'>('OUT');
  const [reasonsList, setReasonsList] = useState<StockAdjustmentReasonOption[]>(STOCK_ADJUSTMENT_REASONS);
  const [reasonCode, setReasonCode] = useState<StockAdjustmentReasonCode>('RUSAK');
  const [quantityStr, setQuantityStr] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Settings panel state for managing adjustment reasons
  const [showReasonsSettings, setShowReasonsSettings] = useState<boolean>(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editCodeDraft, setEditCodeDraft] = useState<string>('');
  const [editLabelDraft, setEditLabelDraft] = useState<string>('');
  const [newCodeDraft, setNewCodeDraft] = useState<string>('');
  const [newLabelDraft, setNewLabelDraft] = useState<string>('');
  const [savingReasons, setSavingReasons] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    setAdjustmentType('OUT');
    setQuantityStr('');
    setNotes('');
    setErrorMsg(null);
    setShowReasonsSettings(false);
    setEditingIndex(null);
    setNewCodeDraft('');
    setNewLabelDraft('');

    // Load from localStorage first for instant UI
    let initialReasons = STOCK_ADJUSTMENT_REASONS;
    try {
      const cached = localStorage.getItem(getLocalStorageReasonsKey(propertyId));
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          initialReasons = parsed;
        }
      }
    } catch {
      // ignore storage error
    }
    setReasonsList(initialReasons);
    setReasonCode(initialReasons[0]?.code || 'RUSAK');

    // Sync from backend database
    let active = true;
    fetchStockAdjustmentReasons(propertyId)
      .then((remoteReasons) => {
        if (!active) return;
        if (Array.isArray(remoteReasons) && remoteReasons.length > 0) {
          setReasonsList(remoteReasons);
          setReasonCode((prev) =>
            remoteReasons.some((r) => r.code === prev) ? prev : remoteReasons[0].code
          );
          try {
            localStorage.setItem(getLocalStorageReasonsKey(propertyId), JSON.stringify(remoteReasons));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {
        // fallback to cached/default
      });

    return () => {
      active = false;
    };
  }, [isOpen, propertyId]);

  const persistReasonsList = async (nextList: StockAdjustmentReasonOption[]) => {
    setReasonsList(nextList);
    if (!nextList.some((r) => r.code === reasonCode) && nextList.length > 0) {
      setReasonCode(nextList[0].code);
    }
    try {
      localStorage.setItem(getLocalStorageReasonsKey(propertyId), JSON.stringify(nextList));
    } catch {
      // ignore
    }
    setSavingReasons(true);
    try {
      const saved = await saveStockAdjustmentReasons(propertyId, nextList);
      if (Array.isArray(saved) && saved.length > 0) {
        setReasonsList(saved);
        try {
          localStorage.setItem(getLocalStorageReasonsKey(propertyId), JSON.stringify(saved));
        } catch {
          // ignore
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan pengaturan alasan penyesuaian');
    } finally {
      setSavingReasons(false);
    }
  };

  const handleStartEditReason = (idx: number) => {
    const target = reasonsList[idx];
    if (!target) return;
    setEditingIndex(idx);
    setEditCodeDraft(target.code);
    setEditLabelDraft(target.label);
  };

  const handleSaveEditReason = async (idx: number) => {
    const cleanCode = editCodeDraft
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    const cleanLabel = editLabelDraft.trim();
    if (!cleanCode || !cleanLabel) {
      setErrorMsg('Kode dan Keterangan alasan wajib diisi.');
      return;
    }
    if (reasonsList.some((r, i) => i !== idx && r.code === cleanCode)) {
      setErrorMsg(`Kode alasan "${cleanCode}" sudah ada.`);
      return;
    }
    const prevCode = reasonsList[idx]?.code;
    const nextList = reasonsList.map((r, i) => (i === idx ? { code: cleanCode, label: cleanLabel } : r));
    setEditingIndex(null);
    if (reasonCode === prevCode) {
      setReasonCode(cleanCode);
    }
    await persistReasonsList(nextList);
  };

  const handleDeleteReason = async (idx: number) => {
    if (reasonsList.length <= 1) {
      setErrorMsg('Minimal harus tersisa 1 alasan penyesuaian.');
      return;
    }
    const target = reasonsList[idx];
    if (!target) return;
    const nextList = reasonsList.filter((_, i) => i !== idx);
    if (editingIndex === idx) setEditingIndex(null);
    await persistReasonsList(nextList);
  };

  const handleAddReason = async () => {
    const cleanCode = newCodeDraft
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    const cleanLabel = newLabelDraft.trim();
    if (!cleanCode || !cleanLabel) {
      setErrorMsg('Isi Kode (cth: RUSAK) dan Keterangan alasan terlebih dahulu.');
      return;
    }
    if (reasonsList.some((r) => r.code === cleanCode)) {
      setErrorMsg(`Kode alasan "${cleanCode}" sudah terdaftar.`);
      return;
    }
    const nextList = [...reasonsList, { code: cleanCode, label: cleanLabel }];
    setNewCodeDraft('');
    setNewLabelDraft('');
    setReasonCode(cleanCode);
    await persistReasonsList(nextList);
  };

  const handleResetDefaultReasons = async () => {
    setEditingIndex(null);
    await persistReasonsList(STOCK_ADJUSTMENT_REASONS);
  };

  const currentBalance = initialItem ? parseFloat(initialItem.current_quantity || '0') : 0;
  const inputQuantity = parseFloat(quantityStr) || 0;

  const nextBalance = useMemo(() => {
    if (adjustmentType === 'IN') {
      return currentBalance + inputQuantity;
    } else {
      return currentBalance - inputQuantity;
    }
  }, [adjustmentType, currentBalance, inputQuantity]);

  const isInsufficient = adjustmentType === 'OUT' && inputQuantity > currentBalance;
  const isInvalidQuantity = inputQuantity <= 0 || isNaN(inputQuantity);

  if (!isOpen || !initialItem) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isInvalidQuantity) {
      setErrorMsg('Kuantitas penyesuaian harus lebih besar dari 0');
      return;
    }
    if (isInsufficient) {
      setErrorMsg(`Saldo tidak mencukupi untuk penyesuaian keluar. Maksimal stok tercatat tersedia: ${formatQty(currentBalance)} ${initialItem.base_unit_code}`);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    const operationKey = `adj-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    const selectedReasonObj = reasonsList.find((r) => r.code === reasonCode);

    try {
      await submitStockAdjustment({
        property_id: propertyId,
        product_id: initialItem.product_id,
        location_id: initialItem.location_id,
        adjustment_type: adjustmentType,
        reason_code: reasonCode,
        reason_label: selectedReasonObj?.label,
        quantity: quantityStr.trim() || String(inputQuantity),
        operation_key: operationKey,
        notes: notes.trim() || undefined,
      });

      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan penyesuaian stok');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[92vh] border border-gray-200 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-[#1b4332] text-white flex items-center justify-between shrink-0">
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-[#d4af37]">
              Penyesuaian Stok Persediaan
            </div>
            <h3 className="text-base font-extrabold text-white mt-0.5">
              {initialItem.product_name}
            </h3>
            <div className="text-xs text-white/70">
              Lokasi: {initialItem.location_name}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Tutup"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center justify-between">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="font-bold hover:text-rose-900 ml-2"
              >
                ✕
              </button>
            </div>
          )}

          {/* Current Balance Display */}
          <div className="p-3 bg-[#faf9f5] rounded-xl border border-gray-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-600">Stok Tercatat Saat Ini:</span>
            <span className="text-sm font-black text-gray-900">
              {formatQty(currentBalance)} {initialItem.base_unit_code}
            </span>
          </div>

          {/* Adjustment Direction Toggle */}
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">
              Arah Penyesuaian
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustmentType('OUT')}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  adjustmentType === 'OUT'
                    ? 'bg-rose-50 border-rose-400 text-rose-800 shadow-2xs'
                    : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                Stok Keluar (Pengurangan)
              </button>
              <button
                type="button"
                onClick={() => setAdjustmentType('IN')}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  adjustmentType === 'IN'
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-800 shadow-2xs'
                    : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                Stok Masuk (Penambahan)
              </button>
            </div>
          </div>

          {/* Reason Code Selection + Settings Icon */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-bold text-gray-700">
                Alasan Penyesuaian
              </label>
              <button
                type="button"
                onClick={() => setShowReasonsSettings((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  showReasonsSettings
                    ? 'bg-[#1b4332] text-white border-[#1b4332]'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100 hover:text-gray-900'
                }`}
                title="Kelola daftar alasan penyesuaian (Edit, Hapus, atau Tambah alasan baru)"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>{showReasonsSettings ? 'Tutup Pengaturan' : 'Kelola Alasan'}</span>
              </button>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value as StockAdjustmentReasonCode)}
                className="flex-1 px-3 py-2 text-xs border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
              >
                {reasonsList.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.code} — {r.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowReasonsSettings((prev) => !prev)}
                aria-label="Pengaturan alasan penyesuaian"
                title="Klik untuk mengedit atau menghapus alasan penyesuaian"
                className={`p-2 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                  showReasonsSettings
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                    : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>

            {/* Panel Pengaturan Alasan Penyesuaian (Edit / Hapus / Tambah) */}
            {showReasonsSettings && (
              <div className="mt-2.5 p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-2.5 animate-in fade-in duration-150">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-stone-700 uppercase tracking-wider">
                    Pengaturan Daftar Alasan Penyesuaian ({reasonsList.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleResetDefaultReasons}
                    disabled={savingReasons}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-500 hover:text-stone-800 cursor-pointer disabled:opacity-50"
                    title="Kembalikan ke daftar alasan bawaan"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Default</span>
                  </button>
                </div>

                {/* Daftar Alasan Saat Ini */}
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {reasonsList.map((item, idx) => {
                    const isEditing = editingIndex === idx;
                    return (
                      <div
                        key={`${item.code}-${idx}`}
                        className="p-2 rounded-lg bg-white border border-stone-200 flex items-center justify-between gap-2 text-xs"
                      >
                        {isEditing ? (
                          <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
                            <input
                              type="text"
                              value={editCodeDraft}
                              onChange={(e) => setEditCodeDraft(e.target.value.toUpperCase())}
                              placeholder="KODE"
                              className="w-full sm:w-28 px-2 py-1 text-xs font-mono font-bold border border-stone-300 rounded bg-stone-50 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                            />
                            <input
                              type="text"
                              value={editLabelDraft}
                              onChange={(e) => setEditLabelDraft(e.target.value)}
                              placeholder="Keterangan alasan..."
                              className="flex-1 px-2 py-1 text-xs border border-stone-300 rounded bg-stone-50 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                            />
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleSaveEditReason(idx)}
                                disabled={savingReasons}
                                className="p-1.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                                title="Simpan perubahan"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingIndex(null)}
                                className="p-1.5 rounded bg-stone-200 hover:bg-stone-300 text-stone-700 cursor-pointer"
                                title="Batal edit"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0 flex-1">
                              <span className="font-mono font-bold text-stone-900">{item.code}</span>
                              <span className="text-stone-400 mx-1.5">—</span>
                              <span className="text-stone-700">{item.label}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditReason(idx)}
                                disabled={savingReasons}
                                className="p-1.5 rounded text-stone-500 hover:text-emerald-800 hover:bg-emerald-50 transition-colors cursor-pointer"
                                title="Ganti / Edit alasan ini"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteReason(idx)}
                                disabled={savingReasons || reasonsList.length <= 1}
                                className="p-1.5 rounded text-stone-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-30"
                                title="Hapus alasan ini"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Form Tambah Alasan Baru */}
                <div className="pt-2 border-t border-stone-200/80 flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
                  <input
                    type="text"
                    value={newCodeDraft}
                    onChange={(e) => setNewCodeDraft(e.target.value.toUpperCase())}
                    placeholder="Kode baru (cth: RUSAK)"
                    className="w-full sm:w-32 px-2.5 py-1.5 text-xs font-mono border border-stone-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  />
                  <input
                    type="text"
                    value={newLabelDraft}
                    onChange={(e) => setNewLabelDraft(e.target.value)}
                    placeholder="Keterangan alasan baru..."
                    className="flex-1 px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddReason()}
                    disabled={savingReasons}
                    className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#1b4332] hover:bg-[#2d6a4f] text-white text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Quantity Input */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-gray-700">
                Kuantitas ({initialItem.base_unit_code})
              </label>
              {adjustmentType === 'OUT' && (
                <span className="text-[11px] text-gray-400">
                  Maks: {formatQty(currentBalance)}
                </span>
              )}
            </div>
            <input
              type="number"
              step="any"
              min="0.001"
              placeholder="Contoh: 1"
              value={quantityStr}
              onChange={(e) => setQuantityStr(e.target.value)}
              className={`w-full px-3 py-2 text-sm border rounded-xl bg-white focus:outline-none focus:ring-2 ${
                isInsufficient
                  ? 'border-rose-400 focus:ring-rose-500'
                  : 'border-gray-300 focus:ring-emerald-700'
              }`}
              required
            />
            {isInsufficient && (
              <p className="text-[11px] text-rose-600 mt-1 font-semibold">
                ⚠ Saldo tidak mencukupi! Penyesuaian keluar tidak boleh melebihi stok tercatat saat ini ({formatQty(currentBalance)}).
              </p>
            )}
          </div>

          {/* Live Projected Balance Preview */}
          {!isInvalidQuantity && (
            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 flex items-center justify-between text-xs">
              <span className="text-gray-500 font-medium">Estimasi Saldo Setelahnya:</span>
              <span
                className={`font-black text-sm ${
                  nextBalance < 0 ? 'text-rose-600' : 'text-emerald-800'
                }`}
              >
                {formatQty(nextBalance)} {initialItem.base_unit_code}
              </span>
            </div>
          )}

          {/* Notes Input */}
          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">
              Catatan / Keterangan (Opsional)
            </label>
            <textarea
              rows={2}
              placeholder="Tuliskan nomor berita acara, kondisi barang, dll..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700 resize-none"
            />
          </div>

          {/* Modal Actions */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-gray-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || isInsufficient || isInvalidQuantity}
              className="px-5 py-2 bg-[#1b4332] hover:bg-[#2d6a4f] text-white text-xs font-bold rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              {submitting ? (
                <>
                  <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Menyimpan...</span>
                </>
              ) : (
                <span>Simpan Penyesuaian</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
