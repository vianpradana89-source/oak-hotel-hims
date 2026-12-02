import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Modal } from '../../design-system/Modal';
import { useAuth } from '../auth/AuthContext';
import { getDepositGuaranteeCapabilities } from './depositCapabilities';
import {
  depositApi, identityCustodyApi,
  type Deposit, type DepositBalance, type DepositPurpose, type IdentityCustodyRecord,
  type GuaranteeScope,
} from './depositApi';
import {
  getGuaranteeScope,
  selectActionableRoomDeposit,
  selectUnapplyActionableRoomDeposit,
  selectActionableRoomCustody,
  selectActionableGroupDeposit,
  selectActionableGroupCustody,
  summarizeDepositBalances,
  canShowCreateChooser,
  canCreateGroupDeposit,
  canCreateGroupCustody,
  hasUnresolvedGroupGuarantee,
  hasUnresolvedRoomGuarantee,
  deriveGuaranteeLoadStatus,
  isCurrentGuaranteeRequest,
  type GuaranteeLoadStatus,
} from './guaranteeScopePolicy';

const PAYMENT_METHODS = [
  { value: 'CASH', label: 'Tunai' },
  { value: 'TRANSFER', label: 'Transfer Bank' },
  { value: 'QRIS', label: 'QRIS' },
  { value: 'DEBIT_CARD', label: 'Kartu Debit' },
  { value: 'CREDIT_CARD', label: 'Kartu Kredit' },
];

const DOC_TYPES = [
  { value: 'KTP', label: 'KTP' },
  { value: 'SIM', label: 'SIM' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'OTHER', label: 'Lainnya' },
];

// DEPOSIT-PURPOSE-PHASE-A: purpose choices + human labels.
// null/undefined = LEGACY / belum terklasifikasi (baris lama, hanya untuk tampilan).
const PURPOSE_OPTIONS: Array<{ value: DepositPurpose; label: string; hint: string }> = [
  { value: 'SECURITY_DEPOSIT', label: 'Jaminan', hint: 'Custody. Dikembalikan setelah check-out, tidak mengurangi tagihan.' },
];

function purposeLabel(p: DepositPurpose | null | undefined): string {
  if (p === 'ADVANCE_PAYMENT') return 'Uang Muka / DP';
  if (p === 'SECURITY_DEPOSIT') return 'Jaminan';
  return 'Belum Terklasifikasi / Legacy';
}

function eventTypeLabel(t: string) {
  return { RECEIVED: 'Diterima', APPLY: 'Digunakan', REFUND: 'Dikembalikan', REVERSAL: 'Dibatalkan', UNAPPLY: 'Penggunaan Dibatalkan' }[t] || t;
}

function fmtRp(v: number | string | undefined) {
  const n = Number(v || 0);
  return `Rp ${(isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

function fmtDt(s: string | undefined | null) {
  if (!s) return '-';
  try { return new Date(s).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  catch { return s; }
}

function uid() { return `dep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }

function statusBadge(s: string) {
  const m: Record<string, string> = {
    RECEIVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    PARTIALLY_USED: 'bg-amber-50 text-amber-700 border-amber-200',
    CLOSED: 'bg-stone-100 text-stone-500 border-stone-200',
    CANCELLED: 'bg-red-50 text-red-600 border-red-200',
    SUCCESS: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    FAILED: 'bg-red-50 text-red-600 border-red-200',
  };
  const l: Record<string, string> = {
    RECEIVED: 'Diterima', PARTIALLY_USED: 'Sebagian', CLOSED: 'Selesai',
    CANCELLED: 'Dibatalkan', SUCCESS: 'Berhasil', FAILED: 'Gagal',
  };
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold border ${m[s] || 'bg-stone-50 text-stone-500 border-stone-200'}`}>
      {l[s] || s}
    </span>
  );
}

function deriveStatus(d: Deposit[], c: IdentityCustodyRecord[]): string {
  const held = c.some(x => x.status === 'HELD');
  const active = d.filter(x => x.status !== 'CANCELLED');
  const hasDeposit = active.length > 0;
  if (hasDeposit && held) return 'Deposit + Identitas';
  if (hasDeposit) return 'Deposit Aktif';
  if (held) return 'Identitas Ditahan';
  return 'Belum Ada';
}

interface Props {
  reservationId: number;
  propertyId: number;
  reservationStatus: string;
  remainingBalance: number;
  compact?: boolean;
  onRefresh?: () => void;
  isMultiRoomBooking?: boolean;
  siblingReservations?: any[];
  refreshTrigger?: number | string;
  /** Reports guarantee state (load status + unresolved flags) upward so the parent
   * drawer can surface close-warnings without re-fetching.
   * Emits `{status:'loading',...}` immediately on mount/switch, then the canonical
   * state after data loads — parent must not treat loading/error as settled. */
  onGuaranteeStateChange?: (state: {
    status: GuaranteeLoadStatus;
    roomUnresolved: boolean;
    groupUnresolved: boolean;
  }) => void;
}

export default function DepositGuaranteeSection({
  reservationId, propertyId, reservationStatus, remainingBalance, compact, onRefresh,
  isMultiRoomBooking = false,
  siblingReservations = [],
  refreshTrigger,
  onGuaranteeStateChange,
}: Props) {
  const { user } = useAuth();
  const capabilities = useMemo(() => getDepositGuaranteeCapabilities(user?.role), [user?.role]);
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [custody, setCustody] = useState<IdentityCustodyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // Tracks which reservation+property the SUCCESSFUL deposit/custody data belongs to.
  // Prevents stale-response race: if A's response arrives after switching to B,
  // the source key from A will NOT match B, so READY is never emitted for B using A's data.
  const [loadedSourceKey, setLoadedSourceKey] = useState<string | null>(null);
  // Monotonic request-sequence ref. Guards against stale async responses from
  // a previous reservation/property request overwriting current state.
  const loadRequestSeqRef = useRef(0);

  const currentSourceKey = `${propertyId}:${reservationId}`;

  const loadData = useCallback(async (silent = false) => {
    const requestSourceKey = `${propertyId}:${reservationId}`;
    // Atomically claim this as the latest request. Stale responses from prior
    // requests can identify themselves by comparing their id against this ref.
    const requestId = ++loadRequestSeqRef.current;
    if (!silent) {
      setLoading(true);
      setLoadedSourceKey(null); // invalidate before new fetch starts
    }
    setLoadError(false);
    try {
      const [dep, cust] = await Promise.all([
        depositApi.list(reservationId, propertyId).catch(() => null),
        identityCustodyApi.list(reservationId, propertyId).catch(() => null),
      ]);
      // STALE-RESPONSE GUARD: a newer request has already started. Discard —
      // this response has ZERO authority over current state (data OR error).
      if (!isCurrentGuaranteeRequest(requestId, loadRequestSeqRef.current)) return;
      if (dep === null || cust === null) {
        if (!silent) setLoadError(true);
        return;
      }
      setDeposits(dep);
      setCustody(cust);
      setLoadedSourceKey(requestSourceKey);
    } finally {
      // STALE-FINALLY GUARD: only the latest request may flip loading off,
      // so a stale request cannot cancel a newer request's in-flight state.
      if (isCurrentGuaranteeRequest(requestId, loadRequestSeqRef.current)) setLoading(false);
    }
  }, [reservationId, propertyId]);

  useEffect(() => { loadData(false); }, [loadData]);

  useEffect(() => {
    if (refreshTrigger !== undefined && loadedSourceKey === currentSourceKey) {
      void loadData(true);
    }
  }, [refreshTrigger, loadedSourceKey, currentSourceKey, loadData]);

  // ─── Scope-aware helpers (Blocker 1 & 2 fixes) ───
  // Deterministic actionable deposit: first non-group, active (non-CANCELLED/CLOSED) record.
  // This is order-independent of group deposits and excludes BOOKING_GROUP from actions.
  // The SAME record is used for visibility, amount/balance calculation, and mutation API.
  const actionableRoomDeposit = selectActionableRoomDeposit(deposits);
  // DEPOSIT-PURPOSE-PHASE-B: dedicated UNAPPLY target. Unlike actionableRoomDeposit,
  // it MAY return a CLOSED deposit (fully-used ADVANCE_PAYMENT) as long as it still
  // has applied > 0. This is the ONLY selector wired to the UNAPPLY button/modal.
  const unapplyActionableRoomDeposit = selectUnapplyActionableRoomDeposit(deposits);
  const actionableRoomCustody = selectActionableRoomCustody(custody);
  const actionableGroupDeposit = selectActionableGroupDeposit(deposits);
  const actionableGroupCustody = selectActionableGroupCustody(custody);
  const guaranteeScope: GuaranteeScope = getGuaranteeScope(isMultiRoomBooking);

  // Creation gating: category-specific, not global
  const canShowChooser = canShowCreateChooser(isMultiRoomBooking, deposits, custody);
  const groupDepositBlocked = !canCreateGroupDeposit(isMultiRoomBooking, deposits);
  const groupCustodyBlocked = !canCreateGroupCustody(isMultiRoomBooking, custody);

  // DISPLAY-ONLY aggregate summary: includes both BOOKING_GROUP + ROOM_RESERVATION
  // non-CANCELLED rows. Mutation target remains exclusively actionableRoomDeposit.
  const balance: DepositBalance = summarizeDepositBalances(deposits);
  const guaranteeStatus = deriveStatus(deposits, custody);
  // For compact mode fallback display of held identity
  const heldIdentity = actionableRoomCustody || custody.find(c => c.status === 'HELD');
  const isClosed = ['CHECKED_OUT', 'CANCELLED'].includes(reservationStatus);

  const [showChooser, setShowChooser] = useState(false);
  const [showReceive, setShowReceive] = useState(false);
  const [showApply, setShowApply] = useState(false);
  const [showGroupApply, setShowGroupApply] = useState(false);
  const [showUnapply, setShowUnapply] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  const [showGroupRefund, setShowGroupRefund] = useState(false);
  const [showReverse, setShowReverse] = useState(false);
  const [showHoldId, setShowHoldId] = useState(false);
  const [showReturnId, setShowReturnId] = useState(false);
  const [showGroupReturnId, setShowGroupReturnId] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshAll = async () => { await loadData(); onRefresh?.(); };

  // Report guarantee state upward (tri-state status prevents false "settled" on load/error).
  // READY is emitted ONLY when loading is done, no error occurred, AND the successful
  // data belongs to the CURRENT reservation+property. The request-sequence ref ensures
  // stale async responses from a previous reservation cannot mutate state; the source
  // key ensures the committed data is authoritative for the current reservation.
  useEffect(() => {
    if (!onGuaranteeStateChange) return;
    const sourceMatches = loadedSourceKey === currentSourceKey;
    const status = deriveGuaranteeLoadStatus({ loading, loadError, sourceMatches });
    if (status === 'ready') {
      onGuaranteeStateChange({
        status: 'ready',
        roomUnresolved: hasUnresolvedRoomGuarantee(deposits, custody),
        groupUnresolved: isMultiRoomBooking ? hasUnresolvedGroupGuarantee(deposits, custody) : false,
      });
    } else if (loadError) {
      onGuaranteeStateChange({ status: 'error', roomUnresolved: false, groupUnresolved: false });
    } else {
      // loading OR source key mismatch (stale response) — both map to 'loading' externally.
      onGuaranteeStateChange({ status: 'loading', roomUnresolved: false, groupUnresolved: false });
    }
  }, [deposits, custody, isMultiRoomBooking, loadError, loading, loadedSourceKey, currentSourceKey, onGuaranteeStateChange]);

  if (loading) {
    return (
      <div className={`bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden ${compact ? 'p-3' : 'p-4'}`}>
        <div className="text-xs font-bold uppercase tracking-wider text-stone-400 mb-2">Deposit & Jaminan</div>
        <div className="text-sm text-stone-400">Memuat...</div>
      </div>
    );
  }

  if (!capabilities.canViewSummary) return null;

  return (
    <>
      {compact ? (
        /* ───── COMPACT MODE: Summary + Held Warning + Add Guarantee Action ───── */
        <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
          <div className="p-3 flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Deposit & Jaminan</div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${guaranteeStatus === 'Belum Ada' ? 'bg-stone-300' : 'bg-emerald-500'}`} />
                <span className="text-xs font-semibold text-stone-800">{guaranteeStatus}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="text-right">
                <div className="text-[10px] text-stone-400">Saldo</div>
                <div className={`text-xs font-semibold ${balance.remaining > 0 ? 'text-emerald-600' : 'text-stone-400'}`}>
                  {fmtRp(balance.remaining)}
                </div>
              </div>
          {!isClosed && capabilities.canReceiveDeposit && canShowChooser && (
            <button
              type="button"
              onClick={() => { setError(null); setShowChooser(true); }}
              className="px-2 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold rounded-lg shadow-xs transition cursor-pointer flex items-center gap-1 shrink-0 ml-1"
              title="Tambah Jaminan"
            >
                  <span>+</span>
                  <span>Tambah Jaminan</span>
                </button>
              )}
            </div>
          </div>
          {heldIdentity && (
            <div className="mx-3 mb-3 px-2 py-1.5 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-amber-800">Identitas Ditahan:</span>
              <span className="text-[10px] text-amber-700">{heldIdentity.document_type}</span>
              {heldIdentity.document_number_masked && (
                <span className="text-[10px] text-amber-600 font-mono">{heldIdentity.document_number_masked}</span>
              )}
            </div>
          )}
          {error && <div className="px-3 py-1.5 bg-red-50 border-t border-red-100 text-[11px] text-red-600">{error}</div>}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="p-4 pb-3 border-b border-stone-100 flex items-center justify-between">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-stone-400">Deposit & Jaminan</div>
          <div className="mt-1 flex items-center gap-2">
            <span className={`inline-block w-2 h-2 rounded-full ${guaranteeStatus === 'Belum Ada' ? 'bg-stone-300' : 'bg-emerald-500'}`} />
            <span className="text-sm font-semibold text-stone-800">{guaranteeStatus}</span>
          </div>
        </div>
      </div>

      {/* Financial Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-stone-100">
        {[
          { label: 'Total Diterima', value: fmtRp(balance.effective_received), color: 'text-stone-900' },
          { label: 'Digunakan', value: fmtRp(balance.applied), color: 'text-emerald-700' },
          { label: 'Dikembalikan', value: fmtRp(balance.refunded), color: 'text-amber-700' },
          { label: 'Saldo Tersedia', value: fmtRp(balance.remaining), color: balance.remaining > 0 ? 'text-emerald-600 font-bold' : 'text-stone-400' },
        ].map((item, i) => (
          <div key={i} className="bg-white p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">{item.label}</div>
            <div className={`text-sm mt-0.5 font-semibold ${item.color}`}>{item.value}</div>
          </div>
        ))}
      </div>

      {/* Deposit History */}
      {deposits.length > 0 && (
        <div className="px-4 py-3 border-t border-stone-100">
          <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-2">Riwayat Deposit</div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {deposits.filter(d => d.status !== 'CANCELLED').map(d => (
              <div key={d.id} className="border border-stone-200 rounded-lg overflow-hidden">
                <div className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${
                  d.scope === 'BOOKING_GROUP' ? 'bg-violet-50 text-violet-700 border-b border-violet-200' : 'bg-emerald-50 text-emerald-700 border-b border-emerald-200'
                }`}>
                  {d.scope === 'BOOKING_GROUP' ? 'Deposit Grup' : 'Deposit Kamar'}
                </div>
                 <div className="px-3 py-2 bg-white space-y-1">
                   <div className="flex items-center justify-between text-xs">
                     <span className="text-stone-500">Jenis:</span>
                     <span className="font-semibold text-stone-700">{purposeLabel(d.purpose)}</span>
                   </div>
                   <div className="flex items-center justify-between text-xs">
                     <span className="text-stone-500">Status:</span>
                     <span className="font-semibold">{statusBadge(d.status)}</span>
                   </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
                    <div><span className="text-stone-400">Diterima:</span> <span className="font-semibold text-stone-700">{fmtRp(d.balance?.effective_received)}</span></div>
                    <div><span className="text-stone-400">Digunakan:</span> <span className="font-semibold text-emerald-700">{fmtRp(d.balance?.applied)}</span></div>
                    <div><span className="text-stone-400">Dikembalikan:</span> <span className="font-semibold text-amber-700">{fmtRp(d.balance?.refunded)}</span></div>
                    <div><span className="text-stone-400">Sisa:</span> <span className={`font-bold ${d.balance?.remaining > 0 ? 'text-emerald-600' : 'text-stone-500'}`}>{fmtRp(d.balance?.remaining)}</span></div>
                  </div>
                  {(d.events?.length ?? 0) > 0 && (
                    <div className="border-t border-stone-100 mt-1.5 pt-1.5 space-y-0.5">
                      {d.events.map(ev => (
                        <div key={ev.id} className="flex items-center justify-between text-[10px] py-0.5">
                          <div className="flex items-center gap-1.5">
                            {statusBadge(ev.event_type)}
                            <span className="text-stone-500">{eventTypeLabel(ev.event_type)}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`font-semibold ${ev.event_type === 'APPLY' ? 'text-emerald-700' : ev.event_type === 'REFUND' ? 'text-amber-700' : 'text-stone-900'}`}>
                              {ev.event_type === 'APPLY' ? '-' : '+'}{fmtRp(ev.amount)}
                            </span>
                            <span className="text-stone-400">{fmtDt(ev.created_at)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action Buttons */}
      {/* Note: canShowChooser controls only "+ Tambah Jaminan" visibility.
          Direct mutation actions (Apply/Refund/Reverse) are gated separately below. */}
      <div className="px-4 py-3 border-t border-stone-100 flex flex-wrap gap-2">
        {!isClosed && capabilities.canReceiveDeposit && canShowChooser && (
          <button onClick={() => { setError(null); setShowChooser(true); }}
            className="px-3 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 transition">
            + Tambah Jaminan
          </button>
        )}
        {/* DEPOSIT-PURPOSE-PHASE-A: "Gunakan ke Tagihan" (APPLY) is shown only for
            ADVANCE_PAYMENT or legacy (NULL purpose) deposits. SECURITY_DEPOSIT is
            custody-only and must never be applied to charges. */}
        {!isClosed && capabilities.canApplyDeposit && actionableRoomDeposit
          && actionableRoomDeposit.purpose !== 'SECURITY_DEPOSIT'
          && balance.remaining > 0 && remainingBalance > 0 && (
          <button onClick={() => { setError(null); setShowApply(true); }}
            className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 transition">
            Gunakan ke Tagihan
          </button>
        )}
        {/* DEPOSIT-PURPOSE-PHASE-B: "Batalkan Penggunaan DP" (UNAPPLY) is shown
            when the UNAPPLY target has a surviving applied amount > 0. This uses
            the dedicated selectUnapplyActionableRoomDeposit, which (unlike the
            active-state selector used by Apply/Refund/Reverse) also covers
            CLOSED deposits — the fully-used ADVANCE_PAYMENT use case. It
            reverses a prior DEPOSIT_APPLY back to remaining custody. */}
        {!isClosed && capabilities.canUnapplyDeposit && unapplyActionableRoomDeposit
          && (unapplyActionableRoomDeposit.balance?.applied ?? 0) > 0
          && (
          <button onClick={() => { setError(null); setShowUnapply(true); }}
            className="px-3 py-1.5 bg-stone-600 text-white text-xs font-semibold rounded-lg hover:bg-stone-700 transition">
            Batalkan Penggunaan DP
          </button>
        )}
        {capabilities.canRefundDeposit && actionableRoomDeposit && balance.remaining > 0 && (
          <button onClick={() => { setError(null); setShowRefund(true); }}
            className="px-3 py-1.5 bg-amber-500 text-white text-xs font-semibold rounded-lg hover:bg-amber-600 transition">
            Refund Deposit
          </button>
        )}
        {!isClosed && capabilities.canReverseDeposit && actionableRoomDeposit && actionableRoomDeposit.status === 'RECEIVED' && actionableRoomDeposit.events?.length === 1 && actionableRoomDeposit.events[0]?.event_type === 'RECEIVED' && (
          <button onClick={() => { setError(null); setShowReverse(true); }}
            className="px-3 py-1.5 bg-red-50 text-red-600 text-xs font-semibold rounded-lg hover:bg-red-100 border border-red-200 transition">
            Batalkan Penerimaan
          </button>
        )}
        {!isClosed &&
         capabilities.canApplyDeposit &&
         actionableGroupDeposit &&
         actionableGroupDeposit.purpose !== 'SECURITY_DEPOSIT' &&
         (actionableGroupDeposit.balance?.remaining ?? 0) > 0 && (
          <button onClick={() => { setError(null); setShowGroupApply(true); }}
            className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 transition cursor-pointer">
            Gunakan Deposit Grup ke Tagihan
          </button>
        )}
        {capabilities.canRefundDeposit &&
         actionableGroupDeposit &&
         actionableGroupDeposit.balance?.remaining > 0 && (
          <button onClick={() => { setError(null); setShowGroupRefund(true); }}
            className="px-3 py-1.5 bg-violet-600 text-white text-xs font-semibold rounded-lg hover:bg-violet-700 transition">
            Kembalikan Deposit Grup
          </button>
        )}
      </div>

      {/* Identity Section */}
      <div className="px-4 py-3 border-t border-stone-100">
        <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-2">Jaminan Identitas</div>

        {/* Room Custody */}
        {actionableRoomCustody && (
          <div className="mb-2 border border-amber-200 rounded-lg overflow-hidden">
            <div className="px-3 py-1.5 bg-amber-50 text-[10px] font-bold uppercase tracking-wider text-amber-700 border-b border-amber-200">
              KTP Kamar
            </div>
            <div className="p-3 bg-white">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-amber-800">Ditahan</span>
                  <span className="text-xs text-amber-700 ml-2">{actionableRoomCustody.document_type}</span>
                  {actionableRoomCustody.document_number_masked && (
                    <span className="text-xs text-amber-600 ml-1.5 font-mono">{actionableRoomCustody.document_number_masked}</span>
                  )}
                  {actionableRoomCustody.document_holder_name && (
                    <span className="text-xs text-stone-500 ml-2">milik {actionableRoomCustody.document_holder_name}</span>
                  )}
                </div>
                {capabilities.canReturnIdentity && (
                  <button onClick={() => { setError(null); setShowReturnId(true); }}
                    className="px-2.5 py-1 bg-blue-600 text-white text-xs font-semibold rounded-lg border border-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors">
                    Kembalikan
                  </button>
                )}
              </div>
              <div className="text-[10px] text-amber-600 mt-1.5">
                Diterima: {fmtDt(actionableRoomCustody.created_at)} • Oleh: {actionableRoomCustody.received_by}
              </div>
            </div>
          </div>
        )}

        {/* Group Custody */}
        {actionableGroupCustody && (
          <div className="mb-2 border border-violet-200 rounded-lg overflow-hidden">
            <div className="px-3 py-1.5 bg-violet-50 text-[10px] font-bold uppercase tracking-wider text-violet-700 border-b border-violet-200">
              KTP Grup
            </div>
            <div className="p-3 bg-white">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-violet-800">Ditahan</span>
                  <span className="text-xs text-violet-700 ml-2">{actionableGroupCustody.document_type}</span>
                  {actionableGroupCustody.document_number_masked && (
                    <span className="text-xs text-violet-600 ml-1.5 font-mono">{actionableGroupCustody.document_number_masked}</span>
                  )}
                  {actionableGroupCustody.document_holder_name && (
                    <span className="text-xs text-stone-500 ml-2">milik {actionableGroupCustody.document_holder_name}</span>
                  )}
                </div>
                {capabilities.canReturnIdentity && (
                  <button onClick={() => { setError(null); setShowGroupReturnId(true); }}
                    className="px-2.5 py-1 bg-blue-600 text-white text-xs font-semibold rounded-lg border border-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors">
                    Kembalikan KTP Grup
                  </button>
                )}
              </div>
              <div className="text-[10px] text-violet-600 mt-1.5">
                Diterima: {fmtDt(actionableGroupCustody.created_at)} • Oleh: {actionableGroupCustody.received_by}
              </div>
              {actionableGroupCustody.releaseEligible === false && actionableGroupCustody.releaseBlockReason && (
                <div className="mt-2 px-2.5 py-1.5 bg-amber-50 border border-amber-200 rounded-md text-[11px] text-amber-800">
                  Belum dapat dikembalikan: {actionableGroupCustody.releaseBlockReason}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Room Returned Custody */}
        {custody.filter(c => (!c.scope || c.scope === 'ROOM_RESERVATION') && c.status === 'RETURNED').length > 0 && (
          <div className="mt-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">Riwayat KTP Kamar</div>
            <div className="space-y-1">
              {custody.filter(c => (!c.scope || c.scope === 'ROOM_RESERVATION') && c.status === 'RETURNED').map(c => (
                <div key={c.id} className="flex items-center justify-between text-[11px] py-1 px-2 bg-stone-50 rounded-lg border border-stone-200">
                  <div className="flex items-center gap-1.5">
                    <span className="text-stone-400">Dikembalikan</span>
                    <span className="font-semibold text-stone-600">{c.document_type}</span>
                    {c.document_number_masked && (
                      <span className="text-stone-400 font-mono">{c.document_number_masked}</span>
                    )}
                    {c.document_holder_name && (
                      <span className="text-stone-500">— {c.document_holder_name}</span>
                    )}
                  </div>
                  <div className="text-right text-stone-400">
                    {c.returned_at && fmtDt(c.returned_at)}
                    {c.returned_by && <span className="ml-1">• {c.returned_by}</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Group Returned Custody */}
        {custody.filter(c => c.scope === 'BOOKING_GROUP' && c.status === 'RETURNED').length > 0 && (
          <div className="mt-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">Riwayat KTP Grup</div>
            <div className="space-y-1">
              {custody.filter(c => c.scope === 'BOOKING_GROUP' && c.status === 'RETURNED').map(c => (
                <div key={c.id} className="flex items-center justify-between text-[11px] py-1 px-2 bg-violet-50 rounded-lg border border-violet-200">
                  <div className="flex items-center gap-1.5">
                    <span className="text-violet-400">Dikembalikan</span>
                    <span className="font-semibold text-violet-700">{c.document_type}</span>
                    {c.document_number_masked && (
                      <span className="text-violet-500 font-mono">{c.document_number_masked}</span>
                    )}
                    {c.document_holder_name && (
                      <span className="text-violet-500">— {c.document_holder_name}</span>
                    )}
                  </div>
                  <div className="text-right text-violet-400">
                    {c.returned_at && fmtDt(c.returned_at)}
                    {c.returned_by && <span className="ml-1">• {c.returned_by}</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Fallback: no custody at all */}
        {!actionableRoomCustody && !actionableGroupCustody && custody.length === 0 && (
          <div className="flex items-center justify-between">
            <span className="text-xs text-stone-400">Tidak ada identitas ditahan</span>
          </div>
        )}
      </div>

      {/* Error */}
      {error && <div className="px-4 py-2 bg-red-50 border-t border-red-100 text-xs text-red-600">{error}</div>}
        </div>
      )}

      {/* === MODALS === */}

      {/* Guarantee Type Chooser */}
      <Modal isOpen={showChooser} onClose={() => setShowChooser(false)}
        title="Tambah Jaminan" size="sm">
        <p className="text-xs text-stone-500 mb-3">Pilih jenis jaminan yang diterima dari tamu:</p>
        <div className="space-y-2">
          <button
            onClick={() => { if (groupDepositBlocked) return; setShowChooser(false); setError(null); setShowReceive(true); }}
            disabled={groupDepositBlocked}
            className={`w-full flex items-center gap-3 p-3 border rounded-lg text-left group transition ${
              groupDepositBlocked
                ? 'border-stone-200 bg-stone-50 opacity-50 cursor-not-allowed'
                : 'border-stone-200 hover:bg-stone-50 hover:border-emerald-300'
            }`}
          >
            <span className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 text-lg group-hover:bg-emerald-100 transition">
              Rp
            </span>
            <div>
              <div className="text-sm font-semibold text-stone-800">Deposit Uang</div>
              <div className="text-[11px] text-stone-400">Terima uang jaminan sebagai deposit</div>
            </div>
            {groupDepositBlocked && (
              <span className="ml-auto text-[10px] text-stone-400 font-semibold">Sudah ada</span>
            )}
          </button>
          {capabilities.canHoldIdentity && (
            <button
              onClick={() => { if (groupCustodyBlocked) return; setShowChooser(false); setError(null); setShowHoldId(true); }}
              disabled={groupCustodyBlocked}
              className={`w-full flex items-center gap-3 p-3 border border-stone-200 rounded-lg text-left group transition ${
                groupCustodyBlocked
                  ? 'bg-stone-50 opacity-50 cursor-not-allowed'
                  : 'hover:bg-stone-50 hover:border-amber-300'
              }`}
            >
              <span className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 text-lg group-hover:bg-amber-100 transition">
                ID
              </span>
              <div>
                <div className="text-sm font-semibold text-stone-800">Identitas Ditahan</div>
                <div className="text-[11px] text-stone-400">Tahan kartu identitas fisik tamu</div>
              </div>
            </button>
          )}
        </div>
      </Modal>

      {/* Receive Deposit Modal */}
      <ReceiveDepositModal isOpen={showReceive} onClose={() => setShowReceive(false)}
        reservationId={reservationId} propertyId={propertyId}
        guaranteeScope={guaranteeScope}
        onSuccess={refreshAll} />

      {/* Apply Deposit Modal */}
      <ApplyDepositModal isOpen={showApply} onClose={() => setShowApply(false)}
        reservationId={reservationId} propertyId={propertyId}
        onSuccess={refreshAll} deposit={actionableRoomDeposit} remainingBalance={remainingBalance} />

      {/* Apply Group Deposit Modal */}
      <ApplyGroupDepositModal isOpen={showGroupApply} onClose={() => setShowGroupApply(false)}
        reservationId={reservationId} propertyId={propertyId}
        onSuccess={refreshAll} deposit={actionableGroupDeposit}
        remainingBalance={remainingBalance} siblingReservations={siblingReservations} />

      {/* Unapply Deposit Modal */}
      <UnapplyDepositModal isOpen={showUnapply} onClose={() => setShowUnapply(false)}
        reservationId={reservationId} propertyId={propertyId}
        onSuccess={refreshAll} deposit={unapplyActionableRoomDeposit} />

      {/* Refund Deposit Modal */}
      <RefundDepositModal isOpen={showRefund} onClose={() => setShowRefund(false)}
        reservationId={reservationId} propertyId={propertyId}
        onSuccess={refreshAll} deposit={actionableRoomDeposit} />

      {/* Group Refund Deposit Modal */}
      <RefundDepositModal isOpen={showGroupRefund} onClose={() => setShowGroupRefund(false)}
        reservationId={actionableGroupDeposit?.reservation_id ?? reservationId} propertyId={propertyId}
        onSuccess={refreshAll} deposit={actionableGroupDeposit} />

      {/* Reverse Deposit Confirmation */}
      {showReverse && (
        <Modal isOpen title="Batalkan Penerimaan Deposit" onClose={() => { setShowReverse(false); setError(null); }}>
          <p className="text-sm text-stone-600 mb-4">
            Membatalkan penerimaan deposit akan mengembalikan seluruh nominal ke status awal.
            Tindakan ini hanya dapat dilakukan jika deposit belum pernah digunakan atau dikembalikan.
          </p>
          <div className="mb-3">
            <label className="block text-xs font-semibold text-stone-600 mb-1">Alasan Pembatalan *</label>
            <textarea className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm" rows={2}
              onChange={e => (window as any).__reverseReason = e.target.value}
              placeholder="Masukkan alasan..." />
          </div>
          {error && (
            <div className="mb-3 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => { setShowReverse(false); setError(null); }}
              className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
            <button disabled={busy} onClick={async () => {
              const reason = (window as any).__reverseReason;
              if (!reason?.trim()) { setError('Alasan wajib diisi'); return; }
              setBusy(true); setError(null);
               try {
                 if (!actionableRoomDeposit) throw new Error('Deposit tidak memenuhi syarat pembatalan');
                 await depositApi.reverse(actionableRoomDeposit.id, {
                   property_id: propertyId, reservation_id: reservationId,
                   idempotency_key: uid(), reason: reason.trim(),
                 });
                setShowReverse(false); await refreshAll();
              } catch (e: any) { setError(e.message || 'Gagal membatalkan'); }
              finally { setBusy(false); }
            }}
              className="px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50 transition">
              {busy ? 'Memproses...' : 'Batalkan Penerimaan'}
            </button>
          </div>
        </Modal>
      )}

      {/* Hold Identity Modal */}
      <Modal isOpen={showHoldId} onClose={() => { setShowHoldId(false); setError(null); }}
        title="Terima Identitas Ditahan" size="sm">
        <HoldIdentityForm propertyId={propertyId} reservationId={reservationId}
          guaranteeScope={guaranteeScope}
          onSuccess={() => { setShowHoldId(false); refreshAll(); }} onError={setError} />
      </Modal>

      {/* Return Identity Confirmation */}
      {showReturnId && actionableRoomCustody && (
        <Modal isOpen title="Kembalikan KTP Kamar" onClose={() => { setShowReturnId(false); setError(null); }} size="sm">
          <p className="text-sm text-stone-600 mb-4">
            Mengembalikan {actionableRoomCustody.document_type} milik {actionableRoomCustody.document_holder_name}.
          </p>
          {error && (
            <div className="mb-3 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => { setShowReturnId(false); setError(null); }}
              className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
            <button disabled={busy} onClick={async () => {
              setBusy(true); setError(null);
              try {
                await identityCustodyApi.returnDoc(actionableRoomCustody.id, propertyId);
                setShowReturnId(false); await refreshAll();
              } catch (e: any) { setError(e.message || 'Gagal mengembalikan'); }
              finally { setBusy(false); }
            }}
              className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors">
              {busy ? 'Memproses...' : 'Kembalikan'}
            </button>
          </div>
        </Modal>
      )}

      {/* Return Group Identity Confirmation */}
      {showGroupReturnId && actionableGroupCustody && (
        <Modal isOpen title="Kembalikan KTP Grup" onClose={() => { setShowGroupReturnId(false); setError(null); }} size="sm">
          <p className="text-sm text-stone-600 mb-4">
            Mengembalikan {actionableGroupCustody.document_type} milik {actionableGroupCustody.document_holder_name} (KTP Grup).
          </p>
          {actionableGroupCustody.releaseEligible === false && actionableGroupCustody.releaseBlockReason && (
            <div className="mb-3 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
              Belum dapat dikembalikan: {actionableGroupCustody.releaseBlockReason}
            </div>
          )}
          {error && (
            <div className="mb-3 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => { setShowGroupReturnId(false); setError(null); }}
              className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
            <button disabled={busy || actionableGroupCustody.releaseEligible === false} onClick={async () => {
              setBusy(true); setError(null);
              try {
                await identityCustodyApi.returnDoc(actionableGroupCustody.id, propertyId);
                setShowGroupReturnId(false); await refreshAll();
              } catch (e: any) { setError(e.message || 'Gagal mengembalikan KTP grup'); }
              finally { setBusy(false); }
            }}
              className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors">
              {busy ? 'Memproses...' : 'Kembalikan KTP Grup'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/* ────────── Receive Deposit Sub-Modal ────────── */

function ReceiveDepositModal({ isOpen, onClose, reservationId, propertyId, guaranteeScope, onSuccess }: {
  isOpen: boolean; onClose: () => void; reservationId: number; propertyId: number;
  guaranteeScope: GuaranteeScope;
  onSuccess: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('CASH');
  const [purpose, setPurpose] = useState<DepositPurpose>('SECURITY_DEPOSIT');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // DEPOSIT-PURPOSE-PHASE-A: post-receive reminder for ADVANCE_PAYMENT.
  const [justReceived, setJustReceived] = useState<{ purpose: DepositPurpose; amount: number } | null>(null);

  const submit = async () => {
    // DEPOSIT-PURPOSE-PHASE-A: guard against a duplicate receive on the same
    // receipt. Once a receive succeeds, `justReceived` is set; a second
    // submit for the same form is rejected (the user must close + reopen).
    if (justReceived) { return; }
    const raw = parseInt(String(amount).replace(/\D/g, ''), 10);
    if (!raw || raw <= 0) { setError('Nominal harus lebih dari 0'); return; }
    setBusy(true); setError(null);
    try {
      await depositApi.receive({
        property_id: propertyId, reservation_id: reservationId,
        amount: raw, payment_method: method, idempotency_key: uid(),
        notes: notes.trim() || undefined, file: file || undefined,
        scope: guaranteeScope,
        purpose,
      });
      onSuccess();
      handleClose();
    } catch (e: any) { setError(e.message || 'Gagal menerima deposit'); }
    finally { setBusy(false); }
  };

  const handleClose = () => {
    setJustReceived(null);
    setAmount(''); setMethod('CASH'); setPurpose('SECURITY_DEPOSIT'); setNotes(''); setFile(null);
    setError(null);
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Terima Deposit / Jaminan" size="sm">
      <div className="space-y-3">
        {/* DEPOSIT-PURPOSE-PHASE-A: purpose is mandatory on create. */}
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Jenis Deposit *</label>
          <div className="space-y-1.5">
            {PURPOSE_OPTIONS.map(opt => (
              <button key={opt.value} type="button"
                onClick={() => { setPurpose(opt.value); setError(null); }}
                className={`w-full flex items-start gap-2 p-2 border rounded-lg text-left transition ${
                  purpose === opt.value
                    ? 'border-emerald-400 bg-emerald-50 ring-1 ring-emerald-300'
                    : 'border-stone-200 hover:bg-stone-50'
                }`}>
                <span className={`mt-0.5 w-3.5 h-3.5 rounded-full border-2 shrink-0 ${
                  purpose === opt.value ? 'border-emerald-500 bg-emerald-500' : 'border-stone-300'
                }`} />
                <span className="flex-1">
                  <span className="block text-xs font-semibold text-stone-800">{opt.label}</span>
                  <span className="block text-[10px] text-stone-400 mt-0.5">{opt.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Nominal (IDR) *</label>
          <input type="text" inputMode="numeric" value={amount}
            onChange={e => { setAmount(e.target.value.replace(/[^\d]/g, '')); setError(null); }}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm font-semibold"
            placeholder="0" autoFocus />
          {amount && <div className="text-xs text-stone-400 mt-0.5">{fmtRp(parseInt(amount.replace(/\D/g, ''), 10) || 0)}</div>}
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Metode Pembayaran *</label>
          <select value={method} onChange={e => setMethod(e.target.value)}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm">
            {PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Catatan</label>
          <input type="text" value={notes} onChange={e => setNotes(e.target.value)}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm" placeholder="Opsional" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Bukti Pembayaran</label>
          <input type="file" onChange={e => setFile(e.target.files?.[0] || null)}
            className="w-full text-sm text-stone-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-stone-100 file:text-stone-700 hover:file:bg-stone-200" />
        </div>

        {/* DEPOSIT-PURPOSE-PHASE-A: post-receive reminder.
            ADVANCE_PAYMENT = uang belum mengurangi outstanding sampai di-APPLY.
            SECURITY_DEPOSIT = custody, jangan di-APPLY; refund setelah check-out. */}
        {justReceived && !busy && (
          <div className={`rounded-lg p-3 text-xs border ${
            justReceived.purpose === 'ADVANCE_PAYMENT'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-sky-50 border-sky-200 text-sky-800'
          }`}>
            <div className="font-bold mb-1">{justReceived.purpose === 'ADVANCE_PAYMENT' ? 'Deposit diterima — belum terpakai' : 'Jaminan diterima — custody'}</div>
            {justReceived.purpose === 'ADVANCE_PAYMENT' ? (
              <div>
                {fmtRp(justReceived.amount)} sudah diterima namun <b>belum mengurangi tagihan tamu</b>.
                Gunakan tombol <b>"Gunakan ke Tagihan"</b> untuk memotong sisa tagihan.
              </div>
            ) : (
              <div>
                {fmtRp(justReceived.amount)} ditahan sebagai jaminan. Jaminan tidak mengurangi tagihan;
                kembalikan melalui <b>"Refund Deposit"</b> setelah check-out.
              </div>
            )}
            <button type="button" onClick={handleClose}
              className="mt-2 px-2 py-1 bg-white border border-stone-300 rounded text-[11px] font-semibold text-stone-700 hover:bg-stone-50">
              Mengerti
            </button>
          </div>
        )}
        {error && <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={handleClose} className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
          <button disabled={busy || !amount || !!justReceived} onClick={submit}
            className="px-4 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition">
            {busy ? 'Memproses...' : 'Terima Deposit'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ────────── Apply Deposit Sub-Modal ────────── */

function ApplyDepositModal({ isOpen, onClose, reservationId, propertyId, onSuccess, deposit, remainingBalance }: {
  isOpen: boolean; onClose: () => void; reservationId: number; propertyId: number;
  onSuccess: () => void; deposit: Deposit | undefined;
  remainingBalance: number;
}) {
  const available = deposit?.balance?.remaining || 0;
  const maxApply = Math.min(available, remainingBalance);
  const [amount, setAmount] = useState(String(maxApply || ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (isOpen) setAmount(String(maxApply || '')); }, [isOpen, maxApply]);

  // DEPOSIT-PURPOSE-PHASE-A: SECURITY_DEPOSIT is custody-only and must never be
  // applied to charges. If the actionable deposit is a security deposit, this
  // modal should not be reachable in the first place (the parent hides the
  // "Gunakan ke Tagihan" button for it); this is a defensive guard only.
  const isSecurityDeposit = deposit?.purpose === 'SECURITY_DEPOSIT';

  const submit = async () => {
    if (isSecurityDeposit) { setError('Jaminan tidak dapat diterapkan ke tagihan.'); return; }
    const raw = parseInt(String(amount).replace(/\D/g, ''), 10);
    if (!raw || raw <= 0) { setError('Nominal harus lebih dari 0'); return; }
    if (raw > available) { setError('Melebihi saldo deposit tersedia'); return; }
    if (raw > remainingBalance) { setError('Melebihi sisa tagihan'); return; }
    if (!deposit) { setError('Tidak ada deposit aktif'); return; }
    setBusy(true); setError(null);
    try {
      await depositApi.apply(deposit.id, {
        property_id: propertyId, reservation_id: reservationId,
        amount: raw, idempotency_key: uid(),
      });
      onSuccess(); onClose();
    } catch (e: any) { setError(e.message || 'Gagal menerapkan deposit'); }
    finally { setBusy(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Gunakan Deposit ke Tagihan" size="sm">
      <div className="space-y-3">
        <div className="bg-stone-50 rounded-lg p-3 grid grid-cols-2 gap-3 text-xs">
          <div><span className="text-stone-400 block">Deposit Tersedia</span><span className="font-semibold text-stone-800">{fmtRp(available)}</span></div>
          <div><span className="text-stone-400 block">Sisa Tagihan</span><span className="font-semibold text-stone-800">{fmtRp(remainingBalance)}</span></div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Nominal Digunakan *</label>
          <input type="text" inputMode="numeric" value={amount}
            onChange={e => { setAmount(e.target.value.replace(/[^\d]/g, '')); setError(null); }}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm font-semibold" placeholder="0" />
          {amount && <div className="text-xs text-stone-400 mt-0.5">{fmtRp(parseInt(amount.replace(/\D/g, ''), 10) || 0)}</div>}
        </div>
        {error && <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
          <button disabled={busy || !amount || isSecurityDeposit} onClick={submit}
            className="px-4 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 transition">
            {busy ? 'Memproses...' : 'Gunakan ke Tagihan'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ────────── Apply Group Deposit Sub-Modal ────────── */

function ApplyGroupDepositModal({
  isOpen,
  onClose,
  reservationId,
  propertyId,
  onSuccess,
  deposit,
  remainingBalance,
  siblingReservations = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  reservationId: number;
  propertyId: number;
  onSuccess: () => void;
  deposit: Deposit | undefined;
  remainingBalance: number;
  siblingReservations?: any[];
}) {
  const available = deposit?.balance?.remaining || 0;
  const activeGroupRooms = useMemo(() => {
    const active = (siblingReservations || []).filter((sib: any) => {
      const st = String(sib.status || '').toUpperCase();
      return st === 'BOOKED' || st === 'CHECKED_IN';
    });
    if (active.length === 0) {
      return [{ id: reservationId, room_number: '-', remaining_balance: remainingBalance, total_price: remainingBalance }];
    }
    // Put current room first, then the rest in order
    return [...active].sort((a, b) => {
      if (Number(a.id) === Number(reservationId)) return -1;
      if (Number(b.id) === Number(reservationId)) return 1;
      return 0;
    });
  }, [siblingReservations, reservationId, remainingBalance]);

  const totalGroupRemaining = useMemo(() => {
    return activeGroupRooms.reduce((sum, r) => {
      const rem = Number(r.id) === Number(reservationId)
        ? Math.max(0, Math.round(Number(remainingBalance || r.remaining_balance || 0)))
        : Math.max(0, Math.round(Number(r.remaining_balance ?? r.total_price ?? 0)));
      return sum + rem;
    }, 0);
  }, [activeGroupRooms, reservationId, remainingBalance]);

  const [mode, setMode] = useState<'AUTO_GROUP' | 'SINGLE'>('AUTO_GROUP');
  const maxApply = mode === 'SINGLE'
    ? Math.min(available, Math.max(0, Math.round(remainingBalance)))
    : Math.min(available, Math.max(0, totalGroupRemaining));

  const [amount, setAmount] = useState(String(maxApply || ''));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const defaultMode = activeGroupRooms.length > 1 ? 'AUTO_GROUP' : 'SINGLE';
      setMode(defaultMode);
      const initialMax = defaultMode === 'SINGLE'
        ? Math.min(available, Math.max(0, Math.round(remainingBalance)))
        : Math.min(available, Math.max(0, totalGroupRemaining));
      setAmount(String(initialMax || ''));
      setNotes('');
      setError(null);
    }
  }, [isOpen, available, remainingBalance, totalGroupRemaining, activeGroupRooms.length]);

  const handleModeChange = (nextMode: 'AUTO_GROUP' | 'SINGLE') => {
    setMode(nextMode);
    const nextMax = nextMode === 'SINGLE'
      ? Math.min(available, Math.max(0, Math.round(remainingBalance)))
      : Math.min(available, Math.max(0, totalGroupRemaining));
    setAmount(String(nextMax || ''));
    setError(null);
  };

  const parsedAmount = parseInt(String(amount).replace(/\D/g, ''), 10) || 0;

  // Live preview of automatic group distribution
  const allocationPreview = useMemo(() => {
    if (mode === 'SINGLE') {
      const curRoom = activeGroupRooms.find((r) => Number(r.id) === Number(reservationId));
      return [{
        id: reservationId,
        roomNumber: curRoom?.room_number ? `Kamar ${curRoom.room_number}` : `Reservasi #${reservationId}`,
        roomRemaining: Math.max(0, Math.round(remainingBalance)),
        allocated: Math.min(parsedAmount, Math.max(0, Math.round(remainingBalance))),
      }];
    }
    let left = parsedAmount;
    return activeGroupRooms.map((r) => {
      const roomRem = Number(r.id) === Number(reservationId)
        ? Math.max(0, Math.round(Number(remainingBalance || r.remaining_balance || 0)))
        : Math.max(0, Math.round(Number(r.remaining_balance ?? r.total_price ?? 0)));
      const slice = Math.min(left, roomRem);
      left = Math.max(0, left - slice);
      return {
        id: Number(r.id),
        roomNumber: r.room_number ? `Kamar ${r.room_number}` : `Reservasi #${r.id}`,
        roomRemaining: roomRem,
        allocated: slice,
      };
    });
  }, [mode, activeGroupRooms, reservationId, remainingBalance, parsedAmount]);

  const isSecurityDeposit = deposit?.purpose === 'SECURITY_DEPOSIT';

  const submit = async () => {
    if (isSecurityDeposit) { setError('Jaminan tidak dapat diterapkan ke tagihan.'); return; }
    if (!parsedAmount || parsedAmount <= 0) { setError('Nominal harus lebih dari 0'); return; }
    if (parsedAmount > available) { setError('Melebihi saldo deposit grup tersedia'); return; }
    if (parsedAmount > maxApply) {
      setError(
        mode === 'SINGLE'
          ? 'Melebihi sisa tagihan kamar ini'
          : 'Melebihi total sisa tagihan seluruh kamar aktif di grup ini'
      );
      return;
    }
    if (!deposit) { setError('Tidak ada deposit grup aktif'); return; }
    setBusy(true); setError(null);
    try {
      await depositApi.applyGroup(deposit.id, {
        property_id: propertyId,
        reservation_id: reservationId,
        amount: parsedAmount,
        mode,
        idempotency_key: uid(),
        notes: notes.trim() || undefined,
      });
      onSuccess();
      onClose();
    } catch (e: any) {
      setError(e.message || 'Gagal menerapkan deposit grup ke tagihan');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Gunakan Deposit Grup ke Tagihan Kamar" size="md">
      <div className="space-y-3">
        <div className="bg-violet-50 border border-violet-200 rounded-lg p-3 grid grid-cols-2 gap-3 text-xs">
          <div>
            <span className="text-violet-600 block font-medium">Saldo Deposit Grup Tersedia</span>
            <span className="font-bold text-violet-950 text-sm">{fmtRp(available)}</span>
          </div>
          <div>
            <span className="text-violet-600 block font-medium">
              {mode === 'AUTO_GROUP' ? `Total Tagihan Grup (${activeGroupRooms.length} Kamar)` : 'Sisa Tagihan Kamar Ini'}
            </span>
            <span className="font-bold text-stone-800 text-sm">
              {fmtRp(mode === 'AUTO_GROUP' ? totalGroupRemaining : remainingBalance)}
            </span>
          </div>
        </div>

        {activeGroupRooms.length > 1 && (
          <div>
            <label className="block text-xs font-semibold text-stone-600 mb-1.5">Metode Alokasi Tagihan</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleModeChange('AUTO_GROUP')}
                className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                  mode === 'AUTO_GROUP'
                    ? 'border-blue-500 bg-blue-50/70 text-blue-950 ring-1 ring-blue-400'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                <div className="text-xs font-bold">Seluruh Kamar Grup ({activeGroupRooms.length} Kamar)</div>
                <div className="text-[11px] text-stone-500 mt-0.5">
                  Otomatis memotong sisa tagihan kamar-kamar aktif dalam grup
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('SINGLE')}
                className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                  mode === 'SINGLE'
                    ? 'border-blue-500 bg-blue-50/70 text-blue-950 ring-1 ring-blue-400'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                <div className="text-xs font-bold">Kamar Ini Saja</div>
                <div className="text-[11px] text-stone-500 mt-0.5">
                  Hanya memotong tagihan kamar yang sedang dibuka
                </div>
              </button>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Nominal Deposit Digunakan (IDR) *</label>
          <input
            type="text"
            inputMode="numeric"
            value={amount}
            onChange={(e) => { setAmount(e.target.value.replace(/[^\d]/g, '')); setError(null); }}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm font-semibold"
            placeholder="0"
          />
          {amount && <div className="text-xs text-stone-500 mt-0.5">{fmtRp(parsedAmount)}</div>}
        </div>

        {/* Preview Alokasi per Kamar */}
        {allocationPreview.length > 0 && parsedAmount > 0 && (
          <div className="border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-3 py-1.5 bg-stone-50 border-b border-stone-200 text-[11px] font-bold text-stone-600 flex justify-between">
              <span>Rincian Alokasi ke Tagihan Kamar</span>
              <span>Total: {fmtRp(allocationPreview.reduce((s, a) => s + a.allocated, 0))}</span>
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-stone-100 text-xs">
              {allocationPreview.map((item) => (
                <div key={item.id} className="px-3 py-1.5 flex items-center justify-between">
                  <div>
                    <span className="font-semibold text-stone-800">{item.roomNumber}</span>
                    <span className="text-[11px] text-stone-400 ml-2">
                      (Tagihan: {fmtRp(item.roomRemaining)})
                    </span>
                  </div>
                  <span className={`font-bold ${item.allocated > 0 ? 'text-emerald-700' : 'text-stone-400'}`}>
                    {item.allocated > 0 ? `- ${fmtRp(item.allocated)}` : 'Rp 0'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Catatan (Opsional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full border border-stone-200 rounded-lg px-3 py-1.5 text-xs"
            placeholder="Contoh: Alokasi uang muka DP grup ke tagihan kamar"
          />
        </div>

        {error && <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">
            Batal
          </button>
          <button
            disabled={busy || !parsedAmount || isSecurityDeposit}
            onClick={submit}
            className="px-4 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 transition cursor-pointer"
          >
            {busy ? 'Memproses...' : 'Gunakan ke Tagihan'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ────────── Unapply Deposit Sub-Modal ────────── */

// DEPOSIT-PURPOSE-PHASE-B: `apply_event_id` is MANDATORY on the backend.
// The UI MAY auto-select when there is exactly one eligible (active) APPLY
// event, but it must still send the chosen id on every request.
function selectUnapplyTargets(deposit: Deposit | undefined): Array<{ id: number; amount: number; remaining: number }> {
  if (!deposit?.events) return [];
  const applyEvents = deposit.events.filter(ev => ev.event_type === 'APPLY');
  const unapplyByTarget = new Map<number, number>();
  for (const ev of deposit.events) {
    if (ev.event_type === 'UNAPPLY' && ev.reversal_of_event_id != null) {
      unapplyByTarget.set(ev.reversal_of_event_id, (unapplyByTarget.get(ev.reversal_of_event_id) || 0) + Number(ev.amount));
    }
  }
  return applyEvents
    .map(ev => {
      const unapplied = unapplyByTarget.get(ev.id) || 0;
      const remaining = Math.max(0, Number(ev.amount) - unapplied);
      return { id: ev.id, amount: Number(ev.amount), remaining };
    })
    .filter(t => t.remaining > 0);
}

function UnapplyDepositModal({ isOpen, onClose, reservationId, propertyId, onSuccess, deposit }: {
  isOpen: boolean; onClose: () => void; reservationId: number; propertyId: number;
  onSuccess: () => void; deposit: Deposit | undefined;
}) {
  const availableApplied = deposit?.balance?.applied || 0;
  const targets = useMemo(() => selectUnapplyTargets(deposit), [deposit]);
  // DEPOSIT-PURPOSE-PHASE-B: auto-select ONLY when exactly one eligible APPLY
  // target exists; with multiple targets the operator must choose explicitly.
  const [selectedApplyEventId, setSelectedApplyEventId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const first = targets[0];
    if (targets.length === 1) {
      // Exactly one eligible APPLY target — auto-select it and pre-fill the
      // full remaining amount.
      setSelectedApplyEventId(first.id);
      setAmount(String(first.remaining));
    } else {
      // DEPOSIT-PURPOSE-PHASE-B contract: with multiple eligible APPLY
      // targets the operator must choose one explicitly. Do NOT
      // auto-select any target and keep the amount empty until a target
      // is chosen (the selector pre-fills that target's remaining).
      setSelectedApplyEventId(null);
      setAmount('');
    }
  }, [isOpen, targets]);

  const currentTarget = targets.find(t => t.id === selectedApplyEventId) || null;

  const submit = async () => {
    const raw = parseInt(String(amount).replace(/\D/g, ''), 10);
    if (!raw || raw <= 0) { setError('Nominal harus lebih dari 0'); return; }
    if (!deposit) { setError('Tidak ada deposit aktif'); return; }
    if (!currentTarget) { setError('Pilih event penggunaan deposit yang dibatalkan'); return; }
    if (raw > currentTarget.remaining) {
      setError(`Melebihi nominal aktif (Rp ${currentTarget.remaining.toLocaleString('id-ID')}) untuk event yang dipilih`);
      return;
    }
    setBusy(true); setError(null);
    try {
      // DEPOSIT-PURPOSE-PHASE-B: always send apply_event_id; no backend fallback.
      await depositApi.unapply(deposit.id, {
        property_id: propertyId, reservation_id: reservationId,
        amount: raw, apply_event_id: currentTarget.id, idempotency_key: uid(),
      });
      onSuccess(); onClose();
    } catch (e: any) { setError(e.message || 'Gagal membatalkan penggunaan deposit'); }
    finally { setBusy(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Batalkan Penggunaan Deposit" size="sm">
      <div className="space-y-3">
        <div className="bg-stone-50 rounded-lg p-3 text-xs">
          <span className="text-stone-400">Deposit yang telah digunakan</span>
          <span className="font-semibold text-stone-800 ml-2">{fmtRp(availableApplied)}</span>
        </div>
        {/* DEPOSIT-PURPOSE-PHASE-B: target selection. Auto-selected when there
            is only one eligible APPLY event, but the operator can still see /
            change the target explicitly. */}
        {targets.length > 1 && (
          <div>
            <label className="block text-xs font-semibold text-stone-600 mb-1">Pilih Penggunaan Deposit yang Dibatalkan *</label>
            <select value={selectedApplyEventId ?? ''}
              onChange={e => {
                const next = Number(e.target.value);
                setSelectedApplyEventId(next || null);
                const target = targets.find(t => t.id === next);
                if (target) setAmount(String(target.remaining));
              }}
              className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm">
              <option value="" disabled>Pilih event...</option>
              {targets.map(t => (
                <option key={t.id} value={t.id}>
                  Event #{t.id} — terpakai {fmtRp(t.amount)}, tersisa {fmtRp(t.remaining)}
                </option>
              ))}
            </select>
          </div>
        )}
        {targets.length === 1 && currentTarget && (
          <div className="text-[11px] text-stone-500 bg-stone-50 rounded p-2">
            Membatalkan penggunaan event #{currentTarget.id} (tersedia {fmtRp(currentTarget.remaining)})
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Nominal Dibatalkan *</label>
          <input type="text" inputMode="numeric" value={amount}
            onChange={e => { setAmount(e.target.value.replace(/[^\d]/g, '')); setError(null); }}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm font-semibold" placeholder="0" />
          {amount && <div className="text-xs text-stone-400 mt-0.5">{fmtRp(parseInt(amount.replace(/\D/g, ''), 10) || 0)}</div>}
        </div>
        <div className="text-[11px] text-stone-400 bg-stone-50 rounded p-2">
          Tindakan ini mengembalikan nominal ke saldo deposit yang tersedia dan menghapus pemakaian dari tagihan.
        </div>
        {error && <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
          <button disabled={busy || !amount || !currentTarget || currentTarget.remaining <= 0} onClick={submit}
            className="px-4 py-1.5 bg-stone-600 text-white text-xs font-semibold rounded-lg hover:bg-stone-700 disabled:opacity-50 transition">
            {busy ? 'Memproses...' : 'Batalkan Penggunaan'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ────────── Refund Deposit Sub-Modal ────────── */

function RefundDepositModal({ isOpen, onClose, reservationId, propertyId, onSuccess, deposit }: {
  isOpen: boolean; onClose: () => void; reservationId: number; propertyId: number;
  onSuccess: () => void; deposit: Deposit | undefined;
}) {
  const available = deposit?.balance?.remaining || 0;
  const [amount, setAmount] = useState(String(available || ''));
  const [method, setMethod] = useState('CASH');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (isOpen) setAmount(String(available || '')); }, [isOpen, available]);

  const submit = async () => {
    const raw = parseInt(String(amount).replace(/\D/g, ''), 10);
    if (!raw || raw <= 0) { setError('Nominal harus lebih dari 0'); return; }
    if (raw > available) { setError('Melebihi saldo deposit tersedia'); return; }
    if (!deposit) { setError('Tidak ada deposit aktif'); return; }
    setBusy(true); setError(null);
    try {
      await depositApi.refund(deposit.id, {
        property_id: propertyId, reservation_id: reservationId,
        amount: raw, payment_method: method, idempotency_key: uid(),
        notes: notes.trim() || undefined,
      });
      onSuccess(); onClose();
    } catch (e: any) { setError(e.message || 'Gagal refund deposit'); }
    finally { setBusy(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Refund Deposit" size="sm">
      <div className="space-y-3">
        <div className="bg-stone-50 rounded-lg p-3 text-xs">
          <span className="text-stone-400">Saldo Deposit Tersedia</span>
          <span className="font-semibold text-stone-800 ml-2">{fmtRp(available)}</span>
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Nominal Refund *</label>
          <input type="text" inputMode="numeric" value={amount}
            onChange={e => { setAmount(e.target.value.replace(/[^\d]/g, '')); setError(null); }}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm font-semibold" placeholder="0" />
          {amount && <div className="text-xs text-stone-400 mt-0.5">{fmtRp(parseInt(amount.replace(/\D/g, ''), 10) || 0)}</div>}
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Metode Pengembalian *</label>
          <select value={method} onChange={e => setMethod(e.target.value)}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm">
            {PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Catatan</label>
          <input type="text" value={notes} onChange={e => setNotes(e.target.value)}
            className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm" placeholder="Opsional" />
        </div>
        {error && <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
          <button disabled={busy || !amount} onClick={submit}
            className="px-4 py-1.5 bg-amber-500 text-white text-xs font-semibold rounded-lg hover:bg-amber-600 disabled:opacity-50 transition">
            {busy ? 'Memproses...' : 'Refund Deposit'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ────────── Hold Identity Form ────────── */

function HoldIdentityForm({ propertyId, reservationId, guaranteeScope, onSuccess, onError }: {
  propertyId: number; reservationId: number;
  guaranteeScope: GuaranteeScope;
  onSuccess: () => void; onError: (msg: string | null) => void;
}) {
  const [docType, setDocType] = useState('KTP');
  const [holderName, setHolderName] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!holderName.trim()) { onError('Nama pemegang wajib diisi'); return; }
    setBusy(true); onError(null);
    try {
      await identityCustodyApi.hold({
        property_id: propertyId, reservation_id: reservationId,
        document_type: docType as any, document_holder_name: holderName.trim(),
        storage_location: location.trim() || undefined, notes: notes.trim() || undefined,
        scope: guaranteeScope,
      });
      onSuccess();
    } catch (e: any) { onError(e.message || 'Gagal menyimpan'); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="block text-xs font-semibold text-stone-600 mb-1">Jenis Dokumen *</label>
        <select value={docType} onChange={e => setDocType(e.target.value)}
          className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm">
          {DOC_TYPES.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-xs font-semibold text-stone-600 mb-1">Nama Pemegang *</label>
        <input type="text" value={holderName} onChange={e => { setHolderName(e.target.value); onError(null); }}
          className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm" placeholder="Nama pada dokumen" autoFocus />
      </div>
      <div>
        <label className="block text-xs font-semibold text-stone-600 mb-1">Lokasi Penyimpanan</label>
        <input type="text" value={location} onChange={e => setLocation(e.target.value)}
          className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm" placeholder="Opsional" />
      </div>
      <div>
        <label className="block text-xs font-semibold text-stone-600 mb-1">Catatan</label>
        <input type="text" value={notes} onChange={e => setNotes(e.target.value)}
          className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm" placeholder="Opsional" />
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button onClick={onSuccess}
          className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 rounded-lg">Batal</button>
        <button disabled={busy} onClick={submit}
          className="px-4 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition">
          {busy ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>
    </div>
  );
}
