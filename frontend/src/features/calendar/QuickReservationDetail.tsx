import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { normalizeHotelDate } from './calendarDates';
import { safeFetchJson } from './calendarApi';
import { EditReservationModal } from './EditReservationModal';
import { ComplimentaryActionModal } from './ComplimentaryActionModal';
import { getComplimentaryRequest, type ComplimentaryRequest, ComplimentaryApiError } from './complimentaryApi';
import { useAuth } from '../auth/AuthContext';
import DepositGuaranteeSection from '../deposits/DepositGuaranteeSection';
import POSOrderPanel from '../pos/POSOrderPanel';
import { getPosAccess } from '../pos/posPermissions';
import {
  formatReservationRatePlanLabel,
  formatReservationSourceLabel,
  isOtaReservation,
  reservationSpecialRequestsText,
} from './reservationContextMetadata';

import {
  CANONICAL_CHECKIN_REQUIREMENT_LABELS,
  getMissingRequirementLabel,
  evaluatePrecheckinReadiness,
  resolveAuthoritativeReservationFinancials,
} from './precheckinGateUi';
import { useWhatsAppQuickAction } from './useWhatsAppQuickAction';
import WhatsAppQuickActionModal from './WhatsAppQuickActionModal';
import ThermalReceiptModal from '../thermalReceipt/ThermalReceiptModal';
import RegistrationFormModal from '../print/registration/RegistrationFormModal';
import type { PropertyBrandingConfig } from '../propertySettings/propertyBrandingTypes';
import { Tooltip } from '../../design-system/Tooltip';

export { CANONICAL_CHECKIN_REQUIREMENT_LABELS };

export interface QuickReservationDetailProps {
  reservation: any;
  anchorRect?: DOMRect | null;
  anchorPoint?: { x: number; y: number } | null;
  propertyId?: number | null;
  onClose: () => void;
  onOpenFullDetail: (reservation: any) => void;
  onCheckin?: (reservationId: number, expectedPrimaryGuestId?: number | null) => void;
  onCheckout?: (reservationId: number) => void;
  onCancel?: (reservationId: number) => void;
  onOpenStayChange?: (reservation: any) => void;
  onRefresh?: () => void;
  // COMPLIMENTARY REALTIME: parent-owned refresh signal for complimentary changes.
  complimentaryRefreshVersion?: number;
  complimentaryRefreshReservationId?: number | null;
  // Print: property branding & info for ThermalReceiptModal (optional; modal uses defaults when null)
  propertyBranding?: PropertyBrandingConfig | null;
  propertyInfo?: { id?: number; name?: string; address?: string | null; phone?: string | null } | null;
  /** Buka PosModal scoped ke reservation ini (dipanggil dari POSOrderPanel "Tambah Order") */
  onOpenPosModal?: (
    propertyId: number,
    reservationId: number,
    context?: {
      guestName?: string | null;
      roomNumber?: string | null;
      reservationStatus?: string | null;
      editOrderId?: number | null;
    },
  ) => void;
  /** Signal refresh scoped: versi bump + reservation_id target (POSOrderPanel refetch hanya scope cocok) */
  posOrdersRefreshVersion?: number;
  posOrdersRefreshReservationId?: number | null;
  /** Buka modal pembayaran CASH untuk order POS (forward ke App). */
  onOpenCashPayment?: (ctx: import('../pos/PosPayCashModal').PosPayCashOrderContext) => void;
}

export default function QuickReservationDetail({
  reservation,
  anchorRect,
  anchorPoint,
  propertyId,
  onClose,
  onOpenFullDetail,
  onCheckin,
  onCheckout,
  onCancel,
  onOpenStayChange: _onOpenStayChange,
  onRefresh,
  complimentaryRefreshVersion,
  complimentaryRefreshReservationId,
  propertyBranding,
  propertyInfo,
  onOpenPosModal,
  posOrdersRefreshVersion,
  posOrdersRefreshReservationId,
  onOpenCashPayment,
}: QuickReservationDetailProps) {
  const [fullData, setFullData] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isThermalModalOpen, setIsThermalModalOpen] = useState<boolean>(false);
  const [isRegistrationModalOpen, setIsRegistrationModalOpen] = useState<boolean>(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [bidCopied, setBidCopied] = useState<boolean>(false);
  const [requestingInspection, setRequestingInspection] = useState<boolean>(false);
  const [inspectionFeedback, setInspectionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [uploadingVoucher, setUploadingVoucher] = useState<boolean>(false);
  const voucherFileInputRef = useRef<HTMLInputElement | null>(null);
  const { authFetch, user, hasGranularPermission, effectiveAccess } = useAuth();
  const posAccess = useMemo(
    () => getPosAccess(effectiveAccess, hasGranularPermission),
    [effectiveAccess, hasGranularPermission],
  );

  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 100, left: 100 });
  const popoverRef = useRef<HTMLDivElement>(null);

  // Strict property resolution: active property context OR canonical reservation.property_id
  // NEVER silently default to Property 1.
  const activePropId: number | null = (propertyId ?? reservation?.property_id) ? Number(propertyId || reservation?.property_id) : null;
  const isPropertyMissing = !activePropId;

  // Hydrate canonical reservation detail
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async (showLoading = true) => {
    if (!activePropId) {
      if (isMountedRef.current) setLoading(false);
      return;
    }

    if (showLoading && isMountedRef.current) {
      setLoading(true);
    }
    if (isMountedRef.current) {
      setLoadError(null);
    }

    try {
      const result = await safeFetchJson<{ data?: any }>(
        `/api/reservations/${reservation.id}?property_id=${activePropId}`,
        undefined,
        'Data operasional reservasi belum dapat dimuat.',
        authFetch
      );
      if (result.ok && result.data?.data && isMountedRef.current) {
        setFullData(result.data.data);
        setLoadError(null);
      } else if (isMountedRef.current) {
        setLoadError(result.errorMessage || 'Rincian reservasi belum termuat sempurna.');
      }
    } catch (err) {
      console.warn('[QuickDetail] Failed to hydrate canonical reservation detail:', err);
      if (isMountedRef.current) {
        setLoadError('Rincian reservasi belum termuat sempurna.');
      }
    } finally {
      if (showLoading && isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [reservation.id, activePropId, authFetch]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  const handleRefresh = useCallback(() => {
    loadData(false);
    onRefresh?.();
  }, [loadData, onRefresh]);

  // Viewport-aware positioning & flip calculation
  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const isMobile = window.innerWidth < 640;
    if (isMobile) return;

    const cardWidth = 360;
    const padding = 16;
    const measuredHeight = popoverRef.current?.offsetHeight || 440;

    let left = (window.innerWidth - cardWidth) / 2;
    let top = (window.innerHeight - measuredHeight) / 2;

    if (anchorRect) {
      // Horizontal positioning centered on clicked block
      left = anchorRect.left + anchorRect.width / 2 - cardWidth / 2;

      const spaceBelow = window.innerHeight - anchorRect.bottom - padding;
      const spaceAbove = anchorRect.top - padding;

      if (spaceBelow >= measuredHeight + 8) {
        // Enough space below -> open below
        top = anchorRect.bottom + 8;
      } else if (spaceAbove >= measuredHeight + 8) {
        // Not enough space below, but enough above -> flip above
        top = anchorRect.top - measuredHeight - 8;
      } else {
        // Neither fits without clipping -> clamp vertically within safe viewport
        if (spaceBelow >= spaceAbove) {
          top = Math.max(padding, anchorRect.bottom + 8);
        } else {
          top = Math.max(padding, anchorRect.top - measuredHeight - 8);
        }
        top = Math.min(top, window.innerHeight - measuredHeight - padding);
        top = Math.max(padding, top);
      }

      // Clamp horizontally within viewport margins
      left = Math.max(padding, Math.min(left, window.innerWidth - cardWidth - padding));
    } else if (anchorPoint) {
      left = Math.max(padding, Math.min(anchorPoint.x - cardWidth / 2, window.innerWidth - cardWidth - padding));
      top = Math.max(padding, Math.min(anchorPoint.y + 12, window.innerHeight - measuredHeight - padding));
    }

    setPopoverPos({ top, left });
  }, [anchorRect, anchorPoint]);

  // Position recalculation when content, loading, or viewport size changes
  useLayoutEffect(() => {
    updatePosition();
  }, [updatePosition, loading, fullData, inspectionFeedback]);

  useEffect(() => {
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [updatePosition]);

  // Close on Escape or outside click
  // POS overlay di atas reservasi: skip close logic saat POS terbuka
  // agar reservasi tetap terbuka di belakang dan fokus/Escape di POS.
  // Overlay pembayaran CASH (data-pos-cash-payment-overlay) juga skip close —
  // pembayaran punya guard close-nya sendiri di PosPayCashModal.
  useEffect(() => {
    const topOverlayPresent = () =>
      !!document.querySelector('[data-pos-modal-overlay="true"]') ||
      !!document.querySelector('[data-pos-cash-payment-overlay="true"]');

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (topOverlayPresent()) return; // Overlay teratas — jangan tutup reservasi
        onClose();
      }
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        if ((target as Element).closest?.('[data-portal-overlay]')) return;
        if ((target as Element).closest?.('[role="dialog"]')) return;
        // Klik di dalam POS / pembayaran overlay → skip close reservasi
        if (
          (target as Element).closest?.('[data-pos-modal-overlay]') ||
          (target as Element).closest?.('[data-pos-cash-payment-overlay]')
        ) return;
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [onClose]);

  const rawData = fullData || reservation;
  const data = useMemo(() => {
    const rawPe = rawData?.precheckin_eligibility;
    if (!rawPe) return rawData;
    const rawMissing = Array.isArray(rawPe.missing) ? rawPe.missing : [];
    const filteredMissing = rawMissing.filter(
      (m: any) => m?.code !== 'PAYMENT_MISSING' && m?.code !== 'PAYMENT_EVIDENCE_MISSING'
    );
    const nonPaymentOk =
      Boolean(rawPe.guest_name_ok) &&
      Boolean(rawPe.guest_phone_ok) &&
      Boolean(rawPe.identity_ok) &&
      Boolean(rawPe.guarantee_ok) &&
      Boolean(rawPe.room_ready_ok) &&
      filteredMissing.length === 0;
    return {
      ...rawData,
      precheckin_eligibility: {
        ...rawPe,
        payment_ok: true,
        payment_evidence_ok: true,
        missing: filteredMissing,
        eligible: Boolean(rawPe.eligible) || nonPaymentOk,
      },
    };
  }, [rawData]);

  const status = String(data.status || 'BOOKED').toUpperCase();
  const isBooked = status === 'BOOKED';
  const isCheckedIn = status === 'CHECKED_IN';
  const isCheckedOut = status === 'CHECKED_OUT';
  const isCancelled = status === 'CANCELLED';

  const guestName = data.guest_name || data.booker_name || 'Tamu';
  const guestPhone = data.guest_phone || data.booker_phone || data.phone || '';
  const roomNumber = data.room_number ? `Kamar ${data.room_number}` : 'Belum Ditentukan';
  const roomTypeName = data.room_type_name || data.room_type || data.room_variant || 'Standard Room';
  const bid = String(data.bid || data.booking_bid || data.booking_number || `#${data.id}`);

  // ── GUEST-COMM-WA: WhatsApp quick action hook ────────────────────────────
  const waHooks = useWhatsAppQuickAction({
    activePropId,
    guestPhone,
    primaryGuestId: data?.primary_guest?.primary_guest_id ?? null,
    reservationId: data?.id ?? null,
  });

  const checkIn = normalizeHotelDate(data.check_in) || String(data.check_in || '').slice(0, 10);
  const checkOut = normalizeHotelDate(data.check_out) || String(data.check_out || '').slice(0, 10);
  const nights = useMemo(() => {
    if (checkIn && checkOut && /^\d{4}-\d{2}-\d{2}$/.test(checkIn) && /^\d{4}-\d{2}-\d{2}$/.test(checkOut)) {
      const diffDays = Math.round(
        (Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86400000
      );
      if (Number.isFinite(diffDays) && diffDays > 0) return diffDays;
    }
    return Number(data.nights || data.num_nights || 1);
  }, [checkIn, checkOut, data.nights, data.num_nights]);
  const isDayUse = data.stay_type === 'DAY_USE';
  const sourceLabel = formatReservationSourceLabel(data);
  const ratePlanLabel = formatReservationRatePlanLabel(data);
  // Rate Plan information is hidden for OTA reservations for display clarity.
  // The data is preserved; only the UI cell is omitted.
  const hideRatePlan = isOtaReservation(data);
  const specialRequestsNote = reservationSpecialRequestsText(data);

  // Financial status & values (uses authoritative_financials when available)
  const {
    totalPrice,
    amountPaid,
    remainingBalance,
    paymentStatus: canonicalPaymentStatus,
    isOtaCollect,
    paymentCollectionBalance,
  } = resolveAuthoritativeReservationFinancials(data, undefined, {
    isCancelled,
    activePropertyId: activePropId,
  });

  const getPaymentStatus = () => {
    if (isOtaCollect && (paymentCollectionBalance ?? 0) <= 0) {
      return { label: 'Lunas (OTA)', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (canonicalPaymentStatus === 'PAID') {
      return { label: 'Lunas', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (canonicalPaymentStatus === 'PARTIAL') {
      return { label: 'Sebagian', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' };
    }
    return { label: 'Belum Bayar', badgeClass: 'bg-rose-50 text-rose-800 border-rose-200' };
  };

  const paymentStatus = getPaymentStatus();

  // PRECHECKIN-GATE-1C: Canonical pre-checkin eligibility is the single authoritative source of truth.
  const { isCheckinEligible, missingRequirements, precheckinEligibility } = evaluatePrecheckinReadiness(data);

  const handleCopyBid = async () => {
    try {
      await navigator.clipboard.writeText(bid);
      setBidCopied(true);
      setTimeout(() => setBidCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const [requestingMakeUp, setRequestingMakeUp] = useState(false);
  const [confirmQuickHkAction, setConfirmQuickHkAction] = useState<'MAKEUP' | 'CHECKOUT_CHECK' | null>(null);
  const [quickMakeUpNote, setQuickMakeUpNote] = useState('');

  const handleRequestMakeUpRoom = async (customNote?: string) => {
    if (!activePropId) return;
    try {
      setRequestingMakeUp(true);
      setInspectionFeedback(null);
      const actorName = user?.full_name || user?.username || 'Front Office';
      const actorRole = user?.role || 'Receptionist';
      const result = await safeFetchJson(
        '/api/housekeeping/request-makeup-room',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            reservation_id: data.id,
            room_id: data.room_id || data.room?.id,
            guest_name: data.primary_guest?.full_name || data.guest_name || null,
            notes: customNote ? customNote.trim() : undefined,
            requested_by_name: actorName,
            requested_by_role: actorRole,
          }),
        },
        'Gagal meminta Make Up Room. Coba lagi.',
        authFetch
      );
      if (result.ok && (result.data?.status === 'OK' || result.data?.success)) {
        setInspectionFeedback({
          type: 'success',
          text:
            result.data?.message ||
            'Permintaan Make Up Room & isi ulang complimentary berhasil dikirim ke HP Housekeeping.',
        });
        setConfirmQuickHkAction(null);
        setQuickMakeUpNote('');
        handleRefresh();
      } else {
        setInspectionFeedback({
          type: 'error',
          text: result.errorMessage || 'Gagal meminta Make Up Room.',
        });
      }
    } catch (err: any) {
      setInspectionFeedback({
        type: 'error',
        text: err?.message || 'Gagal meminta Make Up Room.',
      });
    } finally {
      setRequestingMakeUp(false);
    }
  };

  const handleRequestInspection = async () => {
    if (!activePropId) return;
    try {
      setRequestingInspection(true);
      setInspectionFeedback(null);
      const actorName = user?.full_name || user?.username || 'Front Office';
      const actorRole = user?.role || 'Receptionist';
      const url = '/api/housekeeping/checkout-room-check';
      const result = await safeFetchJson(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            reservation_id: data.id,
            room_id: data.room_id || data.room?.id,
            requested_by_name: actorName,
            requested_by_role: actorRole
          })
        },
        'Status pemeriksaan belum dapat dimuat. Coba lagi.',
        authFetch
      );

      if (result.ok && (result.data?.status === 'OK' || result.data?.success)) {
        setInspectionFeedback({ type: 'success', text: 'Permintaan pemeriksaan kamar berhasil dikirim ke Housekeeping.' });
        setConfirmQuickHkAction(null);
        handleRefresh();
      } else {
        const errorMsg = result.errorMessage || 'Status pemeriksaan belum dapat dimuat. Coba lagi.';
        setInspectionFeedback({ type: 'error', text: errorMsg });
      }
    } catch (err: any) {
      console.warn('[QuickDetail] Unexpected error during inspection request:', err);
      setInspectionFeedback({ type: 'error', text: 'Status pemeriksaan belum dapat dimuat. Coba lagi.' });
    } finally {
      setRequestingInspection(false);
    }
  };

  const handleVoucherFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !data?.id) return;
    try {
      setUploadingVoucher(true);
      setInspectionFeedback(null);
      const formData = new FormData();
      formData.append('file', file);
      const res = await authFetch(`/api/reservations/${data.id}/ota-voucher`, {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || json.success === false || json.status === 'ERROR') {
        throw new Error(json.message || 'Gagal mengunggah voucher OTA.');
      }
      setInspectionFeedback({
        type: 'success',
        text: 'Voucher OTA berhasil diunggah. Persyaratan check-in diperbarui.',
      });
      await loadData(false);
      onRefresh?.();
    } catch (err: any) {
      setInspectionFeedback({
        type: 'error',
        text: err.message || 'Gagal mengunggah voucher OTA.',
      });
    } finally {
      setUploadingVoucher(false);
      if (voucherFileInputRef.current) {
        voucherFileInputRef.current.value = '';
      }
    }
  };

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;


  // COMPLIMENTARY HOOKS
  const complimentaryLoadSeqRef = useRef(0);
  const [complimentaryRequest, setComplimentaryRequest] = useState<ComplimentaryRequest | null>(null);
  const [complimentaryLoading, setComplimentaryLoading] = useState(false);
  const [complimentaryError, setComplimentaryError] = useState<string | null>(null);
  const [selectedComplimentaryAction, setSelectedComplimentaryAction] = useState<'REQUEST' | 'APPROVE' | 'REJECT' | 'REVOKE' | null>(null);
  const [complimentaryModalOpen, setComplimentaryModalOpen] = useState(false);

  const complimentaryReservationId = data?.id ?? null;
  const hasViewPermission = hasGranularPermission('reservations.complimentary.view');
  const hasRequestPermission = hasGranularPermission('reservations.complimentary.request');
  const hasApprovePermission = hasGranularPermission('reservations.complimentary.approve');
  const hasRevokePermission = hasGranularPermission('reservations.complimentary.revoke');

  const loadComplimentary = useCallback(async () => {
    const seq = ++complimentaryLoadSeqRef.current;
    if (!complimentaryReservationId || !activePropId || !hasViewPermission) {
      setComplimentaryRequest(null);
      setComplimentaryError(null);
      setComplimentaryLoading(false);
      return;
    }
    setComplimentaryLoading(true);
    setComplimentaryError(null);
    setComplimentaryRequest(null);
    try {
      const req = await getComplimentaryRequest(complimentaryReservationId, activePropId, authFetch);
      if (seq !== complimentaryLoadSeqRef.current) return;
      setComplimentaryRequest(req);
    } catch (err) {
      if (seq !== complimentaryLoadSeqRef.current) return;
      if (err instanceof ComplimentaryApiError && (err.httpStatus === 404 || err.backendCode === 'NOT_FOUND')) {
        setComplimentaryRequest(null);
        return;
      }
      if (err instanceof ComplimentaryApiError && (err.httpStatus === 403 || err.backendCode === 'FORBIDDEN')) {
        setComplimentaryRequest(null);
        setComplimentaryError(null);
        return;
      }
      setComplimentaryError(err instanceof Error ? err.message : String(err));
      setComplimentaryRequest(null);
    } finally {
      if (seq !== complimentaryLoadSeqRef.current) return;
      setComplimentaryLoading(false);
    }
  }, [complimentaryReservationId, activePropId, authFetch, hasViewPermission]);

  useEffect(() => {
    void loadComplimentary();
  }, [loadComplimentary]);

  useEffect(() => {
    return () => {
      complimentaryLoadSeqRef.current += 1;
    };
  }, []);

  const handleComplimentarySuccess = useCallback(async () => {
    if (!complimentaryReservationId) return;
    await loadComplimentary();
    await Promise.resolve(handleRefresh());
  }, [complimentaryReservationId, loadComplimentary, handleRefresh]);

  // COMPLIMENTARY REALTIME: refetch complimentary section when parent signals
  // a ComplimentaryUpdated SSE event for the SAME reservation this panel is showing.
  // - version 0 / absent signal is ignored
  // - only fires when the signaled reservation id matches this panel's id
  const _complimentaryRefreshVersionNum = Number(complimentaryRefreshVersion) || 0;
  const _complimentaryRefreshSignalResId = Number(complimentaryRefreshReservationId);
  const _currentComplimentaryResId = Number(complimentaryReservationId);
  useEffect(() => {
    if (_complimentaryRefreshVersionNum <= 0) return;
    if (!Number.isInteger(_complimentaryRefreshSignalResId) || _complimentaryRefreshSignalResId <= 0) return;
    if (!Number.isInteger(_currentComplimentaryResId) || _currentComplimentaryResId <= 0) return;
    if (_complimentaryRefreshSignalResId !== _currentComplimentaryResId) return;
    void loadComplimentary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [_complimentaryRefreshVersionNum, _complimentaryRefreshSignalResId, _currentComplimentaryResId, loadComplimentary]);

  return (
    <>
      {/* Context Backdrop: transparent/subtle click-catcher to preserve calendar visibility */}
      <div
        className="fixed inset-0 z-50 bg-black/20 backdrop-blur-[0.5px] transition-opacity"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Quick Detail Card / Popover Container */}
      <div
        ref={popoverRef}
        style={
          isMobile
            ? undefined
            : {
                position: 'fixed',
                top: `${popoverPos.top}px`,
                left: `${popoverPos.left}px`,
                width: '360px',
                maxHeight: 'calc(100vh - 32px)',
                zIndex: 60
              }
        }
        role="dialog"
        aria-label="Ringkasan Cepat Reservasi"
        className={`z-60 bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col ${
          isMobile
            ? 'fixed bottom-0 inset-x-0 rounded-b-none max-h-[85vh] animate-in slide-in-from-bottom duration-200'
            : 'animate-in fade-in zoom-in-95 duration-150'
        }`}
      >
        {/* Header (flex-shrink-0) */}
        <div className="flex-shrink-0 px-4 py-3 bg-stone-50 border-b border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider border shrink-0 ${
                isBooked
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : isCheckedIn
                  ? 'bg-sky-50 text-sky-800 border-sky-300'
                  : isCheckedOut
                  ? 'bg-stone-100 text-stone-700 border-stone-300'
                  : 'bg-rose-50 text-rose-800 border-rose-300'
              }`}
            >
              {status}
            </span>

            <div className="flex items-center gap-1 shrink-0">
              {/* Printer action — opens the same print picker as the full drawer */}
              <Tooltip content="Dokumen &amp; Cetak" position="bottom" className="!left-auto !right-0 !translate-x-0">
                <button
                  type="button"
                  onClick={() => setIsThermalModalOpen(true)}
                  aria-label="Dokumen &amp; Cetak"
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-800 hover:bg-stone-200 transition-colors cursor-pointer"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <rect x="3" y="7" width="10" height="6" rx="1" />
                    <path d="M5 7V3.5A1.5 1.5 0 0 1 6.5 2h3A1.5 1.5 0 0 1 11 3.5V7" />
                    <path d="M5 11h6" strokeLinecap="round" />
                    <path d="M11 11h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1h2" strokeLinecap="round" />
                  </svg>
                </button>
              </Tooltip>
              <button
                type="button"
                onClick={onClose}
                className="w-7 h-7 flex items-center justify-center rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-200 text-base font-bold transition-colors cursor-pointer shrink-0"
                aria-label="Tutup Ringkasan"
              >
                ✕
              </button>
            </div>
          </div>

          <h3 className="text-sm font-extrabold text-stone-900 leading-snug break-words">
            {guestName}
          </h3>
        </div>

        {/* Scrollable Content Body (flex-1 min-h-0 overflow-y-auto) */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5 text-xs text-stone-700">
          {/* Missing property safety alert */}
          {isPropertyMissing && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs font-medium space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <span>⚠️</span>
                <span>Properti aktif tidak tersedia.</span>
              </div>
              <p className="text-amber-800 text-[11px]">
                Aksi operasional dinonaktifkan sampai konteks properti valid.
              </p>
            </div>
          )}

          {/* Identity & Room Block */}
          <div className="p-3 bg-stone-50/80 rounded-xl border border-stone-200 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 font-mono text-stone-600 font-medium">
                <span>{bid}</span>
                <button
                  type="button"
                  onClick={handleCopyBid}
                  className="px-1.5 py-0.5 rounded bg-white hover:bg-stone-100 text-stone-600 border border-stone-200 text-[11px] font-sans font-medium transition-colors cursor-pointer"
                  title="Salin Nomor BID"
                >
                  {bidCopied ? 'Tersalin ✓' : 'Salin'}
                </button>
              </div>
            </div>

            <div className="flex items-baseline justify-between pt-1 border-t border-stone-200/80">
              <span className="text-sm font-bold text-stone-900">{roomNumber}</span>
              <span className="text-xs text-stone-600 font-medium">{roomTypeName}</span>
            </div>
          </div>

          {/* Compact reservation context metadata */}
          <div className="p-2.5 bg-white rounded-xl border border-stone-200 space-y-2">
            <div className={`grid gap-2 ${hideRatePlan ? 'grid-cols-1' : 'grid-cols-2'}`}>
              <div>
                <span className="text-[11px] text-stone-500 block font-medium">Sumber</span>
                <strong className="text-xs font-semibold text-stone-800">{sourceLabel}</strong>
              </div>
              {!hideRatePlan && (
                <div>
                  <span className="text-[11px] text-stone-500 block font-medium">Rate Plan</span>
                  <strong className="text-xs font-semibold text-stone-800">{ratePlanLabel}</strong>
                </div>
              )}
            </div>
            {specialRequestsNote ? (
              <div className="pt-1 border-t border-stone-100">
                <span className="text-[11px] text-stone-500 block font-medium">Catatan</span>
                <p className="text-xs text-rose-700 font-semibold line-clamp-2" title={specialRequestsNote}>
                  {specialRequestsNote}
                </p>
              </div>
            ) : null}
          </div>

          {/* COMPLIMENTARY SECTION */}
          {hasViewPermission && (
            <div className="mt-2 p-2.5 bg-amber-50/50 rounded-xl border border-amber-200">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-amber-700">Komplementer</span>
                {!complimentaryRequest && !complimentaryLoading && !complimentaryError && hasRequestPermission && (
                  <button
                    type="button"
                    onClick={() => { setSelectedComplimentaryAction('REQUEST'); setComplimentaryModalOpen(true); }}
                    className="text-[11px] px-2 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded transition-colors cursor-pointer"
                    disabled={complimentaryLoading}
                  >
                    Ajukan
                  </button>
                )}
              </div>
              {complimentaryLoading && !complimentaryRequest && (
                <div className="text-[11px] text-stone-500">Memuat...</div>
              )}
              {complimentaryError && (
                <div className="mt-1 text-[11px] text-red-600">{complimentaryError}</div>
              )}
              {!complimentaryRequest && !complimentaryLoading && !complimentaryError && (
                <div className="text-[11px] text-stone-500">Belum ada permintaan.</div>
              )}
              {complimentaryRequest && (
                <>
                  <div className="text-[11px] text-stone-600">
                    {complimentaryRequest.status === 'PENDING_APPROVAL' && <span className="text-amber-600">Menunggu persetujuan</span>}
                    {complimentaryRequest.status === 'APPROVED' && (
                      <span className="text-emerald-600">
                        Disetujui
                        {complimentaryRequest.applied_adjustment_amount != null && (
                          <> - {new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(complimentaryRequest.applied_adjustment_amount)}</>
                        )}
                      </span>
                    )}
                    {complimentaryRequest.status === 'REJECTED' && <span className="text-red-600">Ditolak</span>}
                    {complimentaryRequest.status === 'REVOKED' && <span className="text-stone-500">Dicabut</span>}
                  </div>
                  {complimentaryRequest.category && (
                    <div className="text-[11px] text-stone-500">Kategori: <span className="text-stone-700">{complimentaryRequest.category}</span></div>
                  )}
                  {complimentaryRequest.reason && (
                    <div className="text-[11px] text-stone-500">Alasan: <span className="text-stone-700">{complimentaryRequest.reason}</span></div>
                  )}
                  {complimentaryRequest.requestor_name_snapshot && complimentaryRequest.requested_at && (
                    <div className="text-[11px] text-stone-500">Pemohon: {complimentaryRequest.requestor_name_snapshot} - {new Date(complimentaryRequest.requested_at).toLocaleDateString('id-ID')}</div>
                  )}
                  {complimentaryRequest.status === 'APPROVED' && complimentaryRequest.approver_name_snapshot && complimentaryRequest.approved_at && (
                    <div className="text-[11px] text-stone-500">Penyetujui: {complimentaryRequest.approver_name_snapshot} - {new Date(complimentaryRequest.approved_at).toLocaleDateString('id-ID')}</div>
                  )}
                  <div className="mt-1 flex gap-1.5">
                    {complimentaryRequest.status === 'PENDING_APPROVAL' && hasApprovePermission && (
                      <>
                        <button
                          type="button"
                          onClick={() => { setSelectedComplimentaryAction('APPROVE'); setComplimentaryModalOpen(true); }}
                          className="text-[11px] px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded transition-colors cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => { setSelectedComplimentaryAction('REJECT'); setComplimentaryModalOpen(true); }}
                          className="text-[11px] px-2 py-0.5 bg-red-100 hover:bg-red-200 text-red-800 rounded transition-colors cursor-pointer"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {complimentaryRequest.status === 'APPROVED' && hasRevokePermission && (
                      <button
                        type="button"
                        onClick={() => { setSelectedComplimentaryAction('REVOKE'); setComplimentaryModalOpen(true); }}
                        className="text-[11px] px-2 py-0.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded transition-colors cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Stay Dates & Duration */}
          <div className="grid grid-cols-2 gap-2 p-2.5 bg-white rounded-xl border border-stone-200">
            <div>
              <span className="text-[11px] text-stone-500 block font-medium">Check-in</span>
              <strong className="text-xs font-mono font-bold text-stone-800">{checkIn}</strong>
            </div>
            <div>
              <span className="text-[11px] text-stone-500 block font-medium">Check-out</span>
              <strong className="text-xs font-mono font-bold text-stone-800">{checkOut}</strong>
            </div>
            <div className="col-span-2 pt-1 border-t border-stone-100 flex items-center justify-between text-[11px]">
              <span className="text-stone-500">Durasi Menginap:</span>
              <strong className="text-stone-800 font-semibold">{isDayUse ? '⚡ Day Use Transit' : `${nights} malam`}</strong>
            </div>
          </div>

          {/* Contact */}
          <div className="flex items-center justify-between px-3 py-2 bg-stone-50/80 rounded-xl border border-stone-200 text-xs">
            <span className="text-stone-500 font-medium">No. Telepon:</span>
            {guestPhone ? (
              <div className="flex items-center gap-1">
                <a
                  href={`tel:${guestPhone}`}
                  className="font-mono font-bold text-emerald-800 hover:text-emerald-700 hover:underline"
                >
                  {guestPhone}
                </a>
                {guestPhone && data?.primary_guest?.primary_guest_id && !isCancelled && !isCheckedOut && (
                  <button
                    type="button"
                    onClick={waHooks.handleOpenWhatsAppModal}
                    title="WhatsApp Tamu"
                    aria-label="WhatsApp Tamu"
                    className="ml-1 inline-flex items-center justify-center w-5 h-5 rounded bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
                  >
                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                    </svg>
                  </button>
                )}
              </div>
            ) : (
              <span className="text-stone-400 italic font-medium">Belum terisi</span>
            )}
          </div>

          {/* Financial Summary */}
          <div className="p-3 bg-stone-50 rounded-xl border border-stone-200 space-y-2">
            <div className="flex items-center justify-between pb-1.5 border-b border-stone-200">
              <span className="text-xs font-bold text-stone-800">Status Pembayaran</span>
              <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${paymentStatus.badgeClass}`}>
                {paymentStatus.label}
              </span>
            </div>

            {loadError && !loading && !fullData && (
              <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between gap-2 text-[11px] text-amber-900">
                <span>⚠️ Rincian terbaru belum termuat sempurna.</span>
                <button
                  type="button"
                  onClick={() => {
                    void loadData(true);
                    void loadComplimentary();
                  }}
                  className="px-2 py-0.5 rounded bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold cursor-pointer shrink-0"
                >
                  Muat Ulang
                </button>
              </div>
            )}

            <div className="space-y-1 text-xs">
              <div className="flex justify-between items-center text-stone-600">
                <span>Total Tagihan:</span>
                <strong className="font-mono font-bold text-stone-900">
                  {loading && totalPrice <= 0 ? (
                    <span className="text-stone-400 font-normal italic animate-pulse">Memuat...</span>
                  ) : !fullData && loadError && totalPrice <= 0 ? (
                    <span className="text-amber-700 font-sans font-semibold">Belum termuat</span>
                  ) : (
                    `Rp ${totalPrice.toLocaleString('id-ID')}`
                  )}
                </strong>
              </div>
              <div className="flex justify-between items-center text-stone-600">
                <span>Sudah Dibayar:</span>
                <strong className="font-mono font-semibold text-emerald-700">
                  {loading && totalPrice <= 0 ? (
                    <span className="text-stone-400 font-normal italic animate-pulse">Memuat...</span>
                  ) : !fullData && loadError && totalPrice <= 0 ? (
                    <span className="text-amber-700 font-sans font-semibold">Belum termuat</span>
                  ) : (
                    `Rp ${amountPaid.toLocaleString('id-ID')}`
                  )}
                </strong>
              </div>
              <div className="flex justify-between items-center text-stone-800 pt-1 border-t border-stone-200 font-bold">
                <span>Sisa Tagihan:</span>
                <strong className="font-mono text-amber-700">
                  {loading && totalPrice <= 0 ? (
                    <span className="text-stone-400 font-normal italic animate-pulse">Memuat...</span>
                  ) : !fullData && loadError && totalPrice <= 0 ? (
                    <span className="text-amber-700 font-sans font-semibold">Belum termuat</span>
                  ) : (
                    `Rp ${remainingBalance.toLocaleString('id-ID')}`
                  )}
                </strong>
              </div>
            </div>
          </div>

          {/* Deposit & Jaminan Section */}
          {data?.id && activePropId && (
            <DepositGuaranteeSection
              reservationId={data.id}
              propertyId={activePropId}
              reservationStatus={data.status}
              remainingBalance={remainingBalance}
              compact
              isMultiRoomBooking={(data.sibling_reservations?.length ?? 0) > 1}
              onRefresh={handleRefresh}
            />
          )}

          {/* POS Orders — daftar pesanan + tambah order scoped ke reservasi ini */}
          {data?.id && activePropId && onOpenPosModal && posAccess.canViewPos && (
            <POSOrderPanel
              propertyId={activePropId}
              reservationId={Number(data.id)}
              onOpenPosModal={onOpenPosModal}
              canViewPos={posAccess.canViewPos}
              canEditPos={posAccess.canEditPos}
              guestName={data?.guest_name || data?.booker_name || undefined}
              roomNumber={data?.room_number || undefined}
              reservationLabel={data?.reservation_code ? `#${data.reservation_code}` : undefined}
              posOrdersRefreshVersion={posOrdersRefreshVersion}
              posOrdersRefreshReservationId={posOrdersRefreshReservationId}
              onOpenCashPayment={onOpenCashPayment}
              reservationStatus={data?.status}
              folioRemainingBalance={remainingBalance}
              onOrderBilledToRoom={() => handleRefresh()}
            />
          )}

          {/* Persyaratan Check-in (Canonical Gate) */}
          {isBooked && (
            <div
              className={`p-3 rounded-xl border text-xs transition-colors ${
                isCheckinEligible
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50/80 border-amber-300 text-amber-950 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between pb-1.5 border-b border-stone-200/60 font-bold">
                <span className="flex items-center gap-1.5 text-stone-800">
                  <span>{isCheckinEligible ? '✓' : '⚠️'}</span>
                  <span>Persyaratan Check-in</span>
                </span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${
                    isCheckinEligible
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      : precheckinEligibility
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-stone-200 text-stone-700 border-stone-300'
                  }`}
                >
                  {isCheckinEligible
                    ? 'Siap Check-in'
                    : precheckinEligibility
                    ? 'Wajib Dilengkapi'
                    : 'Belum Terverifikasi'}
                </span>
              </div>

              <div className="pt-2">
                {isCheckinEligible ? (
                  <div className="flex items-center gap-1.5 text-emerald-800 font-semibold">
                    <span className="text-emerald-600 font-bold">✓</span>
                    <span>Persyaratan Check-in Lengkap</span>
                  </div>
                ) : precheckinEligibility && missingRequirements.length > 0 ? (
                  <div className="space-y-1.5">
                    {missingRequirements.map((req) => {
                      const label = getMissingRequirementLabel(req);
                      const isVoucher = req.code === 'OTA_VOUCHER_MISSING';
                      return (
                        <div key={req.code} className="space-y-1">
                          <div className="flex items-center justify-between gap-1.5 text-rose-700 font-medium">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-rose-500 font-bold flex-shrink-0">✕</span>
                              <span className="text-xs truncate">{label}</span>
                            </div>
                            {isVoucher && (
                              <button
                                type="button"
                                onClick={() => voucherFileInputRef.current?.click()}
                                disabled={uploadingVoucher}
                                className="px-2 py-0.5 text-[10px] font-bold bg-amber-700 hover:bg-amber-800 text-white rounded-md cursor-pointer transition-colors shadow-xs flex items-center gap-1 shrink-0 disabled:opacity-50"
                              >
                                {uploadingVoucher ? 'Mengunggah...' : 'Upload Voucher'}
                              </button>
                            )}
                          </div>
                          {isVoucher && (
                            <input
                              type="file"
                              ref={voucherFileInputRef}
                              onChange={handleVoucherFileSelect}
                              accept="image/jpeg,image/png,application/pdf"
                              className="hidden"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-stone-600">
                    Kesiapan check-in belum dapat diverifikasi.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Inspection feedback message if any */}
          {inspectionFeedback && (
            <div
              className={`p-2.5 text-xs rounded-xl border font-medium flex items-center justify-between gap-2 ${
                inspectionFeedback.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="shrink-0">{inspectionFeedback.type === 'error' ? '⚠️' : '✓'}</span>
                <span className="truncate">{inspectionFeedback.text}</span>
              </div>
              {inspectionFeedback.type === 'error' && (
                <button
                  type="button"
                  onClick={handleRequestInspection}
                  disabled={requestingInspection || isPropertyMissing}
                  className="px-2 py-0.5 rounded bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 text-[11px] font-bold cursor-pointer shrink-0"
                >
                  {requestingInspection ? '...' : 'Coba Lagi'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Action Footer (flex-shrink-0) */}
        <div className="flex-shrink-0 p-3 bg-stone-50 border-t border-stone-200 space-y-2">
          {/* Lifecycle Action Buttons */}
          <div className="flex items-center gap-2">
            {isBooked && (
              <>
                <button
                  type="button"
                  disabled={isPropertyMissing}
                  onClick={() => {
                    if (isPropertyMissing) return;
                    setIsEditModalOpen(true);
                  }}
                  className={`px-3 py-2 font-semibold text-xs rounded-xl border transition-colors whitespace-nowrap ${
                    isPropertyMissing
                      ? 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed'
                      : 'bg-white hover:bg-stone-100 text-stone-700 border-stone-300 cursor-pointer'
                  }`}
                >
                  Edit
                </button>

                {onCheckin && (
                  <button
                    type="button"
                    disabled={isPropertyMissing}
                    onClick={() => {
                      if (isPropertyMissing) return;
                      if (!isCheckinEligible) {
                        onOpenFullDetail(data);
                        return;
                      }
                      onCheckin(data.id, data.primary_guest?.primary_guest_id || null);
                      onClose();
                    }}
                    className={`flex-1 py-2 px-3 font-bold text-xs rounded-xl shadow-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                      isPropertyMissing
                        ? 'bg-stone-200 text-stone-400 border border-stone-300 cursor-not-allowed'
                        : isCheckinEligible
                        ? 'bg-emerald-800 hover:bg-emerald-700 text-white cursor-pointer'
                        : 'bg-stone-200 text-stone-500 border border-stone-300 cursor-pointer'
                    }`}
                    title={
                      isPropertyMissing
                        ? 'Properti aktif tidak tersedia'
                        : isCheckinEligible
                        ? 'Check-in Tamu'
                        : 'Lengkapi persyaratan check-in'
                    }
                  >
                    <span>{isCheckinEligible ? '✓' : '🔒'}</span>
                    <span>Check-in Tamu</span>
                  </button>
                )}

                {onCancel && (
                  <button
                    type="button"
                    disabled={isPropertyMissing}
                    onClick={() => {
                      if (isPropertyMissing) return;
                      onCancel(data.id);
                      onClose();
                    }}
                    className={`px-3 py-2 font-semibold text-xs rounded-xl border transition-colors whitespace-nowrap ${
                      isPropertyMissing
                        ? 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed'
                        : 'bg-rose-50/70 hover:bg-rose-100 text-rose-700 border-rose-200 cursor-pointer'
                    }`}
                  >
                    Batalkan
                  </button>
                )}
              </>
            )}

            {isCheckedIn && (
              <div className="w-full space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={requestingMakeUp || isPropertyMissing}
                    onClick={() => setConfirmQuickHkAction('MAKEUP')}
                    title="Minta Housekeeping merapikan kamar tamu menginap & mengisi ulang complimentary harian"
                    className="w-full py-2 px-2.5 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 font-bold text-xs rounded-xl transition-colors cursor-pointer text-center disabled:opacity-50"
                  >
                    {requestingMakeUp ? 'Mengirim...' : 'Make Up Room'}
                  </button>

                  {data.require_checkout_inspection && (!data.checkout_inspection || data.checkout_inspection.clearance_state === 'REQUESTED' || data.checkout_inspection.clearance_state === 'INSPECTING') ? (
                    !data.checkout_inspection ? (
                      <button
                        type="button"
                        disabled={requestingInspection || isPropertyMissing}
                        onClick={() => setConfirmQuickHkAction('CHECKOUT_CHECK')}
                        className="w-full py-2 px-2.5 bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer text-center"
                      >
                        {requestingInspection ? 'Meminta...' : 'Minta Pemeriksaan'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="w-full py-2 px-2.5 bg-stone-200 text-stone-500 font-bold text-xs rounded-xl cursor-not-allowed text-center"
                        title="Pemeriksaan Housekeeping sedang berjalan"
                      >
                        ⏳ Cek Housekeeping
                      </button>
                    )
                  ) : (
                    onCheckout && (
                      <button
                        type="button"
                        disabled={isPropertyMissing || loading || Boolean(loadError && !fullData)}
                        onClick={() => {
                          if (isPropertyMissing || loading || (loadError && !fullData)) return;
                          onCheckout(data.id);
                          onClose();
                        }}
                        title={
                          loadError && !fullData
                            ? 'Muat ulang rincian tagihan terlebih dahulu sebelum check-out'
                            : undefined
                        }
                        className={`w-full py-2 px-2.5 font-bold text-xs rounded-xl shadow-xs transition-colors text-center ${
                          isPropertyMissing || loading || (loadError && !fullData)
                            ? 'bg-stone-200 text-stone-400 border border-stone-300 cursor-not-allowed'
                            : 'bg-amber-700 hover:bg-amber-600 text-white cursor-pointer'
                        }`}
                      >
                        Check-out Tamu
                      </button>
                    )
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isPropertyMissing}
                    onClick={() => {
                      if (isPropertyMissing) return;
                      setIsEditModalOpen(true);
                    }}
                    className={`w-full py-2 px-2.5 font-semibold text-xs rounded-xl border transition-colors text-center ${
                      isPropertyMissing
                        ? 'bg-stone-100 text-stone-400 border-stone-200 cursor-not-allowed'
                        : 'bg-white hover:bg-stone-100 text-stone-700 border-stone-300 cursor-pointer'
                    }`}
                  >
                    Edit Reservasi
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenFullDetail(data)}
                    className="w-full py-2 px-2.5 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-900 border border-emerald-200 text-xs font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1"
                  >
                    <span>Detail Lengkap</span>
                    <span>→</span>
                  </button>
                </div>
              </div>
            )}

            {(isCheckedOut || isCancelled) && (
              <div className="flex-1 py-1.5 px-3 bg-stone-100 text-stone-600 rounded-xl text-xs font-semibold text-center border border-stone-200">
                {isCheckedOut ? '● Reservasi telah selesai' : '● Reservasi telah dibatalkan'}
              </div>
            )}
          </div>


          {/* COMPLIMENTARY MODAL */}
          {complimentaryModalOpen && complimentaryReservationId && activePropId && (
            <ComplimentaryActionModal
              isOpen={complimentaryModalOpen}
              onClose={() => {
                setComplimentaryModalOpen(false);
                setSelectedComplimentaryAction(null);
              }}
              action={selectedComplimentaryAction || 'REQUEST'}
              reservationId={complimentaryReservationId}
              propertyId={activePropId}
              requestId={complimentaryRequest?.id}
              authFetch={authFetch}
              onSuccess={handleComplimentarySuccess}
            />
          )}

          {/* Primary "Buka Detail Lengkap" link (shown for non-CHECKED_IN states since CHECKED_IN has it in the 2x2 grid) */}
          {!isCheckedIn && (
            <button
              type="button"
              onClick={() => onOpenFullDetail(data)}
              className="w-full py-1.5 text-center text-emerald-800 hover:text-emerald-900 hover:bg-emerald-50 text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1"
            >
              <span>Buka Detail Lengkap</span>
              <span>→</span>
            </button>
          )}
        </div>
      </div>

      {/* Embedded Edit Modal when triggered from Quick Detail */}
      {isEditModalOpen && activePropId && (
        <EditReservationModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          reservation={data}
          propertyId={activePropId}
          onSuccess={() => {
            setIsEditModalOpen(false);
            onRefresh?.();
            onClose();
          }}
        />
      )}

      {/* GUEST-COMM-WA: WhatsApp Quick Action Modal */}
      <WhatsAppQuickActionModal
        isOpen={waHooks.isWhatsAppModalOpen}
        guestName={guestName}
        guestPhone={guestPhone}
        hooks={waHooks}
      />

      {/* Print: Thermal Receipt + Registration Form (same modals as the full drawer)
          Rendered in a local layer above the quick-summary card (z-60).
          The shared Modal inside uses z-50; this wrapper lifts the whole print layer
          to z-[70] so both the print picker/preview and the registration form sit
          above the card. Only rendered when one of the print modals is open; no
          backdrop handler added here — the shared Modal's own backdrop/close
          behaviour is preserved. */}
      {/* Confirmation Modal for Make Up Room & Pre-Checkout Inspection (rendered at top z-[80] with portal overlay protection) */}
      {confirmQuickHkAction && (
        <div
          role="dialog"
          aria-modal="true"
          data-portal-overlay="true"
          onClick={(e) => e.stopPropagation()}
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-stone-200 overflow-hidden">
            <div
              className={`px-5 py-3.5 text-white ${
                confirmQuickHkAction === 'MAKEUP' ? 'bg-sky-900' : 'bg-[#123524]'
              }`}
            >
              <h3 className="text-sm font-bold">
                {confirmQuickHkAction === 'MAKEUP'
                  ? `Konfirmasi Make Up Room — Kamar ${data.room_number || data.room?.room_number || '-'}`
                  : `Konfirmasi Pemeriksaan Pre-Checkout — Kamar ${data.room_number || data.room?.room_number || '-'}`}
              </h3>
              <p className="text-[11px] opacity-85 mt-0.5">
                Tamu: {data.primary_guest?.full_name || data.guest_name || '-'}
              </p>
            </div>
            <div className="p-4 space-y-3.5 text-xs text-stone-700">
              {confirmQuickHkAction === 'MAKEUP' ? (
                <>
                  <p className="leading-relaxed">
                    Apakah Anda yakin ingin mengirim instruksi{' '}
                    <strong className="font-bold text-sky-900">
                      Make Up Room &amp; Pengisian Ulang Complimentary
                    </strong>{' '}
                    untuk Kamar {data.room_number || data.room?.room_number || '-'} ke HP Housekeeping?
                  </p>
                  <div>
                    <label className="block text-[11px] font-bold text-stone-600 mb-1">
                      Catatan untuk Housekeeping (Opsional)
                    </label>
                    <input
                      type="text"
                      value={quickMakeUpNote}
                      onChange={(e) => setQuickMakeUpNote(e.target.value)}
                      placeholder="Contoh: Tamu minta ekstra handuk / sedang makan siang..."
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-stone-800 text-xs"
                    />
                  </div>
                </>
              ) : (
                <p className="leading-relaxed">
                  Apakah Anda yakin tamu Kamar {data.room_number || data.room?.room_number || '-'} hendak Check-out dan ingin mengirim panggilan{' '}
                  <strong className="font-bold text-emerald-900">
                    Pemeriksaan Kamar &amp; Minibar
                  </strong>{' '}
                  ke HP Housekeeping?
                </p>
              )}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
                <button
                  type="button"
                  disabled={requestingMakeUp || requestingInspection}
                  onClick={() => {
                    setConfirmQuickHkAction(null);
                    setQuickMakeUpNote('');
                  }}
                  className="px-3.5 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold text-xs cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={requestingMakeUp || requestingInspection}
                  onClick={() => {
                    if (confirmQuickHkAction === 'MAKEUP') {
                      void handleRequestMakeUpRoom(quickMakeUpNote);
                    } else {
                      void handleRequestInspection();
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-white font-bold text-xs shadow-xs cursor-pointer disabled:opacity-50 ${
                    confirmQuickHkAction === 'MAKEUP'
                      ? 'bg-sky-700 hover:bg-sky-600'
                      : 'bg-[#123524] hover:bg-emerald-900'
                  }`}
                >
                  {requestingMakeUp || requestingInspection
                    ? 'Mengirim...'
                    : confirmQuickHkAction === 'MAKEUP'
                    ? 'Ya, Kirim Make Up Room'
                    : 'Ya, Minta Pemeriksaan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {(isThermalModalOpen || isRegistrationModalOpen) && activePropId && (
        <div className="fixed inset-0 z-[70]">
          {isThermalModalOpen && (
            <ThermalReceiptModal
              isOpen={isThermalModalOpen}
              onClose={() => setIsThermalModalOpen(false)}
              reservationId={Number(reservation.id)}
              propertyId={activePropId}
              reservation={data}
              propertyBranding={propertyBranding ?? null}
              propertyInfo={propertyInfo}
              authFetch={authFetch}
              onOpenRegistrationForm={() => {
                setIsThermalModalOpen(false);
                setIsRegistrationModalOpen(true);
              }}
            />
          )}

          {isRegistrationModalOpen && (
            <RegistrationFormModal
              isOpen={isRegistrationModalOpen}
              onClose={() => setIsRegistrationModalOpen(false)}
              reservationId={Number(reservation.id)}
              propertyId={activePropId}
              reservation={data}
              propertyBranding={propertyBranding ?? undefined}
              propertyInfo={propertyInfo ? {
                id: propertyInfo.id,
                name: propertyInfo.name,
                address: propertyInfo.address ?? undefined,
                phone: propertyInfo.phone ?? undefined,
              } : undefined}
              authFetch={authFetch}
            />
          )}
        </div>
      )}
    </>
  );
}
