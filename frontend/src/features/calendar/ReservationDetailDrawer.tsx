import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { safeFetchJson } from './calendarApi';
import { useAuditLog } from './useAuditLog';
import { EditReservationModal } from './EditReservationModal';
import { RoomMoveModal } from './RoomMoveModal';
import { AddStayChargeModal } from './AddStayChargeModal';
import { AddRoomToBookingModal } from './AddRoomToBookingModal';
import { NoShowConfirmationModal } from './NoShowConfirmationModal';
import { MaintenanceIssuesModal } from '../housekeeping/MaintenanceIssuesModal';
import { MinibarCheckoutConfirmationCard } from '../housekeeping/MinibarCheckoutConfirmationCard';
import IdentityExtractionModal, { type ExtractedIdentityData } from '../booking/IdentityExtractionModal';
import { useSecureDocumentBlob } from '../common/useSecureDocumentBlob';
import { IDENTITY_DOCUMENT_MISSING_MESSAGE } from '../identity/identityDocumentUi';
import { useAuth } from '../auth/AuthContext';
import { Modal } from '../../design-system/Modal';
import { Tooltip } from '../../design-system/Tooltip';
import { ComplimentaryActionModal } from './ComplimentaryActionModal';
import { getComplimentaryRequest, type ComplimentaryRequest, ComplimentaryApiError } from './complimentaryApi';
import DepositGuaranteeSection from '../deposits/DepositGuaranteeSection';
import POSOrderPanel from '../pos/POSOrderPanel';
import { getPosAccess } from '../pos/posPermissions';
import { deriveGuaranteeCloseDecision, type GuaranteeLoadStatus } from '../deposits/guaranteeScopePolicy';
import {
  buildCheckinReadinessRows,
  resolveAuthoritativeReservationFinancials,
  isChecklistRequirementActionable,
} from './precheckinGateUi';
import {
  canEditReservationSpecialRequests,
  formatReservationRatePlanLabel,
  formatReservationSourceLabel,
  isOtaReservation,
  reservationSpecialRequestsText,
} from './reservationContextMetadata';
import ThermalReceiptModal from '../thermalReceipt/ThermalReceiptModal';
import RegistrationFormModal from '../print/registration/RegistrationFormModal';
import type { PropertyBrandingConfig } from '../propertySettings/propertyBrandingTypes';
import { useWhatsAppQuickAction } from './useWhatsAppQuickAction';
import WhatsAppQuickActionModal from './WhatsAppQuickActionModal';
import {
  BreakfastPackageSelector,
  type BreakfastSelectionItem,
  type BreakfastPackageMeta,
  isBreakfastRatePlan,
} from '../booking/BreakfastPackageSelector';

interface Props {
  reservation: any;
  propertyId?: number | null;
  onClose: () => void;
  onRefresh: () => void;
  onSelectReservation?: (
    reservationId: number,
    reservationData?: any
  ) => void;
  onCheckin: (reservationId: number, expectedPrimaryGuestId?: number | null) => void;
  onCheckout: (
    reservationId: number,
    reservationHint?: any,
    onSuccess?: (updatedDto?: any) => Promise<void> | void
  ) => void;
  onCancel: (reservationId: number) => void;
  onRequestCheckoutInspection?: (reservationId: number) => void;
  onToggleRoomStatus?: (roomId: string) => void;
  onOpenStayChange?: (reservation: any) => void;
  roomStatuses?: Record<string, string>;
  propertyFeatures?: Record<string, any>;
  // CHECKOUT-INSPECTION REALTIME: parent-owned refresh signal for inspection-clearance changes.
  // Version bump + matching reservation id triggers a targeted refetch of THIS drawer's detail.
  checkoutInspectionRefreshVersion?: number;
  checkoutInspectionRefreshReservationId?: number | null;
  propertyBranding?: PropertyBrandingConfig | null;
  propertyInfo?: { id?: number; name?: string; address?: string | null; phone?: string | null } | null;
  // COMPLIMENTARY REALTIME: parent-owned refresh signal for complimentary changes.
  // Version bump + matching reservation id triggers a targeted refetch of THIS drawer's
  // complimentary section without remounting or reloading the full reservation detail.
  complimentaryRefreshVersion?: number;
  complimentaryRefreshReservationId?: number | null;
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
  /** Buka Tagihan Tamu (Guest Folio) di Dokumen & Print untuk reservasi ini. */
  onOpenGuestFolio?: (reservationId: number) => void;
}

/** One row of the reservation activity log timeline (backend redacted DTO). */
export type AuditLogEntry = import('./useAuditLog').AuditLogEntry;

/** GET /api/reservations/:id/audit response envelope. */
export type AuditLogResponse = import('./useAuditLog').AuditLogResponse;

/* ─────────────────────────────────────────────────────────────────────────
   CHECKIN-READINESS CHECKLIST — reusable sub-component
   Used only in ReservationDetailDrawer.tsx for the actionable
   "Syarat Wajib Check-in Belum Lengkap" checklist.
   Each row shows: status icon, label, and (if not met) a direct action button.
   ───────────────────────────────────────────────────────────────────────── */

interface CheckinReadinessChecklistProps {
  precheckinEligibility: any;
  missingRequirements: Array<{ code: string; label?: string }>;
  canShowPaymentForm: boolean;
  canManagePaymentEvidence: boolean;
  hasGuaranteeSection: boolean;
  canEditGuestData: boolean;
  onNavigate: (tab: string, anchor: string) => void;
}

/**
 * Requirement codes that have a navigator action in the drawer.
 * Each known code maps to a canonical (tab, anchor) pair.
 * Unknown codes (e.g. PRECHECKIN_EVALUATION_FAILED) are NOT in this map,
 * so they remain informational / fail-closed with no action button.
 */
const REQUIREMENT_ACTION_MAP: Record<
  string,
  {
    actionLabel: string;
    tab: string;
    anchor: string;
    needsGate: 'payment_form' | 'payment_evidence' | 'guarantee' | null;
  }
> = {
  PRIMARY_GUEST_NAME_MISSING: {
    actionLabel: 'Lengkapi Nama',
    tab: 'tamu-kamar',
    anchor: 'guest-card',
    needsGate: null,
  },
  PRIMARY_GUEST_PHONE_MISSING: {
    actionLabel: 'Lengkapi No. Telp',
    tab: 'tamu-kamar',
    anchor: 'guest-phone-section',
    needsGate: null,
  },
  ROOM_NOT_READY: {
    actionLabel: 'Periksa Kamar',
    tab: 'tamu-kamar',
    anchor: 'room-findings-block',
    needsGate: null,
  },
  IDENTITY_DOCUMENT_MISSING: {
    actionLabel: 'Lengkapi Identitas',
    tab: 'tamu-kamar',
    anchor: 'ktp-card',
    needsGate: null,
  },
  PAYMENT_MISSING: {
    actionLabel: 'Catat Pembayaran',
    tab: 'pembayaran',
    anchor: 'payment-form',
    needsGate: 'payment_form',
  },
  PAYMENT_EVIDENCE_MISSING: {
    actionLabel: 'Upload Bukti',
    tab: 'pembayaran',
    anchor: 'payment-history-section',
    needsGate: 'payment_evidence',
  },
  GUARANTEE_MISSING: {
    actionLabel: 'Tambah Jaminan',
    tab: 'deposit-jaminan',
    anchor: 'deposit-guarantee-section',
    needsGate: 'guarantee',
  },
};

function CheckinReadinessChecklist({
  precheckinEligibility,
  missingRequirements,
  canShowPaymentForm,
  canManagePaymentEvidence,
  hasGuaranteeSection,
  canEditGuestData,
  onNavigate,
}: CheckinReadinessChecklistProps) {
  // Derive display rows from the canonical readiness function in
  // precheckinGateUi.ts. Every backend missing code is surfaced as a row;
  // unknown / PRECHECKIN_EVALUATION_FAILED codes are never dropped.
  const rows = buildCheckinReadinessRows(precheckinEligibility, missingRequirements);

  const metCount = rows.filter(r => r.isMet).length;
  const totalRows = rows.length;
  // Sederhanakan tampilan checklist: default hanya syarat yang BELUM terpenuhi
  // yang di-render sebagai baris. Syarat terpenuhi diringkas dengan jumlah +
  // tombol "Lihat semua" yang membuka daftar lengkap.
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const unmetRows = rows.filter(r => !r.isMet);
  const displayRows = showAllRows ? rows : unmetRows;

  const handleAction = (code: string) => {
    if (
      !isChecklistRequirementActionable(code, {
        canShowPaymentForm,
        canManagePaymentEvidence,
        hasGuaranteeSection,
        canEditGuestData,
      })
    ) {
      return;
    }
    const cfg = REQUIREMENT_ACTION_MAP[code];
    if (!cfg) return;
    onNavigate(cfg.tab, cfg.anchor);
  };

  const progressPct = totalRows > 0 ? Math.round((metCount / totalRows) * 100) : 0;

  return (
    <div className="space-y-2">
      {/* Progress row with counter + progress bar (uses actual metCount/totalRows) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] font-semibold text-stone-600">
          <span>
            {metCount} dari {totalRows} terpenuhi
          </span>
          <span className="text-stone-500 font-medium">{progressPct}%</span>
        </div>
        <div className="h-1.5 w-full bg-stone-200 rounded-full overflow-hidden" role="progressbar" aria-label="Kelengkapan persyaratan check-in" aria-valuenow={metCount} aria-valuemin={0} aria-valuemax={totalRows}>
          <div
            className={`h-full rounded-full transition-all ${metCount === totalRows ? 'bg-emerald-500' : 'bg-rose-400'}`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Checklist rows — default: hanya yang belum terpenuhi */}
      {displayRows.map(row => {
        // Action config lives in the drawer (UI concern); row metadata
        // (code/isMet/label) comes from canonical buildCheckinReadinessRows.
        const action = REQUIREMENT_ACTION_MAP[row.code];
        const hasActionableButton =
          !row.isMet &&
          Boolean(action) &&
          isChecklistRequirementActionable(row.code, {
            canShowPaymentForm,
            canManagePaymentEvidence,
            hasGuaranteeSection,
            canEditGuestData,
          });

        // Primary (solid) vs secondary (outline) action styling:
        // "Catat Pembayaran" (PAYMENT_MISSING) is the primary solid-green action;
        // every other actionable requirement uses an outlined green button.
        const isPrimaryAction = row.code === 'PAYMENT_MISSING';

        return (
          <div
            key={row.code}
            className={`flex items-center gap-2 text-xs py-1.5 px-2.5 rounded-lg border ${
              row.isMet
                ? 'bg-white border-emerald-100'
                : 'bg-rose-50/60 border-rose-200'
            }`}
          >
            {/* Status icon */}
            <span
              className={`flex-shrink-0 w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold ${
                row.isMet
                  ? 'bg-emerald-500 text-white'
                  : 'bg-rose-500 text-white'
              }`}
            >
              {row.isMet ? '\u2713' : '!'}
            </span>

            {/* Label */}
            <span
              className={`flex-1 ${
                row.isMet ? 'text-emerald-800' : 'text-rose-700 font-medium'
              }`}
            >
              {row.label}
            </span>

            {/* Status tag */}
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold shrink-0 ${
                row.isMet
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {row.isMet ? 'Selesai' : 'Belum'}
            </span>

            {/* Action button (only for not-met rows with a usable handler) */}
            {!row.isMet && hasActionableButton && action && (
              <button
                type="button"
                onClick={() => handleAction(row.code)}
                className={`px-2 py-0.5 text-[10px] font-bold rounded shrink-0 cursor-pointer transition-colors ${
                  isPrimaryAction
                    ? 'bg-emerald-800 hover:bg-emerald-700 text-white'
                    : 'bg-white border border-emerald-700 hover:bg-emerald-50 text-emerald-800'
                }`}
                title={action.actionLabel}
              >
                {action.actionLabel}
              </button>
            )}

            {/* No-action indicator for not-met rows without a handler */}
            {!row.isMet && !hasActionableButton && (
              <span className="text-[10px] text-rose-500 shrink-0 italic">
                (aksi tidak tersedia)
              </span>
            )}
          </div>
        );
      })}

      {/* Note for unmet rows with no action */}
      {unmetRows.some(r => !r.hasKnownAction) && (
        <div className="text-[11px] text-stone-500 mt-1 px-2.5">
          Beberapa syarat memerlukan tindakan di luar panel ini (misalnya menunggu
          kamar siap dari Housekeeping).
        </div>
      )}

      {/* Toggle daftar lengkap: hanya tampil ketika ada baris tersembunyi
          (syarat yang sudah terpenuhi disembunyikan pada tampilan default) */}
      {metCount > 0 && unmetRows.length < totalRows && (
        <button
          type="button"
          onClick={() => setShowAllRows(v => !v)}
          className="w-full py-1.5 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer"
        >
          {showAllRows ? 'Tutup daftar lengkap' : 'Lihat semua'}
        </button>
      )}
    </div>
  );
}

export default function ReservationDetailDrawer({
  reservation,
  propertyId,
  onClose,
  onRefresh,
  onSelectReservation,
  onCheckin,
  onCheckout,
  onCancel,
  onOpenStayChange: _onOpenStayChange,
  checkoutInspectionRefreshVersion,
  checkoutInspectionRefreshReservationId,
  propertyBranding,
  propertyInfo,
  complimentaryRefreshVersion,
  complimentaryRefreshReservationId,
  onOpenPosModal,
  posOrdersRefreshVersion,
  posOrdersRefreshReservationId,
  onOpenCashPayment,
  onOpenGuestFolio,
}: Props) {
  const [detailData, setDetailData] = useState<any>(reservation);
  const [loading, setLoading] = useState<boolean>(false);
  // Visual tab navigation state (shell only — all tab panes remain React-mounted;
  // inactive panes use display:none so internal component state survives tab switches).
  // Default tab sesuai urutan navigasi yang disetujui Owner: Data Tamu pertama.
  const [activeTab, setActiveTab] = useState<'ringkasan' | 'tamu-kamar' | 'pembayaran' | 'deposit-jaminan' | 'dokumen' | 'riwayat'>('tamu-kamar');
  // Per-pane visibility helper: returns 'hidden' when the pane is NOT the active tab.
  // Keeping every pane mounted (display:none) preserves DepositGuaranteeSection internals,
  // payment draft state, modal state, etc. while the user switches tabs.
  const isTabVisible = (tab: 'ringkasan' | 'tamu-kamar' | 'pembayaran' | 'deposit-jaminan' | 'dokumen' | 'riwayat') =>
    activeTab === tab ? '' : 'hidden';
  const [folioData, setFolioData] = useState<any>(null);
  const [deletingFolioEntryId, setDeletingFolioEntryId] = useState<number | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [isRoomMoveModalOpen, setIsRoomMoveModalOpen] = useState<boolean>(false);
  const [isAddChargeModalOpen, setIsAddChargeModalOpen] = useState<boolean>(false);
  const [isAddRoomModalOpen, setIsAddRoomModalOpen] = useState<boolean>(false);
  const [addRoomDefaults, setAddRoomDefaults] = useState<{
    roomTypeId?: number | null;
    roomId?: number | null;
    ratePlanId?: number | null;
  }>({});
  const [showCancelledSiblings, setShowCancelledSiblings] = useState<boolean>(false);
  const [isNoShowModalOpen, setIsNoShowModalOpen] = useState<boolean>(false);
  const [activeRoomFindings, setActiveRoomFindings] = useState<any[]>([]);
  const [isResolveModalOpen, setIsResolveModalOpen] = useState<boolean>(false);
  const [paymentDraft, setPaymentDraft] = useState<string>('');
  const [paymentScope, setPaymentScope] = useState<'ROOM' | 'GROUP'>('ROOM');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'TRANSFER' | 'QRIS' | 'DEBIT_CARD' | 'CREDIT_CARD'>('CASH');
  const [paymentEvidenceFile, setPaymentEvidenceFile] = useState<File | null>(null);
  const paymentEvidenceInputRef = useRef<HTMLInputElement | null>(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState<boolean>(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [bidCopied, setBidCopied] = useState(false);
  const [requestingInspection, setRequestingInspection] = useState<boolean>(false);
  const [inspectionMsg, setInspectionMsg] = useState<string | null>(null);

  // Guest Phone & Identity/KTP Management States
   const [isIdentityModalOpen, setIsIdentityModalOpen] = useState<boolean>(false);
   const [isEditingPhone, setIsEditingPhone] = useState<boolean>(false);
   const [phoneDraft, setPhoneDraft] = useState<string>('');
   const [savingPhone, setSavingPhone] = useState<boolean>(false);
   const [isEditingNotes, setIsEditingNotes] = useState<boolean>(false);
   const [notesDraft, setNotesDraft] = useState<string>('');
   const [savingNotes, setSavingNotes] = useState<boolean>(false);
   const [notesFeedback, setNotesFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
   const [breakfastItemsDraft, setBreakfastItemsDraft] = useState<BreakfastSelectionItem[]>(
     Array.isArray(reservation?.breakfast_items_json) ? reservation.breakfast_items_json : []
   );
   const [breakfastMetaDraft, setBreakfastMetaDraft] = useState<BreakfastPackageMeta | null>(
     reservation?.breakfast_package_meta && typeof reservation.breakfast_package_meta === 'object'
       ? reservation.breakfast_package_meta
       : null
   );
   const [savingBreakfast, setSavingBreakfast] = useState<boolean>(false);
   const [isKtpPreviewOpen, setIsKtpPreviewOpen] = useState<boolean>(false);
   const [isPaymentEvidencePreviewOpen, setIsPaymentEvidencePreviewOpen] = useState<boolean>(false);
   // KTP-MATCH-1: Mismatch detection state — stores full scanned identity data
   const [ktpMismatchState, setKtpMismatchState] = useState<{
     scannedData: ExtractedIdentityData;
     currentPrimaryGuestId: number | null;
     currentPrimaryGuestName: string | null;
     currentPrimaryGuestNik: string | null;
   } | null>(null);
    const [replacingPrimaryGuest, setReplacingPrimaryGuest] = useState<boolean>(false);
    // PAYMENT-EVIDENCE-VIEW-1: per-payment evidence preview state
    const [activePaymentEvidenceId, setActivePaymentEvidenceId] = useState<number | null>(null);
    const [activePaymentEvidenceMime, setActivePaymentEvidenceMime] = useState<string>('');
    const [activePaymentEvidencePaymentId, setActivePaymentEvidencePaymentId] = useState<number | null>(null);
    // PAYMENT-EVIDENCE-VIEW-1: upload/replace state
    const [uploadingEvidencePaymentId, setUploadingEvidencePaymentId] = useState<number | null>(null);
    const [replacingEvidencePaymentId, setReplacingEvidencePaymentId] = useState<number | null>(null);
    const [evidenceUploadError, setEvidenceUploadError] = useState<string | null>(null);
    const [evidenceUploadSuccess, setEvidenceUploadSuccess] = useState<string | null>(null);
    const [guaranteeState, setGuaranteeState] = useState<{ status: GuaranteeLoadStatus; roomUnresolved: boolean; groupUnresolved: boolean }>({ status: 'loading', roomUnresolved: false, groupUnresolved: false });
    const [showGuaranteeWarning, setShowGuaranteeWarning] = useState(false);
    const [showGuaranteeVerificationWarning, setShowGuaranteeVerificationWarning] = useState(false);
    const [pendingGuaranteeClose, setPendingGuaranteeClose] = useState(false);
    const [isThermalModalOpen, setIsThermalModalOpen] = useState(false);
    const [isRegistrationModalOpen, setIsRegistrationModalOpen] = useState(false);

    // Guest CRM data (fetched from /api/guests/:id when primaryGuestId available)
    type GuestCrmStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error';
    const [guestCrmData, setGuestCrmData] = useState<any>(null);
    const [guestCrmStatus, setGuestCrmStatus] = useState<GuestCrmStatus>('idle');
    const [guestCrmError, setGuestCrmError] = useState<{ httpStatus: number; message: string } | null>(null);
    const guestCrmRetryKeyRef = useRef(0);
    const [guestCrmRetryCount, setGuestCrmRetryCount] = useState(0);
    const [redeemingPoints, setRedeemingPoints] = useState(false);
    const [redeemPointsDraft, setRedeemPointsDraft] = useState<string>('');
    const [redeemFeedback, setRedeemFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // ---- Activity Log (Riwayat) state — delegated to useAuditLog hook ----
    // The hook owns entries, hasMore, cursor, loading, error, loadMoreError,
    // in-flight guard, generation-based stale-context discard, and auto-load.
    const { authFetch, user, hasGranularPermission, effectiveAccess } = useAuth();
    const posAccess = useMemo(
      () => getPosAccess(effectiveAccess, hasGranularPermission),
      [effectiveAccess, hasGranularPermission],
    );

  // KTP-MATCH-1 Patch K1: use canonical PRIMARY_GUEST document, never fall back
  // to legacy reservation.ktp_path when a PG relation exists.
  const hasCanonicalPrimaryGuest = Boolean(detailData?.primary_guest?.primary_guest_id);
  const ktpDocPath = hasCanonicalPrimaryGuest
    ? (detailData.primary_guest?.primary_guest_identity_path || null)
    : ((detailData || reservation)?.ktp_path || null);
  const ktpIdentityNumber = hasCanonicalPrimaryGuest
    ? (detailData.primary_guest?.primary_guest_identity_number || null)
    : ((detailData || reservation)?.identity_number || null);

  // Distinguish "terlampir" (canonical storage key present) vs
  // "terverifikasi" (has_valid_identity flag true) — consistent with
  // reservationEditIdentityGuard Gate 3 and checkinGateService.
  // The legacy identity_path is advisory only; it must NOT substitute
  // for the storage key as proof of a canonical document.
  const ktpIdentityAttached = Boolean(detailData?.primary_guest?.primary_guest_identity_storage_key?.trim());
  const ktpIdentityVerified = Boolean(detailData?.primary_guest?.primary_guest_identity_verified);
  const primaryGuestName = detailData?.primary_guest?.primary_guest_name || (detailData || reservation)?.guest_name || null;
  const primaryGuestId = detailData?.primary_guest?.primary_guest_id ?? null;
  // Actual identity type from backend (KTP, PASPOR, etc.); fall back to 'KTP' if unknown.
  const identityTypeLabel: string = detailData?.primary_guest?.primary_guest_identity_type
    ? String(detailData.primary_guest.primary_guest_identity_type).toUpperCase()
    : (ktpIdentityNumber ? 'KTP' : '');

  // Secure temporary Blob Object URLs for in-app preview (Zero credentials in query string/history)
  const currentRes = detailData || reservation;
  const {
    blobUrl: ktpBlobUrl,
    loading: ktpLoading,
    error: ktpError,
    isHistoricalFileMissing: isKtpHistoricalMissing
  } = useSecureDocumentBlob(ktpDocPath, isKtpPreviewOpen);
  const { blobUrl: paymentEvidenceBlobUrl, loading: paymentEvidenceLoading, error: paymentEvidenceError } = useSecureDocumentBlob(currentRes?.bukti_bayar_path, isPaymentEvidencePreviewOpen);

  // Keyboard Escape listener for document preview modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isKtpPreviewOpen) setIsKtpPreviewOpen(false);
        if (isPaymentEvidencePreviewOpen) setIsPaymentEvidencePreviewOpen(false);
      }
    };
    if (isKtpPreviewOpen || isPaymentEvidencePreviewOpen) {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [isKtpPreviewOpen, isPaymentEvidencePreviewOpen]);

  // Strict property resolution: active property context OR canonical reservation.property_id
  const activePropId: number | null = (propertyId ?? detailData?.property_id ?? reservation?.property_id)
    ? Number(propertyId || detailData?.property_id || reservation?.property_id)
    : null;

  // Load room active findings
  const loadRoomFindings = useCallback(async (roomId?: number, propId?: number) => {
    const targetRoomId = roomId || detailData?.room_id || reservation?.room_id;
    const effectivePropId = propId || activePropId;
    if (!targetRoomId || !effectivePropId) {
      setActiveRoomFindings([]);
      return;
    }
    try {
      const result = await safeFetchJson<{ data?: any[] }>(
        `/api/housekeeping/findings?property_id=${effectivePropId}&room_id=${targetRoomId}`,
        undefined,
        undefined,
        authFetch
      );
      if (result.ok && result.data?.data) {
        setActiveRoomFindings(result.data.data);
      }
    } catch (err) {
      console.warn('Failed to load room findings', err);
    }
  }, [detailData?.room_id, activePropId, reservation?.room_id, authFetch]);

  // Load guest CRM data when primaryGuestId and activePropId are available.
  // R2: explicit state machine — no shared "null means unknown" ambiguity:
  //   idle    → no target (no primary guest or no property context)
  //   loading → request in flight
  //   success → data retrieved (visit_count / room_nights / first_stay / last_stay)
  //   empty   → 200 but no usable stats payload (legitimate "belum pernah menginap")
  //   error   → HTTP failure or network error (403 / 404 / 500 / timeout / DNS)
  // The cancelled flag ensures stale responses (target changed mid-flight)
  // never overwrite the newer state.
  useEffect(() => {
    const guestId = detailData?.primary_guest?.primary_guest_id ?? null;
    const propId = activePropId;
    // No target → reset to idle without starting a request.
    // Bump the ref so any in-flight fetch for the previous target is discarded.
    if (!guestId || !propId) {
      guestCrmRetryKeyRef.current++;
      setGuestCrmData(null);
      setGuestCrmStatus('idle');
      setGuestCrmError(null);
      return;
    }
    const requestKey = ++guestCrmRetryKeyRef.current;
    let cancelled = false;
    setGuestCrmStatus('loading');
    setGuestCrmError(null);
    safeFetchJson<{ data?: any }>(
      `/api/guests/${guestId}?property_id=${propId}`,
      undefined,
      undefined,
      authFetch
    ).then((result) => {
      if (cancelled || requestKey !== guestCrmRetryKeyRef.current) return;
      if (result.ok && result.data?.data) {
        setGuestCrmData(result.data.data);
        setGuestCrmStatus('success');
      } else if (result.ok) {
        // 200 but empty/malformed payload — legitimate "belum pernah menginap"
        // case, NOT an error.
        setGuestCrmData(null);
        setGuestCrmStatus('empty');
      } else {
        const httpStatus = result.status || 0;
        const msg = httpStatus === 403
          ? 'Akses ditolak — Anda tidak berwenang melihat CRM tamu ini.'
          : httpStatus === 404
            ? 'Tamu tidak ditemukan di properti ini.'
            : httpStatus === 0
              ? 'Gagal terhubung ke server. Periksa koneksi lalu coba lagi.'
              : `Gagal memuat data CRM (HTTP ${httpStatus}). Silakan coba lagi.`;
        setGuestCrmError({ httpStatus, message: msg });
        setGuestCrmStatus('error');
      }
    }).catch(() => {
      if (cancelled || requestKey !== guestCrmRetryKeyRef.current) return;
      setGuestCrmError({
        httpStatus: 0,
        message: 'Gagal memuat data CRM. Silakan coba lagi.'
      });
      setGuestCrmStatus('error');
    });
    return () => { cancelled = true; };
  }, [detailData?.primary_guest?.primary_guest_id, activePropId, authFetch, guestCrmRetryCount]);

  useEffect(() => {
    const targetId = detailData?.id || reservation?.id;
    if (!posOrdersRefreshVersion || !targetId) return;
    if (posOrdersRefreshReservationId != null && Number(posOrdersRefreshReservationId) !== Number(targetId)) {
      return;
    }
    void loadFullReservation(Number(targetId));
    void loadFolio(Number(targetId));
  }, [posOrdersRefreshVersion, posOrdersRefreshReservationId]);
  const [roomReadinessPingMsg, setRoomReadinessPingMsg] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [roomReadinessPinging, setRoomReadinessPinging] = useState(false);

  const loadFullReservation = async (customId?: number, opts?: { silent?: boolean }): Promise<any | null> => {
    const targetId = customId || detailData?.id || reservation?.id;
    if (!targetId || !activePropId) return null;
    try {
      if (!opts?.silent) {
        setLoading(true);
      }
      const result = await safeFetchJson<{ data?: any }>(
        `/api/reservations/${targetId}?property_id=${activePropId}`,
        undefined,
        undefined,
        authFetch
      );
      if (result.ok && result.data?.data) {
        setDetailData(result.data.data);
        if (result.data.data.room_id) {
          loadRoomFindings(result.data.data.room_id, result.data.data.property_id || activePropId);
        }
        return result.data.data;
      }
      return null;
    } catch (err) {
      console.warn('Failed to load full reservation data', err);
      return null;
    } finally {
      if (!opts?.silent) {
        setLoading(false);
      }
    }
  };

  // Load folio entries & balance
  const [depositRefreshCounter, setDepositRefreshCounter] = useState(0);
  const loadFolio = async (customId?: number): Promise<any | null> => {
    const targetId = customId || detailData?.id || reservation?.id;
    if (!targetId || !activePropId) return null;
    try {
      const result = await safeFetchJson<{ data?: any }>(
        `/api/reservations/${targetId}/folio?property_id=${activePropId}`,
        undefined,
        undefined,
        authFetch
      );
      if (result.ok && result.data?.data) {
        setFolioData(result.data.data);
        setDepositRefreshCounter((c) => c + 1);
        return result.data.data;
      }
      return null;
    } catch (err) {
      console.warn('Failed to load folio', err);
      return null;
    }
  };

  const handleDeleteFolioEntry = async (ent: any) => {
    const entryId = Number(ent?.id);
    const targetReservationId = Number(detailData?.id || reservation?.id);
    if (!entryId || !targetReservationId || !activePropId) return;

    const itemLabel = ent?.description || ent?.entry_type || `Item #${entryId}`;
    const itemAmount = Number(ent?.amount || 0).toLocaleString('id-ID');
    const confirmed = window.confirm(
      `Hapus "${itemLabel}" (Rp ${itemAmount}) dari Rincian Folio Transaksi?\n\nSeluruh data dan riwayat biaya tambahan ini akan dihapus.`
    );
    if (!confirmed) return;

    try {
      setDeletingFolioEntryId(entryId);
      const result = await safeFetchJson<{ status?: string; data?: any; message?: string }>(
        `/api/stay-charges/folio-entry/${entryId}?property_id=${activePropId}&reservation_id=${targetReservationId}`,
        { method: 'DELETE' },
        'Gagal menghapus item folio',
        authFetch
      );
      if (!result.ok) {
        window.alert(result.errorMessage || 'Gagal menghapus item folio');
        return;
      }
      await loadFolio(targetReservationId);
      await loadFullReservation(targetReservationId);
      setGuestCrmRetryCount((c) => c + 1);
      auditLog.retry();
      onRefresh();
    } catch (err: any) {
      window.alert(err?.message || 'Gagal menghapus item folio');
    } finally {
      setDeletingFolioEntryId(null);
    }
  };

  const handleSelectSiblingReservation = async (siblingId: number) => {
    const targetId = Number(siblingId);
    if (!targetId) return;
    const canonicalDto = await loadFullReservation(targetId);
    await loadFolio(targetId);
    if (onSelectReservation) {
      onSelectReservation(targetId, canonicalDto ?? undefined);
    }
  };

  // ---- Activity Log (Riwayat) lazy-load ----
  // Context key: identifies the reservation/property pair this state belongs to.
  // When it changes, the useAuditLog hook internally increments its generation
  // counter, invalidating any in-flight request for the old context.

  // Delegate audit log loading to the extracted hook.
  // The hook handles:
  //  - generation-based stale-response discard (incl. catch/finally)
  //  - in-flight guard preventing double fetch
  //  - no auto-retry after initial failure
  //  - load-more with cursor preservation on failure
  //  - A→B→A protection (first A request still pending when user returns)
  const auditLog = useAuditLog({
    propertyId: activePropId,
    reservationId: reservation?.id ?? detailData?.id ?? null,
    authFetch,
    shouldAutoLoad: activeTab === 'riwayat',
  });

  const [requestingMakeUpRoom, setRequestingMakeUpRoom] = useState(false);
  const [confirmHkModal, setConfirmHkModal] = useState<'MAKEUP' | 'CHECKOUT_CHECK' | null>(null);
  const [makeUpCustomNote, setMakeUpCustomNote] = useState('');

  const formatHkTimestamp = (iso?: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleRequestMakeUpRoom = async (customNote?: string) => {
    if (!detailData?.id || !activePropId) return;
    try {
      setRequestingMakeUpRoom(true);
      setInspectionMsg(null);
      const actorName = user?.full_name || user?.username || 'Front Office';
      const actorRole = user?.role || 'Receptionist';
      const result = await safeFetchJson<{ message?: string }>(
        '/api/housekeeping/request-makeup-room',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            reservation_id: detailData.id,
            room_id: detailData.room_id,
            guest_name: primaryGuestName || detailData.guest_name || null,
            notes: customNote ? customNote.trim() : undefined,
            requested_by_name: actorName,
            requested_by_role: actorRole,
          }),
        },
        'Gagal mengirim permintaan Make Up Room. Coba lagi.',
        authFetch
      );
      if (!result.ok) {
        throw new Error(result.errorMessage || 'Gagal mengirim permintaan Make Up Room');
      }
      setInspectionMsg(
        result.data?.message ||
          'Permintaan Make Up Room & isi ulang complimentary berhasil dikirim ke HP Housekeeping.'
      );
      setConfirmHkModal(null);
      setMakeUpCustomNote('');
      await loadFullReservation(detailData.id);
      onRefresh();
    } catch (err: any) {
      setInspectionMsg(`Status Make Up Room: ${err.message || 'Gagal meminta Make Up Room'}`);
    } finally {
      setRequestingMakeUpRoom(false);
    }
  };

  const handleRequestCheckoutInspection = async () => {
    if (!detailData?.id || !activePropId) return;
    try {
      setRequestingInspection(true);
      setInspectionMsg(null);
      const actorName = user?.full_name || user?.username || 'Front Office';
      const actorRole = user?.role || 'Receptionist';
      const result = await safeFetchJson(
        '/api/housekeeping/checkout-room-check',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            reservation_id: detailData.id,
            room_id: detailData.room_id,
            requested_by_name: actorName,
            requested_by_role: actorRole,
          }),
        },
        'Gagal meminta pemeriksaan kamar. Coba lagi.',
        authFetch
      );
      if (!result.ok) {
        throw new Error(result.errorMessage || 'Gagal meminta pemeriksaan kamar');
      }
      setInspectionMsg('Permintaan pemeriksaan kamar berhasil dikirim ke Housekeeping.');
      setConfirmHkModal(null);
      await loadFullReservation(detailData.id);
      onRefresh();
    } catch (err: any) {
      setInspectionMsg(`Status pemeriksaan: ${err.message || 'Gagal meminta pemeriksaan'}`);
    } finally {
      setRequestingInspection(false);
    }
  };

  // PAYMENT-EVIDENCE-VIEW-1: Handle upload evidence for a payment
  const handleUploadEvidence = async (paymentId: number, file: File) => {
    if (!activePropId || !data.id) return;
    setUploadingEvidencePaymentId(paymentId);
    setEvidenceUploadError(null);
    setEvidenceUploadSuccess(null);
    try {
      const form = new FormData();
      form.append('property_id', String(activePropId));
      form.append('file', file);
      form.append('evidence_type', 'BANK_TRANSFER');
      const result = await safeFetchJson<{ data?: { evidence?: any } }>(
        `/api/reservations/${data.id}/payments/${paymentId}/evidences`,
        {
          method: 'POST',
          body: form
        },
        undefined,
        authFetch
      );
      if (result.ok && result.data?.data?.evidence) {
        setEvidenceUploadSuccess('Bukti berhasil ditambahkan');
        setActivePaymentEvidenceId(result.data.data.evidence.id);
        setActivePaymentEvidencePaymentId(paymentId);
        setActivePaymentEvidenceMime(result.data.data.evidence.mime_type);
        await loadFolio(data.id);
        await loadFullReservation(data.id);
        onRefresh();
      } else {
        setEvidenceUploadError(result.errorMessage || 'Gagal menambahkan bukti');
      }
    } catch (err: any) {
      setEvidenceUploadError(err.message || 'Gagal menambahkan bukti');
    } finally {
      setUploadingEvidencePaymentId(null);
    }
  };

  // PAYMENT-EVIDENCE-VIEW-1: Handle replace evidence for a payment
  const handleReplaceEvidence = async (paymentId: number, oldEvidenceId: number, file: File) => {
    if (!activePropId || !data.id) return;
    setReplacingEvidencePaymentId(paymentId);
    setEvidenceUploadError(null);
    setEvidenceUploadSuccess(null);
    try {
      const form = new FormData();
      form.append('property_id', String(activePropId));
      form.append('file', file);
      form.append('evidence_type', 'BANK_TRANSFER');
      const result = await safeFetchJson<{ data?: { new_evidence?: any; deactivated_evidence?: any } }>(
        `/api/reservations/${data.id}/payments/${paymentId}/evidences/${oldEvidenceId}/replace`,
        {
          method: 'POST',
          body: form
        },
        undefined,
        authFetch
      );
      if (result.ok && result.data?.data?.new_evidence) {
        setEvidenceUploadSuccess('Bukti berhasil diganti');
        setActivePaymentEvidenceId(result.data.data.new_evidence.id);
        setActivePaymentEvidencePaymentId(paymentId);
        setActivePaymentEvidenceMime(result.data.data.new_evidence.mime_type);
        await loadFolio(data.id);
        await loadFullReservation(data.id);
        onRefresh();
      } else {
        setEvidenceUploadError(result.errorMessage || 'Gagal mengganti bukti');
      }
    } catch (err: any) {
      setEvidenceUploadError(err.message || 'Gagal mengganti bukti');
    } finally {
      setReplacingEvidencePaymentId(null);
    }
  };

  const handleSavePhone = async () => {
    if (!detailData?.id || !activePropId) return;
    if (!phoneDraft.trim()) {
      alert('Nomor telepon tidak boleh kosong');
      return;
    }
    try {
      setSavingPhone(true);
      const result = await safeFetchJson(
        `/api/reservations/${detailData.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            guest_phone: phoneDraft.trim()
          })
        },
        'Gagal memperbarui nomor telepon',
        authFetch
      );
      if (result.ok) {
        setIsEditingPhone(false);
        await Promise.all([
          loadFullReservation(detailData.id),
          loadFolio(detailData.id)
        ]);
        onRefresh();
      } else {
        alert(result.errorMessage || 'Gagal memperbarui nomor telepon');
      }
    } catch (err: any) {
      alert('Terjadi kesalahan: ' + err.message);
    } finally {
      setSavingPhone(false);
    }
  };

  const handleSaveSpecialRequests = async () => {
    if (!detailData?.id || !activePropId || savingNotes) return;
    try {
      setSavingNotes(true);
      setNotesFeedback(null);
      const result = await safeFetchJson<{ data?: any }>(
        `/api/reservations/${detailData.id}/special-requests`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            special_requests: notesDraft
          })
        },
        'Gagal memperbarui catatan reservasi',
        authFetch
      );
      if (result.ok) {
        setIsEditingNotes(false);
        setNotesFeedback({ type: 'success', text: 'Catatan berhasil disimpan.' });
        await loadFullReservation(detailData.id);
        onRefresh();
      } else {
        setNotesFeedback({ type: 'error', text: result.errorMessage || 'Gagal memperbarui catatan reservasi' });
      }
    } catch (err: any) {
      setNotesFeedback({ type: 'error', text: err?.message || 'Gagal memperbarui catatan reservasi' });
    } finally {
      setSavingNotes(false);
    }
  };

  useEffect(() => {
    setBreakfastItemsDraft(
      Array.isArray(detailData?.breakfast_items_json) ? detailData.breakfast_items_json : []
    );
    setBreakfastMetaDraft(
      detailData?.breakfast_package_meta && typeof detailData.breakfast_package_meta === 'object'
        ? detailData.breakfast_package_meta
        : null
    );
  }, [detailData?.id]);

  const handleSaveBreakfastSelection = async (
    itemsToSave: BreakfastSelectionItem[],
    metaToSave?: BreakfastPackageMeta | null
  ) => {
    if (!detailData?.id || !activePropId || savingBreakfast) return;
    try {
      setSavingBreakfast(true);
      const res = await safeFetchJson<{ status?: string; message?: string }>(
        `/api/reservations/${detailData.id}/breakfast-selection`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            breakfast_items: itemsToSave,
            breakfast_package_meta: metaToSave !== undefined ? metaToSave : breakfastMetaDraft,
          }),
        },
        'Gagal menyimpan pilihan menu sarapan',
        authFetch
      );
      if (res.ok) {
        await Promise.all([
          loadFullReservation(detailData.id),
          loadFolio(detailData.id),
        ]);
        onRefresh();
      } else {
        alert(res.errorMessage || 'Gagal menyimpan pilihan menu sarapan');
      }
    } catch (err: any) {
      alert(err?.message || 'Gagal menyimpan pilihan menu sarapan');
    } finally {
      setSavingBreakfast(false);
    }
  };

    const handleIdentityScanSuccess = (extracted: ExtractedIdentityData) => {
      if (!detailData?.id) return;

      // KTP-MATCH-1: Read-only NIK comparison — zero mutation
      const primaryGuestId = detailData.primary_guest?.primary_guest_id || null;
      const primaryGuestName = detailData.primary_guest?.primary_guest_name || null;
      const primaryGuestNik = detailData.primary_guest?.primary_guest_identity_number || null;

      const hasPrimaryGuest = Boolean(primaryGuestId);
      const hasScannedNik = Boolean(extracted.identity_number);

      if (hasPrimaryGuest && hasScannedNik) {
        const normalizeNik = (n: string) => String(n).replace(/\D/g, '');
        const nikDiffers =
          !primaryGuestNik ||
          normalizeNik(extracted.identity_number) !== normalizeNik(primaryGuestNik);

        if (nikDiffers) {
          // MISMATCH DETECTED — store full scanned data for safe confirm later
          setKtpMismatchState({
            scannedData: extracted,
            currentPrimaryGuestId: primaryGuestId,
            currentPrimaryGuestName: primaryGuestName,
            currentPrimaryGuestNik: primaryGuestNik
          });
          setIsIdentityModalOpen(false);
          return;
        }
      }
    };

    const handleIdentityConfirmed = async () => {
      if (!detailData?.id || !activePropId) return;
      setIsIdentityModalOpen(false);
      await loadFullReservation(detailData.id);
      setGuestCrmRetryCount((prev) => prev + 1);
      onRefresh();
    };

  useEffect(() => {
    if (reservation?.id) {
      setDetailData(reservation);
      setIsEditingNotes(false);
      setNotesFeedback(null);
      setNotesDraft(reservationSpecialRequestsText(reservation));
      loadFullReservation();
      loadFolio();
      if (reservation.room_id) {
        loadRoomFindings(reservation.room_id, reservation.property_id || activePropId);
      }
    }
  }, [reservation?.id, reservation?.room_id, reservation?.status, activePropId]);

  // CHECKOUT-INSPECTION REALTIME: refetch THIS drawer's detail (including
  // checkout_inspection) when the parent signals an inspection-clearance change
  // for the SAME reservation this drawer is showing.
  // - version 0 / absent signal is ignored (initial mount, not a realtime event)
  // - only fires when the signaled reservation id matches this drawer's id
  // - reloads reservation detail only (NOT folio); the drawer is not remounted
  // - keyed on the version counter so unrelated prop churn does not retrigger
  const checkoutInspectionVersion = Number(checkoutInspectionRefreshVersion) || 0;
  const checkoutInspectionSignalResId = Number(checkoutInspectionRefreshReservationId);
  const currentDrawerResId = Number(detailData?.id || reservation?.id);
  useEffect(() => {
    if (checkoutInspectionVersion <= 0) return;
    if (!Number.isInteger(checkoutInspectionSignalResId) || checkoutInspectionSignalResId <= 0) return;
    if (!Number.isInteger(currentDrawerResId) || currentDrawerResId <= 0) return;
    if (checkoutInspectionSignalResId !== currentDrawerResId) return;
    void loadFullReservation(currentDrawerResId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutInspectionVersion]);


  // COMPLIMENTARY HOOKS - before conditional return
  const complimentaryLoadSeqRef = useRef(0);
  const [complimentaryRequest, setComplimentaryRequest] = useState<ComplimentaryRequest | null>(null);
  const [complimentaryLoading, setComplimentaryLoading] = useState(false);
  const [complimentaryError, setComplimentaryError] = useState<string | null>(null);
  const [selectedComplimentaryAction, setSelectedComplimentaryAction] = useState<'REQUEST' | 'APPROVE' | 'REJECT' | 'REVOKE' | null>(null);
  const [complimentaryModalOpen, setComplimentaryModalOpen] = useState(false);

  const complimentaryReservationId = detailData?.id ?? reservation?.id ?? null;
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
    await Promise.all([
      loadFullReservation(complimentaryReservationId),
      loadFolio(complimentaryReservationId)
    ]);
    await Promise.resolve(onRefresh());
  }, [complimentaryReservationId, loadComplimentary, onRefresh]);

  // COMPLIMENTARY REALTIME: refetch complimentary section when parent signals
  // a ComplimentaryUpdated SSE event for the SAME reservation this drawer is showing.
  // - version 0 / absent signal is ignored
  // - only fires when the signaled reservation id matches this drawer's id
  const complimentaryRefreshVersionNum = Number(complimentaryRefreshVersion) || 0;
  const complimentaryRefreshSignalResId = Number(complimentaryRefreshReservationId);
  const currentComplimentaryResId = Number(complimentaryReservationId);
  useEffect(() => {
    if (complimentaryRefreshVersionNum <= 0) return;
    if (!Number.isInteger(complimentaryRefreshSignalResId) || complimentaryRefreshSignalResId <= 0) return;
    if (!Number.isInteger(currentComplimentaryResId) || currentComplimentaryResId <= 0) return;
    if (complimentaryRefreshSignalResId !== currentComplimentaryResId) return;
    void loadComplimentary();
    void loadFullReservation(currentComplimentaryResId);
    void loadFolio(currentComplimentaryResId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [complimentaryRefreshVersionNum, complimentaryRefreshSignalResId, currentComplimentaryResId, loadComplimentary]);

  // POS-ORDERS REALTIME: refresh reservation eligibility and folio when a POS order
  // is billed or changed for this reservation while the drawer is open.
  const posOrdersRefreshVersionNum = Number(posOrdersRefreshVersion) || 0;
  const posOrdersRefreshSignalResId = Number(posOrdersRefreshReservationId);
  useEffect(() => {
    if (posOrdersRefreshVersionNum <= 0) return;
    if (!Number.isInteger(posOrdersRefreshSignalResId) || posOrdersRefreshSignalResId <= 0) return;
    if (!Number.isInteger(currentComplimentaryResId) || currentComplimentaryResId <= 0) return;
    if (posOrdersRefreshSignalResId !== currentComplimentaryResId) return;
    void loadFullReservation(currentComplimentaryResId);
    void loadFolio(currentComplimentaryResId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posOrdersRefreshVersionNum, posOrdersRefreshSignalResId, currentComplimentaryResId]);


  if (!reservation) return null;

  const data = detailData || reservation;
  const bid = data.bid || data.legacy_booking_number || `#${data.id}`;

  // PAYMENT-EVIDENCE-VIEW-1: per-payment evidence blob
  const _paymentEvidenceUrl = (activePaymentEvidenceId != null && activePropId != null && data.id != null && activePaymentEvidencePaymentId != null)
    ? `/api/reservations/${data.id}/payments/${activePaymentEvidencePaymentId}/evidences/${activePaymentEvidenceId}/content?property_id=${activePropId}`
    : null;
  const { blobUrl: paymentEvidenceRowBlobUrl, loading: paymentEvidenceRowLoading } = useSecureDocumentBlob(_paymentEvidenceUrl, activePaymentEvidenceId != null);

  const isCheckedIn = data.status === 'CHECKED_IN';
  const isBooked = data.status === 'BOOKED';
  const isCheckedOut = data.status === 'CHECKED_OUT';
  const isCancelled = data.status === 'CANCELLED';
  const isNoShow =
    String(data.stay_status || '').toUpperCase() === 'NO_SHOW' ||
    String(data.status || '').toUpperCase() === 'NO_SHOW';

  // GROUP-GUARANTEE-CLOSE-WARNING: group is terminal ONLY when BOTH:
  //   - the currently opened reservation is terminal (CHECKED_OUT or CANCELLED)
  //   - every sibling reservation is also terminal
  // Strict AND — never infer terminality from the opened child alone, and never
  // assume sibling_reservations includes the current reservation.
  // Unknown statuses fail-closed (non-terminal).
  const groupSiblings: any[] = data.sibling_reservations ?? [];
  const isCurrentTerminal = isCheckedOut || isCancelled;
  const areGroupSiblingsTerminal = groupSiblings.every(
    (s: any) => s.status === 'CHECKED_OUT' || s.status === 'CANCELLED'
  );
  const isGroupTerminal = isCurrentTerminal && areGroupSiblingsTerminal;

  const rawPrecheckinEligibility = data.precheckin_eligibility;
  const precheckinEligibility = useMemo(() => {
    if (!rawPrecheckinEligibility) return rawPrecheckinEligibility;
    const rawMissing = Array.isArray(rawPrecheckinEligibility.missing)
      ? rawPrecheckinEligibility.missing
      : [];
    const filteredMissing = rawMissing.filter(
      (m: any) => m?.code !== 'PAYMENT_MISSING' && m?.code !== 'PAYMENT_EVIDENCE_MISSING'
    );
    const nonPaymentOk =
      Boolean(rawPrecheckinEligibility.guest_name_ok) &&
      Boolean(rawPrecheckinEligibility.guest_phone_ok) &&
      Boolean(rawPrecheckinEligibility.identity_ok) &&
      Boolean(rawPrecheckinEligibility.guarantee_ok) &&
      Boolean(rawPrecheckinEligibility.room_ready_ok) &&
      filteredMissing.length === 0;
    return {
      ...rawPrecheckinEligibility,
      payment_ok: true,
      payment_evidence_ok: true,
      missing: filteredMissing,
      eligible: Boolean(rawPrecheckinEligibility.eligible) || nonPaymentOk,
    };
  }, [rawPrecheckinEligibility]);
  const isCheckinReady = precheckinEligibility?.eligible === true;
  const missingRequirements = precheckinEligibility?.missing ?? [];
  const sourceLabel = formatReservationSourceLabel(data);
  const ratePlanLabel = formatReservationRatePlanLabel(data);
  // Rate Plan information is hidden for OTA reservations for display clarity.
  // The data (nightly breakdown, prices, manual-override info) is preserved.
  const hideRatePlan = isOtaReservation(data);
  const specialRequestsNote = reservationSpecialRequestsText(data);
  const notesEditable = canEditReservationSpecialRequests(data.status);

  useEffect(() => {
    if (data?.guest_phone && !isEditingPhone) {
      setPhoneDraft(data.guest_phone);
    }
  }, [data?.guest_phone, isEditingPhone]);

  useEffect(() => {
    if (!isEditingNotes) {
      setNotesDraft(specialRequestsNote);
    }
  }, [specialRequestsNote, isEditingNotes]);

  // Prefer authoritative folio financials (from GET /api/reservations/:id/folio or
  // GET /api/reservations/:id) so checklist, payment summary, header status badge,
  // and payment form all consume the exact same canonical financial state.
  const {
    totalPrice,
    amountPaid,
    appliedDeposit,
    remainingBalance,
    isOtaCollect,
    paymentCollectionBalance,
    otaCollectUnavailable,
    canShowPaymentForm,
    canManagePaymentEvidence,
  } = resolveAuthoritativeReservationFinancials(data, folioData, {
    isCancelled,
    activePropertyId: activePropId,
  });

  const activeGroupSiblings = groupSiblings.filter(
    (s: any) => String(s.status || '').toUpperCase() !== 'CANCELLED'
  );
  const isMultiRoomGroup = activeGroupSiblings.length > 1;
  const groupTotalBill = isMultiRoomGroup
    ? activeGroupSiblings.reduce((sum: number, s: any) => {
        if (Number(s.id) === Number(data.id)) return sum + totalPrice;
        return sum + Math.max(0, Math.round(Number(s.total_price || 0)));
      }, 0)
    : totalPrice;
  const groupTotalPaid = isMultiRoomGroup
    ? activeGroupSiblings.reduce((sum: number, s: any) => {
        if (Number(s.id) === Number(data.id)) return sum + amountPaid + appliedDeposit;
        return sum + Math.max(0, Math.round(Number(s.amount_paid || 0) + Number(s.applied_deposit || 0)));
      }, 0)
    : amountPaid + appliedDeposit;
  const groupTotalRemaining = isMultiRoomGroup
    ? activeGroupSiblings.reduce((sum: number, s: any) => {
        if (Number(s.id) === Number(data.id)) return sum + remainingBalance;
        return sum + Math.max(0, Math.round(Number(s.remaining_balance ?? Math.max(0, Number(s.total_price || 0) - Number(s.amount_paid || 0) - Number(s.applied_deposit || 0)))));
      }, 0)
    : remainingBalance;
  const canShowPaymentOrGroupForm = canShowPaymentForm || (!isCancelled && !isOtaCollect && isMultiRoomGroup && groupTotalRemaining > 0);

  // GROUP-GUARANTEE-CLOSE-WARNING: warn on close only when group is terminal AND guarantee is unresolved.
  // A soft warning — never blocks checkout, never mutates data.
  // Common dismiss that clears ALL warning/pending state so no modal remains logically open.
  const handleGuaranteeDismiss = () => {
    setShowGuaranteeWarning(false);
    setShowGuaranteeVerificationWarning(false);
    setPendingGuaranteeClose(false);
  };
  const handleGuaranteeWarningClose = handleGuaranteeDismiss;
  const handleGuaranteeConfirmClose = () => { handleGuaranteeDismiss(); onClose(); };

  // Guard: reset pending/close state whenever the opened reservation or its terminal status changes,
  // so stale pending state from a previous reservation cannot leak.
  useEffect(() => {
    setPendingGuaranteeClose(false);
    setShowGuaranteeWarning(false);
    setShowGuaranteeVerificationWarning(false);
  }, [data.id, isCurrentTerminal]);

  const requestClose = useCallback(() => {
    // Guard: modal pembayaran CASH teratas → tolak close drawer asal.
    // Jangan tutup drawer otomatis dari handler ini — user harus tutup
    // pembayaran dahulu. Cek sinkron via DOM (data attr overlay pembayaran).
    if (document.querySelector('[data-pos-cash-payment-overlay="true"]')) {
      window.alert(
        'Tolak menutup detail reservasi: modal pembayaran CASH sedang terbuka. ' +
        'Tutup modal pembayaran dahulu.',
      );
      return;
    }
    if (!isCurrentTerminal) {
      onClose();
      return;
    }
    // Reservation is terminal: defer to the decision helper.
    // Group warning eligibility requires isGroupTerminal (all children terminal),
    // NOT merely isMultiRoomBooking.
    const decision = deriveGuaranteeCloseDecision({
      terminal: isCurrentTerminal,
      status: guaranteeState.status,
      roomUnresolved: guaranteeState.roomUnresolved,
      groupEligible: isGroupTerminal,
      groupUnresolved: guaranteeState.groupUnresolved,
    });
    if (decision.action === 'CLOSE') {
      onClose();
    } else if (decision.action === 'WARN_UNVERIFIED') {
      setPendingGuaranteeClose(false);
      setShowGuaranteeVerificationWarning(true);
    } else if (decision.action.startsWith('WARN')) {
      setPendingGuaranteeClose(false);
      setShowGuaranteeWarning(true);
    } else {
      // status === 'loading': queue the close until guarantee data arrives.
      setPendingGuaranteeClose(true);
    }
  }, [isCurrentTerminal, isGroupTerminal, guaranteeState, onClose]);

  // When guarantee data finishes loading while a close is pending, resolve immediately.
  // Group eligibility derives from isGroupTerminal (not isMultiRoomBooking) — a single
  // child within an active multi-room booking does NOT trigger group-level warnings.
  useEffect(() => {
    if (!pendingGuaranteeClose || guaranteeState.status === 'loading') return;
    const decision = deriveGuaranteeCloseDecision({
      terminal: isCurrentTerminal,
      status: guaranteeState.status,
      roomUnresolved: guaranteeState.roomUnresolved,
      groupEligible: isGroupTerminal,
      groupUnresolved: guaranteeState.groupUnresolved,
    });
    if (decision.action === 'WARN_UNVERIFIED') {
      setShowGuaranteeVerificationWarning(true);
    } else if (decision.action.startsWith('WARN')) {
      setShowGuaranteeWarning(true);
    } else {
      onClose();
    }
    setPendingGuaranteeClose(false);
  }, [guaranteeState, pendingGuaranteeClose, isCurrentTerminal, isGroupTerminal, onClose]);

  const handleCopyBid = async () => {
    try {
      await navigator.clipboard.writeText(bid);
      setBidCopied(true);
      setTimeout(() => setBidCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePropId) {
      setPaymentError('Properti aktif tidak tersedia');
      return;
    }
    const amountNum = Number(paymentDraft.replace(/\D/g, ''));
    if (!amountNum || amountNum <= 0) {
      setPaymentError('Masukkan nominal pembayaran yang valid');
      return;
    }
    const effectiveScope = isMultiRoomGroup && !isOtaCollect ? paymentScope : 'ROOM';
    // Fail-closed: OTA_COLLECT collectible unavailable — never proceed without authoritative data.
    if (effectiveScope === 'ROOM' && isOtaCollect && paymentCollectionBalance === null) {
      setPaymentError(
        'Sisa tagihan hotel belum tersedia. Muat ulang data folio sebelum mencatat pembayaran.'
      );
      return;
    }
    // Client-side cap for OTA_COLLECT: reject before any network call.
    if (effectiveScope === 'ROOM' && isOtaCollect && paymentCollectionBalance !== null && amountNum > paymentCollectionBalance) {
      setPaymentError(
        `Nominal pembayaran melebihi sisa tagihan hotel Rp ${paymentCollectionBalance.toLocaleString('id-ID')}`
      );
      return;
    }
    if (effectiveScope === 'GROUP' && amountNum > groupTotalRemaining) {
      setPaymentError(
        `Nominal pembayaran melebihi total sisa tagihan seluruh grup Rp ${groupTotalRemaining.toLocaleString('id-ID')}`
      );
      return;
    }
    if (!paymentEvidenceFile) {
      setPaymentError('Bukti pembayaran wajib dilampirkan sebelum memproses pembayaran');
      return;
    }

    try {
      setPaymentSubmitting(true);
      setPaymentError(null);

      const formData = new FormData();
      formData.append('amount', String(amountNum));
      formData.append('payment_method', paymentMethod);
      formData.append('property_id', String(activePropId));
      formData.append('file', paymentEvidenceFile);

      const endpoint = effectiveScope === 'GROUP'
        ? `/api/reservations/${data.id}/group-payments`
        : `/api/reservations/${data.id}/payments`;
      const res = await authFetch(endpoint, {
        method: 'POST',
        body: formData
      });

      const contentType = res.headers.get('content-type') || '';
      let json: any = null;
      if (contentType.includes('application/json')) {
        json = await res.json().catch(() => null);
      }

      if (!res.ok) {
        throw new Error(json?.message || json?.error || `Gagal mencatat pembayaran (${res.status})`);
      }

      setPaymentDraft('');
      setPaymentEvidenceFile(null);
      if (paymentEvidenceInputRef.current) paymentEvidenceInputRef.current.value = '';
      await Promise.all([
        loadFullReservation(data.id),
        loadFolio(data.id)
      ]);
      onRefresh();
    } catch (err: any) {
      setPaymentError(err.message || 'Gagal mencatat pembayaran');
    } finally {
      setPaymentSubmitting(false);
    }
  };

  // ── GUEST-COMM-WA: WhatsApp quick action hook ───────────────────────────
  const waHooks = useWhatsAppQuickAction({
    activePropId,
    guestPhone: data.guest_phone,
    primaryGuestId: data.primary_guest?.primary_guest_id ?? null,
    reservationId: data.id ?? null,
  });

  // Scrolls to an anchor element within the drawer by id.
  // Fails gracefully if the target is not currently rendered.
  const scrollToSection = useCallback((sectionId: string) => {
    const el =
      document.getElementById(sectionId) ||
      (sectionId === 'payment-history-section'
        ? document.getElementById('payment-form') || document.getElementById('folio-section')
        : null);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // ── CHECKIN-READINESS NAVIGATOR: cross-tab + same-tab navigation ────────
  const pendingNavRef = useRef<{ tab: string; anchor: string } | null>(null);
  const navFrameRef = useRef<number | null>(null);

  const handleRequestUrgentRoomReadiness = useCallback(async () => {
    const targetId = Number(detailData?.id || reservation?.id);
    const targetRoomId = Number(detailData?.room_id || reservation?.room_id);
    if (!activePropId || (!targetId && !targetRoomId) || roomReadinessPinging) return;
    try {
      setRoomReadinessPinging(true);
      setRoomReadinessPingMsg({ type: 'info', text: 'Memeriksa status kamar & mengirim sinyal ke Housekeeping...' });
      const result = await safeFetchJson<{
        status?: string;
        already_ready?: boolean;
        message?: string;
      }>(
        '/api/housekeeping/urgent-room-readiness-request',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: activePropId,
            reservation_id: targetId || null,
            room_id: targetRoomId || null,
            guest_name: primaryGuestName || null,
            requested_by_name: 'Front Office',
            requested_by_role: 'Receptionist'
          })
        },
        'Gagal mengirim permintaan periksa kamar.',
        authFetch
      );
      await loadFullReservation(targetId, { silent: true });
      onRefresh();
      if (result.ok && result.data) {
        setRoomReadinessPingMsg({
          type: 'success',
          text:
            result.data.message ||
            (result.data.already_ready
              ? 'Kamar sudah siap huni (Ready) dan siap untuk Check-in!'
              : 'Notifikasi & alarm pemeriksaan kamar telah dikirim ke HP Room Attendant!')
        });
      } else {
        setRoomReadinessPingMsg({
          type: 'error',
          text: result.errorMessage || 'Gagal mengirim permintaan periksa kamar.'
        });
      }
    } catch (err: any) {
      setRoomReadinessPingMsg({
        type: 'error',
        text: err?.message || 'Gagal mengirim permintaan periksa kamar.'
      });
    } finally {
      setRoomReadinessPinging(false);
    }
  }, [activePropId, detailData?.id, detailData?.room_id, reservation?.id, reservation?.room_id, primaryGuestName, roomReadinessPinging, authFetch, onRefresh]);

  // Realtime listener + 4s silent polling while drawer is open on a BOOKED reservation so room readiness updates without manual page refresh
  useEffect(() => {
    const targetId = Number(detailData?.id || reservation?.id);
    const targetRoomId = Number(detailData?.room_id || reservation?.room_id);
    if (!targetId || !activePropId) return;

    const handleRoomStatusEvent = (ev: Event) => {
      const customEv = ev as CustomEvent;
      const evRoomId = Number(customEv.detail?.room_id);
      if (!evRoomId || !targetRoomId || evRoomId === targetRoomId) {
        void loadFullReservation(targetId, { silent: true });
      }
    };
    window.addEventListener('oak:room-status-updated', handleRoomStatusEvent);

    const statusStr = String((detailData || reservation)?.status || '').toUpperCase();
    const isBookedState = statusStr === 'BOOKED' || statusStr === 'CONFIRMED' || statusStr === 'RESERVED';
    let intervalId: ReturnType<typeof setInterval> | null = null;
    if (isBookedState) {
      intervalId = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        void loadFullReservation(targetId, { silent: true });
      }, 12000);
    }

    return () => {
      window.removeEventListener('oak:room-status-updated', handleRoomStatusEvent);
      if (intervalId) clearInterval(intervalId);
    };
  }, [detailData?.id, detailData?.room_id, detailData?.status, reservation?.id, reservation?.room_id, reservation?.status, activePropId]);

  const navigateToRequirementTarget = useCallback((tab: string, anchor: string) => {
    if (anchor === 'room-findings-block') {
      void handleRequestUrgentRoomReadiness();
    }
    // Cancel any pending frame to prevent stale scroll
    if (navFrameRef.current !== null) {
      cancelAnimationFrame(navFrameRef.current);
      navFrameRef.current = null;
    }
    if (tab === activeTab) {
      // Same tab: scroll on next frame (element is already visible)
      navFrameRef.current = requestAnimationFrame(() => {
        scrollToSection(anchor);
        navFrameRef.current = null;
      });
    } else {
      // Cross-tab: store pending target, switch tab; useEffect([activeTab]) handles scroll
      pendingNavRef.current = { tab, anchor };
      setActiveTab(tab as typeof activeTab);
    }
  }, [activeTab, scrollToSection, setActiveTab, handleRequestUrgentRoomReadiness]);

  // After activeTab changes, check for pending navigation and scroll
  useEffect(() => {
    if (!pendingNavRef.current) return;
    const pending = pendingNavRef.current;
    // Only proceed if the tab we're on matches the pending target
    if (pending.tab !== activeTab) return;
    pendingNavRef.current = null;
    navFrameRef.current = requestAnimationFrame(() => {
      scrollToSection(pending.anchor);
      navFrameRef.current = null;
    });
  }, [activeTab, scrollToSection]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (navFrameRef.current !== null) {
        cancelAnimationFrame(navFrameRef.current);
      }
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-xs flex justify-end">
      <div className="relative w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col border-l border-stone-200 overflow-hidden animate-in slide-in-from-right duration-200">
        {/* Top Header — Clean Identity + Status + Navigation (No Duplicate Edit Action) */}
        <div className="p-5 bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-950 text-white flex items-center justify-between border-b border-emerald-800/50">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold tracking-wider text-emerald-300 bg-emerald-900/80 px-2.5 py-0.5 rounded border border-emerald-700/50">
                {bid}
              </span>
              <button
                type="button"
                onClick={handleCopyBid}
                className="text-xs text-emerald-300 hover:text-white underline font-semibold cursor-pointer"
              >
                {bidCopied ? 'Tersalin ✓' : 'Salin'}
              </button>
            </div>
            <h2 className="text-base font-bold text-white mt-1">
              Detail Reservasi #{data.id}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`text-xs px-2.5 py-1 rounded-full font-bold uppercase tracking-wider ${
                isCheckedIn
                  ? 'bg-blue-600 text-white'
                  : isBooked
                  ? 'bg-emerald-600 text-white'
                  : isCheckedOut
                  ? 'bg-stone-500 text-white'
                  : isNoShow
                  ? 'bg-amber-600 text-white'
                  : 'bg-rose-600 text-white'
              }`}
            >
              {isNoShow ? 'NO-SHOW' : data.status}
            </span>
            {(() => {
              const effectiveDue = isOtaCollect ? (paymentCollectionBalance ?? 0) : remainingBalance;
              const isSettled = effectiveDue <= 0;
              const hasSomePayment = amountPaid > 0 || appliedDeposit > 0;
              const badgeLabel = isSettled
                ? (isOtaCollect ? 'Lunas (OTA)' : 'Lunas')
                : (hasSomePayment ? 'Sebagian' : 'Belum Bayar');
              return (
                <span
                  className={`text-xs px-2.5 py-1 rounded-full font-semibold ${
                    isSettled
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                      : hasSomePayment
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                      : 'bg-rose-500/20 text-rose-200 border border-rose-400/40'
                  }`}
                >
                  {badgeLabel}
                </span>
              );
            })()}
            <button
              onClick={requestClose}
              className="text-emerald-300 hover:text-white p-1.5 rounded-lg hover:bg-emerald-800/40 cursor-pointer ml-1"
              aria-label="Tutup"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Tab Bar — 6 tab; urutan disetujui Owner:
            Data Tamu → Ringkasan → Pembayaran → Jaminan → Dokumen → Riwayat.
            Setiap tab: ikon di atas, label di bawah. Aktif: hijau + garis bawah.
            Non-aktif: abu-abu. Semua pane tetap mounted; pane non-aktif display:none.
            Drawer sempit: bar bisa digulir horizontal agar label tetap utuh. */}
        <div className="shrink-0 px-2 pt-2 pb-0 bg-white border-b border-stone-200 overflow-x-auto" role="tablist" aria-label="Detail reservasi">
          <div className="grid grid-cols-6 min-w-[560px] px-1 gap-1">
            {(
              [
                { key: 'tamu-kamar', label: 'Data Tamu', icon: (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <circle cx="8" cy="5.5" r="2.5" />
                    <path d="M3.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4" strokeLinecap="round" />
                  </svg>
                ) },
                { key: 'ringkasan', label: 'Ringkasan', icon: (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <rect x="2" y="2" width="12" height="12" rx="2" />
                    <path d="M5 6h6M5 9h4" strokeLinecap="round" />
                  </svg>
                ) },
                { key: 'pembayaran', label: 'Pembayaran', icon: (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <rect x="1.5" y="3" width="13" height="10" rx="2" />
                    <path d="M4 7h2M4 9h1" strokeLinecap="round" />
                    <circle cx="11" cy="8" r="1.5" />
                  </svg>
                ) },
                { key: 'deposit-jaminan', label: 'Jaminan', icon: (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M8 1.8 2.8 3.7v3.9c0 3 2.2 5.3 5.2 6.6 3-1.3 5.2-3.6 5.2-6.6V3.7L8 1.8Z" strokeLinejoin="round" />
                    <path d="M5.9 8l1.4 1.4 2.8-2.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) },
                { key: 'dokumen', label: 'Dokumen', icon: (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M4 2h5l3 3v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z" />
                    <path d="M9 2v3h3" />
                  </svg>
                ) },
                { key: 'riwayat', label: 'Riwayat', icon: (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M2 8a6 6 0 1 1 12 0A6 6 0 0 1 2 8Z" />
                    <path d="M8 5v3l2 1.5" strokeLinecap="round" />
                  </svg>
                ) },
              ] as const
            ).map(tab => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  role="tab"
                  aria-selected={isActive}
                  aria-label={tab.label}
                  className={`relative flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                    isActive ? 'text-emerald-900' : 'text-stone-400 hover:text-stone-600'
                  }`}
                >
                  <span className={`flex items-center justify-center w-8 h-8 rounded-lg transition-colors ${
                    isActive ? 'bg-emerald-800 text-white' : 'bg-stone-100 text-stone-500 group-hover:bg-stone-200'
                  }`}>
                    {tab.icon}
                  </span>
                  <span className={`text-[11px] font-semibold whitespace-nowrap ${isActive ? 'text-emerald-900' : 'text-stone-400'}`}>
                    {tab.label}
                  </span>
                  {/* Garis bawah: aktif saja */}
                  <span className={`absolute bottom-0 left-2 right-2 h-0.5 rounded-full ${
                    isActive ? 'bg-emerald-800' : 'bg-transparent'
                  }`} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-stone-50/50">
          {loading && (
            <div className="p-2.5 bg-emerald-50 text-emerald-800 text-xs rounded-lg border border-emerald-200 text-center animate-pulse">
              Memuat pembaruan data reservasi...
            </div>
          )}

          {isNoShow && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold text-amber-950 uppercase tracking-wide flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-600" />
                  <span>Status Reservasi: Tamu No-Show (Tidak Hadir)</span>
                </span>
                {Number(data.no_show_penalty_amount || 0) > 0 ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-300">
                    Penalti Pemasukan: Rp {Number(data.no_show_penalty_amount).toLocaleString('id-ID')}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-stone-200 text-stone-700">
                    Tanpa Penalti (Rp 0)
                  </span>
                )}
              </div>
              {data.no_show_reason && (
                <p className="text-amber-900 font-medium">
                  Catatan: {data.no_show_reason}
                </p>
              )}
              {data.no_show_by && (
                <p className="text-[11px] text-amber-700">
                  Ditandai oleh: <strong>{data.no_show_by}</strong>
                </p>
              )}
            </div>
          )}

          {/* GLOBAL (outside tab panes): Check-in Readiness Checklist for BOOKED reservations.
              Behavior/actions unchanged — only the visibility pattern moved from per-section
              hideOnRingkasan to this single global placement so the checklist no longer
              hides when the Ringkasan tab is active. */}
          {isBooked && (
            <div className={`p-3.5 rounded-xl border transition-all ${
              isCheckinReady
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-xs'
            }`}>
              <div className="flex items-start gap-2.5">
                <span className={`flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white ${
                  isCheckinReady
                    ? 'bg-emerald-500'
                    : 'bg-rose-500'
                }`}>
                  {isCheckinReady ? '\u2713' : '!'}
                </span>
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <h4 className="text-xs font-bold">Checklist Check-in</h4>
                      {!isCheckinReady && (
                        <p className="text-[11px] text-stone-600">
                          Lengkapi semua persyaratan berikut sebelum proses check-in.
                        </p>
                      )}
                    </div>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-semibold border ${
                      isCheckinReady
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : precheckinEligibility
                          ? 'bg-rose-100 text-rose-900 border-rose-300'
                          : 'bg-stone-200 text-stone-700 border-stone-300'
                    }`}>
                      {isCheckinReady
                        ? 'Siap Check-in'
                        : precheckinEligibility
                          ? 'Wajib Dilengkapi'
                          : 'Belum Terverifikasi'}
                    </span>
                  </div>
                  {precheckinEligibility && missingRequirements.length > 0 ? (
                    <CheckinReadinessChecklist
                      precheckinEligibility={precheckinEligibility}
                      missingRequirements={missingRequirements}
                      canShowPaymentForm={canShowPaymentForm}
                      canManagePaymentEvidence={canManagePaymentEvidence}
                      hasGuaranteeSection={Boolean(data.id && activePropId)}
                       canEditGuestData={!isCancelled && !isCheckedOut}
                       onNavigate={navigateToRequirementTarget}
                    />
                  ) : precheckinEligibility && missingRequirements.length === 0 ? (
                    <p className="text-xs opacity-90">Semua persyaratan check-in telah terpenuhi.</p>
                  ) : (
                    <p className="text-xs text-stone-600">
                      Kesiapan check-in belum dapat diverifikasi. Pastikan layanan sedang aktif.
                    </p>
                  )}
                  {roomReadinessPingMsg && (
                    <div
                      className={`mt-2 px-3 py-2 rounded-lg text-xs font-semibold border flex items-center justify-between gap-2 ${
                        roomReadinessPingMsg.type === 'success'
                          ? 'bg-emerald-100/90 text-emerald-950 border-emerald-300'
                          : roomReadinessPingMsg.type === 'info'
                          ? 'bg-amber-100/90 text-amber-950 border-amber-300'
                          : 'bg-rose-100/90 text-rose-950 border-rose-300'
                      }`}
                    >
                      <span>{roomReadinessPingMsg.text}</span>
                      <button
                        type="button"
                        onClick={() => setRoomReadinessPingMsg(null)}
                        className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Tab Pane: Ringkasan — always mounted; display:none when inactive */}
          <div className={`space-y-5 ${isTabVisible('ringkasan')}`} role="tabpanel" aria-label="Ringkasan">

          {/* COMPLIMENTARY SECTION - shown when VIEW permission exists */}
          {hasViewPermission && (
            <div className="mt-3 pt-3 border-t border-amber-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-amber-700">Komplementer</span>
                {!complimentaryRequest && !complimentaryLoading && !complimentaryError && hasRequestPermission && (
                  <button
                    type="button"
                    onClick={() => { setSelectedComplimentaryAction('REQUEST'); setComplimentaryModalOpen(true); }}
                    className="text-xs px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded transition-colors cursor-pointer"
                    disabled={complimentaryLoading}
                  >
                    Ajukan Komplementer
                  </button>
                )}
              </div>
              {complimentaryLoading && !complimentaryRequest && (
                <div className="text-xs text-gray-500">Memuat...</div>
              )}
              {complimentaryError && (
                <div className="mt-1 text-xs text-red-500">{complimentaryError}</div>
              )}
              {!complimentaryRequest && !complimentaryLoading && !complimentaryError && (
                <div className="mt-1 text-xs text-gray-500">Belum ada permintaan komplementer.</div>
              )}
              {complimentaryRequest && (
                <>
                  <div className="mt-1 text-xs text-gray-600">
                    {complimentaryRequest.status === 'PENDING_APPROVAL' && <span className="text-amber-600">Menunggu persetujuan</span>}
                    {complimentaryRequest.status === 'APPROVED' && (
                      <span className="text-green-600">
                        Disetujui
                        {complimentaryRequest.applied_adjustment_amount != null && (
                          <>  -  {new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(complimentaryRequest.applied_adjustment_amount)}</>
                        )}
                      </span>
                    )}
                    {complimentaryRequest.status === 'REJECTED' && <span className="text-red-600">Ditolak</span>}
                    {complimentaryRequest.status === 'REVOKED' && <span className="text-gray-500">Dicabut</span>}
                  </div>
                  <div className="mt-1 space-y-0.5 text-xs text-gray-500">
                    {complimentaryRequest.category && (
                      <div>Kategori: <span className="text-gray-700">{complimentaryRequest.category}</span></div>
                    )}
                    {complimentaryRequest.reason && (
                      <div>Alasan: <span className="text-gray-700">{complimentaryRequest.reason}</span></div>
                    )}
                    {complimentaryRequest.requestor_name_snapshot && complimentaryRequest.requested_at && (
                      <div>Pemohon: {complimentaryRequest.requestor_name_snapshot} - {new Date(complimentaryRequest.requested_at).toLocaleDateString('id-ID')}</div>
                    )}
                    {complimentaryRequest.status === 'APPROVED' && complimentaryRequest.approver_name_snapshot && complimentaryRequest.approved_at && (
                      <div>Penyetujui: {complimentaryRequest.approver_name_snapshot} - {new Date(complimentaryRequest.approved_at).toLocaleDateString('id-ID')}</div>
                    )}
                  </div>
                  <div className="mt-2 flex gap-2">
                    {complimentaryRequest.status === 'PENDING_APPROVAL' && hasApprovePermission && (
                      <>
                        <button
                          type="button"
                          onClick={() => { setSelectedComplimentaryAction('APPROVE'); setComplimentaryModalOpen(true); }}
                          className="text-xs px-2 py-1 bg-green-100 hover:bg-green-200 text-green-800 rounded transition-colors cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => { setSelectedComplimentaryAction('REJECT'); setComplimentaryModalOpen(true); }}
                          className="text-xs px-2 py-1 bg-red-100 hover:bg-red-200 text-red-800 rounded transition-colors cursor-pointer"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {complimentaryRequest.status === 'APPROVED' && hasRevokePermission && (
                      <button
                        type="button"
                        onClick={() => { setSelectedComplimentaryAction('REVOKE'); setComplimentaryModalOpen(true); }}
                        className="text-xs px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded transition-colors cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Section 3: Sumber Reservasi */}
          <div className="grid grid-cols-1 gap-3">
            {/* Source */}
            <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
                Sumber &amp; Saluran
              </span>
              <div className="text-xs font-bold text-stone-900">
                {sourceLabel}
              </div>
              {data.referral && (
                <div className="text-xs text-stone-500 font-mono">
                  Ref/No. Booking: <strong className="text-stone-800">{data.referral}</strong>
                </div>
              )}
            </div>

          </div>

          {/* Section 4: Detail Menginap & Kamar */}
          <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-3">
            <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
              Detail Menginap &amp; Kamar
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-0.5">Nomor Kamar</span>
                <strong className="text-stone-800 font-bold text-sm">
                  {data.room_number ? `Kamar ${data.room_number}` : 'Belum Ditentukan'}
                </strong>
              </div>
              <div className="p-2.5 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-0.5">Tipe Kamar</span>
                <strong className="text-stone-800 font-semibold text-xs">
                  {data.room_type_name || data.room_type || data.room_variant || '—'}
                </strong>
              </div>
              <div className="p-2.5 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-0.5">Check-in</span>
                <strong className="text-stone-800 font-mono text-xs">{data.check_in || '—'}</strong>
              </div>
              <div className="p-2.5 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-0.5">Check-out</span>
                <strong className="text-stone-800 font-mono text-xs">{data.check_out || '—'}</strong>
              </div>
            </div>
          </div>

          {isBooked && activePropId && Boolean(data.bid) && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => {
                  setAddRoomDefaults({
                    roomTypeId: null,
                    roomId: null,
                    ratePlanId: data.rate_plan_id ? Number(data.rate_plan_id) : null,
                  });
                  setIsAddRoomModalOpen(true);
                }}
                className="px-3 py-2 bg-emerald-800 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
              >
                + Tambah Kamar
              </button>
            </div>
          )}

          {isCheckedIn && activePropId && (
            <div className="flex justify-end">
              <button type="button" onClick={() => setIsRoomMoveModalOpen(true)} className="rounded-lg bg-emerald-800 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                Pindah Kamar
              </button>
            </div>
          )}

          {/* Section 5: Rate Plan & Snapshot Tarif Malam */}
          <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-3">
            {!hideRatePlan && (
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
                  Rate Plan &amp; Tarif Menginap
                </span>
                <span className="text-xs font-semibold text-emerald-900 bg-emerald-50 px-2.5 py-0.5 rounded border border-emerald-200">
                  {ratePlanLabel}
                </span>
              </div>
            )}

            {!isCancelled && (
              <BreakfastPackageSelector
                propertyId={Number(activePropId) || 1}
                value={breakfastItemsDraft}
                meta={breakfastMetaDraft}
                isIncludedBreakfastPlan={
                  String(data.stay_type || 'OVERNIGHT').toUpperCase() !== 'DAY_USE' &&
                  isBreakfastRatePlan(data.rate_plan || data.rate_snapshot, ratePlanLabel)
                }
                includedPaxCount={
                  String(data.stay_type || 'OVERNIGHT').toUpperCase() !== 'DAY_USE' &&
                  isBreakfastRatePlan(data.rate_plan || data.rate_snapshot, ratePlanLabel)
                    ? /TRIPLE/i.test(String(data.room_type_name || data.room_type || ''))
                      ? 3
                      : 2
                    : 0
                }
                onChange={(items, nextMeta) => {
                  setBreakfastItemsDraft(items);
                  if (nextMeta !== undefined) setBreakfastMetaDraft(nextMeta);
                }}
                nights={Math.max(1, Number(data.nights) || 1)}
                compact
                onSaveDirect={handleSaveBreakfastSelection}
                savingDirect={savingBreakfast}
                printContext={{
                  roomNumber: data.room_number,
                  roomTypeName: data.room_type_name || data.room_type,
                  guestName: primaryGuestName || data.guest_name,
                  bid: bid,
                  checkIn: data.check_in,
                  checkOut: data.check_out,
                }}
              />
            )}

            {data.is_manual_override && (
              <div className="p-2.5 bg-amber-50 rounded-lg border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <span>⚠️</span>
                <div>
                  <strong>Tarif Manual Override:</strong> {data.manual_override_reason || 'Tidak ada alasan tercatat'}
                </div>
              </div>
            )}

            {/* Nightly breakdown if rate_snapshot or nightly_rates is available */}
            {data.rate_snapshot?.nightly_rates && data.rate_snapshot.nightly_rates.length > 0 && (
              <div className="border border-stone-200 rounded-lg overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-stone-100 text-stone-600 font-semibold text-xs">
                    <tr>
                      <th className="p-2.5">Tanggal</th>
                      <th className="p-2.5">Base Rate</th>
                      <th className="p-2.5">Penyesuaian</th>
                      <th className="p-2.5 text-right">Tarif Malam</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {data.rate_snapshot.nightly_rates.map((nr: any, idx: number) => (
                      <tr key={idx} className="hover:bg-stone-50">
                        <td className="p-2.5 font-mono">{nr.stay_date || nr.hotel_date}</td>
                        <td className="p-2.5 font-mono">Rp {Number(nr.base_rate || nr.final_room_rate || nr.final_rate || 0).toLocaleString('id-ID')}</td>
                        <td className="p-2.5 text-stone-500">
                          {nr.dow_multiplier && nr.dow_multiplier !== 1 ? `DOW x${nr.dow_multiplier} ` : ''}
                          {nr.seasonal_multiplier && nr.seasonal_multiplier !== 1 ? `Musim x${nr.seasonal_multiplier}` : ''}
                          {nr.is_manual_override ? 'Manual' : ''}
                        </td>
                        <td className="p-2.5 font-mono font-bold text-right text-stone-900">
                          Rp {Number(nr.final_room_rate || nr.final_rate || nr.total_amount || 0).toLocaleString('id-ID')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          </div>

          {/* Tab Pane: Tamu & Kamar — always mounted; display:none when inactive */}
          <div className={`space-y-5 ${isTabVisible('tamu-kamar')}`} role="tabpanel" aria-label="Data Tamu">

          {/* Active Room Findings & Maintenance Blocker Alert */}
          {activeRoomFindings.length > 0 && (
            <div id="room-findings-block" className="p-4 bg-rose-50 border border-rose-300 rounded-xl space-y-3 text-xs text-rose-950 shadow-xs">
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 font-bold text-rose-800">
                  <span className="text-lg">🚨</span>
                  <div>
                    <span className="text-sm">Kendala Kamar Aktif ({activeRoomFindings.length})</span>
                    <span className="text-xs block font-normal text-rose-700">
                      Kamar memiliki laporan kendala / maintenance yang perlu diselesaikan.
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsResolveModalOpen(true)}
                  className="px-3 py-1.5 bg-emerald-800 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-xs transition-colors cursor-pointer text-xs flex items-center gap-1.5"
                >
                  <span>🔧</span>
                  <span>Selesaikan &amp; Readykan Kamar</span>
                </button>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-rose-200/80">
                {activeRoomFindings.map((f: any) => (
                  <div key={f.id} className="bg-white/90 p-2.5 rounded-lg border border-rose-200 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-rose-900 text-xs">
                        {f.finding_type_label}: <span className="text-stone-800 font-medium">"{f.notes || '-'}"</span>
                      </div>
                      <span className="text-xs text-stone-500 block mt-0.5">
                        Dilaporkan oleh: <strong>{f.reported_by_name || 'Housekeeping'}</strong> ({f.reported_by_role || 'Staff'})
                      </span>
                    </div>
                    {f.block_room_ready && (
                      <span className="text-xs bg-rose-100 text-rose-800 font-bold px-2 py-0.5 rounded-full border border-rose-300 whitespace-nowrap">
                        Memblokir Check-in
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Multi-Room Booking Sibling Overview */}
          {data.sibling_reservations && data.sibling_reservations.length > 1 && (() => {
            const allSiblings: any[] = data.sibling_reservations || [];
            const activeSiblings = allSiblings.filter(
              (sib: any) => String(sib.status || '').toUpperCase() !== 'CANCELLED'
            );
            const cancelledSiblings = allSiblings.filter(
              (sib: any) => String(sib.status || '').toUpperCase() === 'CANCELLED'
            );
            const checkedInSiblingsCount = activeSiblings.filter(
              (sib: any) => String(sib.status || '').toUpperCase() === 'CHECKED_IN'
            ).length;
            const canAddRoomToGroup =
              !isCancelled &&
              activePropId &&
              Boolean(data.bid) &&
              activeSiblings.length > 0 &&
              activeSiblings.every((sib: any) => String(sib.status || '').toUpperCase() === 'BOOKED');

            return (
              <div className="p-4 bg-emerald-950 text-white rounded-xl border border-emerald-800/80 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">🏨</span>
                    <span className="font-bold text-xs text-emerald-200">
                      Booking Multi-Kamar ({activeSiblings.length} Kamar)
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    {activeSiblings.length > 0 && (
                      <span className="text-xs text-emerald-400 font-mono">
                        {checkedInSiblingsCount}/{activeSiblings.length} kamar check-in
                      </span>
                    )}
                    <span className="text-xs text-emerald-400 font-mono">
                      BID: {bid}
                    </span>
                    {canAddRoomToGroup && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddRoomDefaults({
                            roomTypeId: null,
                            roomId: null,
                            ratePlanId: data.rate_plan_id ? Number(data.rate_plan_id) : null,
                          });
                          setIsAddRoomModalOpen(true);
                        }}
                        className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-[11px] rounded-lg border border-emerald-500/60 shadow-2xs transition cursor-pointer"
                      >
                        + Tambah Kamar
                      </button>
                    )}
                  </div>
                </div>

                {activeSiblings.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activeSiblings.map((sib: any) => {
                      const isCurrent = Number(sib.id) === Number(data.id);
                      return (
                        <button
                          key={sib.id}
                          type="button"
                          onClick={() => handleSelectSiblingReservation(sib.id)}
                          className={`p-2.5 rounded-lg text-left transition flex items-center justify-between cursor-pointer ${
                            isCurrent
                              ? 'bg-emerald-800 text-white border border-emerald-400 ring-1 ring-emerald-400 shadow-xs'
                              : 'bg-emerald-900/60 hover:bg-emerald-800/80 text-emerald-100 border border-emerald-700/50'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-bold flex items-center gap-1.5">
                              <span>{sib.room_number ? `Kamar ${sib.room_number}` : 'Kamar Belum Ditentukan'}</span>
                              {isCurrent && (
                                <span className="text-xs bg-emerald-600 text-white px-1.5 py-0.5 rounded font-semibold">Aktif</span>
                              )}
                            </div>
                            <div className="text-xs text-emerald-300">
                              {sib.room_type_name || 'Standar'}
                            </div>
                          </div>
                          <span
                            className={`text-xs font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${
                              sib.status === 'CHECKED_IN'
                                ? 'bg-blue-600 text-white'
                                : sib.status === 'BOOKED'
                                ? 'bg-emerald-700 text-white'
                                : sib.status === 'CHECKED_OUT'
                                ? 'bg-stone-600 text-white'
                                : 'bg-rose-700 text-white'
                            }`}
                          >
                            {sib.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {cancelledSiblings.length > 0 && (
                  <div className="pt-1.5 border-t border-emerald-800/70">
                    <button
                      type="button"
                      onClick={() => setShowCancelledSiblings((prev) => !prev)}
                      className="text-[11px] text-emerald-300/80 hover:text-emerald-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{showCancelledSiblings || isCancelled ? '▾' : '▸'}</span>
                      <span>Riwayat Kamar Dibatalkan ({cancelledSiblings.length})</span>
                    </button>
                    {(showCancelledSiblings || isCancelled) && (
                      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {cancelledSiblings.map((sib: any) => {
                          const isCurrent = Number(sib.id) === Number(data.id);
                          return (
                            <div
                              key={sib.id}
                              className={`p-2 rounded-lg flex items-center justify-between gap-2 ${
                                isCurrent
                                  ? 'bg-rose-950/80 border border-rose-500/70'
                                  : 'bg-emerald-950/80 border border-emerald-800/70 opacity-80'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleSelectSiblingReservation(sib.id)}
                                className="text-left flex-1 cursor-pointer"
                              >
                                <div className="text-xs font-bold text-emerald-200 line-through">
                                  {sib.room_number ? `Kamar ${sib.room_number}` : 'Kamar Belum Ditentukan'}
                                </div>
                                <div className="text-[11px] text-emerald-400">
                                  {sib.room_type_name || 'Standar'}
                                </div>
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {canAddRoomToGroup && sib.room_id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAddRoomDefaults({
                                        roomTypeId: sib.room_type_id ? Number(sib.room_type_id) : null,
                                        roomId: Number(sib.room_id),
                                        ratePlanId: sib.rate_plan_id ? Number(sib.rate_plan_id) : (data.rate_plan_id ? Number(data.rate_plan_id) : null),
                                      });
                                      setIsAddRoomModalOpen(true);
                                    }}
                                    className="px-2 py-0.5 bg-emerald-700 hover:bg-emerald-600 text-white text-[10px] font-bold rounded border border-emerald-500/60 cursor-pointer"
                                    title={`Reservasi ulang Kamar ${sib.room_number || sib.room_id} ke grup ini`}
                                  >
                                    + Pesan Ulang
                                  </button>
                                )}
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded uppercase bg-rose-800/80 text-rose-100">
                                  Batal
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* ── Card 1: Tamu Menginap (full width, posisi paling atas) ── */}
          {!isCancelled && (
            <BreakfastPackageSelector
              propertyId={Number(activePropId) || 1}
              value={breakfastItemsDraft}
              meta={breakfastMetaDraft}
              isIncludedBreakfastPlan={
                String(data.stay_type || 'OVERNIGHT').toUpperCase() !== 'DAY_USE' &&
                isBreakfastRatePlan(data.rate_plan || data.rate_snapshot, ratePlanLabel)
              }
              includedPaxCount={
                String(data.stay_type || 'OVERNIGHT').toUpperCase() !== 'DAY_USE' &&
                isBreakfastRatePlan(data.rate_plan || data.rate_snapshot, ratePlanLabel)
                  ? /TRIPLE/i.test(String(data.room_type_name || data.room_type || ''))
                    ? 3
                    : 2
                  : 0
              }
              onChange={(items, nextMeta) => {
                setBreakfastItemsDraft(items);
                if (nextMeta !== undefined) setBreakfastMetaDraft(nextMeta);
              }}
              nights={Math.max(1, Number(data.nights) || 1)}
              compact
              onSaveDirect={handleSaveBreakfastSelection}
              savingDirect={savingBreakfast}
              printContext={{
                roomNumber: data.room_number,
                roomTypeName: data.room_type_name || data.room_type,
                guestName: primaryGuestName || data.guest_name,
                bid: bid,
                checkIn: data.check_in,
                checkOut: data.check_out,
              }}
            />
          )}
          <div id="guest-card" className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
                Tamu Menginap
              </span>
              {data.guest_segment && (
                <span className="text-xs px-2 py-0.5 bg-stone-100 text-stone-700 rounded font-medium shrink-0">
                  {data.guest_segment}
                </span>
              )}
            </div>
            <div className="font-bold text-sm text-stone-900">
              {primaryGuestName || data.guest_name}
            </div>

            {/* HP / WA / Ubah */}
            <div id="guest-phone-section" className="flex items-center gap-2 flex-wrap">
              <div className="p-2 bg-stone-50 rounded-lg text-xs text-stone-500 shrink-0">
                No. Telepon
              </div>
              {isEditingPhone ? (
                <div className="min-w-[180px] max-w-[280px] text-xs space-y-1.5">
                  <input
                    type="tel"
                    value={phoneDraft}
                    onChange={e => setPhoneDraft(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                    className="w-full text-xs px-2.5 py-1.5 bg-stone-50 border border-stone-300 rounded-lg font-mono focus:bg-white focus:border-emerald-600 focus:outline-hidden"
                    autoFocus
                  />
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={savingPhone}
                      onClick={handleSavePhone}
                      className="flex-1 px-3 py-1 bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer"
                    >
                      {savingPhone ? '...' : 'Simpan'}
                    </button>
                    <button
                      type="button"
                      disabled={savingPhone}
                      onClick={() => {
                        setIsEditingPhone(false);
                        setPhoneDraft(data.guest_phone || '');
                      }}
                      className="flex-1 px-2.5 py-1 bg-stone-200 hover:bg-stone-300 text-stone-700 text-xs rounded-lg transition-colors cursor-pointer font-medium"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="text-stone-600 font-mono flex items-center gap-1">
                    <span>📞</span>
                    {data.guest_phone ? (
                      <span className="font-bold text-stone-900">{data.guest_phone}</span>
                    ) : (
                      <span className="text-rose-600 font-semibold bg-rose-50 px-2 py-0.5 rounded text-xs">
                        ⚠️ Belum ada
                      </span>
                    )}
                    {data.guest_phone && !isCancelled && !isCheckedOut && (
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
                  {!isCancelled && !isCheckedOut && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneDraft(data.guest_phone || '');
                        setIsEditingPhone(true);
                      }}
                      className="text-xs font-bold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      {data.guest_phone ? 'Ubah' : '+ Isi'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Identitas + Status + Aksi */}
            <div id="ktp-card" className="pt-1 border-t border-stone-100 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-stone-500 font-medium">Identitas</span>
                  {ktpIdentityVerified && ktpIdentityAttached ? (
                    <span className="font-bold text-emerald-800 flex items-center gap-1">
                      <span>✓</span> {identityTypeLabel || 'KTP'}
                      {ktpIdentityNumber && (
                        <span className="text-stone-600 font-mono font-normal">
                          {ktpIdentityNumber}
                        </span>
                      )}
                    </span>
                  ) : ktpIdentityAttached ? (
                    <span className="font-bold text-amber-800 flex items-center gap-1">
                      <span>⚠</span> {identityTypeLabel || 'KTP'} Terlampir
                      <span className="text-stone-500 font-normal">— Menunggu Verifikasi</span>
                    </span>
                  ) : (
                    <span className="text-rose-600 font-semibold bg-rose-50 px-2 py-0.5 rounded text-xs">
                      ⚠️ Belum ada
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {Boolean(ktpDocPath) && (
                    <button
                      type="button"
                      onClick={() => setIsKtpPreviewOpen(true)}
                      className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 rounded-lg font-semibold text-xs border border-emerald-200 cursor-pointer transition-colors"
                    >
                      Lihat
                    </button>
                  )}
                  {!isCancelled && !isCheckedOut && (
                    <button
                      type="button"
                      onClick={() => setIsIdentityModalOpen(true)}
                      className="text-xs font-bold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer"
                    >
                      {ktpIdentityVerified || ktpIdentityAttached ? 'Ganti' : 'Lengkapi'}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Ringkasan CRM read-only — dari sumber CRM aktual */}
            <div className="pt-1 border-t border-stone-100 text-xs space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-400 block">
                Ringkasan CRM
              </span>
              {guestCrmStatus === 'loading' ? (
                <p className="text-stone-400 italic">Memuat data CRM…</p>
              ) : guestCrmStatus === 'error' ? (
                <div className="space-y-1.5">
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                    {guestCrmError?.message || 'Gagal memuat data CRM.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setGuestCrmRetryCount(c => c + 1)}
                    className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer"
                  >
                    Coba lagi
                  </button>
                </div>
              ) : guestCrmStatus === 'success' && guestCrmData ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-stone-500">Kunjungan</span>
                      <span className="font-semibold text-stone-900 text-right">
                        {Number(guestCrmData.visit_count || 0)} kali
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-stone-500">Total Malam</span>
                      <span className="font-semibold text-stone-900 text-right">
                        {Number(guestCrmData.room_nights || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-stone-500">Tier Loyalitas</span>
                      <span className="font-bold text-[#1E392A] text-right">
                        {guestCrmData.loyalty_tier_name || guestCrmData.loyalty_tier || 'Bronze'}
                        {Number(guestCrmData.tier_discount_pct || 0) > 0 ? ` (${guestCrmData.tier_discount_pct}%)` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-stone-500">Saldo Poin</span>
                      <span className="font-bold text-emerald-700 text-right">
                        {Number(guestCrmData.loyalty_points || 0).toLocaleString('id-ID')} Poin
                      </span>
                    </div>
                    {guestCrmData.first_stay && (
                      <div className="flex justify-between gap-2">
                        <span className="text-stone-500">Kunjungan Pertama</span>
                        <span className="font-mono text-stone-700 text-right">
                          {new Date(guestCrmData.first_stay).toLocaleDateString('id-ID')}
                        </span>
                      </div>
                    )}
                    {guestCrmData.last_stay && (
                      <div className="flex justify-between gap-2">
                        <span className="text-stone-500">Kunjungan Terakhir</span>
                        <span className="font-mono text-stone-700 text-right">
                          {new Date(guestCrmData.last_stay).toLocaleDateString('id-ID')}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Loyalty Point Redemption Box inside Reservation Detail */}
                  {Number(guestCrmData.loyalty_points || 0) > 0 && !isCancelled && !isCheckedOut && (() => {
                    const totalPts = Math.max(0, Number(guestCrmData.loyalty_points || 0));
                    const totalValIdr = Math.max(0, Number(guestCrmData.point_value_idr || 0));
                    const perPointIdr = totalPts > 0 && totalValIdr > 0 ? totalValIdr / totalPts : 250;
                    const isAlreadyPaid = remainingBalance <= 0;
                    const maxRedeemablePts = isAlreadyPaid
                      ? 0
                      : Math.min(totalPts, Math.max(1, Math.ceil(remainingBalance / perPointIdr)));
                    const effectivePts = isAlreadyPaid
                      ? 0
                      : redeemPointsDraft !== ''
                      ? Math.min(maxRedeemablePts, Math.max(0, Math.round(Number(redeemPointsDraft) || 0)))
                      : maxRedeemablePts;
                    const estimatedCutIdr = isAlreadyPaid
                      ? 0
                      : Math.min(remainingBalance, Math.round(effectivePts * perPointIdr));

                    return (
                      <div className={`p-2.5 rounded-xl border space-y-2 ${isAlreadyPaid ? 'bg-stone-100 border-stone-200' : 'bg-emerald-50/70 border-emerald-200'}`}>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[11px] font-bold text-[#1E392A]">
                            Gunakan Poin (Potong Tagihan)
                          </span>
                          <span className="text-[10px] font-semibold text-emerald-800">
                            {isAlreadyPaid
                              ? `Nilai Tukar Saldo: Rp ${Math.round(totalValIdr).toLocaleString('id-ID')}`
                              : `Potongan: Rp ${estimatedCutIdr.toLocaleString('id-ID')} (Maks Sisa: Rp ${remainingBalance.toLocaleString('id-ID')})`}
                          </span>
                        </div>
                        {isAlreadyPaid ? (
                          <div className="text-[11px] font-semibold text-stone-500 bg-white/80 px-2.5 py-1.5 rounded-lg border border-stone-200">
                            🔒 Tagihan sudah lunas (Sisa Tagihan Rp 0). Poin hanya dapat digunakan jika masih ada sisa tagihan.
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              max={maxRedeemablePts}
                              value={redeemPointsDraft !== '' ? redeemPointsDraft : String(maxRedeemablePts)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === '') {
                                  setRedeemPointsDraft('');
                                  return;
                                }
                                const capped = Math.min(maxRedeemablePts, Math.max(1, Math.round(Number(raw) || 1)));
                                setRedeemPointsDraft(String(capped));
                              }}
                              placeholder="Jml poin"
                              className="w-24 px-2.5 py-1 text-xs font-semibold bg-white border border-emerald-300 rounded-lg focus:outline-hidden"
                            />
                            <button
                              type="button"
                              disabled={redeemingPoints || effectivePts <= 0}
                              onClick={async () => {
                                const targetReservationId = Number(detailData?.id || reservation?.id);
                                const pts = effectivePts;
                                if (!targetReservationId || !primaryGuestId || !activePropId || pts <= 0) return;
                                setRedeemingPoints(true);
                                setRedeemFeedback(null);
                                try {
                                  const res = await safeFetchJson<{ status?: string; data?: any; message?: string }>(
                                    '/api/guests/redeem-reservation-points',
                                    {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        property_id: activePropId,
                                        reservation_id: targetReservationId,
                                        guest_id: primaryGuestId,
                                        points_to_redeem: pts,
                                      }),
                                    },
                                    'Gagal menukarkan poin loyalitas',
                                    authFetch
                                  );
                                  if (!res.ok) {
                                    setRedeemFeedback({
                                      type: 'error',
                                      text: res.errorMessage || 'Gagal menukarkan poin.',
                                    });
                                    return;
                                  }
                                  const cutIdr = Number(res.data?.data?.discount_amount_idr || 0);
                                  const usedPts = Number(res.data?.data?.redeemed_points || pts);
                                  setRedeemFeedback({
                                    type: 'success',
                                    text: `Berhasil menukar ${usedPts} poin (-Rp ${cutIdr.toLocaleString('id-ID')}).`,
                                  });
                                  setRedeemPointsDraft('');
                                  setGuestCrmRetryCount((c) => c + 1);
                                  await loadFullReservation(targetReservationId);
                                  await loadFolio(targetReservationId);
                                  onRefresh();
                                } finally {
                                  setRedeemingPoints(false);
                                }
                              }}
                              className="flex-1 px-3 py-1 bg-[#1E392A] hover:bg-[#162a1f] text-white text-[11px] font-bold rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              {redeemingPoints ? 'Memproses...' : `Potong Tagihan (-Rp ${estimatedCutIdr.toLocaleString('id-ID')})`}
                            </button>
                          </div>
                        )}
                        {redeemFeedback && (
                          <p
                            className={`text-[11px] font-medium ${
                              redeemFeedback.type === 'success' ? 'text-emerald-800' : 'text-rose-700'
                            }`}
                          >
                            {redeemFeedback.text}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ) : guestCrmStatus === 'empty' ? (
                <p className="text-stone-400 italic">
                  Data CRM belum tersedia untuk tamu ini.
                </p>
              ) : primaryGuestId ? (
                <p className="text-stone-400 italic">
                  Data CRM belum tersedia untuk tamu ini.
                </p>
              ) : (
                <p className="text-stone-400 italic">
                  Belum ada relasi tamu utama untuk reservasi ini.
                </p>
              )}
            </div>
          </div>

          {/* ── Card 1B: Operasional Housekeeping Kamar Terpadu (Make Up Room & Pemeriksaan Pre-Checkout) ── */}
          {isCheckedIn && (
            <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Operasional Housekeeping Kamar (FO → HK)
                </span>
                {data.require_checkout_inspection && (
                  <span className="text-[11px] bg-amber-100 text-amber-800 font-semibold px-2 py-0.5 rounded-full border border-amber-300">
                    Pre-Checkout Wajib Diperiksa
                  </span>
                )}
              </div>

              {inspectionMsg && (
                <div className="p-2.5 bg-blue-50 text-blue-800 text-xs rounded-lg border border-blue-200">
                  {inspectionMsg}
                </div>
              )}

              {/* 1. Make Up Room (Pembersihan Harian Tamu Menginap) */}
              <div className="p-3 rounded-xl bg-sky-50/50 border border-sky-200/80 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-[11px] font-extrabold text-sky-950 uppercase tracking-wide">
                      1. Make Up Room &amp; Complimentary Harian
                    </div>
                    <div className="text-xs font-bold mt-0.5">
                      {!(data as any).stayover_cleaning ? (
                        <span className="text-stone-600 font-medium">
                          Belum ada permintaan Make Up Room hari ini.
                        </span>
                      ) : (data as any).stayover_cleaning.status === 'DONE' ||
                        (data as any).stayover_cleaning.status === 'VERIFIED' ? (
                        <span className="text-emerald-700">
                          ✓ Sudah Dibersihkan ({(data as any).stayover_cleaning.task_number || `Task #${(data as any).stayover_cleaning.task_id}`})
                        </span>
                      ) : (data as any).stayover_cleaning.status === 'IN_PROGRESS' ? (
                        <span className="text-amber-700">
                          🧹 Sedang Dibersihkan Housekeeping ({(data as any).stayover_cleaning.task_number || `Task #${(data as any).stayover_cleaning.task_id}`})
                        </span>
                      ) : (
                        <span className="text-sky-800">
                          ⏳ Menunggu Housekeeping ({(data as any).stayover_cleaning.task_number || `Task #${(data as any).stayover_cleaning.task_id}`})
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={requestingMakeUpRoom}
                    onClick={() => setConfirmHkModal('MAKEUP')}
                    className="px-3 py-1.5 bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white font-bold text-xs rounded-lg shadow-2xs transition cursor-pointer shrink-0"
                  >
                    {requestingMakeUpRoom
                      ? 'Mengirim...'
                      : (data as any).stayover_cleaning
                      ? 'Minta Make Up Lagi'
                      : 'Minta Make Up Room'}
                  </button>
                </div>

                {(data as any).stayover_cleaning && (
                  <div className="pt-2 border-t border-sky-200/60 text-[11px] text-stone-700 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-stone-500">Diminta FO: </span>
                      <strong className="font-bold text-stone-900">
                        {(data as any).stayover_cleaning.requested_by_name || 'Front Office'}
                      </strong>
                      {(data as any).stayover_cleaning.created_at && (
                        <span className="text-[10px] text-stone-400 ml-1">
                          ({formatHkTimestamp((data as any).stayover_cleaning.created_at)})
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-stone-500">Petugas HK: </span>
                      <strong className="font-bold text-stone-900">
                        {(data as any).stayover_cleaning.cleaned_by_name ||
                          ((data as any).stayover_cleaning.status === 'DONE' ||
                          (data as any).stayover_cleaning.status === 'VERIFIED'
                            ? 'Petugas Housekeeping'
                            : 'Menunggu Petugas HK')}
                      </strong>
                      {((data as any).stayover_cleaning.completed_at ||
                        (data as any).stayover_cleaning.started_at) && (
                        <span className="text-[10px] text-stone-400 ml-1">
                          (
                          {formatHkTimestamp(
                            (data as any).stayover_cleaning.completed_at ||
                              (data as any).stayover_cleaning.started_at
                          )}
                          )
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Pemeriksaan Kamar Pre-Checkout */}
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-[11px] font-extrabold text-stone-700 uppercase tracking-wide">
                      2. Pemeriksaan Kamar Pre-Checkout (Minibar &amp; Kelengkapan)
                    </div>
                    <div className="text-xs font-bold mt-0.5">
                      {!data.checkout_inspection ? (
                        <span className="text-stone-600 font-medium">
                          Belum ada permintaan pemeriksaan pre-checkout.
                        </span>
                      ) : data.checkout_inspection.clearance_state === 'CLEAR' ? (
                        <span className="text-emerald-700">
                          ✓ Kamar Aman / Clear (Task #{data.checkout_inspection.task_id})
                        </span>
                      ) : data.checkout_inspection.clearance_state === 'ISSUE_FOUND' ? (
                        <span className="text-rose-700">
                          ⚠️ Ada Temuan: {data.checkout_inspection.issue_type || 'Kendala'} (Task #{data.checkout_inspection.task_id})
                        </span>
                      ) : data.checkout_inspection.clearance_state === 'INSPECTING' ? (
                        <span className="text-amber-700">
                          🔍 Sedang Diperiksa Housekeeping (Task #{data.checkout_inspection.task_id})
                        </span>
                      ) : (
                        <span className="text-blue-700">
                          ⏳ Menunggu Pemeriksaan Housekeeping (Task #{data.checkout_inspection.task_id})
                        </span>
                      )}
                    </div>
                  </div>
                  {!data.checkout_inspection && (
                    <button
                      type="button"
                      disabled={requestingInspection}
                      onClick={() => setConfirmHkModal('CHECKOUT_CHECK')}
                      className="px-3 py-1.5 bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-lg shadow-2xs transition cursor-pointer shrink-0"
                    >
                      {requestingInspection ? 'Mengirim...' : 'Minta Pemeriksaan Kamar'}
                    </button>
                  )}
                </div>

                {data.checkout_inspection && (
                  <div className="space-y-2 pt-2 border-t border-stone-200/80">
                    <div className="text-[11px] text-stone-700 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <div>
                        <span className="text-stone-500">Diminta FO: </span>
                        <strong className="font-bold text-stone-900">
                          {data.checkout_inspection.requested_by_name || 'Front Office'}
                        </strong>
                        {data.checkout_inspection.created_at && (
                          <span className="text-[10px] text-stone-400 ml-1">
                            ({formatHkTimestamp(data.checkout_inspection.created_at)})
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="text-stone-500">Diperiksa HK: </span>
                        <strong className="font-bold text-stone-900">
                          {data.checkout_inspection.inspected_by_name ||
                            (data.checkout_inspection.clearance_state === 'CLEAR' ||
                            data.checkout_inspection.clearance_state === 'ISSUE_FOUND'
                              ? 'Petugas Housekeeping'
                              : 'Menunggu Petugas HK')}
                        </strong>
                        {(data.checkout_inspection.completed_at ||
                          data.checkout_inspection.started_at) && (
                          <span className="text-[10px] text-stone-400 ml-1">
                            (
                            {formatHkTimestamp(
                              data.checkout_inspection.completed_at ||
                                data.checkout_inspection.started_at
                            )}
                            )
                          </span>
                        )}
                      </div>
                    </div>

                    {data.checkout_inspection.clearance_state === 'ISSUE_FOUND' && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs space-y-1 text-rose-900">
                        <div className="font-bold">⚠️ Catatan Temuan:</div>
                        <p className="text-stone-700 text-xs">
                          {data.checkout_inspection.issue_note || 'Tidak ada catatan tambahan dari Housekeeping.'}
                        </p>
                        {data.checkout_inspection.estimated_charge &&
                          data.checkout_inspection.estimated_charge > 0 && (
                            <p className="font-semibold text-rose-800 font-mono mt-1 text-xs">
                              Estimasi Biaya / Denda: Rp{' '}
                              {Number(data.checkout_inspection.estimated_charge).toLocaleString('id-ID')}
                            </p>
                          )}
                      </div>
                    )}

                    {data.checkout_inspection.clearance_state === 'ISSUE_FOUND' &&
                      (data.checkout_inspection.issue_type === 'MINIBAR' ||
                        (Array.isArray(data.checkout_inspection.minibar_items_json) &&
                          data.checkout_inspection.minibar_items_json.length > 0)) && (
                        <MinibarCheckoutConfirmationCard
                          propertyId={Number(data.property_id || propertyId || 1)}
                          taskId={Number(data.checkout_inspection.task_id)}
                          reservationId={Number(data.id)}
                          roomNumber={data.room_number}
                          guestName={data.guest_name}
                          actorName={user?.full_name || user?.username || 'Front Office'}
                          propertyBranding={propertyBranding ?? null}
                          propertyInfo={propertyInfo ?? null}
                          initialItems={data.checkout_inspection.minibar_items_json}
                          billingStatus={data.checkout_inspection.minibar_billing_status}
                          billingMeta={data.checkout_inspection.minibar_billing_meta}
                          estimatedCharge={data.checkout_inspection.estimated_charge}
                          issueNote={data.checkout_inspection.issue_note}
                          onConfirmed={() => {
                            void loadFullReservation(data.id);
                            void loadFolio(data.id);
                            onRefresh();
                          }}
                        />
                      )}

                    {data.checkout_inspection.clearance_state === 'CLEAR' && (
                      <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-semibold">
                        ✓ Kamar telah diperiksa oleh{' '}
                        <strong className="font-extrabold">
                          {data.checkout_inspection.inspected_by_name || 'Petugas Housekeeping'}
                        </strong>{' '}
                        dan dinyatakan aman. Checkout dapat dilanjutkan.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Card 2: Data Pemesan (separate, full width) ── */}
          <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
              Data Pemesan
            </span>
            <div className="font-bold text-sm text-stone-900">
              {data.booker_name || data.guest_name}
            </div>
            <div className="text-xs text-stone-600 font-mono">
              📞 {data.booker_phone || data.guest_phone || '—'}
            </div>
          </div>

          {/* ── Section 5: Catatan Reservasi (moved from Riwayat pane) ── */}
          {(notesEditable || specialRequestsNote) && (
            <div id="catatan-section" className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
                  Catatan Reservasi
                </span>
                {notesEditable && !isEditingNotes && (
                  <button
                    type="button"
                    onClick={() => {
                      setNotesDraft(specialRequestsNote);
                      setNotesFeedback(null);
                      setIsEditingNotes(true);
                    }}
                    className="text-xs font-bold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer"
                  >
                    {specialRequestsNote ? 'Edit Catatan' : 'Tambah Catatan'}
                  </button>
                )}
              </div>

              {notesFeedback && (
                <div
                  className={`text-xs rounded-lg px-2.5 py-1.5 border ${
                    notesFeedback.type === 'success'
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {notesFeedback.text}
                </div>
              )}

              {isEditingNotes ? (
                <div className="space-y-2">
                  <textarea
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    rows={4}
                    className="w-full text-xs px-2.5 py-2 bg-stone-50 border border-stone-300 rounded-lg text-stone-800 focus:bg-white focus:border-emerald-600 focus:outline-hidden"
                    placeholder="Contoh: late arrival, high floor"
                    disabled={savingNotes}
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleSaveSpecialRequests}
                      disabled={savingNotes}
                      className="px-3 py-1.5 bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer"
                    >
                      {savingNotes ? 'Menyimpan…' : 'Simpan'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingNotes(false);
                        setNotesDraft(specialRequestsNote);
                        setNotesFeedback(null);
                      }}
                      className="px-2.5 py-1.5 bg-stone-200 hover:bg-stone-300 text-stone-700 text-xs rounded-lg transition-colors cursor-pointer font-medium"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : specialRequestsNote ? (
                <p className="text-xs text-rose-700 font-semibold whitespace-pre-wrap">{specialRequestsNote}</p>
              ) : (
                <p className="text-xs text-stone-500 italic">Belum ada catatan.</p>
              )}
            </div>
          )}

          </div>

          {/* Tab Pane: Pembayaran — always mounted; display:none when inactive */}
          <div className={`space-y-5 ${isTabVisible('pembayaran')}`} role="tabpanel" aria-label="Pembayaran">

          {/* Section 6: Folio & Ringkasan Pembayaran (Authoritative Derived Output, No Direct Edit) */}
          <div id="folio-section" className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between border-b border-stone-100 pb-2 gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Folio &amp; Ringkasan Pembayaran
                </span>
                  {!isCancelled && !isCheckedOut && (
                    <button
                      type="button"
                      onClick={() => setIsAddChargeModalOpen(true)}
                      className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                    >
                      + Tambah Biaya
                    </button>
                  )}
                  {onOpenGuestFolio && data?.id && !isCancelled && (
                    <button
                      type="button"
                      onClick={() => onOpenGuestFolio(Number(data.id))}
                      className="px-2.5 py-1 bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-300 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                    >
                      <span>🧾</span> Cetak Guest Folio
                    </button>
                  )}
                </div>
              <span className={`text-xs font-bold ${
                (isOtaCollect ? (paymentCollectionBalance ?? 0) : remainingBalance) > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}>
                {(isOtaCollect ? (paymentCollectionBalance ?? 0) : remainingBalance) > 0
                  ? `Sisa: Rp ${(isOtaCollect ? (paymentCollectionBalance ?? 0) : remainingBalance).toLocaleString('id-ID')}`
                  : isOtaCollect ? 'Lunas (OTA Collect)' : 'Lunas (PAID)'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-3 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-1">Total Tagihan</span>
                <strong className="text-stone-900 font-bold font-mono text-sm">
                  Rp {totalPrice.toLocaleString('id-ID')}
                </strong>
              </div>
              <div className="p-3 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-1">Sudah Dibayar</span>
                <strong className="text-emerald-800 font-bold font-mono text-sm">
                  Rp {(amountPaid + appliedDeposit).toLocaleString('id-ID')}
                </strong>
                {appliedDeposit > 0 && (
                  <span className="text-[10px] text-emerald-700 block mt-0.5 font-mono">
                    Deposit: Rp {appliedDeposit.toLocaleString('id-ID')}
                  </span>
                )}
              </div>
              <div className="p-3 bg-stone-50 rounded-lg">
                <span className="text-stone-500 text-xs block mb-1">
                  {isOtaCollect ? 'Sisa Tagihan Hotel' : 'Sisa Tagihan'}
                </span>
                <strong className={`font-bold font-mono text-sm ${
                  (isOtaCollect ? (paymentCollectionBalance ?? 0) : remainingBalance) > 0 ? 'text-amber-800' : 'text-emerald-800'
                }`}>
                  Rp {(isOtaCollect ? (paymentCollectionBalance ?? 0) : remainingBalance).toLocaleString('id-ID')}
                </strong>
                {isOtaCollect && (
                  <span className="text-[10px] text-stone-500 block mt-0.5">
                    Kamar ditagih ke OTA
                  </span>
                )}
              </div>
            </div>

            {isMultiRoomGroup && (
              <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-950 uppercase tracking-wide text-[11px]">
                    Ringkasan Tagihan Seluruh Grup ({activeGroupSiblings.length} Kamar Aktif)
                  </span>
                  <span className={`font-bold text-[11px] px-2 py-0.5 rounded-full ${groupTotalRemaining > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-200 text-emerald-900'}`}>
                    {groupTotalRemaining > 0 ? `Sisa Grup: Rp ${groupTotalRemaining.toLocaleString('id-ID')}` : 'Grup Lunas'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-emerald-200/70">
                  <div>
                    <span className="text-stone-500 block text-[10px]">Total Tagihan Grup</span>
                    <strong className="font-mono text-stone-900 font-bold">Rp {groupTotalBill.toLocaleString('id-ID')}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block text-[10px]">Total Dibayar Grup</span>
                    <strong className="font-mono text-emerald-800 font-bold">Rp {groupTotalPaid.toLocaleString('id-ID')}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block text-[10px]">Sisa Tagihan Grup</span>
                    <strong className={`font-mono font-bold ${groupTotalRemaining > 0 ? 'text-amber-800' : 'text-emerald-800'}`}>
                      Rp {groupTotalRemaining.toLocaleString('id-ID')}
                    </strong>
                  </div>
                </div>
              </div>
            )}

            {/* Folio Entries Table */}
            {(() => {
              const entries = folioData?.entries || folioData?.folio || [];
              if (entries.length === 0) return null;
              return (
                <div className="mt-3 border border-stone-200 rounded-lg overflow-hidden text-xs">
                  <div className="bg-stone-100 px-3 py-2 font-bold text-stone-700 text-xs">
                    Rincian Folio Transaksi
                  </div>
                  <div className="divide-y divide-stone-100 max-h-48 overflow-y-auto">
                    {entries.map((ent: any) => {
                      const isDebit = (ent.direction || ent.amount_type) === 'DEBIT';
                      const entryTypeUpper = String(ent.entry_type || ent.source_type || '').toUpperCase();
                      const sourceTypeUpper = String(ent.source_type || '').toUpperCase();
                      const isRoomCharge =
                        entryTypeUpper === 'ROOM_CHARGE' ||
                        entryTypeUpper === 'DAY_USE_ROOM' ||
                        sourceTypeUpper === 'ROOM_CHARGE' ||
                        sourceTypeUpper === 'DAY_USE_ROOM';
                      const isDeletingThis = deletingFolioEntryId === Number(ent.id);
                      return (
                        <div key={ent.id} className="px-3 py-2.5 flex items-center justify-between text-xs gap-3">
                          <div className="min-w-0">
                            <span className="font-semibold text-stone-800 text-xs block truncate">{ent.description || ent.entry_type}</span>
                            <span className="text-xs text-stone-400 block font-mono mt-0.5">
                              {ent.entry_type || ent.source_type} • {ent.hotel_date || ent.created_at?.slice(0, 10) || ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="font-mono tabular-nums font-bold text-right text-xs">
                              {isDebit ? (
                                <span className="text-stone-900">+Rp {Number(ent.amount || 0).toLocaleString('id-ID')}</span>
                              ) : (
                                <span className="text-emerald-800">-Rp {Number(ent.amount || 0).toLocaleString('id-ID')}</span>
                              )}
                            </div>
                            {!isRoomCharge ? (
                              <button
                                type="button"
                                disabled={isDeletingThis}
                                onClick={() => handleDeleteFolioEntry(ent)}
                                title={`Hapus ${ent.description || ent.entry_type}`}
                                aria-label={`Hapus ${ent.description || ent.entry_type}`}
                                className="w-6 h-6 inline-flex items-center justify-center rounded-md text-stone-400 hover:text-rose-600 hover:bg-rose-50 border border-stone-200/80 hover:border-rose-200 transition-colors cursor-pointer disabled:opacity-50 text-sm leading-none shrink-0"
                              >
                                {isDeletingThis ? '…' : '×'}
                              </button>
                            ) : (
                              <span className="w-6 h-6 shrink-0" aria-hidden="true" />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Recorded Payments History */}
            {(() => {
              const payments = folioData?.payments || [];
              const evidences = (folioData?.evidences || []) as any[];
              // Index evidence by payment_transaction_id for O(1) lookup
              const evidenceByPayment: Record<number, any> = {};
              for (const ev of evidences) {
                if (ev.is_active && ev.payment_transaction_id != null && !evidenceByPayment[ev.payment_transaction_id]) {
                  evidenceByPayment[ev.payment_transaction_id] = ev;
                }
              }
              if (payments.length === 0) return null;
              return (
                <div id="payment-history-section" className="mt-3 border border-stone-200 rounded-lg overflow-hidden text-xs">
                  <div className="bg-emerald-50 px-3 py-2 font-bold text-emerald-950 text-xs flex items-center justify-between">
                    <span>Riwayat Pembayaran ({payments.length})</span>
                    <span className="font-mono text-emerald-800">
                      Total: Rp {payments.filter((p: any) => p.status === 'SUCCESS').reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="divide-y divide-stone-100 max-h-48 overflow-y-auto">
                    {payments.map((pmt: any, idx: number) => {
                      const ev = evidenceByPayment[pmt.id];
                      const hasEvidence = ev != null;
                      return (
                        <div key={pmt.id} className="p-2.5 flex items-center justify-between text-xs hover:bg-stone-50">
                          <div className="flex-1 min-w-0">
                            <div className="font-semibold text-stone-800 flex items-center gap-1.5 text-xs">
                              <span>Pembayaran #{payments.length - idx}</span>
                              <span className="text-xs bg-stone-100 text-stone-700 px-1.5 py-0.5 rounded font-mono">
                                {pmt.payment_method || pmt.method || 'CASH'}
                              </span>
                              <span className={`text-xs px-1.5 py-0.5 rounded font-bold uppercase ${pmt.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                                {pmt.status}
                              </span>
                            </div>
                            <span className="text-xs text-stone-400 block font-mono mt-0.5">
                              {pmt.payment_ref ? `Ref: ${pmt.payment_ref} • ` : ''}{pmt.created_at ? new Date(pmt.created_at).toLocaleString('id-ID') : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 ml-2">
                            {hasEvidence ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActivePaymentEvidenceId(ev.id);
                                    setActivePaymentEvidenceMime(ev.mime_type);
                                    setActivePaymentEvidencePaymentId(ev.payment_transaction_id);
                                  }}
                                  className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold text-xs rounded border border-emerald-200 cursor-pointer transition-colors"
                                >
                                  Lihat Bukti
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const input = document.createElement('input');
                                    input.type = 'file';
                                    input.accept = 'image/jpeg,image/png,image/webp,application/pdf';
                                    input.onchange = (e) => {
                                      const file = (e.target as HTMLInputElement).files?.[0];
                                      if (file) {
                                        handleReplaceEvidence(ev.payment_transaction_id, ev.id, file);
                                      }
                                    };
                                    input.click();
                                  }}
                                  className="px-2 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-xs rounded border border-amber-200 cursor-pointer transition-colors"
                                >
                                  Ganti Bukti
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const input = document.createElement('input');
                                  input.type = 'file';
                                  input.accept = 'image/jpeg,image/png,image/webp,application/pdf';
                                  input.onchange = (e) => {
                                    const file = (e.target as HTMLInputElement).files?.[0];
                                    if (file) {
                                      handleUploadEvidence(pmt.id, file);
                                    }
                                  };
                                  input.click();
                                }}
                                className="px-2 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-900 font-semibold text-xs rounded border border-blue-200 cursor-pointer transition-colors"
                              >
                                Tambah Bukti
                              </button>
                            )}
                            {(uploadingEvidencePaymentId === pmt.id || replacingEvidencePaymentId === pmt.id) && (
                              <span className="text-xs text-stone-500 italic">Memproses...</span>
                            )}
                            {evidenceUploadSuccess && uploadingEvidencePaymentId !== pmt.id && replacingEvidencePaymentId !== pmt.id && (
                              <span className="text-xs text-emerald-600 font-semibold">{evidenceUploadSuccess}</span>
                            )}
                            {evidenceUploadError && uploadingEvidencePaymentId !== pmt.id && replacingEvidencePaymentId !== pmt.id && (
                              <span className="text-xs text-rose-600 font-semibold">{evidenceUploadError}</span>
                            )}
                            <div className="font-mono font-bold text-emerald-900 text-right text-xs whitespace-nowrap">
                              Rp {Number(pmt.amount || 0).toLocaleString('id-ID')}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Bukti Bayar Preview if available */}
            {data.bukti_bayar_path && (
              <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-xs">
                <span className="text-stone-500 font-medium">Bukti Pembayaran Utama:</span>
                <button
                  type="button"
                  onClick={() => setIsPaymentEvidencePreviewOpen(true)}
                  className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 rounded-lg font-semibold text-xs border border-emerald-200 cursor-pointer transition-colors"
                >
                  Buka Bukti Bayar
                </button>
              </div>
            )}
          </div>

           {/* Fail-closed warning for OTA_COLLECT — rendered outside the form so it stays visible */}
           {otaCollectUnavailable && !isCancelled && (
             <div className="p-4 bg-amber-50 rounded-xl border border-amber-200">
               <span className="text-xs font-semibold text-amber-800">
                 Sisa tagihan hotel belum tersedia. Muat ulang data folio sebelum mencatat pembayaran.
               </span>
             </div>
           )}

          {/* Section 7: Tambah Pembayaran Baru (Single Canonical Payment Logging Form) */}
          {canShowPaymentOrGroupForm && (
            <form id="payment-form" onSubmit={handleAddPayment} className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  + Catat Pembayaran Baru
                </span>
                {isMultiRoomGroup && !isOtaCollect && groupTotalRemaining > 0 && (
                  <div className="flex items-center gap-1 bg-stone-100 p-0.5 rounded-lg border border-stone-200 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentScope('ROOM');
                        setPaymentError(null);
                      }}
                      className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${
                        paymentScope === 'ROOM'
                          ? 'bg-emerald-800 text-white shadow-2xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      Kamar Ini (Rp {(paymentCollectionBalance ?? remainingBalance).toLocaleString('id-ID')})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentScope('GROUP');
                        setPaymentDraft(String(groupTotalRemaining));
                        setPaymentError(null);
                      }}
                      className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${
                        paymentScope === 'GROUP'
                          ? 'bg-emerald-800 text-white shadow-2xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      Seluruh Grup ({activeGroupSiblings.length} Kamar • Rp {groupTotalRemaining.toLocaleString('id-ID')})
                    </button>
                  </div>
                )}
              </div>

              {isMultiRoomGroup && !isOtaCollect && paymentScope === 'GROUP' && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
                  <strong>Mode Pembayaran Seluruh Grup:</strong> Nominal pembayaran akan otomatis dialokasikan untuk melunasi sisa tagihan kamar-kamar aktif dalam grup ini sekaligus dengan 1 bukti transaksi.
                </div>
              )}

              {paymentError && (
                <div className="p-2.5 bg-rose-50 text-rose-800 text-xs rounded-lg border border-rose-200">
                  {paymentError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Metode Pembayaran</label>
                  <select
                    value={paymentMethod}
                    onChange={e => setPaymentMethod(e.target.value as any)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg outline-none text-xs"
                  >
                    <option value="CASH">Tunai (Cash)</option>
                    <option value="TRANSFER">Transfer Bank</option>
                    <option value="QRIS">QRIS / E-Wallet</option>
                    <option value="DEBIT_CARD">Kartu Debit</option>
                    <option value="CREDIT_CARD">Kartu Kredit</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1 gap-1 flex-wrap">
                    <label className="block text-xs font-semibold text-stone-700">Nominal (Rp)</label>
                    {isMultiRoomGroup && !isOtaCollect && paymentScope === 'GROUP' ? (
                      <button
                        type="button"
                        onClick={() => setPaymentDraft(String(groupTotalRemaining))}
                        className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200 cursor-pointer transition-colors"
                      >
                        Isi Sisa Tagihan Grup (Rp {groupTotalRemaining.toLocaleString('id-ID')})
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPaymentDraft(String(paymentCollectionBalance ?? remainingBalance))}
                        className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200 cursor-pointer transition-colors"
                      >
                        {isOtaCollect ? 'Isi Sisa Tagihan Hotel' : 'Isi Sisa Tagihan'} (Rp {(paymentCollectionBalance ?? remainingBalance).toLocaleString('id-ID')})
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    step="1000"
                    placeholder={`Contoh: ${(isMultiRoomGroup && !isOtaCollect && paymentScope === 'GROUP' ? groupTotalRemaining : (paymentCollectionBalance ?? remainingBalance)).toLocaleString('id-ID')}`}
                    value={paymentDraft}
                    onChange={e => setPaymentDraft(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg outline-none font-mono font-bold text-xs"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Upload Bukti Transaksi
                  </label>
                  <input
                    type="file"
                    ref={paymentEvidenceInputRef}
                    accept="image/jpeg,image/png,application/pdf"
                    onChange={e => setPaymentEvidenceFile(e.target.files ? e.target.files[0] : null)}
                    className="w-full text-xs p-1.5 bg-stone-50 border border-stone-300 rounded-lg"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={paymentSubmitting}
                className="w-full py-2.5 bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg font-bold text-xs shadow-xs transition-colors cursor-pointer"
              >
                {paymentSubmitting
                  ? 'Menyimpan...'
                  : isMultiRoomGroup && !isOtaCollect && paymentScope === 'GROUP'
                    ? `Catat Pembayaran Seluruh Grup (${activeGroupSiblings.length} Kamar)`
                    : 'Catat Pembayaran'}
              </button>
            </form>
          )}

          {/* POS Orders — daftar pesanan + tambah order scoped ke reservasi ini */}
          {activePropId && data?.id != null && onOpenPosModal && posAccess.canViewPos && (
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
              folioRemainingBalance={paymentCollectionBalance !== null ? paymentCollectionBalance : remainingBalance}
              onOrderBilledToRoom={() => {
                if (data?.id) {
                  loadFullReservation(data.id);
                  loadFolio(data.id);
                }
                onRefresh();
              }}
            />
          )}

          </div>

          {/* Tab Pane: Deposit & Jaminan — always mounted; display:none when inactive */}
          <div className={`space-y-5 ${isTabVisible('deposit-jaminan')}`} role="tabpanel" aria-label="Deposit & Jaminan">

          {/* GUARANTEE-CLOSE-WARNING: persistent banner when terminal + unresolved guarantee */}
          {guaranteeState.status === 'ready' && (
            ((isCurrentTerminal && guaranteeState.roomUnresolved) || (isGroupTerminal && guaranteeState.groupUnresolved)) && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex items-center gap-2">
                <span className="text-base">⚠️</span>
                <span className="font-semibold">
                  {isGroupTerminal && guaranteeState.groupUnresolved
                    ? (isCurrentTerminal && guaranteeState.roomUnresolved
                        ? 'Jaminan Kamar & Grup Belum Selesai'
                        : 'Jaminan Grup Belum Selesai')
                    : 'Jaminan Kamar Belum Selesai'}
                </span>
                <span>
                  {isGroupTerminal && guaranteeState.groupUnresolved
                    ? (isCurrentTerminal && guaranteeState.roomUnresolved
                        ? 'Masih ada jaminan kamar atau grup yang belum diselesaikan.'
                        : '— KTP Grup masih ditahan atau Deposit Grup belum dikembalikan.')
                    : '— KTP Kamar masih ditahan atau Deposit Kamar belum dikembalikan.'}
                </span>
              </div>
            )
          )}

          {/* Section: Deposit & Jaminan */}
          {data.id && activePropId && (
            <div id="deposit-guarantee-section">
              <DepositGuaranteeSection
                reservationId={data.id}
                propertyId={activePropId}
                reservationStatus={data.status}
                remainingBalance={remainingBalance}
                isMultiRoomBooking={(data.sibling_reservations?.length ?? 0) > 1}
                siblingReservations={data.sibling_reservations}
                refreshTrigger={`${depositRefreshCounter}:${appliedDeposit}:${activeTab === 'deposit-jaminan' ? 1 : 0}`}
                onRefresh={() => { loadFullReservation(data.id); loadFolio(data.id); auditLog.retry(); onRefresh(); }}
                onGuaranteeStateChange={setGuaranteeState}
              />
            </div>
          )}
          </div>

          {/* Tab Pane: Dokumen — always mounted; display:none when inactive */}
          <div className={`space-y-5 ${isTabVisible('dokumen')}`} role="tabpanel" aria-label="Dokumen">

          {/* KTP card moved to Data Tamu tab (id="ktp-card") */}

          {/* Guest Folio Document Shortcut */}
          {onOpenGuestFolio && data?.id && !isCancelled && (
            <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-stone-400 block">
                  Tagihan Tamu (Guest Folio)
                </span>
                <p className="text-xs text-stone-600 mt-0.5">
                  Rincian resmi biaya kamar, layanan tambahan, pembayaran, dan rekonsiliasi saldo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenGuestFolio(Number(data.id))}
                className="px-3 py-1.5 bg-emerald-800 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer shrink-0 flex items-center gap-1.5"
              >
                <span>🧾</span> Buka Guest Folio
              </button>
            </div>
          )}

          </div>

          {/* Tab Pane: Riwayat — always mounted; display:none when inactive */}
          <div className={`space-y-5 ${isTabVisible('riwayat')}`} role="tabpanel" aria-label="Riwayat">
            <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs">
              {auditLog.loading && auditLog.entries.length === 0 ? (
                <div className="flex items-center justify-center py-8">
                  <div className="animate-spin rounded-full h-5 w-5 border-2 border-emerald-600 border-t-transparent" />
                </div>
              ) : auditLog.error && auditLog.entries.length === 0 ? (
                <div className="text-center py-4">
                  <p className="text-xs text-rose-600">{auditLog.error}</p>
                  <button
                    type="button"
                    onClick={() => auditLog.retry()}
                    className="mt-2 text-xs font-bold text-emerald-800 hover:underline cursor-pointer"
                  >
                    Coba lagi
                  </button>
                </div>
              ) : auditLog.entries.length === 0 ? (
                <div className="text-center py-6">
                  <p className="text-xs text-stone-400 italic">Belum ada aktivitas tercatat.</p>
                </div>
              ) : (
                <div className="space-y-0">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-stone-400 mb-3">
                    Log Aktivitas
                  </h3>
                  <ol className="relative border-l border-stone-200 ml-3 space-y-4">
                    {auditLog.entries.map((entry) => (
                      <li key={entry.audit_id} className="ml-6 relative">
                        <span
                          className="absolute -left-[27px] top-1.5 w-2.5 h-2.5 rounded-full bg-emerald-600 ring-2 ring-white"
                        />
                        <p className="text-sm font-medium text-stone-700">{entry.summary}</p>
                        <p className="text-xs text-stone-400 mt-0.5">
                          {entry.actor || 'Tidak tercatat'} · {entry.formatted_time}
                        </p>
                      </li>
                    ))}
                  </ol>
                  {auditLog.loadMoreError && (
                    <div className="mt-3 text-center">
                      <p className="text-xs text-rose-600">{auditLog.loadMoreError}</p>
                      <button
                        type="button"
                        onClick={() => auditLog.loadMore()}
                        className="mt-1 text-xs font-bold text-emerald-800 hover:underline cursor-pointer"
                      >
                        Coba lagi
                      </button>
                    </div>
                  )}
                  {auditLog.hasMore && !auditLog.loadMoreError && (
                    <div className="mt-4 text-center">
                      <button
                        type="button"
                        onClick={() => auditLog.loadMore()}
                        disabled={auditLog.loading}
                        className="text-xs font-bold text-emerald-800 hover:text-emerald-950 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-wait"
                      >
                        {auditLog.loading ? 'Memuat…' : 'Muat lebih banyak'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          </div>

          {/* Action Bar Footer — Lifecycle-Aware Single Action Area */}
        <div className="p-4 bg-white border-t border-stone-200 flex items-center justify-between gap-3 flex-wrap">
          {/* Left: Printer action + Destructive or Informational State */}
          <div className="flex items-center gap-2">
            <Tooltip content="Dokumen &amp; Cetak" position="top" className="!left-0 !translate-x-0">
              <button
                type="button"
                onClick={() => setIsThermalModalOpen(true)}
                aria-label="Dokumen &amp; Cetak"
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-stone-100 hover:bg-stone-200 text-stone-600 hover:text-stone-900 transition-colors cursor-pointer"
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="7" width="10" height="6" rx="1" />
                  <path d="M5 7V3.5A1.5 1.5 0 0 1 6.5 2h3A1.5 1.5 0 0 1 11 3.5V7" />
                  <path d="M5 11h6" strokeLinecap="round" />
                  <path d="M11 11h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1h2" strokeLinecap="round" />
                </svg>
              </button>
            </Tooltip>
            {isCheckedOut && (
              <div className="text-xs text-stone-500 font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-stone-400"></span>
                <span>Reservasi telah selesai (Checked-Out)</span>
              </div>
            )}
            {isCancelled && (
              <div className={`text-xs font-medium flex items-center gap-1.5 ${isNoShow ? 'text-amber-700' : 'text-rose-600'}`}>
                <span className={`w-2 h-2 rounded-full ${isNoShow ? 'bg-amber-500' : 'bg-rose-500'}`}></span>
                <span>
                  {isNoShow
                    ? 'Reservasi berakhir No-Show (Tamu Tidak Hadir)'
                    : 'Reservasi telah dibatalkan (Cancelled)'}
                </span>
              </div>
            )}
          </div>

          {/* Right: Operational Actions per Lifecycle State */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Room Number Badge next to Edit Reservasi */}
            <span
              className="px-2.5 py-1.5 bg-emerald-50 text-emerald-900 border border-emerald-200 font-bold text-xs rounded-xl whitespace-nowrap flex items-center gap-1"
              title={data.room_type_name ? `${data.room_number || '-'} — ${data.room_type_name}` : undefined}
            >
              <span>🛏️</span>
              <span>{data.room_number ? `Kamar ${data.room_number}` : 'Belum Ada Kamar'}</span>
            </span>

            {/* BOOKED State Actions */}
            {isBooked && (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(true)}
                  className="px-3.5 py-2 bg-white hover:bg-stone-50 text-stone-700 font-semibold text-xs rounded-xl border border-stone-300 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Edit Reservasi
                </button>

                <button
                  type="button"
                  disabled={!isCheckinReady}
                  onClick={() => {
                    if (!isCheckinReady) {
                      alert('Check-in tidak dapat dilakukan: Nomor Telepon dan Dokumen Identitas (KTP) wajib dilengkapi terlebih dahulu.');
                      return;
                    }
                    onCheckin(data.id, detailData.primary_guest?.primary_guest_id || null);
                  }}
                  className={`px-4 py-2 font-bold text-xs rounded-xl shadow-xs transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                    isCheckinReady
                      ? 'bg-emerald-800 hover:bg-emerald-700 text-white cursor-pointer'
                      : 'bg-stone-200 text-stone-400 border border-stone-300 cursor-not-allowed'
                  }`}
                  title={isCheckinReady ? 'Check-in Tamu' : 'Lengkapi No. Telepon & KTP Tamu terlebih dahulu'}
                >
                  <span>{isCheckinReady ? '✓' : '🔒'}</span>
                  <span>Check-in Tamu</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsNoShowModalOpen(true)}
                  className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold text-xs rounded-xl border border-amber-300 transition-colors cursor-pointer whitespace-nowrap"
                  title="Tandai tamu tidak datang (No-Show) & atur penalti pemasukan"
                >
                  No-Show
                </button>

                <button
                  type="button"
                  onClick={() => onCancel(data.id)}
                  className="px-3.5 py-2 bg-rose-50/70 hover:bg-rose-100 text-rose-700 font-semibold text-xs rounded-xl border border-rose-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Batalkan
                </button>
              </>
            )}

            {/* CHECKED_IN State Actions (Clean single-line footer without duplicate Make Up / Inspection buttons) */}
            {isCheckedIn && (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(true)}
                  className="px-3.5 py-2 bg-white hover:bg-stone-50 text-stone-700 font-semibold text-xs rounded-xl border border-stone-300 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Edit Reservasi
                </button>

                {data.require_checkout_inspection &&
                (!data.checkout_inspection ||
                  data.checkout_inspection.clearance_state === 'REQUESTED' ||
                  data.checkout_inspection.clearance_state === 'INSPECTING') ? (
                  <button
                    type="button"
                    disabled
                    className="px-3.5 py-2 bg-stone-200 text-stone-500 font-bold text-xs rounded-xl cursor-not-allowed shadow-none whitespace-nowrap"
                    title="Selesaikan Pemeriksaan Kamar Pre-Checkout pada kartu Operasional Housekeeping di atas sebelum Check-out"
                  >
                    🔒 Check-out (Wajib Periksa HK)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = Number(data.id);
                      onCheckout(targetId, data, async (updatedDto) => {
                        if (updatedDto) {
                          setDetailData(updatedDto);
                        }
                        await loadFullReservation(targetId);
                        await loadFolio(targetId);
                        onRefresh();
                      });
                    }}
                    className="px-4 py-2 bg-amber-700 hover:bg-amber-600 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Check-out Tamu
                  </button>
                )}
              </>
            )}

            {/* General Close Button */}
            <button
              type="button"
              onClick={requestClose}
              className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold text-xs rounded-xl border border-stone-200 transition-colors cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>

        {/* Modals */}
         {isIdentityModalOpen && activePropId && (
           <IdentityExtractionModal
             isOpen={isIdentityModalOpen}
             onClose={() => setIsIdentityModalOpen(false)}
             guestName={data.guest_name || data.booker_name || ''}
             guestPhone={data.guest_phone || data.booker_phone || ''}
             guestId={null}
             reservationId={detailData.id}
             expectedPrimaryGuestId={detailData.primary_guest?.primary_guest_id || null}
             relinkReservationPrimaryGuest={true}
             propertyId={activePropId}
             context="CHECKIN_IDENTITY_SCAN"
             mode={Boolean(ktpDocPath || ktpIdentityVerified || ktpIdentityAttached) ? 'DETAIL' : 'UPLOAD'}
             initialIdentityData={{
               full_name: guestCrmData?.full_name || primaryGuestName || data.guest_name || '',
               identity_number: guestCrmData?.identity_number || ktpIdentityNumber || null,
               birth_place: guestCrmData?.birth_place || null,
               birth_date: guestCrmData?.birth_date || null,
               gender: guestCrmData?.gender || null,
               address: guestCrmData?.address || null,
               rt_rw: guestCrmData?.rt_rw || null,
               village_kelurahan: guestCrmData?.village_kelurahan || null,
               district_kecamatan: guestCrmData?.district_kecamatan || null,
               religion: guestCrmData?.religion || null,
               marital_status: guestCrmData?.marital_status || null,
               occupation: guestCrmData?.occupation || null,
               citizenship: guestCrmData?.citizenship || 'WNI',
               valid_until: guestCrmData?.valid_until || null,
               ktp_regency_id: guestCrmData?.ktp_regency_id || null,
               identity_path: ktpDocPath || guestCrmData?.identity_path || null,
               ktp_ocr_provider: guestCrmData?.ktp_ocr_provider || 'MANUAL',
               ktp_ocr_confidence: guestCrmData?.ktp_ocr_confidence ?? 1.0,
             }}
             onScanSuccess={handleIdentityScanSuccess}
             onIdentityConfirmed={handleIdentityConfirmed}
           />
         )}

         {/* KTP-MATCH-1: Mismatch confirmation dialog */}
         {confirmHkModal && (
           <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
             <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md border border-stone-200 overflow-hidden">
               <div
                 className={`px-6 py-4 text-white ${
                   confirmHkModal === 'MAKEUP' ? 'bg-sky-900' : 'bg-[#123524]'
                 }`}
               >
                 <h3 className="text-sm font-bold">
                   {confirmHkModal === 'MAKEUP'
                     ? `Konfirmasi Make Up Room — Kamar ${data.room_number || '-'}`
                     : `Konfirmasi Pemeriksaan Pre-Checkout — Kamar ${data.room_number || '-'}`}
                 </h3>
                 <p className="text-[11px] opacity-85 mt-0.5">
                   Tamu: {primaryGuestName || data.guest_name || '-'}
                 </p>
               </div>
               <div className="p-5 space-y-4 text-xs text-stone-700">
                 {confirmHkModal === 'MAKEUP' ? (
                   <>
                     <p className="leading-relaxed">
                       Apakah Anda yakin ingin mengirim instruksi{' '}
                       <strong className="font-bold text-sky-900">
                         Make Up Room &amp; Pengisian Ulang Complimentary
                       </strong>{' '}
                       untuk <strong className="font-bold">Kamar {data.room_number || '-'}</strong>{' '}
                       ke HP tim Housekeeping?
                     </p>
                     <div>
                       <label className="block text-[11px] font-bold text-stone-600 mb-1">
                         Catatan untuk Housekeeping (Opsional)
                       </label>
                       <input
                         type="text"
                         value={makeUpCustomNote}
                         onChange={(e) => setMakeUpCustomNote(e.target.value)}
                         placeholder="Contoh: Tamu minta ekstra handuk / sedang makan siang..."
                         className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-stone-800 text-xs"
                       />
                     </div>
                   </>
                 ) : (
                   <p className="leading-relaxed">
                     Apakah Anda yakin tamu{' '}
                     <strong className="font-bold">
                       Kamar {data.room_number || '-'} ({primaryGuestName || data.guest_name || '-'})
                     </strong>{' '}
                     hendak Check-out dan ingin mengirim panggilan{' '}
                     <strong className="font-bold text-emerald-900">
                       Pemeriksaan Kamar &amp; Minibar
                     </strong>{' '}
                     ke HP Housekeeping?
                   </p>
                 )}

                 <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
                   <button
                     type="button"
                     disabled={requestingMakeUpRoom || requestingInspection}
                     onClick={() => {
                       setConfirmHkModal(null);
                       setMakeUpCustomNote('');
                     }}
                     className="px-3.5 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold text-xs cursor-pointer"
                   >
                     Batal
                   </button>
                   <button
                     type="button"
                     disabled={requestingMakeUpRoom || requestingInspection}
                     onClick={() => {
                       if (confirmHkModal === 'MAKEUP') {
                         void handleRequestMakeUpRoom(makeUpCustomNote);
                       } else {
                         void handleRequestCheckoutInspection();
                       }
                     }}
                     className={`px-4 py-2 rounded-xl text-white font-bold text-xs shadow-xs cursor-pointer disabled:opacity-50 ${
                       confirmHkModal === 'MAKEUP'
                         ? 'bg-sky-700 hover:bg-sky-600'
                         : 'bg-[#123524] hover:bg-emerald-900'
                     }`}
                   >
                     {requestingMakeUpRoom || requestingInspection
                       ? 'Mengirim...'
                       : confirmHkModal === 'MAKEUP'
                       ? 'Ya, Kirim Make Up Room'
                       : 'Ya, Minta Pemeriksaan'}
                   </button>
                 </div>
               </div>
             </div>
           </div>
         )}

         {ktpMismatchState && (
           <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
             <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg border border-rose-200 overflow-hidden">
               <div className="px-6 py-4 bg-gradient-to-r from-rose-900 via-rose-800 to-orange-900 text-white">
                 <div className="flex items-center gap-3">
                   <div className="w-8 h-8 rounded-full bg-rose-700 flex items-center justify-center">
                     <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                       <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                     </svg>
                   </div>
                   <div>
                     <h3 className="text-sm font-bold">Tamu KTP Berbeda Terdeteksi</h3>
                     <p className="text-xs text-rose-200">Konfirmasi sebelum mengganti Tamu Menginap</p>
                   </div>
                 </div>
               </div>
               <div className="p-6 space-y-4">
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
                  <p className="text-xs font-semibold text-amber-900">Tamu Menginap Saat Ini</p>
                  <p className="text-sm text-stone-800 font-medium">{ktpMismatchState.currentPrimaryGuestName || '—'}</p>
                  <p className="text-xs text-stone-500 font-mono">NIK: {ktpMismatchState.currentPrimaryGuestNik || '—'}</p>
                </div>
                 <div className="flex items-center justify-center">
                   <svg className="w-5 h-5 text-rose-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                   </svg>
                 </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
                    <p className="text-xs font-semibold text-emerald-900">KTP yang Dipindai</p>
                    <p className="text-sm text-stone-800 font-medium">{ktpMismatchState.scannedData.full_name || '—'}</p>
                    <p className="text-xs text-stone-500 font-mono">NIK: {ktpMismatchState.scannedData.identity_number || '—'}</p>
                  </div>
                 <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
                   <p className="text-xs text-rose-800">
                     <strong>⚠️ Perhatian:</strong> Tamu pada KTP ini berbeda dengan Tamu Menginap saat ini.
                     Booker TIDAK akan berubah. Proses ini akan mengganti Tamu Menginap secara permanen.
                   </p>
                 </div>
                 <div className="flex gap-3 pt-2">
                   <button
                     onClick={() => setKtpMismatchState(null)}
                     className="flex-1 px-4 py-2.5 text-xs font-semibold text-stone-700 bg-stone-100 hover:bg-stone-200 rounded-xl border border-stone-300 transition-colors cursor-pointer"
                   >
                     Batalkan
                   </button>
                    <button
                      onClick={async () => {
                        if (!activePropId || !detailData?.id) return;
                        setReplacingPrimaryGuest(true);
                        try {
                          // Confirm identity & atomically replace PRIMARY_GUEST for Guest B
                          const s = ktpMismatchState.scannedData;
                          const identityRes = await authFetch('/api/identity/confirm', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              property_id: activePropId,
                              reservation_id: detailData.id,
                              expected_primary_guest_id: ktpMismatchState.currentPrimaryGuestId,
                              relink_reservation_primary_guest: true,
                              name: s.full_name || '',
                              nik: s.identity_number || '',
                              phone: undefined,
                              birth_place: s.birth_place || null,
                              birth_date: s.birth_date || null,
                              gender: s.gender || null,
                              address: s.address || null,
                              rt_rw: s.rt_rw || null,
                              village_kelurahan: s.village_kelurahan || null,
                              district_kecamatan: s.district_kecamatan || null,
                              religion: s.religion || null,
                              marital_status: s.marital_status || null,
                              occupation: s.occupation || null,
                              citizenship: s.citizenship || null,
                              valid_until: s.valid_until || null,
                              document_upload_id: s.document_upload_id || null,
                              identity_type: 'KTP',
                              confidence: s.confidence,
                              ocr_provider: s.provider,
                              context: 'CHECKIN_IDENTITY_SCAN'
                            })
                          });
                         const identityJson = await identityRes.json();
                         if (!identityRes.ok) {
                           if (identityJson.code === 'PRIMARY_GUEST_CHANGED') {
                             throw new Error('Status tamu berubah. Silakan segarkan halaman dan coba lagi.');
                           }
                           if (identityJson.code === 'DOCUMENT_UPLOAD_ALREADY_CONSUMED') {
                             throw new Error(
                               identityJson.message ||
                                 'Unggahan identitas tidak dapat diverifikasi atau sudah digunakan. Silakan unggah ulang dokumen identitas.'
                             );
                           }
                           throw new Error(identityJson.message || 'Gagal konfirmasi identitas');
                         }

                         // Success
                         setKtpMismatchState(null);
                         await loadFullReservation(detailData.id);
                         onRefresh();
                         alert('Tamu Menginap berhasil diganti. Anda dapat melakukan check-in.');
                       } catch (err: any) {
                         alert(`Gagal: ${err.message}`);
                       } finally {
                         setReplacingPrimaryGuest(false);
                       }
                     }}
                     disabled={replacingPrimaryGuest}
                     className="flex-1 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                   >
                     {replacingPrimaryGuest ? 'Memproses...' : 'Gunakan Tamu KTP Ini'}
                   </button>
                 </div>
               </div>
             </div>
           </div>
         )}

        {isEditModalOpen && activePropId && (
          <EditReservationModal
            isOpen={isEditModalOpen}
            onClose={() => setIsEditModalOpen(false)}
            reservation={data}
            propertyId={activePropId}
            onSuccess={() => {
              loadFullReservation(data.id);
              loadFolio(data.id);
              auditLog.retry();
              onRefresh();
            }}
          />
        )}

        {isAddChargeModalOpen && activePropId && (
          <AddStayChargeModal
            isOpen={isAddChargeModalOpen}
            onClose={() => setIsAddChargeModalOpen(false)}
            reservationId={data.id}
            propertyId={activePropId}
            roomNightlyRate={data.room_rate || (data.subtotal_amount ? (data.subtotal_amount / (data.nights || 1)) : data.total_price)}
            existingCharges={folioData?.entries || []}
            onSuccess={() => {
              loadFullReservation(data.id);
              loadFolio(data.id);
              auditLog.retry();
              onRefresh();
            }}
          />
        )}

        {isResolveModalOpen && activePropId && (
          <MaintenanceIssuesModal
            isOpen={isResolveModalOpen}
            onClose={() => setIsResolveModalOpen(false)}
            propertyId={activePropId}
            initialRoomId={data.room_id || data.room?.id}
            onRefreshParent={() => {
              loadFullReservation(data.id);
              loadFolio(data.id);
              loadRoomFindings(data.room_id, activePropId);
              onRefresh();
            }}
          />
        )}

        {/* KTP Document Preview Modal */}
        {isKtpPreviewOpen && Boolean(ktpDocPath) && (
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150"
            onClick={() => setIsKtpPreviewOpen(false)}
          >
            <div
              className="bg-stone-900 border border-stone-700 rounded-2xl max-w-2xl w-full p-4 space-y-3 shadow-2xl overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-stone-800 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-stone-100">
                    Foto Identitas (KTP) — {data.guest_name || 'Tamu'}
                  </span>
                  {ktpIdentityNumber && (
                    <span className="text-[11px] font-mono bg-stone-800 text-emerald-400 px-2 py-0.5 rounded border border-stone-700">
                      NIK: {ktpIdentityNumber}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {ktpBlobUrl && (
                    <button
                      type="button"
                      onClick={() => window.open(ktpBlobUrl, '_blank')}
                      className="px-2.5 py-1 bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold rounded-lg border border-stone-600 transition-colors cursor-pointer"
                    >
                      Buka di Tab Baru ↗
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsKtpPreviewOpen(false)}
                    className="text-stone-400 hover:text-white p-1 rounded-lg text-lg leading-none cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-center bg-stone-950/60 rounded-xl p-2 min-h-[300px] max-h-[70vh] overflow-auto">
                {ktpLoading ? (
                  <div className="flex flex-col items-center justify-center py-12 text-stone-400 text-xs gap-2">
                    <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                    <span>Mengunduh dokumen aman...</span>
                  </div>
                ) : ktpError ? (
                  <div className="text-center p-8 text-rose-400 text-xs space-y-1">
                    <div className="text-2xl">⚠️</div>
                    <p className="font-bold">
                      {isKtpHistoricalMissing ? IDENTITY_DOCUMENT_MISSING_MESSAGE : ktpError}
                    </p>
                    <p className="text-stone-500 text-[11px]">
                      {isKtpHistoricalMissing
                        ? 'Referensi dokumen tetap tersimpan. File fisik historis tidak tersedia di penyimpanan saat ini.'
                        : 'Pastikan Anda memiliki izin akses ke dokumen properti ini.'}
                    </p>
                  </div>
                ) : ktpBlobUrl ? (
                  ktpDocPath?.toLowerCase().endsWith('.pdf') ? (
                    <iframe
                      src={ktpBlobUrl}
                      title="Dokumen KTP"
                      className="w-full h-[60vh] rounded-lg border-0"
                    />
                  ) : (
                    <div className="relative">
                      <img
                        src={ktpBlobUrl}
                        alt={`KTP ${data.guest_name || ''}`}
                        className="max-h-[65vh] max-w-full object-contain rounded-lg shadow-md"
                        onError={(e) => {
                          const img = e.currentTarget;
                          img.style.display = 'none';
                          const fb = img.nextElementSibling as HTMLElement | null;
                          if (fb) fb.style.display = 'flex';
                        }}
                      />
                      <div
                        style={{ display: 'none' }}
                        className="flex-col items-center justify-center py-12 text-stone-400 text-xs gap-2"
                      >
                        <div className="text-2xl">🖼️</div>
                        <p className="font-bold text-rose-400">Gagal memuat gambar dokumen</p>
                        <p className="text-stone-500 text-[11px] max-w-[300px]">
                          File dokumen terunduh tetapi tidak dapat ditampilkan.
                          Periksa apakah file masih valid atau hubungkan kembali
                          dokumen melalui halaman identitas tamu.
                        </p>
                      </div>
                    </div>
                  )
                ) : null}
              </div>
            </div>
          </div>
        )}

        {/* Bukti Bayar Preview Modal */}
        {isPaymentEvidencePreviewOpen && data.bukti_bayar_path && (
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150"
            onClick={() => setIsPaymentEvidencePreviewOpen(false)}
          >
            <div
              className="bg-stone-900 border border-stone-700 rounded-2xl max-w-2xl w-full p-4 space-y-3 shadow-2xl overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-stone-800 pb-3">
                <span className="text-sm font-bold text-stone-100">
                  Bukti Pembayaran — {data.guest_name || 'Tamu'}
                </span>
                <div className="flex items-center gap-2">
                  {paymentEvidenceBlobUrl && (
                    <button
                      type="button"
                      onClick={() => window.open(paymentEvidenceBlobUrl, '_blank')}
                      className="px-2.5 py-1 bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold rounded-lg border border-stone-600 transition-colors cursor-pointer"
                    >
                      Buka di Tab Baru ↗
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsPaymentEvidencePreviewOpen(false)}
                    className="text-stone-400 hover:text-white p-1 rounded-lg text-lg leading-none cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-center bg-stone-950/60 rounded-xl p-2 min-h-[300px] max-h-[70vh] overflow-auto">
                {paymentEvidenceLoading ? (
                  <div className="flex flex-col items-center justify-center py-12 text-stone-400 text-xs gap-2">
                    <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                    <span>Mengunduh bukti pembayaran...</span>
                  </div>
                ) : paymentEvidenceError ? (
                  <div className="text-center p-8 text-rose-400 text-xs space-y-1">
                    <div className="text-2xl">⚠️</div>
                    <p className="font-bold">{paymentEvidenceError}</p>
                    <p className="text-stone-500 text-[11px]">Pastikan file bukti pembayaran masih tersedia.</p>
                  </div>
                ) : paymentEvidenceBlobUrl ? (
                  data.bukti_bayar_path.toLowerCase().endsWith('.pdf') ? (
                    <iframe
                      src={paymentEvidenceBlobUrl}
                      title="Bukti Pembayaran"
                      className="w-full h-[60vh] rounded-lg border-0"
                    />
                  ) : (
                    <div className="relative">
                      <img
                        src={paymentEvidenceBlobUrl}
                        alt="Bukti Pembayaran"
                        className="max-h-[65vh] max-w-full object-contain rounded-lg shadow-md"
                        onError={(e) => {
                          const img = e.currentTarget;
                          img.style.display = 'none';
                          const fb = img.nextElementSibling as HTMLElement | null;
                          if (fb) fb.style.display = 'flex';
                        }}
                      />
                      <div
                        style={{ display: 'none' }}
                        className="flex-col items-center justify-center py-12 text-stone-400 text-xs gap-2"
                      >
                        <div className="text-2xl">🖼️</div>
                        <p className="font-bold text-rose-400">Gagal memuat gambar bukti pembayaran</p>
                        <p className="text-stone-500 text-[11px] max-w-[300px]">
                          File terunduh tetapi tidak dapat ditampilkan.
                          Coba unduh ulang atau pastikan file masih valid.
                        </p>
                      </div>
                    </div>
                  )
                ) : null}
              </div>
            </div>
          </div>
        )}

        {/* PAYMENT-EVIDENCE-VIEW-1: Per-payment evidence preview modal */}
        {activePaymentEvidenceId != null && (
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150"
            onClick={() => setActivePaymentEvidenceId(null)}
          >
            <div
              className="bg-stone-900 border border-stone-700 rounded-2xl max-w-2xl w-full p-4 space-y-3 shadow-2xl overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-stone-800 pb-3">
                <span className="text-sm font-bold text-stone-100">
                  Lihat Bukti — Pembayaran #{activePaymentEvidencePaymentId || activePaymentEvidenceId}
                </span>
                <button
                  type="button"
                  onClick={() => setActivePaymentEvidenceId(null)}
                  className="text-stone-400 hover:text-white p-1 rounded-lg text-lg leading-none cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="flex items-center justify-center bg-stone-950/60 rounded-xl p-2 min-h-[300px] max-h-[70vh] overflow-auto">
                {paymentEvidenceRowLoading ? (
                  <div className="flex flex-col items-center justify-center py-12 text-stone-400 text-xs gap-2">
                    <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                    <span>Mengunduh bukti pembayaran...</span>
                  </div>
                ) : paymentEvidenceRowBlobUrl ? (
                  activePaymentEvidenceMime === 'application/pdf' ? (
                    <iframe
                      src={paymentEvidenceRowBlobUrl}
                      title="Bukti Pembayaran"
                      className="w-full h-[60vh] rounded-lg border-0"
                    />
                  ) : (
                    <img
                      src={paymentEvidenceRowBlobUrl}
                      alt="Bukti Pembayaran"
                      className="max-h-[65vh] max-w-full object-contain rounded-lg shadow-md"
                    />
                  )
                ) : (
                  <div className="text-center p-8 text-rose-400 text-xs">
                    <div className="text-2xl mb-2">⚠️</div>
                    <p className="font-bold">Gagal memuat bukti</p>
                    <p className="text-stone-500 text-[11px]">Bukti pembayaran tidak ditemukan atau telah dihapus.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {activePropId && <RoomMoveModal isOpen={isRoomMoveModalOpen} reservation={data} propertyId={activePropId} onClose={() => setIsRoomMoveModalOpen(false)} onSuccess={() => { loadFullReservation(); onRefresh(); }} />}

      {isAddRoomModalOpen && activePropId && data.bid && (
        <AddRoomToBookingModal
          open={isAddRoomModalOpen}
          bid={data.bid}
          propertyId={activePropId}
          defaultGuestName={data.guest_name || data.booker_name || null}
          defaultGuestPhone={data.guest_phone || data.booker_phone || null}
          defaultGuestSegment={data.guest_segment || null}
          defaultCheckIn={data.check_in || null}
          defaultCheckOut={data.check_out || null}
          defaultRoomTypeId={addRoomDefaults.roomTypeId}
          defaultRoomId={addRoomDefaults.roomId}
          defaultRatePlanId={addRoomDefaults.ratePlanId}
          onClose={() => {
            setIsAddRoomModalOpen(false);
            setAddRoomDefaults({});
          }}
          onSuccess={async () => {
            await loadFullReservation(data.id);
            await loadFolio(data.id);
            onRefresh();
          }}
        />
      )}

      {/* GUARANTEE-CLOSE-WARNING: confirmation dialog before closing terminal reservation with unresolved guarantee */}
      <Modal
        isOpen={showGuaranteeWarning}
        onClose={handleGuaranteeWarningClose}
        title={
          isGroupTerminal && guaranteeState.groupUnresolved
            ? (isCurrentTerminal && guaranteeState.roomUnresolved
                ? 'Jaminan Kamar & Grup Belum Selesai'
                : 'Jaminan Grup Belum Selesai')
            : 'Jaminan Kamar Belum Selesai'
        }
        size="sm"
        closeOnOverlayClick={false}
        footer={
          <>
            <button
              type="button"
              onClick={handleGuaranteeWarningClose}
              className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold text-xs rounded-xl border border-stone-200 transition-colors cursor-pointer"
            >
              Kembali
            </button>
            <button
              type="button"
              onClick={handleGuaranteeConfirmClose}
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              Tetap Tutup
            </button>
          </>
        }
      >
        <p className="text-sm text-stone-700">
          {isGroupTerminal && guaranteeState.groupUnresolved
            ? (isCurrentTerminal && guaranteeState.roomUnresolved
                ? 'Masih ada jaminan kamar atau grup yang belum diselesaikan. Tetap tutup detail reservasi?'
                : 'Masih ada KTP Grup yang ditahan atau Deposit Grup yang belum dikembalikan. Tetap tutup detail reservasi?')
            : 'Masih ada KTP Kamar yang ditahan atau Deposit Kamar yang belum dikembalikan. Tetap tutup detail reservasi?'}
        </p>
      </Modal>

      {/* GUARANTEE-CLOSE-WARNING: verification-error modal — shown when guarantee data could not be fetched */}
      <Modal
        isOpen={showGuaranteeVerificationWarning}
        onClose={handleGuaranteeWarningClose}
        title="Status Jaminan Belum Dapat Diverifikasi"
        size="sm"
        closeOnOverlayClick={false}
        footer={
          <>
            <button
              type="button"
              onClick={handleGuaranteeWarningClose}
              className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold text-xs rounded-xl border border-stone-200 transition-colors cursor-pointer"
            >
              Kembali
            </button>
            <button
              type="button"
              onClick={handleGuaranteeConfirmClose}
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              Tetap Tutup
            </button>
          </>
        }
      >
        <p className="text-sm text-stone-700">
          Data deposit atau identitas belum dapat diperiksa. Pastikan jaminan sudah diselesaikan sebelum menutup detail reservasi.
        </p>
      </Modal>

      {/* Thermal Receipt Modal */}
      {isThermalModalOpen && activePropId && (
        <ThermalReceiptModal
          isOpen={isThermalModalOpen}
          onClose={() => setIsThermalModalOpen(false)}
          reservationId={data.id}
          propertyId={activePropId}
          reservation={data}
          propertyBranding={propertyBranding ?? null}
          propertyInfo={propertyInfo}
          authFetch={authFetch}
          onOpenRegistrationForm={() => setIsRegistrationModalOpen(true)}
        />
      )}

      {/* Registration Form Modal */}
      {isRegistrationModalOpen && activePropId && (
        <RegistrationFormModal
          isOpen={isRegistrationModalOpen}
          onClose={() => setIsRegistrationModalOpen(false)}
          reservationId={data.id}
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

      {/* GUEST-COMM-WA: WhatsApp Quick Action Modal */}
      <WhatsAppQuickActionModal
        isOpen={waHooks.isWhatsAppModalOpen}
        guestName={data.guest_name}
        guestPhone={data.guest_phone}
        hooks={waHooks}
      />

      {/* NO-SHOW CONFIRMATION MODAL */}
      {isNoShowModalOpen && activePropId && (
        <NoShowConfirmationModal
          isOpen={isNoShowModalOpen}
          onClose={() => setIsNoShowModalOpen(false)}
          propertyId={activePropId}
          reservationId={Number(data.id)}
          bid={String(bid)}
          guestName={String(data.guest_name || 'Tamu Hotel')}
          roomNumber={data.room_number}
          roomTypeName={data.room_type_name || data.room_type}
          checkIn={data.check_in}
          checkOut={data.check_out}
          totalPrice={totalPrice}
          amountPaid={amountPaid}
          availableDepositBalance={appliedDeposit}
          onSuccess={() => {
            void loadFullReservation(Number(data.id));
            void loadFolio(Number(data.id));
            onRefresh();
          }}
        />
      )}
    </div>
  );
}
