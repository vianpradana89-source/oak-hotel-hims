import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { OtaSource } from '../ota/otaTypes';
import { fetchOtaSources } from '../ota/otaApi';
import { fetchStayChargeRules } from '../stayCharges/stayChargesApi';
import { StayChargePickerCombobox } from '../stayCharges/StayChargePickerCombobox';
import GuestSearchAutocomplete from './GuestSearchAutocomplete';
import IdentityExtractionModal, { type ExtractedIdentityData, type IdentityModalMode, type InitialIdentityData } from './IdentityExtractionModal';
import OtaSourceManagerModal from '../ota/OtaSourceManagerModal';
import type { Guest, DuplicateCandidate } from '../guests/guestTypes';
import { authenticatedFetch } from '../../lib/authenticatedFetch';
import {
  QUICK_BOOKING_PAYMENT_OPTIONS,
  effectiveQuickBookingPaymentMode,
  nextQuickBookingOrdinaryAmount,
  quickBookingPaymentIssues,
  quickBookingPaymentSummary,
  buildQuickBookingPaymentPayload,
  createQuickBookingAttempt,
  sendQuickBookingAttempt,
  pendingQuickBookingAttempt,
  rememberQuickBookingAttempt,
  finishQuickBookingAttempt,
  type QuickBookingPaymentMode,
  type QuickBookingAttempt,
} from './quickBookingPayment';
import { buildQuickBookingStayFields, tryBuildDayUseInterval } from './dayUseInterval';
import { hotelNowFromInstant, applyDayUseSeed, type DayUseClockState, INITIAL_CLOCK_STATE } from './dayUseSessionClock';
import {
  applyInvalidAvailabilitySelections,
  createAvailabilityRequestFromDraft,
  eligibleRoomsForRow,
  formatCreateAvailabilityRoomLabel,
  overlappingSiblingTakesRoom,
  visibleRoomTypesForRow,
  type BookingCreateAvailability,
  QUICK_BOOKING_NO_TYPES_MESSAGE,
  QUICK_BOOKING_SELECTION_UNAVAILABLE_MESSAGE,
} from './quickBookingAvailability';
import { computeQuickBookingGlobalDiscount, toBackendDiscountType } from './quickBookingBilling';
import {
  QUICK_BOOKING_QUOTE_NOT_READY_MESSAGE,
  compatibleQuickBookingRatePlans,
  isCompatibleQuickBookingRatePlan,
  isQuickBookingQuoteReady,
  quickBookingQuoteFingerprint,
  resolveQuotedRoomSubtotal,
  selectDefaultRatePlan
} from './quickBookingRatePlans';
import {
  bumpOvernightCheckoutIfNeeded,
  overnightNights,
  resolveOvernightStayDates
} from './quickBookingDates';
import { normalizeHotelDate } from '../calendar/calendarDates';
import {
  BreakfastPackageSelector,
  type BreakfastSelectionItem,
  type BreakfastPackageMeta,
  isBreakfastRatePlan,
} from './BreakfastPackageSelector';

/**
 * QuickBookingModal is strictly CREATE-ONLY (New Quick Booking Composer).
 * It creates new reservations by submitting a complete payload to POST /api/bookings.
 * 
 * IMPORTANT ARCHITECTURAL INVARIANT:
 * - Existing reservations are NEVER edited via this modal; existing reservations use EditReservationModal
 *   or ReservationDetailDrawer.
 * - Fresh sessions reset transient guest, identity, and payment state via resetQuickBookingState().
 *   An unresolved create attempt stays frozen until its result is confirmed; closing cannot discard it.
 */
interface Props {
  isOpen: boolean;
  onClose: () => void;
  propertyId: number;
  rooms: any[];
  roomTypes: any[];
  ratePlans?: any[];
  mealPlans?: any[];
  stayChargeRules?: any[];
  initialRoomId?: number | null;
  initialDate?: string | null;
  onBookingSuccess: () => void;
}

export interface StayChargeLineItem {
  id: string;
  rule_id?: number;
  code?: string;
  charge_type: string;
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
  taxable?: boolean;
  service_chargeable?: boolean;
  charge_method?: string;
  is_manual?: boolean;
  is_override?: boolean;
  original_unit_price?: number;
  override_amount?: number;
  override_reason?: string;
  notes?: string;
  isOverrideOpen?: boolean;
}

export interface RoomDraft {
  id: string;
  roomTypeId: number | null;
  roomId: number | null;
  stayType: 'OVERNIGHT' | 'DAY_USE';
  checkIn: string;
  checkOut: string;
  dayUseHours: number;
  dayUseStartTime: string;
  adults: number;
  children: number;
  ratePlanId: number | null;
  roomNightlyRate: number;
  isManualOverride: boolean;
  manualOverridePrice: number;
  manualOverrideReason: string;
  quoteLoading: boolean;
  quoteOk: boolean;
  quotedFingerprint: string;
  stayCharges: StayChargeLineItem[];
  breakfastItems?: BreakfastSelectionItem[];
  breakfastPackageMeta?: BreakfastPackageMeta | null;
  /** true when the user has manually edited the Day-Use start-time input */
  duTimeSeeded: boolean;
  /** true when the user has manually edited the Day-Use date input */
  duDateSeeded: boolean;
}

export default function QuickBookingModal({
  isOpen,
  onClose,
  propertyId,
  rooms,
  roomTypes,
  ratePlans = [],
  stayChargeRules = [],
  initialRoomId = null,
  initialDate = null,
  onBookingSuccess
}: Props) {
  const [internalRatePlans, setInternalRatePlans] = useState<any[]>(ratePlans);
  const [internalStayChargeRules, setInternalStayChargeRules] = useState<any[]>(stayChargeRules);

  // --- Booking-Level Shared State: Channel & Source ---
  const [channelType, setChannelType] = useState<'WALKIN' | 'OTA'>('WALKIN');
  const [walkinSubSource, setWalkinSubSource] = useState<'DIRECT' | 'PHONE_WA' | 'WEBSITE'>('DIRECT');
  const [otaSources, setOtaSources] = useState<OtaSource[]>([]);
  const [selectedOtaSourceId, setSelectedOtaSourceId] = useState<number | null>(null);
  const [isOtaModalOpen, setIsOtaModalOpen] = useState(false);
  const [referral, setReferral] = useState('');

  // --- Booking-Level Shared State: Booker vs Guest ---
  const [sameAsBooker, setSameAsBooker] = useState(true);
  const [bookerName, setBookerName] = useState('');
  const [bookerPhone, setBookerPhone] = useState('');

  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestSegment, setGuestSegment] = useState<'Reguler' | 'Group' | 'Corporate'>('Reguler');
  const [selectedCrmGuest, setSelectedCrmGuest] = useState<Guest | null>(null);
  const [duplicateCandidates, setDuplicateCandidates] = useState<DuplicateCandidate[]>([]);
  const [showDuplicateModal, setShowDuplicateModal] = useState<boolean>(false);
  const [duplicateBypassed, setDuplicateBypassed] = useState<boolean>(false);

  // --- Booking-Level Shared State: Identity / KTP ---
  const [isIdentityModalOpen, setIsIdentityModalOpen] = useState(false);
  const [identityModalMode, setIdentityModalMode] = useState<IdentityModalMode>('UPLOAD');
  const [ktpPath, setKtpPath] = useState<string | null>(null);
  const [identityNumber, setIdentityNumber] = useState('');
  const [hasValidIdentity, setHasValidIdentity] = useState(false);
  const [identityFileName, setIdentityFileName] = useState<string | null>(null);

  // --- Booking-Level Shared State: Payment Gate ---
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'TRANSFER' | 'QRIS' | 'DEBIT_CARD' | 'CREDIT_CARD'>('CASH');
  const [amountPaid, setAmountPaid] = useState<number>(0);
  const [paymentMode, setPaymentMode] = useState<QuickBookingPaymentMode>('PAY_BILL');
  const [advanceAmount, setAdvanceAmount] = useState<number>(0);
  const [requestLocked, setRequestLocked] = useState(() => Boolean(pendingQuickBookingAttempt(propertyId)));
  const [recoveringAttempt, setRecoveringAttempt] = useState(() => Boolean(pendingQuickBookingAttempt(propertyId)));
  const [submitting, setSubmitting] = useState(false);
  const attemptRef = useRef<QuickBookingAttempt | null>(pendingQuickBookingAttempt(propertyId));
  const submitGuardRef = useRef(false);
  const completedRef = useRef(false);
  const activePropertyRef = useRef(propertyId);
  activePropertyRef.current = propertyId;
  const [buktiBayarFile, setBuktiBayarFile] = useState<File | null>(null);
  const [specialRequests, setSpecialRequests] = useState('');
  const [globalDiscountType, setGlobalDiscountType] = useState<'NOMINAL' | 'PERCENT'>('NOMINAL');
  const [globalDiscountValue, setGlobalDiscountValue] = useState<number>(0);
  const [globalDiscountReason, setGlobalDiscountReason] = useState('');
  const [redeemPointsApplied, setRedeemPointsApplied] = useState<number>(0);
  const [paymentResponsibility, setPaymentResponsibility] = useState<'HOTEL_COLLECT' | 'OTA_COLLECT'>('HOTEL_COLLECT');

  // --- Payment-intent guard: distinguishes "default 0" from "user intentionally chose 0" ---
  const isPaymentTouchedRef = useRef(false);
  const otaCollect = channelType === 'OTA' && paymentResponsibility === 'OTA_COLLECT';
  const effectivePaymentMode = effectiveQuickBookingPaymentMode({ mode: paymentMode, otaCollect });
  const cashNow = otaCollect || effectivePaymentMode === 'UNPAID' ? 0
    : effectivePaymentMode === 'ADVANCE_PAYMENT' ? advanceAmount : amountPaid;

  // --- Front Office Dynamic Property Rules & Day Use Presets ---
  const DEFAULT_WALK_IN_RULES: Record<string, string> = {
    booker_name: 'OPTIONAL',
    booker_phone: 'OPTIONAL',
    guest_name: 'REQUIRED',
    guest_phone: 'OPTIONAL',
    guest_segment: 'OPTIONAL',
    referral: 'OPTIONAL',
    identity: 'OPTIONAL',
    payment_method: 'OPTIONAL',
    payment_amount: 'OPTIONAL',
    payment_evidence: 'OPTIONAL',
    rate_plan: 'OPTIONAL',
    day_use: 'OPTIONAL',
  };
  const DEFAULT_OTA_RULES: Record<string, string> = {
    booker_name: 'OPTIONAL',
    booker_phone: 'OPTIONAL',
    guest_name: 'REQUIRED',
    guest_phone: 'OPTIONAL',
    guest_segment: 'OPTIONAL',
    referral: 'OPTIONAL',
    identity: 'OPTIONAL',
    payment_method: 'OPTIONAL',
    payment_amount: 'OPTIONAL',
    payment_evidence: 'OPTIONAL',
    rate_plan: 'OPTIONAL',
    day_use: 'HIDDEN',
  };
  const [propertyRules, setPropertyRules] = useState<{ WALK_IN: Record<string, string>; OTA: Record<string, string> }>({
    WALK_IN: DEFAULT_WALK_IN_RULES,
    OTA: DEFAULT_OTA_RULES,
  });
  const [dayUseDurationsList, setDayUseDurationsList] = useState<any[]>([]);
  const [rulesLoading, setRulesLoading] = useState<boolean>(false);
  const [rulesLoadError, setRulesLoadError] = useState<string | null>(null);
  // QB-R2-04: clockState carries status + data so the UI can show
  // 'pending' / 'error' explicitly. OVERNIGHT is never gated by this.
  const [clockState, setClockState] = useState<DayUseClockState>(INITIAL_CLOCK_STATE);
  // Captured once per session at the moment the modal opens, before any await.
  // Used to convert to property-timezone so the clock reflects the opening
  // instant rather than the response-arrival time.
  const openInstantRef = useRef<string | null>(null);
  // Monotonically increasing key: session-open-counter + propertyId.
  // Any in-flight timezone fetch that resolves with a stale key is discarded.
  const clockSessionKeyRef = useRef<number>(0);
  // The key value that was captured when the active loadInitialData started.
  const activeClockSessionKeyRef = useRef<number>(0);

  const activeChannelRules = useMemo(() => {
    return channelType === 'OTA' ? propertyRules.OTA || {} : propertyRules.WALK_IN || {};
  }, [channelType, propertyRules]);

  const getFieldMode = useCallback((fieldKey: string): 'REQUIRED' | 'OPTIONAL' | 'HIDDEN' => {
    return (activeChannelRules[fieldKey] as any) || 'OPTIONAL';
  }, [activeChannelRules]);

  // --- Selected OTA Source Name Memo ---
  const selectedOtaSourceName = useMemo(() => {
    return otaSources.find(o => Number(o.id) === Number(selectedOtaSourceId))?.name || '';
  }, [otaSources, selectedOtaSourceId]);

  // --- Initial Room Draft for a fresh booking session (always WALKIN default) ---
  const createInitialRoomDraft = useCallback((index: number, initRId: number | null = null): RoomDraft => {
    let defaultTypeId: number | null = null;
    if (initRId) {
      const match = rooms.find(r => Number(r.id) === Number(initRId));
      if (match) {
        defaultTypeId = match.room_type_id || match.canonical_room_type_id || null;
      }
    }

    const { checkIn, checkOut } = resolveOvernightStayDates(initialDate);
    // dayUseStartTime starts as static '10:00' until the property-timezone
    // clock response arrives; duTimeSeeded=false signals it's not yet seeded.
    // This is no longer a sentinel checked by the seed effect — the seed
    // effect now uses the explicit duTimeSeeded flag.

    return {
      id: 'room-' + Date.now() + '-' + index + '-' + Math.random().toString(36).substring(2, 6),
      roomTypeId: defaultTypeId,
      roomId: initRId,
      stayType: 'OVERNIGHT',
      checkIn,
      checkOut,
      dayUseHours: 6,
      dayUseStartTime: '10:00',
      adults: 1,
      children: 0,
      ratePlanId: null,
      roomNightlyRate: 0,
      isManualOverride: false,
      manualOverridePrice: 0,
      manualOverrideReason: '',
      quoteLoading: false,
      quoteOk: false,
      quotedFingerprint: '',
      stayCharges: [],
      duTimeSeeded: false,
      // QB-R2-02: normalizeHotelDate handles all falsy forms ('' , null, undefined,
      // invalid strings) → empty string. Only a valid calendar-selected date sets
      // duDateSeeded=true so auto-seed respects provenance.
      duDateSeeded: normalizeHotelDate(initialDate) !== '',
    };
  }, [rooms, initialDate]);

  // --- Live Room Draft for adding additional rooms during an active session ---
  const createNewRoomDraft = useCallback((index: number, initRId: number | null = null): RoomDraft => {
    let defaultTypeId: number | null = null;
    if (initRId) {
      const match = rooms.find(r => Number(r.id) === Number(initRId));
      if (match) {
        defaultTypeId = match.room_type_id || match.canonical_room_type_id || null;
      }
    }
    const isOta = channelType === 'OTA';
    const otaReason = selectedOtaSourceName ? `OTA: ${selectedOtaSourceName}` : 'OTA Booking';
    const { checkIn, checkOut } = resolveOvernightStayDates(initialDate);

    return {
      id: 'room-' + Date.now() + '-' + index + '-' + Math.random().toString(36).substring(2, 6),
      roomTypeId: defaultTypeId,
      roomId: initRId,
      stayType: 'OVERNIGHT',
      checkIn,
      checkOut,
      dayUseHours: 6,
      dayUseStartTime: '10:00',
      adults: 1,
      children: 0,
      ratePlanId: null,
      roomNightlyRate: 0,
      isManualOverride: isOta,
      manualOverridePrice: 0,
      manualOverrideReason: isOta ? otaReason : '',
      quoteLoading: false,
      quoteOk: false,
      quotedFingerprint: '',
      stayCharges: [],
      duTimeSeeded: false,
      // QB-R2-02: same as createInitialRoomDraft — calendar date is protected
      duDateSeeded: normalizeHotelDate(initialDate) !== '',
    };
  }, [rooms, initialDate, channelType, selectedOtaSourceName]);

  const [roomsList, setRoomsList] = useState<RoomDraft[]>([createInitialRoomDraft(0, initialRoomId)]);
  const [availabilityByKey, setAvailabilityByKey] = useState<Record<string, BookingCreateAvailability>>({});
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [selectionWarning, setSelectionWarning] = useState<string | null>(null);
  const availabilityRequestRef = useRef(0);
  const quoteEpochRef = useRef<Record<string, number>>({});

  // Track previous channelType to detect user-initiated channel transitions
  const prevChannelTypeRef = useRef<'WALKIN' | 'OTA'>(channelType);

  // Auto-synchronize OTA manual override mode on roomsList when switching channels or OTA platform
  useEffect(() => {
    const prevChannel = prevChannelTypeRef.current;
    if (prevChannel !== channelType) {
      prevChannelTypeRef.current = channelType;
      if (channelType === 'OTA') {
        const otaReason = selectedOtaSourceName ? `OTA: ${selectedOtaSourceName}` : 'OTA Booking';
        setRoomsList(prev => prev.map(r => ({
          ...r,
          isManualOverride: true,
          ratePlanId: null,
          manualOverridePrice: 0,
          manualOverrideReason: otaReason
        })));
      } else {
        setRoomsList(prev => prev.map(r => ({
          ...r,
          isManualOverride: false,
          manualOverridePrice: 0,
          manualOverrideReason: '',
          ratePlanId: null
        })));
      }
    } else if (channelType === 'OTA') {
      const otaReason = selectedOtaSourceName ? `OTA: ${selectedOtaSourceName}` : 'OTA Booking';
      setRoomsList(prev => prev.map(r => ({
        ...r,
        manualOverrideReason: otaReason
      })));
    }
  }, [channelType, selectedOtaSourceName]);

  const isDayUseAllowed = getFieldMode('day_use') !== 'HIDDEN';

  // If Day Use is not allowed for the active channel, ensure any DAY_USE drafts revert to OVERNIGHT
  useEffect(() => {
    if (!isDayUseAllowed) {
      setRoomsList(prev => {
        let changed = false;
        const updated = prev.map(draft => {
          if (draft.stayType === 'DAY_USE') {
            changed = true;
            return {
              ...draft,
              stayType: 'OVERNIGHT' as const,
              checkOut: bumpOvernightCheckoutIfNeeded(draft.checkIn, draft.checkOut),
              ratePlanId: null
            };
          }
          return draft;
        });
        return changed ? updated : prev;
      });
    }
  }, [isDayUseAllowed]);

  // Auto-fill default active rate plan for the exact canonical room type
  useEffect(() => {
    const allPlans = internalRatePlans.length > 0 ? internalRatePlans : ratePlans;
    if (allPlans.length === 0 || channelType === 'OTA') return;

    setRoomsList(prev => {
      let changed = false;
      const updated = prev.map(draft => {
        const nextPlanId = selectDefaultRatePlan(allPlans, draft.roomTypeId, draft.stayType);
        if (!draft.ratePlanId) {
          if (nextPlanId) {
            changed = true;
            return { ...draft, ratePlanId: nextPlanId, quoteOk: false, quotedFingerprint: '' };
          }
          return draft;
        }
        if (!isCompatibleQuickBookingRatePlan(
          allPlans.find((rp: any) => Number(rp.id) === Number(draft.ratePlanId)) || {},
          draft.roomTypeId,
          draft.stayType
        )) {
          changed = true;
          return { ...draft, ratePlanId: nextPlanId, quoteOk: false, quotedFingerprint: '' };
        }
        return draft;
      });
      return changed ? updated : prev;
    });
  }, [internalRatePlans, ratePlans, channelType]);

  // --- UI & Submission State ---
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Load OTA sources, Stay Charges, Rate Plans, Rules, and Day Use Presets in parallel
  const loadInitialData = async () => {
    const openInstant = openInstantRef.current; // ISO UTC string or null
    const sessionKey = activeClockSessionKeyRef.current;

    const loadOta = async () => {
      try {
        const list = await fetchOtaSources(propertyId);
        const active = list.filter(o => o.is_active && !o.is_archived);
        setOtaSources(active);
        if (active.length > 0 && !selectedOtaSourceId) {
          setSelectedOtaSourceId(active[0].id);
        }
      } catch (err) {
        console.warn('Failed to load OTA sources', err);
      }
    };

    const loadStayCharges = async () => {
      try {
        if (!stayChargeRules || stayChargeRules.length === 0) {
          const rules = await fetchStayChargeRules(propertyId);
          setInternalStayChargeRules(rules);
        } else {
          setInternalStayChargeRules(stayChargeRules);
        }
      } catch (err) {
        console.warn('Failed to load stay charge rules', err);
      }
    };

    const loadRatePlans = async () => {
      try {
        if (!ratePlans || ratePlans.length === 0) {
          const res = await authenticatedFetch('/api/pricing/rate-plans?property_id=' + propertyId + '&is_active=true');
          const json = await res.json();
          if (res.ok) {
            const plans = Array.isArray(json)
              ? json
              : (Array.isArray(json.data) ? json.data : []);
            setInternalRatePlans(plans);
          }
        } else {
          setInternalRatePlans(ratePlans);
        }
      } catch (err) {
        console.warn('Failed to load rate plans', err);
      }
    };

    const loadTimezone = async () => {
      try {
        const tzRes = await authenticatedFetch(`/api/properties/${propertyId}`);
        if (sessionKey !== activeClockSessionKeyRef.current) return;
        if (tzRes.ok) {
          const tzJson = await tzRes.json();
          if (sessionKey !== activeClockSessionKeyRef.current) return;
          const tz = tzJson?.data?.timezone || tzJson?.data?.data?.timezone || 'Asia/Jakarta';
          const clockResult = hotelNowFromInstant(openInstant, tz);
          if (clockResult.ok) {
            setClockState({
              status: 'ready',
              data: {
                time: clockResult.time,
                hotelDate: clockResult.hotelDate,
                datePlusOne: clockResult.datePlusOne,
              },
              error: null,
            });
          } else {
            console.warn('Day-Use clock unavailable:', clockResult.error);
            setClockState({ status: 'error', data: null, error: clockResult.error });
          }
        } else {
          console.warn('Day-Use clock unavailable: property endpoint returned non-OK');
          setClockState({ status: 'error', data: null, error: 'Property endpoint non-OK' });
        }
      } catch (err) {
        if (sessionKey !== activeClockSessionKeyRef.current) return;
        console.warn('Failed to load property timezone', err);
        setClockState({ status: 'error', data: null, error: String(err) });
      }
    };

    const loadRulesAndDurations = async () => {
      setRulesLoading(true);
      setRulesLoadError(null);
      try {
        const fetchWithRetry = async (url: string, attempts = 3): Promise<Response | null> => {
          for (let i = 0; i < attempts; i++) {
            try {
              const res = await authenticatedFetch(url);
              if (res.ok) return res;
            } catch {
              // retry on network error
            }
            if (i < attempts - 1) {
              await new Promise((r) => setTimeout(r, 250 * (i + 1)));
            }
          }
          return null;
        };

        const [rulesRes, durRes] = await Promise.all([
          fetchWithRetry(`/api/properties/${propertyId}/quick-booking-rules`, 3),
          fetchWithRetry(`/api/properties/${propertyId}/day-use-durations`, 2),
        ]);

        if (rulesRes && rulesRes.ok) {
          const rulesJson = await rulesRes.json().catch(() => null);
          if (rulesJson?.data?.rules) {
            setPropertyRules(rulesJson.data.rules);
          } else {
            setPropertyRules({ WALK_IN: DEFAULT_WALK_IN_RULES, OTA: DEFAULT_OTA_RULES });
          }
        } else {
          // Graceful fallback to standard Front Office rules so booking creation is never locked
          console.warn('Fallback to default Front Office quick-booking rules');
          setPropertyRules({ WALK_IN: DEFAULT_WALK_IN_RULES, OTA: DEFAULT_OTA_RULES });
        }

        if (durRes && durRes.ok) {
          const durJson = await durRes.json().catch(() => null);
          if (Array.isArray(durJson?.data)) {
            setDayUseDurationsList(durJson.data);
          }
        }
      } catch (err) {
        console.warn('Failed to load FO property rules / day use durations, using defaults', err);
        setPropertyRules({ WALK_IN: DEFAULT_WALK_IN_RULES, OTA: DEFAULT_OTA_RULES });
        setRulesLoadError(null);
      } finally {
        setRulesLoading(false);
      }
    };

    await Promise.allSettled([
      loadRulesAndDurations(),
      loadTimezone(),
      loadOta(),
      loadStayCharges(),
      loadRatePlans(),
    ]);
  };

  useEffect(() => {
    if (isOpen && propertyId) {
      // Capture the open instant before any await so the clock reflects
      // the moment the user opened the modal, not when the response
      // arrives after other fetches.
      openInstantRef.current = new Date().toISOString();
      clockSessionKeyRef.current += 1;
      activeClockSessionKeyRef.current = clockSessionKeyRef.current;
      loadInitialData();
    }
  }, [isOpen, propertyId]);

  // Complete state reset function for fresh booking session
  const resetQuickBookingState = useCallback(() => {
    if (attemptRef.current || submitGuardRef.current) return;
    completedRef.current = false;
    setRequestLocked(false);
    setRecoveringAttempt(false);
    setPaymentMode('PAY_BILL');
    setAdvanceAmount(0);
    setChannelType('WALKIN');
    setWalkinSubSource('DIRECT');
    setSelectedOtaSourceId(null);
    setIsOtaModalOpen(false);
    setReferral('');
    setSameAsBooker(true);
    setBookerName('');
    setBookerPhone('');
    setGuestName('');
    setGuestPhone('');
    setGuestSegment('Reguler');
    setSelectedCrmGuest(null);
    setDuplicateCandidates([]);
    setShowDuplicateModal(false);
    setDuplicateBypassed(false);
    setIsIdentityModalOpen(false);
    setIdentityModalMode('UPLOAD');
    setKtpPath(null);
    setIdentityNumber('');
    setHasValidIdentity(false);
    setIdentityFileName(null);
    setExtractedKtpData(null);
    setPaymentMethod('CASH');
    setAmountPaid(0);
    setPaymentResponsibility('HOTEL_COLLECT');
    isPaymentTouchedRef.current = false;
    setBuktiBayarFile(null);
    setSpecialRequests('');
    setGlobalDiscountType('NOMINAL');
    setGlobalDiscountValue(0);
    setGlobalDiscountReason('');
    setRedeemPointsApplied(0);
    setSubmitting(false);
    setErrorMsg(null);
    setChargeWarningMap({});
    setAvailabilityByKey({});
    setAvailabilityLoading(false);
    setSelectionWarning(null);
    setRulesLoading(false);
    setRulesLoadError(null);
    setClockState(INITIAL_CLOCK_STATE);
    availabilityRequestRef.current += 1;
  }, []);

  const prevIsOpenRef = useRef(false);
  const prevInitialRoomIdRef = useRef<number | null>(null);
  const prevInitialDateRef = useRef<string | null>(null);

  // Reset entirely on open/close for fresh new booking session
  useEffect(() => {
    if (attemptRef.current || submitGuardRef.current) return;
    const wasOpen = prevIsOpenRef.current;
    const prevInitialRoomId = prevInitialRoomIdRef.current;
    const prevInitialDate = prevInitialDateRef.current;
    prevIsOpenRef.current = isOpen;
    prevInitialRoomIdRef.current = initialRoomId;
    prevInitialDateRef.current = initialDate;

    if (isOpen) {
      const gridContextChanged =
        initialRoomId !== prevInitialRoomId || initialDate !== prevInitialDate;
      if (!wasOpen || gridContextChanged) {
        // openInstantRef and clockSessionKeyRef are set by the load effect
        // which runs first in the same render cycle. This effect handles
        // the reset + reseed path.
        resetQuickBookingState();
        setRoomsList([createInitialRoomDraft(0, initialRoomId)]);
      }
    } else if (wasOpen) {
      resetQuickBookingState();
      // Invalidation: any in-flight timezone response arriving after close
      // will see a mismatched session key and be discarded.
      activeClockSessionKeyRef.current = clockSessionKeyRef.current + 1;
    }
  }, [isOpen, initialRoomId, initialDate, createInitialRoomDraft, resetQuickBookingState]);

  // Seed all eligible room drafts when the property-timezone clock data
  // becomes available. Respects per-draft dirty flags (duTimeSeeded /
  // duDateSeeded) so manual inputs are never overwritten.
  // QB-R2-04: only seed when status === 'ready'; pending/error is surfaced
  // in the UI without seeding.
  const clockData = clockState.status === 'ready' ? clockState.data : null;
  useEffect(() => {
    if (!isOpen || !clockData) return;
    setRoomsList(prev => applyDayUseSeed(prev, clockData));
  }, [clockData, isOpen]);

  // QB-R2-01: when the operator transitions a draft from OVERNIGHT to DAY_USE
  // and clock data is already available, apply the rollover immediately so
  // late clicks produce the same result as early clicks. This is a direct
  // handler call (not an effect), so it does not add a room-list effect
  // that could loop.
  const applyClockToDayUseDraft = useCallback((roomIdx: number) => {
    if (!clockData) return;
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIdx] = applyDayUseSeed([copy[roomIdx]], clockData)[0];
      return copy;
    });
  }, [clockData]);

  // Multi-room management actions
  const handleAddRoom = () => {
    const prevRoom = roomsList[roomsList.length - 1];
    const newRoom = createNewRoomDraft(roomsList.length, null);
    if (prevRoom) {
      newRoom.stayType = prevRoom.stayType;
      newRoom.checkIn = prevRoom.checkIn;
      newRoom.checkOut = prevRoom.checkOut;
      newRoom.dayUseHours = prevRoom.dayUseHours;
      newRoom.dayUseStartTime = prevRoom.dayUseStartTime;
      newRoom.duTimeSeeded = prevRoom.duTimeSeeded;
      newRoom.duDateSeeded = prevRoom.duDateSeeded;
      if (channelType === 'OTA' && prevRoom.manualOverridePrice) {
        newRoom.manualOverridePrice = prevRoom.manualOverridePrice;
      }
    }
    setRoomsList(prev => [...prev, newRoom]);
  };

  const handleRemoveRoom = (index: number) => {
    if (roomsList.length <= 1) return;
    setRoomsList(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpdateRoom = (index: number, updates: Partial<RoomDraft>) => {
    setRoomsList(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], ...updates };
      return copy;
    });
  };

  const availabilityIntervalSignature = roomsList
    .map((draft) => [draft.id, draft.stayType, draft.checkIn, draft.checkOut, draft.dayUseStartTime, draft.dayUseHours].join(':'))
    .join('|');

  const rowAvailabilityTypes = useMemo(() => {
    return roomsList.map((draft) => {
      const request = createAvailabilityRequestFromDraft(propertyId, draft);
      return request ? availabilityByKey[request.key]?.room_types : undefined;
    });
  }, [roomsList, propertyId, availabilityByKey]);

  useEffect(() => {
    if (!isOpen || !propertyId) return;
    const requests = roomsList
      .map((draft) => createAvailabilityRequestFromDraft(propertyId, draft))
      .filter((item): item is { key: string; params: URLSearchParams } => item != null);
    const unique = new Map<string, URLSearchParams>();
    requests.forEach((item) => {
      if (!unique.has(item.key)) unique.set(item.key, item.params);
    });
    const missing = [...unique.entries()].filter(([key]) => !availabilityByKey[key]);
    if (missing.length === 0) {
      setAvailabilityLoading(false);
      return;
    }

    const requestId = ++availabilityRequestRef.current;
    const controller = new AbortController();
    setAvailabilityLoading(true);
    (async () => {
      try {
        const entries = await Promise.all(missing.map(async ([key, params]) => {
          const res = await authenticatedFetch(`/api/bookings/create-availability?${params.toString()}`, {
            signal: controller.signal
          });
          const json = await res.json();
          if (!res.ok || json.status !== 'OK' || !json.data) {
            throw new Error(json.message || 'Gagal memuat ketersediaan kamar');
          }
          return [key, json.data as BookingCreateAvailability] as const;
        }));
        if (requestId !== availabilityRequestRef.current) return;
        setAvailabilityByKey((prev) => {
          const next = { ...prev };
          entries.forEach(([key, data]) => {
            next[key] = data;
          });
          return next;
        });
        setAvailabilityLoading(false);
      } catch (err: any) {
        if (err?.name === 'AbortError' || requestId !== availabilityRequestRef.current) return;
        setAvailabilityLoading(false);
        setErrorMsg(err?.message || 'Gagal memuat ketersediaan kamar');
      }
    })();

    return () => {
      controller.abort();
    };
  }, [isOpen, propertyId, availabilityIntervalSignature]);

  useEffect(() => {
    const applied = applyInvalidAvailabilitySelections(roomsList, rowAvailabilityTypes, { autoPickEmpty: true });
    if (applied.clearedIndexes.length > 0) {
      setSelectionWarning(QUICK_BOOKING_SELECTION_UNAVAILABLE_MESSAGE);
    }
    const changed = applied.drafts.some((draft, index) => (
      draft.roomTypeId !== roomsList[index].roomTypeId || draft.roomId !== roomsList[index].roomId
    ));
    if (changed) {
      setRoomsList(applied.drafts);
    }
  }, [roomsList, rowAvailabilityTypes]);

  // Pricing Quotes for Each Room
  const fetchQuoteForRoom = useCallback(async (index: number, draft: RoomDraft) => {
    if (!draft.roomTypeId || !draft.checkIn || (draft.stayType !== 'DAY_USE' && !draft.checkOut)) return;
    const requestFingerprint = quickBookingQuoteFingerprint(draft);
    const epoch = (quoteEpochRef.current[draft.id] || 0) + 1;
    quoteEpochRef.current[draft.id] = epoch;
    try {
      handleUpdateRoom(index, { quoteLoading: true, quoteOk: false });
      const res = await authenticatedFetch('/api/pricing/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: Number(propertyId),
          room_type_id: Number(draft.roomTypeId),
          rate_plan_id: draft.ratePlanId ? Number(draft.ratePlanId) : undefined,
          check_in: draft.checkIn,
          check_out: draft.stayType === 'DAY_USE' ? draft.checkIn : draft.checkOut,
          stay_type: draft.stayType,
          adults: draft.adults || 1,
          children: draft.children || 0
        })
      });
      const json = await res.json();
      if (quoteEpochRef.current[draft.id] !== epoch) return;
      if (res.ok && json.success && json.data) {
        const roomSubtotal = resolveQuotedRoomSubtotal(json.data);
        setRoomsList(prev => {
          if (!prev[index]) return prev;
          const copy = [...prev];
          const curr = copy[index];
          if (quickBookingQuoteFingerprint(curr) !== requestFingerprint) return prev;
          copy[index] = {
            ...curr,
            quoteLoading: false,
            quoteOk: true,
            quotedFingerprint: requestFingerprint,
            roomNightlyRate: roomSubtotal,
            manualOverridePrice: curr.isManualOverride
              ? curr.manualOverridePrice
              : roomSubtotal
          };
          return copy;
        });
      } else {
        setRoomsList(prev => {
          if (!prev[index]) return prev;
          const copy = [...prev];
          const curr = copy[index];
          if (quickBookingQuoteFingerprint(curr) !== requestFingerprint) return prev;
          copy[index] = {
            ...curr,
            quoteLoading: false,
            quoteOk: false,
            quotedFingerprint: '',
            roomNightlyRate: 0
          };
          return copy;
        });
      }
    } catch (err) {
      console.warn('Failed to fetch quote for room index', index, err);
      if (quoteEpochRef.current[draft.id] !== epoch) return;
      setRoomsList(prev => {
        if (!prev[index]) return prev;
        const copy = [...prev];
        const curr = copy[index];
        if (quickBookingQuoteFingerprint(curr) !== requestFingerprint) return prev;
        copy[index] = {
          ...curr,
          quoteLoading: false,
          quoteOk: false,
          quotedFingerprint: '',
          roomNightlyRate: 0
        };
        return copy;
      });
    }
  }, [propertyId]);

  // Quote triggers
  useEffect(() => {
    roomsList.forEach((draft, idx) => {
      fetchQuoteForRoom(idx, draft);
    });
  }, [
    roomsList.map(r => r.roomTypeId + '-' + r.ratePlanId + '-' + r.checkIn + '-' + r.checkOut + '-' + r.stayType).join('|'),
    fetchQuoteForRoom
  ]);

  // Math Calculations for Each Room & Aggregates
  const roomCalculations = useMemo(() => {
    return roomsList.map((draft, idx) => {
      let nightsCount = 1;
      if (draft.stayType === 'OVERNIGHT') {
        nightsCount = overnightNights(draft.checkIn, draft.checkOut);
      }
      // For DAY_USE, stay is 1 unit. For OVERNIGHT, multiply manual nightly rate by nightsCount.
      const effectiveNights = draft.stayType === 'DAY_USE' ? 1 : Math.max(0, nightsCount);
      const isOta = channelType === 'OTA';
      const roomCharge = draft.isManualOverride
        ? (isOta
          ? Math.max(0, Number(draft.manualOverridePrice) || 0)
          : Math.max(0, (Number(draft.manualOverridePrice) || 0) * effectiveNights))
        : Math.max(0, Number(draft.roomNightlyRate) || 0);

      const extraBfCharge = Math.max(0, Number(draft.breakfastPackageMeta?.extra_charge_total || 0));
      const stayChargesTotal = draft.stayCharges.reduce((acc, curr) => acc + curr.amount, 0) + extraBfCharge;
      const grossSubtotal = roomCharge + stayChargesTotal;

      const matchedRoom = rooms.find(r => Number(r.id) === Number(draft.roomId));
      const availabilityType = rowAvailabilityTypes[idx]?.find(rt => Number(rt.id) === Number(draft.roomTypeId));
      const availabilityRoom = availabilityType?.rooms.find(rm => Number(rm.id) === Number(draft.roomId));
      const matchedType = roomTypes.find(rt => Number(rt.id) === Number(draft.roomTypeId)) || availabilityType;

      return {
        index: idx,
        roomLabel: 'Kamar ' + (idx + 1),
        roomNumber: matchedRoom?.room_number || availabilityRoom?.room_number || matchedRoom?.name || 'Belum dipilih',
        roomTypeName: matchedType?.name || 'Tipe Kamar',
        nights: nightsCount,
        nightlyRate: isOta && draft.isManualOverride && effectiveNights > 0
          ? Math.round((Number(draft.manualOverridePrice) || 0) / effectiveNights)
          : (draft.isManualOverride ? Number(draft.manualOverridePrice || 0) : (draft.stayType === 'OVERNIGHT' && nightsCount > 0 ? Math.round(roomCharge / nightsCount) : roomCharge)),
        roomCharge,
        stayChargesTotal,
        grossSubtotal
      };
    });
  }, [roomsList, rooms, roomTypes, rowAvailabilityTypes]);

  const grossBookingTotal = useMemo(
    () => roomCalculations.reduce((s, c) => s + c.grossSubtotal, 0),
    [roomCalculations]
  );
  const globalDiscountAmount = useMemo(
    () => computeQuickBookingGlobalDiscount({
      grossBookingTotal,
      discountType: globalDiscountType,
      discountValue: globalDiscountValue
    }),
    [grossBookingTotal, globalDiscountType, globalDiscountValue]
  );
  const grandTotal = Math.max(0, grossBookingTotal - globalDiscountAmount);
  const paymentSummary = quickBookingPaymentSummary({
    mode: paymentMode, amountPaid, advanceAmount, paymentMethod, otaCollect, grandTotal,
  });
  const remainingBill = paymentSummary.remainingBill;

  // Only ordinary PAY_BILL participates in auto-fill; DP/UNPAID stay at zero.
  useEffect(() => {
    const next = nextQuickBookingOrdinaryAmount({ mode: paymentMode, otaCollect,
      isOta: channelType === 'OTA', touched: isPaymentTouchedRef.current, amountPaid, grandTotal });
    if (next !== amountPaid) setAmountPaid(next);
  }, [grandTotal, channelType, paymentResponsibility, paymentMode, otaCollect, amountPaid]);

  const clearPaymentDraft = useCallback(() => {
    setAmountPaid(0);
    setAdvanceAmount(0);
    setBuktiBayarFile(null);
    isPaymentTouchedRef.current = false;
  }, []);

  const handlePaymentModeChange = (next: QuickBookingPaymentMode) => {
    clearPaymentDraft();
    setPaymentMode(next);
  };

  const handlePaymentResponsibilityChange = (next: 'HOTEL_COLLECT' | 'OTA_COLLECT') => {
    if (next === paymentResponsibility) return;
    clearPaymentDraft();
    setPaymentMode(next === 'OTA_COLLECT' ? 'UNPAID' : 'PAY_BILL');
    setPaymentResponsibility(next);
  };

  const handleChannelTypeChange = useCallback((next: 'WALKIN' | 'OTA') => {
    if (next === channelType) return;
    if (next === 'OTA' && !isPaymentTouchedRef.current) setAmountPaid(0);
    if (paymentResponsibility === 'OTA_COLLECT') {
      // A voucher never becomes a hotel receipt when returning to WALKIN.
      clearPaymentDraft();
      setPaymentMode('PAY_BILL');
    }
    setPaymentResponsibility('HOTEL_COLLECT');
    setChannelType(next);
  }, [channelType, paymentResponsibility, clearPaymentDraft]);

  // CRM guest selection
  const handleSelectGuest = (guest: Guest) => {
    setSelectedCrmGuest(guest);
    setGuestName(guest.full_name);
    if (guest.phone) setGuestPhone(guest.phone);
    if (guest.guest_segment) {
      const validSegments = ['Reguler', 'Group', 'Corporate'];
      if (validSegments.includes(guest.guest_segment)) {
        setGuestSegment(guest.guest_segment as any);
      }
    }
    if (guest.identity_number) setIdentityNumber(guest.identity_number);
    if (guest.identity_path) setKtpPath(guest.identity_path);
    if (guest.has_valid_identity || guest.identity_number || guest.identity_path) {
      setHasValidIdentity(true);
    }
    setDuplicateCandidates([]);
    setShowDuplicateModal(false);
  };

  const handleClearGuest = () => {
    setSelectedCrmGuest(null);
    setDuplicateBypassed(false);
  };

   const [extractedKtpData, setExtractedKtpData] = useState<ExtractedIdentityData | null>(null);

  // Build initial identity data from selectedCrmGuest (primary) or extractedKtpData (fallback for same-session uploads)
  const initialIdentityDataForModal = useMemo<InitialIdentityData | null>(() => {
    if (!selectedCrmGuest && !extractedKtpData) return null;
    return {
      full_name: selectedCrmGuest?.full_name || extractedKtpData?.full_name || guestName || '',
      identity_number: selectedCrmGuest?.identity_number || extractedKtpData?.identity_number || identityNumber || null,
      birth_place: selectedCrmGuest?.birth_place || extractedKtpData?.birth_place || null,
      birth_date: selectedCrmGuest?.birth_date || extractedKtpData?.birth_date || null,
      gender: selectedCrmGuest?.gender || extractedKtpData?.gender || null,
      address: selectedCrmGuest?.address || extractedKtpData?.address || null,
      rt_rw: selectedCrmGuest?.rt_rw || extractedKtpData?.rt_rw || null,
      village_kelurahan: selectedCrmGuest?.village_kelurahan || extractedKtpData?.village_kelurahan || null,
      district_kecamatan: selectedCrmGuest?.district_kecamatan || extractedKtpData?.district_kecamatan || null,
      religion: selectedCrmGuest?.religion || extractedKtpData?.religion || null,
      marital_status: selectedCrmGuest?.marital_status || extractedKtpData?.marital_status || null,
      occupation: selectedCrmGuest?.occupation || extractedKtpData?.occupation || null,
      citizenship: selectedCrmGuest?.citizenship || extractedKtpData?.citizenship || 'WNI',
      valid_until: selectedCrmGuest?.valid_until || extractedKtpData?.valid_until || null,
      identity_path: selectedCrmGuest?.identity_path || extractedKtpData?.file_path || ktpPath || null,
      ktp_regency_id: selectedCrmGuest?.ktp_regency_id ?? extractedKtpData?.ktp_regency_id ?? null,
      ktp_ocr_confidence: selectedCrmGuest?.ktp_ocr_confidence ?? extractedKtpData?.confidence ?? 1.0,
      ktp_ocr_provider: selectedCrmGuest?.ktp_ocr_provider || extractedKtpData?.provider || 'MANUAL',
    };
  }, [selectedCrmGuest, extractedKtpData, guestName, identityNumber, ktpPath]);

  // OCR Identity confirmation
  const handleIdentityConfirmed = (data: ExtractedIdentityData, savedGuest?: Guest | null) => {
    setExtractedKtpData(data);
    setGuestName(data.full_name);
    setIdentityNumber(data.identity_number);
    setKtpPath(data.file_path);
    setHasValidIdentity(true);
    setIdentityFileName(data.file_path ? data.file_path.split('/').pop() || 'KTP' : 'KTP');

    if (savedGuest) {
      setSelectedCrmGuest(savedGuest);
      if (savedGuest.phone && !guestPhone) {
        setGuestPhone(savedGuest.phone);
      }
    }
  };

  const [chargeWarningMap, setChargeWarningMap] = useState<Record<number, string | null>>({});

  // Stay Charges Management for specific room
  const handleAddStayChargeToRoom = (roomIndex: number, ruleOrType: any) => {
    const rulesList = internalStayChargeRules.length > 0 ? internalStayChargeRules : stayChargeRules;
    const ruleType = typeof ruleOrType === 'string' ? ruleOrType : (ruleOrType?.charge_type || 'EXTRA_BED');
    const rule = (typeof ruleOrType === 'object' && ruleOrType?.name)
      ? ruleOrType
      : rulesList.find((r: any) => r.id === ruleOrType?.id || r.charge_type === ruleType || r.code === ruleType);

    const roomDraft = roomsList[roomIndex];
    const _isOta = channelType === 'OTA';
    const roomRate = roomDraft
      ? (_isOta && roomDraft.isManualOverride ? (roomDraft.manualOverridePrice / (roomDraft.stayType === 'DAY_USE' ? 1 : Math.max(1, overnightNights(roomDraft.checkIn, roomDraft.checkOut)))) : (roomDraft.isManualOverride ? roomDraft.manualOverridePrice : roomDraft.roomNightlyRate))
      : 0;

    const targetCharges = [...roomDraft.stayCharges];

    // Single-occurrence check for EARLY_CHECKIN and LATE_CHECKOUT
    if (ruleType === 'EARLY_CHECKIN' || ruleType === 'LATE_CHECKOUT') {
      const alreadyHas = targetCharges.some(it => it.charge_type === ruleType);
      if (alreadyHas) {
        setChargeWarningMap(prev => ({
          ...prev,
          [roomIndex]: `Layanan ${rule?.name || ruleType} sudah ditambahkan pada kamar ini.`
        }));
        setTimeout(() => {
          setChargeWarningMap(prev => ({ ...prev, [roomIndex]: null }));
        }, 4000);
        return;
      }
    }

    setChargeWarningMap(prev => ({ ...prev, [roomIndex]: null }));

    // Quantity merge for items that already exist and are not single-occurrence
    const existingIdx = targetCharges.findIndex(
      it => (rule?.id && it.rule_id === rule.id) || (it.charge_type === ruleType && it.description === (rule?.name || ruleType))
    );

    if (existingIdx >= 0 && ruleType !== 'EARLY_CHECKIN' && ruleType !== 'LATE_CHECKOUT') {
      const existing = targetCharges[existingIdx];
      const updatedQty = existing.quantity + 1;
      targetCharges[existingIdx] = {
        ...existing,
        quantity: updatedQty,
        amount: updatedQty * existing.unit_price
      };
      setRoomsList(prev => {
        const copy = [...prev];
        copy[roomIndex] = { ...copy[roomIndex], stayCharges: targetCharges };
        return copy;
      });
      return;
    }

    // Resolve Authoritative Master Price
    let unitPrice = 0;
    let isManual = false;
    const chargeMethod = rule?.charge_method || rule?.calculation_type || 'FIXED_AMOUNT';

    if (rule) {
      if (chargeMethod === 'FIXED_AMOUNT' || chargeMethod === 'FIXED') {
        unitPrice = Number(rule.default_amount ?? rule.default_price ?? 0);
      } else if (chargeMethod === 'FREE') {
        unitPrice = 0;
      } else if (chargeMethod === 'FULL_NIGHT' || chargeMethod === 'FULL_NIGHT_RATE') {
        unitPrice = roomRate > 0 ? roomRate : 0;
      } else if (chargeMethod === 'PERCENTAGE_OF_NIGHTLY_RATE' || chargeMethod === 'PERCENT_ROOM_RATE') {
        const pct = Number(rule.percentage_rate ?? rule.percentage_of_rate ?? 50);
        unitPrice = roomRate > 0 ? Math.round((roomRate * pct) / 100) : 0;
      } else if (chargeMethod === 'MANUAL') {
        unitPrice = 0;
        isManual = true;
      }
    } else {
      unitPrice = ruleType === 'EXTRA_BED' ? 150000 : ruleType === 'EXTRA_PERSON' ? 100000 : 50000;
    }

    const isTaxable = rule ? (rule.taxable ?? rule.is_taxable ?? (rule.charge_type !== 'PENALTY')) : true;
    const isServiceChargeable = rule ? (rule.service_chargeable ?? rule.is_service_chargeable ?? (rule.charge_type !== 'PENALTY')) : true;
    const desc = rule?.name || ('Layanan: ' + ruleType);

    const newItem: StayChargeLineItem = {
      id: 'sc-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      rule_id: rule?.id,
      code: rule?.code,
      charge_type: ruleType,
      charge_method: chargeMethod,
      description: desc,
      quantity: 1,
      unit_price: unitPrice,
      amount: unitPrice,
      original_unit_price: unitPrice,
      is_manual: isManual,
      is_override: false,
      isOverrideOpen: false,
      taxable: isTaxable,
      service_chargeable: isServiceChargeable
    };

    targetCharges.push(newItem);

    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = { ...copy[roomIndex], stayCharges: targetCharges };
      return copy;
    });
  };

  const handleRemoveStayChargeFromRoom = (roomIndex: number, itemId: string) => {
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = {
        ...copy[roomIndex],
        stayCharges: copy[roomIndex].stayCharges.filter(it => it.id !== itemId)
      };
      return copy;
    });
  };

  const handleUpdateStayChargeQty = (roomIndex: number, itemId: string, qty: number) => {
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = {
        ...copy[roomIndex],
        stayCharges: copy[roomIndex].stayCharges.map(it => {
          if (it.id === itemId) {
            const safeQty = Math.max(1, qty);
            return {
              ...it,
              quantity: safeQty,
              amount: safeQty * it.unit_price
            };
          }
          return it;
        })
      };
      return copy;
    });
  };

  const handleToggleStayChargeOverride = (roomIndex: number, itemId: string) => {
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = {
        ...copy[roomIndex],
        stayCharges: copy[roomIndex].stayCharges.map(it => {
          if (it.id === itemId) {
            return { ...it, isOverrideOpen: !it.isOverrideOpen };
          }
          return it;
        })
      };
      return copy;
    });
  };

  const handleSaveStayChargeOverride = (roomIndex: number, itemId: string, overrideAmount: number, overrideReason: string) => {
    if (!overrideReason.trim()) {
      alert('Alasan override harga wajib diisi');
      return;
    }
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = {
        ...copy[roomIndex],
        stayCharges: copy[roomIndex].stayCharges.map(it => {
          if (it.id === itemId) {
            const price = Math.max(0, overrideAmount);
            return {
              ...it,
              is_override: true,
              override_amount: price,
              override_reason: overrideReason.trim(),
              unit_price: price,
              amount: price * it.quantity,
              isOverrideOpen: false
            };
          }
          return it;
        })
      };
      return copy;
    });
  };

  const handleResetStayChargeOverride = (roomIndex: number, itemId: string) => {
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = {
        ...copy[roomIndex],
        stayCharges: copy[roomIndex].stayCharges.map(it => {
          if (it.id === itemId) {
            const origPrice = it.original_unit_price ?? it.unit_price;
            return {
              ...it,
              is_override: false,
              override_amount: undefined,
              override_reason: undefined,
              unit_price: origPrice,
              amount: origPrice * it.quantity,
              isOverrideOpen: false
            };
          }
          return it;
        })
      };
      return copy;
    });
  };

  const handleUpdateManualStayCharge = (roomIndex: number, itemId: string, amount: number, notes?: string) => {
    setRoomsList(prev => {
      const copy = [...prev];
      copy[roomIndex] = {
        ...copy[roomIndex],
        stayCharges: copy[roomIndex].stayCharges.map(it => {
          if (it.id === itemId) {
            const safeAmt = Math.max(0, amount);
            return {
              ...it,
              unit_price: safeAmt,
              amount: safeAmt * it.quantity,
              notes: notes !== undefined ? notes : it.notes
            };
          }
          return it;
        })
      };
      return copy;
    });
  };

  // Upload Bukti Bayar - hanya simpan file, tidak pre-upload
  const handleBuktiBayarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setBuktiBayarFile(file);
    }
  };

  // Gate Validation
  const validationIssues = useMemo(() => {
    const issues: string[] = [];

    // Booker Validation
    const _bookerNameMode = getFieldMode('booker_name');
    const _bookerPhoneMode = getFieldMode('booker_phone');
    if (!sameAsBooker && !rulesLoading) {
      if (_bookerNameMode === 'REQUIRED' && !bookerName.trim()) {
        issues.push('Nama pemesan (Booker) wajib diisi');
      }
      if (_bookerPhoneMode === 'REQUIRED' && !bookerPhone.trim()) {
        issues.push('Nomor HP pemesan wajib diisi');
      }
    }

    // Guest Validation
    const _guestNameMode = getFieldMode('guest_name');
    const _guestPhoneMode = getFieldMode('guest_phone');
    if (!rulesLoading) {
      if (_guestNameMode === 'REQUIRED' && !guestName.trim()) {
        issues.push('Nama tamu menginap wajib diisi');
      }
      if (_guestPhoneMode === 'REQUIRED' && !guestPhone.trim()) {
        issues.push('Nomor HP tamu menginap wajib diisi');
      }
    }

    // Identity Gate
    const _identityMode = getFieldMode('identity');
    if (!rulesLoading && !rulesLoadError && _identityMode === 'REQUIRED' && !hasValidIdentity && !ktpPath && !identityNumber.trim()) {
      issues.push('Dokumen identitas (KTP) wajib dilampirkan atau diisi NIK');
    }

    // Rate Plan Gate (only for non-OTA channels)
    const _ratePlanMode = getFieldMode('rate_plan');
    if (!rulesLoading && !rulesLoadError && channelType !== 'OTA' && _ratePlanMode === 'REQUIRED' && roomsList.some(r => !r.ratePlanId)) {
      issues.push('Rate plan wajib dipilih untuk setiap kamar');
    }

    // OTA Source Gate
    if (channelType === 'OTA') {
      if (!selectedOtaSourceId) {
        issues.push('Pilih salah satu platform OTA');
      }
      if (!referral.trim()) {
        issues.push('Nomor booking / kode voucher OTA wajib diisi');
      }
    }

    // Payment gates use the same cash-now/rules semantics as explicit backend C.
    if (!rulesLoading && !rulesLoadError) {
      issues.push(...quickBookingPaymentIssues({ mode: paymentMode, amountPaid, advanceAmount,
        paymentMethod, otaCollect, rules: activeChannelRules, hasFile: Boolean(buktiBayarFile) }));
    }

    // Multi-room Validation
    if (roomsList.length === 0) {
      issues.push('Minimal 1 kamar harus dipilih');
    }

    roomsList.forEach((r, idx) => {
      const label = 'Kamar ' + (idx + 1);
      if (!r.roomTypeId) issues.push(label + ': Tipe kamar belum dipilih');
      if (!r.roomId) issues.push(label + ': Nomor kamar fisik belum dipilih');
      if (!r.checkIn) issues.push(label + ': Tanggal check-in wajib diisi');
      if (r.stayType === 'OVERNIGHT' && !r.checkOut) issues.push(label + ': Tanggal check-out wajib diisi');
      if (r.stayType === 'OVERNIGHT' && r.checkIn && r.checkOut && r.checkIn >= r.checkOut) {
        issues.push(label + ': Tanggal check-out harus setelah check-in');
      }
      if (r.stayType === 'DAY_USE') {
        const interval = tryBuildDayUseInterval(r.checkIn, r.dayUseStartTime, r.dayUseHours);
        if (!interval.ok) {
          issues.push(label + ': ' + interval.error);
        }
      }
      if (channelType === 'OTA') {
        if (!r.manualOverridePrice || Number(r.manualOverridePrice) <= 0) {
          issues.push(label + ': Total harga kamar OTA sesuai voucher wajib diisi dengan nominal lebih dari 0');
        }
      } else {
        if (r.isManualOverride && !r.manualOverrideReason.trim()) {
          issues.push(label + ': Alasan override harga manual wajib diisi');
        }
        if (!r.isManualOverride && !isQuickBookingQuoteReady(r)) {
          issues.push(label + ': ' + QUICK_BOOKING_QUOTE_NOT_READY_MESSAGE);
        }
      }
      if (r.roomId && overlappingSiblingTakesRoom(roomsList, idx, r.roomId)) {
        issues.push(label + ': Kamar fisik bentrok dengan baris lain pada periode yang sama');
      }
      const serverTypes = rowAvailabilityTypes[idx];
      if (availabilityLoading || serverTypes === undefined) {
        issues.push(label + ': Ketersediaan kamar sedang dimuat');
      } else if (r.roomId) {
        const eligible = eligibleRoomsForRow(roomsList, idx, serverTypes, r.roomTypeId);
        if (!eligible.some((room) => Number(room.id) === Number(r.roomId))) {
          issues.push(label + ': ' + QUICK_BOOKING_SELECTION_UNAVAILABLE_MESSAGE);
        }
      } else if (visibleRoomTypesForRow(roomsList, idx, serverTypes).length === 0) {
        issues.push(label + ': ' + QUICK_BOOKING_NO_TYPES_MESSAGE);
      }
    });

    if (globalDiscountType === 'PERCENT' && Number(globalDiscountValue) > 100) {
      issues.push('Persentase diskon keseluruhan tidak boleh lebih dari 100');
    }
    if (Number(globalDiscountValue) < 0) {
      issues.push('Nilai diskon keseluruhan tidak boleh negatif');
    }
    if (globalDiscountAmount > 0 && !globalDiscountReason.trim()) {
      issues.push('Alasan diskon wajib diisi');
    }

    return issues;
  }, [
    sameAsBooker,
    bookerName,
    bookerPhone,
    guestName,
    guestPhone,
    hasValidIdentity,
    ktpPath,
    identityNumber,
    channelType,
    selectedOtaSourceId,
    referral,
    amountPaid,
    advanceAmount,
    paymentMode,
    paymentMethod,
    paymentResponsibility,
    otaCollect,
    activeChannelRules,
    buktiBayarFile,
    roomsList,
    getFieldMode,
    rowAvailabilityTypes,
    availabilityLoading,
    roomCalculations,
    globalDiscountType,
    globalDiscountValue,
    globalDiscountAmount,
    globalDiscountReason,
    rulesLoading,
    rulesLoadError
  ]);

  const isValid = validationIssues.length === 0;

  const handleClose = () => {
    if (submitGuardRef.current) {
      setErrorMsg('Pengiriman sedang diproses. Tunggu sebentar sebelum menutup.');
      return;
    }
    onClose();
  };

  const submitAttempt = async (attempt: QuickBookingAttempt) => {
    const outcome = await sendQuickBookingAttempt(attempt, authenticatedFetch);
    if (outcome.kind === 'success') {
      finishQuickBookingAttempt(attempt);
      completedRef.current = true;
      attemptRef.current = null;
      setRequestLocked(false);
      if (redeemPointsApplied > 0 && selectedCrmGuest?.id) {
        authenticatedFetch('/api/guests/loyalty-ledger', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            property_id: propertyId,
            guest_id: selectedCrmGuest.id,
            entry_type: 'REDEEM',
            points: redeemPointsApplied,
            description: `Potongan Poin pada Reservasi Baru (${selectedCrmGuest.full_name})`,
          }),
        }).catch(() => {});
      }
      // A refresh callback failure must never make the create request retryable.
      try { onBookingSuccess(); } catch (error) { console.error('Booking saved; refresh failed', error); }
      onClose();
      return;
    }
    if (outcome.kind === 'rejected') {
      finishQuickBookingAttempt(attempt);
      setRecoveringAttempt(false);
      attemptRef.current = null;
      setRequestLocked(false);
    }
    setErrorMsg(outcome.message);
  };

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitGuardRef.current || completedRef.current) return;
    const retainedAttempt = pendingQuickBookingAttempt(propertyId);
    if (!attemptRef.current && retainedAttempt) {
      attemptRef.current = retainedAttempt;
      setRequestLocked(true);
      setRecoveringAttempt(true);
      setErrorMsg('Pengiriman sebelumnya perlu diperiksa sebelum membuat reservasi baru.');
      return;
    }
    if (attemptRef.current) {
      if (attemptRef.current.propertyId !== propertyId) {
        setErrorMsg('Kembali ke properti asal untuk memeriksa pengiriman yang belum selesai.');
        return;
      }
      submitGuardRef.current = true;
      setSubmitting(true);
      try { await submitAttempt(attemptRef.current); }
      finally { submitGuardRef.current = false; setSubmitting(false); }
      return;
    }
    setErrorMsg(null);

    // QB-FO-FORM-1A: Hard guard — never submit when rules are unavailable
    if (rulesLoading || rulesLoadError) {
      setErrorMsg('Konfigurasi Front Office belum siap. Harap tunggu hingga konfigurasi dimuat.');
      return;
    }

    if (!isValid) {
      setErrorMsg('Harap lengkapi semua persyaratan:\n' + validationIssues.join('\n'));
      return;
    }

    submitGuardRef.current = true;
    try {
      setSubmitting(true);

      if (!selectedCrmGuest && !duplicateBypassed && guestPhone.trim().length >= 7) {
        try {
          const dupRes = await authenticatedFetch('/api/guests/duplicate-check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              property_id: propertyId,
              full_name: guestName.trim(),
              phone: guestPhone.trim(),
              identity_number: identityNumber.trim() || undefined
            })
          });
          if (dupRes.ok) {
            const dupData = await dupRes.json();
            if (dupData.data?.has_duplicate && dupData.data.candidates?.length > 0) {
              setDuplicateCandidates(dupData.data.candidates);
              setShowDuplicateModal(true);
              setSubmitting(false);
              return;
            }
          }
        } catch (dupErr) {
          console.warn('Non-blocking duplicate check error:', dupErr);
        }
      }

      const bookingSource = channelType === 'OTA'
        ? (otaSources.find(o => o.id === selectedOtaSourceId)?.name || 'OTA')
        : walkinSubSource;

      const payload = {
        property_id: propertyId,
        guest_id: selectedCrmGuest?.id || undefined,
        guest_name: guestName.trim(),
        guest_phone: guestPhone.trim(),
        guest_segment: guestSegment,
        booker_name: sameAsBooker ? guestName.trim() : bookerName.trim(),
        booker_phone: sameAsBooker ? guestPhone.trim() : bookerPhone.trim(),
        booker_same_as_guest: sameAsBooker,
        booking_source: bookingSource,
        booking_channel: channelType === 'OTA' ? 'OTA' : 'WALK_IN',
        ota_source_id: channelType === 'OTA' ? selectedOtaSourceId : null,
        referral: referral.trim() || undefined,
        ktp_path: ktpPath || undefined,
        identity_number: identityNumber.trim() || undefined,
        has_valid_identity: hasValidIdentity || Boolean(selectedCrmGuest?.has_valid_identity || selectedCrmGuest?.identity_number || selectedCrmGuest?.identity_path),
        birth_place: extractedKtpData?.birth_place || selectedCrmGuest?.birth_place || undefined,
        birth_date: extractedKtpData?.birth_date || selectedCrmGuest?.birth_date || undefined,
        gender: extractedKtpData?.gender || selectedCrmGuest?.gender || undefined,
        address: extractedKtpData?.address || selectedCrmGuest?.address || undefined,
        rt_rw: extractedKtpData?.rt_rw || selectedCrmGuest?.rt_rw || undefined,
        village_kelurahan: extractedKtpData?.village_kelurahan || selectedCrmGuest?.village_kelurahan || undefined,
        district_kecamatan: extractedKtpData?.district_kecamatan || selectedCrmGuest?.district_kecamatan || undefined,
        religion: extractedKtpData?.religion || selectedCrmGuest?.religion || undefined,
        marital_status: extractedKtpData?.marital_status || selectedCrmGuest?.marital_status || undefined,
        occupation: extractedKtpData?.occupation || selectedCrmGuest?.occupation || undefined,
        citizenship: extractedKtpData?.citizenship || selectedCrmGuest?.citizenship || undefined,
        valid_until: extractedKtpData?.valid_until || selectedCrmGuest?.valid_until || undefined,
        ktp_ocr_confidence: extractedKtpData?.confidence || selectedCrmGuest?.ktp_ocr_confidence || undefined,
        ktp_ocr_provider: extractedKtpData?.provider || selectedCrmGuest?.ktp_ocr_provider || undefined,
        payment_responsibility: paymentResponsibility,
        require_strict_gates: true,
        special_requests: specialRequests.trim() || undefined,
        global_discount_type: toBackendDiscountType(globalDiscountType),
        global_discount_value: globalDiscountValue,
        global_discount_reason: globalDiscountReason.trim() || undefined,
        reservations: roomsList.map((r, idx) => {
          const calc = roomCalculations[idx];
          return {
            guest_id: selectedCrmGuest?.id || undefined,
            room_id: r.roomId,
            room_type_id: r.roomTypeId,
            guest_name: guestName.trim(),
            guest_phone: guestPhone.trim(),
            guest_segment: guestSegment,
            booker_name: sameAsBooker ? guestName.trim() : bookerName.trim(),
            booker_phone: sameAsBooker ? guestPhone.trim() : bookerPhone.trim(),
            booking_type: bookingSource,
            booking_channel: channelType === 'OTA' ? 'OTA' : 'WALK_IN',
            ota_source_id: channelType === 'OTA' ? selectedOtaSourceId : null,
            referral: referral.trim() || undefined,
            ...buildQuickBookingStayFields(r),
            rate_plan_id: channelType === 'OTA' ? undefined : (r.ratePlanId ? Number(r.ratePlanId) : undefined),
            subtotal_amount: calc.roomCharge,
            tax_amount: 0,
            service_amount: 0,
            total_price: calc.roomCharge + calc.stayChargesTotal,
            is_manual_override: channelType === 'OTA' ? true : Boolean(r.isManualOverride),
            manual_override_reason: channelType === 'OTA'
              ? (r.manualOverrideReason || (selectedOtaSourceName ? `OTA: ${selectedOtaSourceName}` : 'OTA Booking'))
              : (r.isManualOverride ? r.manualOverrideReason : undefined),
            discount_amount: 0,
            discount_type: undefined,
            discount_value: 0,
            discount_percent: 0,
            discount_reason: undefined,
            stay_charges: r.stayCharges,
            breakfast_items: Array.isArray(r.breakfastItems) && r.breakfastItems.length > 0 ? r.breakfastItems : undefined,
            breakfast_package_meta: r.breakfastPackageMeta || undefined,
            amount_paid: 0,
            ktp_path: ktpPath || undefined,
            identity_number: identityNumber.trim() || undefined,
            has_valid_identity: hasValidIdentity || Boolean(selectedCrmGuest?.has_valid_identity || selectedCrmGuest?.identity_number || selectedCrmGuest?.identity_path),
            birth_place: extractedKtpData?.birth_place || selectedCrmGuest?.birth_place || undefined,
            birth_date: extractedKtpData?.birth_date || selectedCrmGuest?.birth_date || undefined,
            gender: extractedKtpData?.gender || selectedCrmGuest?.gender || undefined,
            address: extractedKtpData?.address || selectedCrmGuest?.address || undefined,
            rt_rw: extractedKtpData?.rt_rw || selectedCrmGuest?.rt_rw || undefined,
            village_kelurahan: extractedKtpData?.village_kelurahan || selectedCrmGuest?.village_kelurahan || undefined,
            district_kecamatan: extractedKtpData?.district_kecamatan || selectedCrmGuest?.district_kecamatan || undefined,
            religion: extractedKtpData?.religion || selectedCrmGuest?.religion || undefined,
            marital_status: extractedKtpData?.marital_status || selectedCrmGuest?.marital_status || undefined,
            occupation: extractedKtpData?.occupation || selectedCrmGuest?.occupation || undefined,
            citizenship: extractedKtpData?.citizenship || selectedCrmGuest?.citizenship || undefined,
            valid_until: extractedKtpData?.valid_until || selectedCrmGuest?.valid_until || undefined,
            ktp_ocr_confidence: extractedKtpData?.confidence || selectedCrmGuest?.ktp_ocr_confidence || undefined,
            ktp_ocr_provider: extractedKtpData?.provider || selectedCrmGuest?.ktp_ocr_provider || undefined,
            bukti_bayar_path: undefined,
            special_requests: specialRequests.trim() || undefined,
            qty: 1
          };
        })
      };

      if (activePropertyRef.current !== propertyId) throw new Error('Properti berubah. Periksa kembali isian sebelum mengirim.');
      const explicitPayload = buildQuickBookingPaymentPayload(payload, {
        mode: paymentMode, amountPaid, advanceAmount, paymentMethod, otaCollect,
      });
      const attempt = createQuickBookingAttempt(explicitPayload, buktiBayarFile);
      rememberQuickBookingAttempt(attempt);
      attemptRef.current = attempt;
      setRequestLocked(true);
      await submitAttempt(attempt);
    } catch (err: any) {
      setErrorMsg(err.message || 'Terjadi kesalahan saat membuat booking.');
    } finally {
      submitGuardRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  // After a modal unmount, recover only the frozen submission; never show a new
  // editable guest draft as though the prior financial request had disappeared.
  if (recoveringAttempt && requestLocked && attemptRef.current) {
    const retained = attemptRef.current;
    const label = QUICK_BOOKING_PAYMENT_OPTIONS.find(option => option.value === retained.mode)?.label;
    return <div className="fixed inset-0 z-40 flex items-center justify-center p-5 bg-black/65 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby="quick-booking-recovery-title" className="w-full max-w-lg bg-white rounded-2xl shadow-2xl p-6 space-y-4">
        <h2 id="quick-booking-recovery-title" className="font-bold text-emerald-950">Periksa Pengiriman Reservasi</h2>
        <p className="text-sm text-stone-700">Pengiriman sebelumnya ({label}) belum terkonfirmasi. Isian sebelumnya tetap disimpan untuk pemeriksaan.</p>
        {errorMsg && <p role="status" className="text-xs text-amber-900 bg-amber-50 rounded-xl p-3">{errorMsg}</p>}
        <button type="button" onClick={handleSubmit} disabled={submitting || retained.propertyId !== propertyId}
          className="w-full py-3 bg-emerald-800 text-white rounded-xl font-semibold disabled:opacity-50">
          {submitting ? 'Memeriksa Pengiriman...' : 'Coba Lagi — Periksa Pengiriman'}
        </button>
        <button type="button" onClick={handleClose} disabled={submitting} className="w-full py-2 text-stone-700 rounded-xl bg-stone-100">Tutup Sementara</button>
      </div>
    </div>;
  }

  return (
    <>
      <div className="fixed inset-0 z-40 overflow-y-auto bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
        <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-7xl border border-emerald-900/15 overflow-hidden flex flex-col max-h-[94vh]">
          {/* Header */}
          <div className="px-6 py-4 bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-950 text-white flex items-center justify-between border-b border-emerald-800/40">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-800/60 rounded-xl border border-emerald-700/50">
                <svg className="w-5 h-5 text-emerald-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold tracking-tight text-white">Reservasi</h2>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-700/80 text-emerald-100 font-semibold border border-emerald-600/50">
                    Multi-Kamar
                  </span>
                </div>
                <p className="text-xs text-emerald-300/80">Input reservasi satu atau banyak kamar dengan validasi dokumen & pembayaran</p>
              </div>
            </div>
            <button
              onClick={handleClose}
                  disabled={submitting}
              className="text-emerald-300 hover:text-white p-2 rounded-lg hover:bg-emerald-800/40 transition-colors cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Body: 70/30 Grid */}
          <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12 bg-stone-100/60 divide-y lg:divide-y-0 lg:divide-x divide-stone-200">
            {/* Left 70% Form Area */}
            <div inert={submitting || requestLocked} className="lg:col-span-8 p-6 overflow-y-auto space-y-6">
              {errorMsg && (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-3">
                  <svg className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <div>
                    <strong className="font-semibold">Status reservasi:</strong>
                    <p className="mt-0.5 whitespace-pre-line">{errorMsg}</p>
                  </div>
                </div>
              )}

              {/* SEKSI 1: SUMBER RESERVASI */}
              <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-950 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-700"></span>
                    1. Sumber Reservasi (Booking Source)
                  </h3>
                  {channelType === 'OTA' && (
                    <button
                      type="button"
                      onClick={() => setIsOtaModalOpen(true)}
                      className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 flex items-center gap-1 cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                      Kelola Master OTA
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 p-1 bg-stone-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => handleChannelTypeChange('WALKIN')}
                    className={'h-9 px-3 flex items-center justify-center gap-2 text-xs font-bold rounded-lg transition-all cursor-pointer ' + (
                      channelType === 'WALKIN'
                        ? 'bg-emerald-800 text-white shadow-sm'
                        : 'text-stone-600 hover:text-stone-900'
                    )}
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                    WALK-IN / DIRECT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChannelTypeChange('OTA')}
                    className={'h-9 px-3 flex items-center justify-center gap-2 text-xs font-bold rounded-lg transition-all cursor-pointer ' + (
                      channelType === 'OTA'
                        ? 'bg-emerald-800 text-white shadow-sm'
                        : 'text-stone-600 hover:text-stone-900'
                    )}
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H12M3 12a9 9 0 019-9m-9 9h9m9 0a9 9 0 01-9 9m9-9H12" />
                    </svg>
                    OTA
                  </button>
                </div>

                {channelType === 'WALKIN' ? (
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'DIRECT', label: 'Resepsionis / Langsung' },
                      { id: 'PHONE_WA', label: 'Telepon / WhatsApp' },
                      { id: 'WEBSITE', label: 'Website Hotel' }
                    ].map(sub => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setWalkinSubSource(sub.id as any)}
                        className={'p-2.5 rounded-xl text-xs font-semibold border transition-all text-center cursor-pointer ' + (
                          walkinSubSource === sub.id
                            ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-bold'
                            : 'bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100'
                        )}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Pilih Platform OTA <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={selectedOtaSourceId || ''}
                        onChange={e => setSelectedOtaSourceId(Number(e.target.value))}
                        className="w-full text-xs px-3 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white outline-none"
                      >
                        {otaSources.map(o => (
                          <option key={o.id} value={o.id}>
                            {o.name} {o.commission_rate_percent ? ('(Komisi ' + o.commission_rate_percent + '%)') : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Nomor Booking OTA / Referral
                      </label>
                      <input
                        type="text"
                        value={referral}
                        onChange={e => setReferral(e.target.value)}
                        placeholder="Contoh: BKG-987214"
                        className="w-full text-xs px-3.5 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white outline-none font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* SEKSI 2: DATA PEMESAN VS DATA TAMU */}
              <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-950 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-700"></span>
                    2. Data Pemesan & Tamu Menginap
                  </h3>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sameAsBooker}
                      onChange={e => setSameAsBooker(e.target.checked)}
                      className="w-4 h-4 rounded text-emerald-700 focus:ring-emerald-600 border-stone-300"
                    />
                    <span className="text-xs font-semibold text-stone-700">Pemesan adalah Tamu Menginap</span>
                  </label>
                </div>

                {!sameAsBooker && getFieldMode('booker_name') !== 'HIDDEN' && (
                  <div className="p-4 bg-stone-50 rounded-xl border border-stone-200 space-y-3">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                      Data Pemesan (Booker)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-stone-700 mb-1">
                          Nama Pemesan
                          {getFieldMode('booker_name') === 'REQUIRED' && <span className="text-rose-500">*</span>}
                          {getFieldMode('booker_name') === 'OPTIONAL' && <span className="text-stone-400 font-normal ml-1">(opsional)</span>}
                        </label>
                        <input
                          type="text"
                          required={getFieldMode('booker_name') === 'REQUIRED'}
                          value={bookerName}
                          onChange={e => setBookerName(e.target.value)}
                          placeholder="Nama lengkap pemesan..."
                          className="w-full text-xs px-3.5 py-2.5 bg-white border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-700 mb-1">
                          Nomor HP Pemesan
                          {getFieldMode('booker_phone') === 'REQUIRED' && <span className="text-rose-500">*</span>}
                          {getFieldMode('booker_phone') === 'OPTIONAL' && <span className="text-stone-400 font-normal ml-1">(opsional)</span>}
                        </label>
                        <input
                          type="tel"
                          required={getFieldMode('booker_phone') === 'REQUIRED'}
                          value={bookerPhone}
                          onChange={e => setBookerPhone(e.target.value)}
                          placeholder="08xxxxxxxxxx"
                          className="w-full text-xs px-3.5 py-2.5 bg-white border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}
                <div className="space-y-3">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    Tamu Menginap (Staying Guest)
                  </span>

                  {getFieldMode('guest_name') !== 'HIDDEN' && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Nama Tamu Menginap
                      {getFieldMode('guest_name') === 'REQUIRED' && <span className="text-rose-500">*</span>}
                      {getFieldMode('guest_name') === 'OPTIONAL' && <span className="text-stone-400 font-normal ml-1">(opsional)</span>}
                    </label>
                    <GuestSearchAutocomplete
                      propertyId={propertyId}
                      value={guestName}
                      onChange={name => setGuestName(name)}
                      onSelectGuest={handleSelectGuest}
                      onClearGuest={handleClearGuest}
                      selectedGuest={selectedCrmGuest}
                    />
                    {selectedCrmGuest && (
                      <div className="mt-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#1E392A] text-white uppercase">
                            {selectedCrmGuest.loyalty_tier_name || selectedCrmGuest.loyalty_tier || 'Bronze'}
                          </span>
                          <span className="font-semibold text-stone-800">
                            Saldo Poin: <strong className="text-[#1E392A]">{(selectedCrmGuest.loyalty_points || 0).toLocaleString('id-ID')} Poin</strong>
                          </span>
                          {(selectedCrmGuest.point_value_idr || 0) > 0 && (
                            <span className="text-[11px] text-stone-600">
                              (Nilai tukar: Rp {Math.round(selectedCrmGuest.point_value_idr || 0).toLocaleString('id-ID')})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {Number(selectedCrmGuest.tier_discount_pct || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setRedeemPointsApplied(0);
                                setGlobalDiscountType('PERCENT');
                                setGlobalDiscountValue(Number(selectedCrmGuest.tier_discount_pct || 0));
                                setGlobalDiscountReason(
                                  `Diskon Member Tier ${selectedCrmGuest.loyalty_tier_name || selectedCrmGuest.loyalty_tier} (${selectedCrmGuest.tier_discount_pct}%)`
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold text-[11px] transition-colors cursor-pointer"
                            >
                              Pakai Diskon Tier ({selectedCrmGuest.tier_discount_pct}%)
                            </button>
                          )}
                          {Number(selectedCrmGuest.loyalty_points || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const pts = Number(selectedCrmGuest.loyalty_points || 0);
                                const unitVal = pts > 0 && selectedCrmGuest.point_value_idr
                                  ? Math.round(Number(selectedCrmGuest.point_value_idr) / pts)
                                  : 350;
                                const maxCut = Math.min(grossBookingTotal, Math.round(pts * unitVal));
                                const usedPts = unitVal > 0 ? Math.min(pts, Math.ceil(maxCut / unitVal)) : pts;
                                setRedeemPointsApplied(usedPts);
                                setGlobalDiscountType('NOMINAL');
                                setGlobalDiscountValue(maxCut);
                                setGlobalDiscountReason(`Redeem ${usedPts} Poin Loyalitas (-Rp ${maxCut.toLocaleString('id-ID')})`);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#1E392A] hover:bg-[#162a1f] text-white font-semibold text-[11px] transition-colors cursor-pointer"
                            >
                              {redeemPointsApplied > 0
                                ? `Poin Dipakai (${redeemPointsApplied} Poin)`
                                : `Gunakan Poin (Potong Rp ${Math.round(selectedCrmGuest.point_value_idr || (selectedCrmGuest.loyalty_points || 0) * 350).toLocaleString('id-ID')})`}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Nomor HP Tamu
                        {getFieldMode('guest_phone') === 'REQUIRED' && <span className="text-rose-500">*</span>}
                        {getFieldMode('guest_phone') === 'OPTIONAL' && <span className="text-stone-400 font-normal ml-1">(opsional)</span>}
                      </label>
                      <input
                        type="tel"
                        required={getFieldMode('guest_phone') === 'REQUIRED'}
                        value={guestPhone}
                        onChange={e => setGuestPhone(e.target.value)}
                        placeholder="08xxxxxxxxxx"
                        className="w-full text-xs px-3.5 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white outline-none font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Segmentasi Tamu
                    </label>
                    <div className="flex gap-2">
                      {['Reguler', 'Corporate', 'Group'].map(seg => (
                        <button
                          key={seg}
                          type="button"
                          onClick={() => setGuestSegment(seg as any)}
                          className={'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer ' + (
                            guestSegment === seg
                              ? 'bg-emerald-800 text-white border-emerald-900'
                              : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                          )}
                        >
                          {seg}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* SEKSI 3: DOKUMEN IDENTITAS (KTP) */}
              {getFieldMode('identity') !== 'HIDDEN' && (
              <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-950 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-700"></span>
                    3. Dokumen Identitas Tamu (KTP)
                    {getFieldMode('identity') === 'REQUIRED' && <span className="text-rose-500">*</span>}
                    {getFieldMode('identity') === 'OPTIONAL' && <span className="text-stone-400 font-normal ml-1">(opsional)</span>}
                  </h3>
                  {hasValidIdentity && (
                    <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-200">
                      ✓ Terverifikasi
                    </span>
                  )}
                </div>

                {hasValidIdentity || ktpPath || identityNumber ? (
                  <div className="p-4 bg-emerald-50/50 rounded-xl border border-emerald-200 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-emerald-800 text-white rounded-lg">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                      <div>
                        <div className="text-xs font-bold text-emerald-950">
                          {identityFileName || 'Dokumen KTP Tersimpan'}
                        </div>
                        <p className="text-[11px] text-emerald-800 font-mono">
                          NIK: {identityNumber || '—'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setIdentityModalMode('DETAIL'); setIsIdentityModalOpen(true); }}
                      className="text-xs text-emerald-800 underline font-semibold hover:text-emerald-950 cursor-pointer"
                    >
                      Detail
                    </button>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl border-2 border-dashed border-stone-300 text-center space-y-2 bg-stone-50/50">
                    <p className="text-xs text-stone-500">
                      Wajib melampirkan foto KTP atau memilih tamu yang sudah memiliki KTP tersimpan.
                    </p>
                    <button
                      type="button"
                      onClick={() => { setIdentityModalMode('UPLOAD'); setIsIdentityModalOpen(true); }}
                      className="px-4 py-2 bg-emerald-800 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-colors cursor-pointer"
                    >
                      Unggah KTP Sekarang
                    </button>
                  </div>
                )}
              </div>
              )}

              {/* SEKSI 4 & 5: KAMAR & DETAIL MENGINAP (MULTI-ROOM SUPPORT) */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-950 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-700"></span>
                    4. Daftar Kamar Reservasi ({roomsList.length} Kamar)
                  </h3>
                </div>

                {roomsList.map((roomDraft, roomIdx) => {
                  const calc = roomCalculations[roomIdx] || {
                    roomCharge: 0,
                    stayChargesTotal: 0,
                    grossSubtotal: 0
                  };

                  const isDayUse = roomDraft.stayType === 'DAY_USE';
                  const rowServerTypes = rowAvailabilityTypes[roomIdx] || [];
                  const selectedAvailabilityType = rowServerTypes.find(
                    (rt) => Number(rt.id) === Number(roomDraft.roomTypeId)
                  );
                      const availableRPlans = compatibleQuickBookingRatePlans(
                        (internalRatePlans.length > 0 ? internalRatePlans : ratePlans),
                        roomDraft.roomTypeId,
                        roomDraft.stayType
                      );

                  return (
                    <div
                      key={roomDraft.id}
                      className="bg-white p-5 rounded-2xl border border-stone-200/90 shadow-xs space-y-4"
                    >
                      {/* Room Card Header */}
                      <div className="flex items-center justify-between pb-3 border-b border-stone-100">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-1 bg-emerald-900 text-emerald-100 text-xs font-bold rounded-lg uppercase tracking-wider">
                            Kamar {roomIdx + 1}
                          </span>
                          <span className="text-xs text-stone-500 font-medium">
                            {calc.roomTypeName} • {calc.roomNumber}
                          </span>
                        </div>
                        {roomsList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveRoom(roomIdx)}
                            className="text-xs text-rose-700 hover:text-rose-900 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                            Hapus
                          </button>
                        )}
                      </div>

                      {/* Stay Type & Dates */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                            Waktu & Durasi Menginap
                          </span>
                          {isDayUseAllowed && (
                            <div className="flex items-center gap-1 p-0.5 bg-stone-100 rounded-lg text-xs font-semibold">
                              <button
                                type="button"
                                onClick={() => {
                                  const allPlans = internalRatePlans.length > 0 ? internalRatePlans : ratePlans;
                                  const matchingPlanId = selectDefaultRatePlan(
                                    allPlans,
                                    roomDraft.roomTypeId,
                                    'OVERNIGHT'
                                  );
                                  handleUpdateRoom(roomIdx, {
                                    stayType: 'OVERNIGHT',
                                    checkOut: bumpOvernightCheckoutIfNeeded(roomDraft.checkIn, roomDraft.checkOut),
                                    ratePlanId: matchingPlanId,
                                    quoteOk: false,
                                    quotedFingerprint: ''
                                  });
                                }}
                                className={'px-2.5 py-1 rounded-md transition-all cursor-pointer ' + (
                                  roomDraft.stayType === 'OVERNIGHT' ? 'bg-white text-emerald-950 shadow-xs font-bold' : 'text-stone-600'
                                )}
                              >
                                Menginap
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const allPlans = internalRatePlans.length > 0 ? internalRatePlans : ratePlans;
                                  const matchingDayPlanId = selectDefaultRatePlan(
                                    allPlans,
                                    roomDraft.roomTypeId,
                                    'DAY_USE'
                                  );
                                  handleUpdateRoom(roomIdx, {
                                    stayType: 'DAY_USE',
                                    checkOut: roomDraft.checkIn,
                                    ratePlanId: matchingDayPlanId,
                                    quoteOk: false,
                                    quotedFingerprint: ''
                                  });
                                  // QB-R2-01: if clock data is already available, apply the
                                  // rollover to the draft that just switched to DAY_USE.
                                  // Protected dates (duDateSeeded=true) are unaffected.
                                  applyClockToDayUseDraft(roomIdx);
                                }}
                                className={'px-2.5 py-1 rounded-md transition-all cursor-pointer ' + (
                                  roomDraft.stayType === 'DAY_USE' ? 'bg-white text-emerald-950 shadow-xs font-bold' : 'text-stone-600'
                                )}
                              >
                                Day Use
                              </button>
                            </div>
                          )}
                        </div>

                        {roomDraft.stayType === 'OVERNIGHT' ? (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Check-in Date <span className="text-rose-500">*</span>
                              </label>
                              <input
                                type="date"
                                required
                                value={roomDraft.checkIn}
                                onChange={e => {
                                  const newCheckIn = e.target.value;
                                  handleUpdateRoom(roomIdx, {
                                    checkIn: newCheckIn,
                                    checkOut: bumpOvernightCheckoutIfNeeded(newCheckIn, roomDraft.checkOut)
                                  });
                                }}
                                className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Check-out Date <span className="text-rose-500">*</span>
                              </label>
                              <input
                                type="date"
                                required
                                min={roomDraft.checkIn}
                                value={roomDraft.checkOut}
                                onChange={e => handleUpdateRoom(roomIdx, { checkOut: e.target.value })}
                                className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Durasi
                              </label>
                              <div className="w-full text-xs px-3 py-2 bg-stone-100 border border-stone-200 rounded-xl font-bold text-stone-700">
                                {calc.nights} Malam
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Tanggal Day Use <span className="text-rose-500">*</span>
                              </label>
                              <input
                                type="date"
                                required
                                value={roomDraft.checkIn}
                                onChange={e => handleUpdateRoom(roomIdx, { checkIn: e.target.value, checkOut: e.target.value, duDateSeeded: true })}
                                className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Jam Mulai (Interval 15 mnt)
                              </label>
                              <input
                                type="time"
                                step={900}
                                value={roomDraft.dayUseStartTime}
                                onChange={e => handleUpdateRoom(roomIdx, { dayUseStartTime: e.target.value, duTimeSeeded: true })}
                                className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl font-mono"
                              />
                              {/* QB-R2-04: visible clock status — pending / error */}
                              {clockState.status === 'pending' && (
                                <div className="mt-0.5 text-[10px] text-stone-400 italic">
                                  Menunggu timezone properti…
                                </div>
                              )}
                              {clockState.status === 'error' && (
                                <div className="mt-0.5 text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                  ⚠ Clock Day Use gagal: {clockState.error || 'timezone tidak tersedia'}.
                                  Isi jam secara manual untuk melanjutkan.
                                </div>
                              )}
                              {/* QB-R2-04: if the user manually set a time while
                                  clock is in error/pending, the time is already
                                  marked duTimeSeeded=true — no extra gate needed.
                                  OVERNIGHT is never blocked by clock status. */}
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Durasi Day Use
                              </label>
                              <select
                                value={roomDraft.dayUseHours}
                                onChange={e => handleUpdateRoom(roomIdx, { dayUseHours: Number(e.target.value) })}
                                className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl font-medium"
                              >
                                {(dayUseDurationsList.length > 0 ? dayUseDurationsList : [
                                  { id: 1, name: '3 Jam', duration_minutes: 180 },
                                  { id: 2, name: '4 Jam', duration_minutes: 240 },
                                  { id: 3, name: '6 Jam', duration_minutes: 360 },
                                  { id: 4, name: '8 Jam', duration_minutes: 480 },
                                  { id: 5, name: '12 Jam', duration_minutes: 720 }
                                ]).map((d: any) => {
                                  const hours = d.duration_minutes / 60;
                                  return (
                                    <option key={d.id || d.name} value={hours}>
                                      {d.name} ({hours} Jam)
                                    </option>
                                  );
                                })}
                              </select>
                              {(() => {
                                const interval = tryBuildDayUseInterval(
                                  roomDraft.checkIn,
                                  roomDraft.dayUseStartTime,
                                  roomDraft.dayUseHours
                                );
                                if (!interval.ok) {
                                  return (
                                    <div className="mt-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                                      {interval.error}
                                    </div>
                                  );
                                }
                                // Extract HH:mm and compare end date vs start date
                                const [, endTimePart] = interval.end_at.split('T');
                                const endHM = endTimePart.slice(0, 5);
                                const endDate = interval.end_at.slice(0, 10);
                                const startDate = roomDraft.checkIn;
                                const isNextDay = endDate !== startDate;
                                return (
                                  <div className="mt-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-block">
                                    Checkout: {endHM} {isNextDay ? `(+1 hari, ${endDate})` : '(Hari ini)'}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Room Type & Physical Room Selection */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-stone-100">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Tipe Kamar <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={roomDraft.roomTypeId || ''}
                            onChange={e => {
                              const newTypeId = Number(e.target.value);
                              const serverTypes = rowAvailabilityTypes[roomIdx] || [];
                              const matchingRooms = eligibleRoomsForRow(roomsList, roomIdx, serverTypes, newTypeId);
                              const allPlans = internalRatePlans.length > 0 ? internalRatePlans : ratePlans;
                              const matchingPlanId = selectDefaultRatePlan(
                                allPlans,
                                newTypeId || null,
                                roomDraft.stayType
                              );
                              handleUpdateRoom(roomIdx, {
                                roomTypeId: newTypeId || null,
                                roomId: matchingRooms.length > 0 ? matchingRooms[0].id : null,
                                ratePlanId: matchingPlanId,
                                quoteOk: false,
                                quotedFingerprint: ''
                              });
                              setSelectionWarning(null);
                            }}
                            className="w-full text-xs px-3 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none"
                          >
                            <option value="">
                              {availabilityLoading && rowAvailabilityTypes[roomIdx] === undefined
                                ? 'Memuat ketersediaan...'
                                : '-- Pilih tipe kamar --'}
                            </option>
                            {visibleRoomTypesForRow(roomsList, roomIdx, rowAvailabilityTypes[roomIdx] || []).map(rt => (
                              <option key={rt.id} value={rt.id}>
                                {rt.name}
                              </option>
                            ))}
                          </select>
                          {!availabilityLoading && rowAvailabilityTypes[roomIdx] && visibleRoomTypesForRow(roomsList, roomIdx, rowAvailabilityTypes[roomIdx] || []).length === 0 && (
                            <p className="mt-1 text-[11px] text-amber-800">{QUICK_BOOKING_NO_TYPES_MESSAGE}</p>
                          )}
                          {selectionWarning && !roomDraft.roomTypeId && visibleRoomTypesForRow(roomsList, roomIdx, rowAvailabilityTypes[roomIdx] || []).length > 0 && (
                            <p className="mt-1 text-[11px] text-amber-800">{selectionWarning}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Pilih Nomor Kamar <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={roomDraft.roomId || ''}
                            onChange={e => handleUpdateRoom(roomIdx, { roomId: Number(e.target.value) || null })}
                            className="w-full text-xs px-3 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none"
                          >
                            <option value="">-- Pilih nomor kamar --</option>
                            {eligibleRoomsForRow(roomsList, roomIdx, rowServerTypes, roomDraft.roomTypeId).map(rm => (
                              <option key={rm.id} value={rm.id}>
                                {formatCreateAvailabilityRoomLabel(rm, selectedAvailabilityType?.name)}
                              </option>
                            ))}
                          </select>
                          {selectionWarning && roomDraft.roomTypeId && !roomDraft.roomId && (
                            <p className="mt-1 text-[11px] text-amber-800">{selectionWarning}</p>
                          )}
                        </div>

                        {channelType !== 'OTA' && getFieldMode('rate_plan') !== 'HIDDEN' && (
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-stone-700 mb-1">
                              Rate Plan / Paket Harga {isDayUse ? '(Khusus Day Use)' : ''}
                              {getFieldMode('rate_plan') === 'REQUIRED' && <span className="text-rose-500">*</span>}
                              {getFieldMode('rate_plan') === 'OPTIONAL' && <span className="text-stone-400 font-normal ml-1">(opsional)</span>}
                            </label>
                            <select
                              value={roomDraft.ratePlanId || ''}
                              required={getFieldMode('rate_plan') === 'REQUIRED'}
                              onChange={e => handleUpdateRoom(roomIdx, { ratePlanId: e.target.value ? Number(e.target.value) : null })}
                              className="w-full text-xs px-3 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none"
                            >
                              <option value="">
                                {isDayUse
                                  ? (availableRPlans.length === 0 ? 'Tidak ada Paket Day Use untuk Tipe Kamar ini' : '-- Pilih Paket Day Use --')
                                  : 'Tarif Standar / Reguler'}
                              </option>
                              {availableRPlans.map((rp: any) => (
                                <option key={rp.id} value={rp.id}>
                                  {rp.name} ({rp.code}){!isDayUse && rp.rate_type !== 'DAY_USE' && rp.meal_plan_name ? (' • ' + rp.meal_plan_name) : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {(() => {
                          const selectedRp = availableRPlans.find((rp: any) => Number(rp.id) === Number(roomDraft.ratePlanId));
                          const isIncBf = !isDayUse && channelType !== 'OTA' && isBreakfastRatePlan(selectedRp);
                          const isTriple = /TRIPLE/i.test(
                            String(selectedRp?.name || '') + ' ' + String(roomCalculations[roomIdx]?.roomTypeName || '')
                          );
                          const incPax = isIncBf ? (isTriple ? 3 : 2) : 0;
                          return (
                            <div className="sm:col-span-2">
                              <BreakfastPackageSelector
                                propertyId={propertyId}
                                value={roomDraft.breakfastItems || []}
                                meta={roomDraft.breakfastPackageMeta || null}
                                isIncludedBreakfastPlan={isIncBf}
                                includedPaxCount={incPax}
                                onChange={(items, nextMeta) =>
                                  handleUpdateRoom(roomIdx, {
                                    breakfastItems: items,
                                    breakfastPackageMeta: nextMeta || null,
                                  })
                                }
                                nights={roomCalculations[roomIdx]?.nights || 1}
                                printContext={{
                                  roomNumber: roomCalculations[roomIdx]?.roomNumber,
                                  roomTypeName: roomCalculations[roomIdx]?.roomTypeName,
                                  guestName: guestName || 'Tamu Hotel',
                                  checkIn: roomDraft.checkIn,
                                  checkOut: roomDraft.checkOut,
                                }}
                              />
                            </div>
                          );
                        })()}
                      </div>

                      {/* Pricing Quote & Override */}
                      <div className={`p-3.5 rounded-xl border space-y-2.5 ${channelType === 'OTA' ? 'bg-amber-50/70 border-amber-200' : 'bg-stone-50 border-stone-200'}`}>
                        {channelType === 'OTA' ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H12M3 12a9 9 0 019-9m-9 9h9m9 0a9 9 0 01-9 9m9-9H12" /></svg>
                                  Total Harga Kamar OTA
                                </span>
                                <span className="text-[10px] bg-amber-200/80 text-amber-900 px-2 py-0.5 rounded font-semibold">
                                  Wajib Sesuai Voucher
                                </span>
                              </div>
                              <span className="text-[11px] text-amber-800 font-medium">
                                Total Net / Voucher
                              </span>
                            </div>

                            <div className="pt-1 border-t border-amber-200/60">
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                Total Harga Kamar OTA (Rp) <span className="text-rose-500">*</span>
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                placeholder="Contoh: 1.000.000"
                                value={roomDraft.manualOverridePrice > 0 ? roomDraft.manualOverridePrice.toLocaleString('id-ID') : ''}
                                onChange={e => {
                                  const rawVal = e.target.value;
                                  const numVal = rawVal === '' ? 0 : Math.max(0, parseInt(rawVal.replace(/\D/g, ''), 10) || 0);
                                  handleUpdateRoom(roomIdx, {
                                    isManualOverride: true,
                                    manualOverridePrice: numVal,
                                    manualOverrideReason: selectedOtaSourceName ? `OTA: ${selectedOtaSourceName}` : 'OTA Booking'
                                  });
                                }}
                                className="w-full text-xs px-3 py-2 bg-white border border-amber-300 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 rounded-lg font-mono font-bold text-stone-900"
                              />
                              {roomDraft.manualOverridePrice > 0 && (() => {
                                const nights = roomCalculations[roomIdx]?.nights ?? 1;
                                const avgRate = nights > 1 ? Math.round(roomDraft.manualOverridePrice / nights) : roomDraft.manualOverridePrice;
                                return (
                                  <p className="text-[11px] text-amber-800 mt-1 font-medium">
                                    <strong>Total OTA: Rp {roomDraft.manualOverridePrice.toLocaleString('id-ID')}</strong>
                                    {nights > 1 && (
                                      <span> • Average {nights} malam: <strong>Rp {avgRate.toLocaleString('id-ID')}</strong> / malam</span>
                                    )}
                                  </p>
                                );
                              })()}
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center justify-between">
                              <div>
                                <span className="text-[11px] text-stone-500">Tarif Kamar Terkalkulasi (per Malam):</span>
                                <div className="text-sm font-bold text-emerald-950 font-mono">
                                  {roomDraft.quoteLoading ? 'Menghitung...' : ('Rp ' + roomDraft.roomNightlyRate.toLocaleString('id-ID'))}
                                </div>
                              </div>
                              <label className="flex items-center gap-2 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={roomDraft.isManualOverride}
                                  onChange={e => {
                                    handleUpdateRoom(roomIdx, {
                                      isManualOverride: e.target.checked,
                                      manualOverridePrice: e.target.checked ? roomDraft.manualOverridePrice || roomDraft.roomNightlyRate : roomDraft.roomNightlyRate
                                    });
                                  }}
                                  className="w-3.5 h-3.5 rounded text-emerald-700 focus:ring-emerald-600 border-stone-300"
                                />
                                <span className="text-xs font-semibold text-stone-700">Override Harga Manual</span>
                              </label>
                            </div>

                            {roomDraft.isManualOverride && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-stone-200">
                                <div>
                                  <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                    Harga Kamar Manual per Malam (Rp) <span className="text-rose-500">*</span>
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1000"
                                    value={roomDraft.manualOverridePrice}
                                    onChange={e => handleUpdateRoom(roomIdx, { manualOverridePrice: Number(e.target.value) })}
                                    className="w-full text-xs px-3 py-2 bg-white border border-stone-300 rounded-lg font-mono font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                    Alasan Override <span className="text-rose-500">*</span>
                                  </label>
                                  <input
                                    type="text"
                                    required
                                    value={roomDraft.manualOverrideReason}
                                    onChange={e => handleUpdateRoom(roomIdx, { manualOverrideReason: e.target.value })}
                                    placeholder="Contoh: Diskon Direksi, Kompensasi..."
                                    className="w-full text-xs px-3 py-2 bg-white border border-stone-300 rounded-lg"
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {/* Stay Charges per Room */}
                      <div className="space-y-2.5 pt-2 border-t border-stone-100">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-stone-600">
                            Layanan Tambahan & Denda
                          </span>
                          {roomDraft.stayCharges.length > 0 && (
                            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                              {roomDraft.stayCharges.length} item dipilih
                            </span>
                          )}
                        </div>

                        {/* Single-occurrence Warning Banner */}
                        {chargeWarningMap[roomIdx] && (
                          <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs flex items-center justify-between font-medium animate-in fade-in">
                            <span>⚠️ {chargeWarningMap[roomIdx]}</span>
                            <button
                              type="button"
                              onClick={() => setChargeWarningMap(prev => ({ ...prev, [roomIdx]: null }))}
                              className="text-amber-800 font-bold ml-2 cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        )}

                        {/* Compact Searchable Picker Combobox */}
                        <StayChargePickerCombobox
                          rules={internalStayChargeRules.length > 0 ? internalStayChargeRules : stayChargeRules}
                          onSelectRule={(rule) => handleAddStayChargeToRoom(roomIdx, rule)}
                          placeholder="Cari Extra Bed, Late Check-out, Denda Merokok, dll"
                          label="Tambah layanan atau denda"
                        />

                        {/* Selected Line Items */}
                        {roomDraft.stayCharges.length > 0 && (
                          <div className="space-y-2 pt-1">
                            {roomDraft.stayCharges.map(sc => {
                              const isSingleOccurrence = sc.charge_type === 'EARLY_CHECKIN' || sc.charge_type === 'LATE_CHECKOUT';
                              const isFree = sc.charge_method === 'FREE' || (sc.unit_price === 0 && !sc.is_manual && !sc.is_override);

                              return (
                                <div
                                  key={sc.id}
                                  className="p-2.5 bg-stone-50 hover:bg-stone-100/70 rounded-xl border border-stone-200 text-xs transition-colors space-y-2"
                                >
                                  <div className="flex items-center justify-between">
                                    <div className="min-w-0 pr-2">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-semibold text-stone-900 truncate">{sc.description}</span>
                                        {sc.charge_type === 'PENALTY' ? (
                                          <span className="px-1.5 py-0.2 bg-rose-100 text-rose-800 text-[10px] font-bold rounded">
                                            Denda
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded">
                                            Layanan
                                          </span>
                                        )}
                                        {sc.charge_method === 'PERCENTAGE_OF_NIGHTLY_RATE' && (
                                          <span className="px-1.5 py-0.2 bg-blue-100 text-blue-800 text-[10px] font-bold rounded">
                                            50% Tarif
                                          </span>
                                        )}
                                        {sc.charge_method === 'FULL_NIGHT' && (
                                          <span className="px-1.5 py-0.2 bg-indigo-100 text-indigo-800 text-[10px] font-bold rounded">
                                            Tarif 1 Malam
                                          </span>
                                        )}
                                        {isFree && (
                                          <span className="px-1.5 py-0.2 bg-stone-200 text-stone-700 text-[10px] font-bold rounded">
                                            Gratis
                                          </span>
                                        )}
                                        {sc.is_manual && (
                                          <span className="px-1.5 py-0.2 bg-purple-100 text-purple-800 text-[10px] font-bold rounded">
                                            Manual
                                          </span>
                                        )}
                                        {sc.is_override && (
                                          <span className="px-1.5 py-0.2 bg-amber-100 text-amber-900 text-[10px] font-bold rounded border border-amber-300" title={`Alasan: ${sc.override_reason}`}>
                                            Override
                                          </span>
                                        )}
                                      </div>

                                      <div className="text-[10px] text-stone-500 mt-0.5 font-mono">
                                        {isFree ? (
                                          <span className="text-emerald-700 font-bold">Gratis (Rp 0)</span>
                                        ) : sc.is_override ? (
                                          <div className="flex items-center gap-1.5">
                                            <span className="line-through text-stone-400">
                                              Rp {(sc.original_unit_price || 0).toLocaleString('id-ID')}
                                            </span>
                                            <span className="font-bold text-amber-800">
                                              Rp {sc.unit_price.toLocaleString('id-ID')} / unit
                                            </span>
                                            <span className="text-stone-500 font-sans italic truncate max-w-[150px]">
                                              ({sc.override_reason})
                                            </span>
                                          </div>
                                        ) : (
                                          <span>Rp {sc.unit_price.toLocaleString('id-ID')} / unit</span>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      {/* Quantity Stepper */}
                                      <div className="flex items-center border border-stone-300 rounded-lg bg-white overflow-hidden shadow-2xs">
                                        <button
                                          type="button"
                                          disabled={sc.quantity <= 1 || isSingleOccurrence}
                                          onClick={() => handleUpdateStayChargeQty(roomIdx, sc.id, sc.quantity - 1)}
                                          className="px-2 py-1 text-stone-600 hover:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed font-bold text-xs"
                                        >
                                          -
                                        </button>
                                        <span className="w-7 text-center text-xs font-semibold font-mono">{sc.quantity}</span>
                                        <button
                                          type="button"
                                          disabled={isSingleOccurrence}
                                          onClick={() => handleUpdateStayChargeQty(roomIdx, sc.id, sc.quantity + 1)}
                                          className="px-2 py-1 text-stone-600 hover:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed font-bold text-xs"
                                        >
                                          +
                                        </button>
                                      </div>

                                      <span className="font-mono font-bold text-stone-900 text-right min-w-[75px]">
                                        Rp {sc.amount.toLocaleString('id-ID')}
                                      </span>

                                      {/* Controlled Override Action */}
                                      {!sc.is_manual && !isFree && (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleStayChargeOverride(roomIdx, sc.id)}
                                          className="p-1 text-stone-400 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                                          title="Override Harga"
                                        >
                                          ⚙️
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() => handleRemoveStayChargeFromRoom(roomIdx, sc.id)}
                                        className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                        title="Hapus item"
                                      >
                                        ✕
                                      </button>
                                    </div>
                                  </div>

                                  {/* Override Panel */}
                                  {sc.isOverrideOpen && !sc.is_manual && (
                                    <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2 text-xs animate-in fade-in">
                                      <div className="flex items-center justify-between text-[11px] font-bold text-amber-900">
                                        <span>⚙️ Override Harga</span>
                                        <span className="font-mono text-stone-500 font-normal">
                                          Master: Rp {(sc.original_unit_price ?? sc.unit_price).toLocaleString('id-ID')}
                                        </span>
                                      </div>
                                      <div className="grid grid-cols-2 gap-2">
                                        <div>
                                          <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">
                                            Harga Override (Rp) *
                                          </label>
                                          <input
                                            type="number"
                                            min={0}
                                            step={1000}
                                            defaultValue={sc.is_override ? sc.unit_price : (sc.original_unit_price ?? sc.unit_price)}
                                            id={`override-price-${sc.id}`}
                                            className="w-full px-2 py-1 bg-white border border-amber-300 rounded font-mono font-bold text-xs"
                                          />
                                        </div>
                                        <div>
                                          <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">
                                            Alasan Override *
                                          </label>
                                          <input
                                            type="text"
                                            defaultValue={sc.override_reason || ''}
                                            id={`override-reason-${sc.id}`}
                                            placeholder="Contoh: Diskon khusus, GM approve..."
                                            className="w-full px-2 py-1 bg-white border border-amber-300 rounded text-xs"
                                          />
                                        </div>
                                      </div>
                                      <div className="flex items-center justify-end gap-1.5 pt-1">
                                        {sc.is_override && (
                                          <button
                                            type="button"
                                            onClick={() => handleResetStayChargeOverride(roomIdx, sc.id)}
                                            className="px-2 py-1 text-stone-600 hover:bg-stone-200 text-[11px] rounded font-semibold cursor-pointer"
                                          >
                                            Reset ke Master
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => handleToggleStayChargeOverride(roomIdx, sc.id)}
                                          className="px-2 py-1 text-stone-600 hover:bg-stone-200 text-[11px] rounded font-semibold cursor-pointer"
                                        >
                                          Batal
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const priceInput = document.getElementById(`override-price-${sc.id}`) as HTMLInputElement;
                                            const reasonInput = document.getElementById(`override-reason-${sc.id}`) as HTMLInputElement;
                                            const newPrice = Number(priceInput?.value || 0);
                                            const newReason = reasonInput?.value || '';
                                            handleSaveStayChargeOverride(roomIdx, sc.id, newPrice, newReason);
                                          }}
                                          className="px-2.5 py-1 bg-amber-800 hover:bg-amber-900 text-white text-[11px] font-bold rounded cursor-pointer"
                                        >
                                          Simpan
                                        </button>
                                      </div>
                                    </div>
                                  )}

                                  {/* Manual Input Panel */}
                                  {sc.is_manual && (
                                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-stone-200">
                                      <div>
                                        <label className="block text-[10px] font-semibold text-purple-900 mb-0.5">
                                          Nominal Manual (Rp) *
                                        </label>
                                        <input
                                          type="number"
                                          min={0}
                                          step={1000}
                                          value={sc.unit_price}
                                          onChange={e => handleUpdateManualStayCharge(roomIdx, sc.id, Number(e.target.value))}
                                          placeholder="Nominal..."
                                          className="w-full px-2 py-1 bg-white border border-purple-300 rounded font-mono font-bold text-xs"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-semibold text-purple-900 mb-0.5">
                                          Keterangan / Alasan *
                                        </label>
                                        <input
                                          type="text"
                                          value={sc.notes || ''}
                                          onChange={e => handleUpdateManualStayCharge(roomIdx, sc.id, sc.unit_price, e.target.value)}
                                          placeholder="Contoh: Pecah gelas, dll..."
                                          className="w-full px-2 py-1 bg-white border border-purple-300 rounded text-xs"
                                        />
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={handleAddRoom}
                  className="w-full py-3 border-2 border-dashed border-emerald-700/40 hover:border-emerald-700 bg-emerald-50/50 hover:bg-emerald-50 text-emerald-900 rounded-2xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  + Tambah Kamar ({roomsList.length + 1})
                </button>
              </div>

              {/* SEKSI 8: PEMBAYARAN & BUKTI BAYAR */}
              <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-xs space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-950 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-700"></span>
                  5. Pembayaran & Bukti Bayar
                </h3>

                {/* Payment Responsibility Selector (OTA only) */}
                {channelType === 'OTA' && (
                  <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 space-y-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                      Skema Pembayaran OTA
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handlePaymentResponsibilityChange('HOTEL_COLLECT')}
                        className={'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer flex items-center justify-center gap-2 ' + (
                          paymentResponsibility === 'HOTEL_COLLECT'
                            ? 'bg-emerald-800 text-white border-emerald-900'
                            : 'bg-white text-stone-600 border-amber-300 hover:bg-amber-50'
                        )}
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.055 11H5m2 0h2m2 0h2m2 0h2m2 0h1.945M5 3.6L1.945 9H22.055L19 3.6zM9 21h6m-6 0v-3.3m6 3v-3.3" /></svg> Hotel Collect — Tamu bayar ke hotel
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePaymentResponsibilityChange('OTA_COLLECT')}
                        className={'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer flex items-center justify-center gap-2 ' + (
                          paymentResponsibility === 'OTA_COLLECT'
                            ? 'bg-amber-700 text-white border-amber-800'
                            : 'bg-white text-stone-600 border-amber-300 hover:bg-amber-50'
                        )}
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H12M3 12a9 9 0 019-9m-9 9h9m9 0a9 9 0 01-9 9m9-9H12" /></svg> OTA Collect — Tamu sudah bayar ke OTA
                      </button>
                    </div>
                    {paymentResponsibility === 'OTA_COLLECT' && (
                      <p className="text-[11px] text-amber-800 font-medium">
                        <svg className="w-4 h-4 inline-block mr-1 align-[-2px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H12M3 12a9 9 0 019-9m-9 9h9m9 0a9 9 0 01-9 9m9-9H12" /></svg>
                        Tamu sudah membayar seluruh tagihan ke {selectedOtaSourceName || 'OTA'}.
                        {grandTotal > 0 && (
                          <span> Total tagihan hotel: <strong>Rp {grandTotal.toLocaleString('id-ID')}</strong> dibayar oleh OTA.</span>
                        )}
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label htmlFor="quick-booking-payment-mode" className="block text-xs font-semibold text-stone-700 mb-1">
                    Pilihan Pembayaran
                  </label>
                  <select id="quick-booking-payment-mode" value={effectivePaymentMode} disabled={otaCollect}
                    onChange={event => handlePaymentModeChange(event.target.value as QuickBookingPaymentMode)}
                    className="w-full text-xs px-3.5 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none">
                    {QUICK_BOOKING_PAYMENT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  {effectivePaymentMode === 'ADVANCE_PAYMENT' && <p className="mt-2 text-[11px] text-stone-600">
                    Uang muka dicatat terpisah. Sisa tagihan berkurang setelah uang muka digunakan untuk membayar tagihan.
                  </p>}
                  {effectivePaymentMode === 'UNPAID' && !otaCollect && <p className="mt-2 text-[11px] text-stone-600">
                    Reservasi dibuat tanpa penerimaan pembayaran. Sisa tagihan tetap terbuka.
                  </p>}
                </div>

                {/* Hotel payment fields are hidden for UNPAID and OTA vouchers. */}
                {!otaCollect && effectivePaymentMode !== 'UNPAID' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {(effectivePaymentMode === 'ADVANCE_PAYMENT' || getFieldMode('payment_method') !== 'HIDDEN') && (
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Metode Pembayaran
                        {(effectivePaymentMode === 'ADVANCE_PAYMENT' || getFieldMode('payment_method') === 'REQUIRED') && (
                          <span className="text-rose-500">*</span>
                        )}
                        {effectivePaymentMode !== 'ADVANCE_PAYMENT' && getFieldMode('payment_method') === 'OPTIONAL' && (
                          <span className="text-stone-400 font-normal ml-1">(opsional)</span>
                        )}
                      </label>
                      <select
                        value={paymentMethod}
                        onChange={e => setPaymentMethod(e.target.value as any)}
                        required={effectivePaymentMode === 'ADVANCE_PAYMENT' || getFieldMode('payment_method') === 'REQUIRED'}
                        className="w-full text-xs px-3.5 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white outline-none"
                      >
                        <option value="">— Pilih Metode Pembayaran —</option>
                        <option value="CASH">💵 Tunai (Cash)</option>
                        <option value="TRANSFER">🏦 Transfer Bank</option>
                        <option value="QRIS">📱 QRIS / E-Wallet</option>
                        <option value="DEBIT_CARD">💳 Kartu Debit</option>
                        <option value="CREDIT_CARD">💳 Kartu Kredit</option>
                      </select>
                    </div>
                  )}

                  {(effectivePaymentMode === 'ADVANCE_PAYMENT' || getFieldMode('payment_amount') !== 'HIDDEN') && (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-stone-700">
                          {effectivePaymentMode === 'ADVANCE_PAYMENT' ? 'Nominal Uang Muka (DP)' : 'Nominal Bayar Tagihan'}
                          {(effectivePaymentMode === 'ADVANCE_PAYMENT' || getFieldMode('payment_amount') === 'REQUIRED') && (
                            <span className="text-rose-500">*</span>
                          )}
                          {effectivePaymentMode !== 'ADVANCE_PAYMENT' && getFieldMode('payment_amount') === 'OPTIONAL' && (
                            <span className="text-stone-400 font-normal ml-1">(opsional)</span>
                          )}
                        </label>
                      </div>
                      <input
                        type="number"
                        required={effectivePaymentMode === 'ADVANCE_PAYMENT' || getFieldMode('payment_amount') === 'REQUIRED'}
                        min={effectivePaymentMode === 'ADVANCE_PAYMENT' ? 1 : 0}
                        step="1"
                        value={effectivePaymentMode === 'ADVANCE_PAYMENT' ? advanceAmount : amountPaid}
                        onChange={e => {
                          if (effectivePaymentMode === 'ADVANCE_PAYMENT') setAdvanceAmount(Number(e.target.value));
                          else { isPaymentTouchedRef.current = true; setAmountPaid(Number(e.target.value)); }
                        }}
                        className="w-full text-xs px-3.5 py-2.5 bg-stone-50 border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white outline-none font-mono font-bold text-emerald-950"
                      />
                    </div>
                  )}

                  {getFieldMode('payment_evidence') !== 'HIDDEN' && (
                  <div className="sm:col-span-2">
                    {(() => {
                      const _evMode = getFieldMode('payment_evidence');
                      const _evRequired = _evMode === 'REQUIRED' && cashNow > 0;
                      return (
                        <label className="block text-xs font-semibold text-stone-700 mb-1">
                          Upload Bukti Pembayaran{' '}
                          {_evRequired ? (
                            <span className="text-rose-500">*</span>
                          ) : (
                            <span className="text-stone-400 font-normal">(opsional)</span>
                          )}
                          {cashNow > 0 && String(paymentMethod).toUpperCase() === 'CASH' && _evMode === 'REQUIRED' && (
                            <span className="text-stone-500 font-normal ml-1 text-[10px]">— Foto uang tunai yang diterima</span>
                          )}
                        </label>
                      );
                    })()}
                    <input
                      type="file"
                      key={channelType + effectivePaymentMode + paymentResponsibility}
                      required={false}
                      accept="image/jpeg,image/png,application/pdf"
                      onChange={handleBuktiBayarChange}
                      className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl outline-none file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-800 file:text-white hover:file:bg-emerald-700 cursor-pointer"
                    />
                    {buktiBayarFile && (
                      <div className="mt-2.5 p-3 bg-white rounded-xl border border-emerald-300 flex items-start gap-3 shadow-2xs">
                        {buktiBayarFile.type.startsWith('image/') ? (
                          <div className="w-14 h-14 rounded-lg border border-stone-200 overflow-hidden shrink-0 bg-stone-100">
                            <img
                              src={URL.createObjectURL(buktiBayarFile)}
                              alt="Preview Bukti Bayar"
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ) : (
                          <div className="w-14 h-14 rounded-lg bg-rose-50 border border-rose-200 flex flex-col items-center justify-center text-rose-700 font-bold shrink-0">
                            <span className="text-base">📄</span>
                            <span className="text-[9px]">PDF</span>
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 inline-block mb-1">
                            ✓ Bukti Bayar Terpilih
                          </span>
                          <p className="text-xs font-semibold text-stone-800 truncate" title={buktiBayarFile.name}>
                            {buktiBayarFile.name}
                          </p>
                          <p className="text-[10px] text-stone-500">{(buktiBayarFile.size / 1024).toFixed(1)} KB</p>
                          <button
                            type="button"
                            onClick={() => setBuktiBayarFile(null)}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800 underline mt-1 cursor-pointer block"
                          >
                            Hapus File
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  )}
                </div>
                )}

                {channelType === 'OTA' && paymentResponsibility === 'OTA_COLLECT' && (
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Upload Voucher / Bukti Booking OTA{' '}
                      <span className="text-rose-500">*</span>
                      <span className="text-stone-500 font-normal ml-1 text-[10px]">
                        — Screenshot voucher atau bukti booking yang diterbitkan OTA
                      </span>
                    </label>
                    <input
                      type="file"
                      key={channelType + effectivePaymentMode + paymentResponsibility}
                      required={false}
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={handleBuktiBayarChange}
                      className="w-full text-xs px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl outline-none file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-800 file:text-white hover:file:bg-emerald-700 cursor-pointer"
                    />
                    {buktiBayarFile && (
                      <div className="mt-2.5 p-3 bg-white rounded-xl border border-emerald-300 flex items-start gap-3 shadow-2xs">
                        {buktiBayarFile.type.startsWith('image/') ? (
                          <div className="w-14 h-14 rounded-lg border border-stone-200 overflow-hidden shrink-0 bg-stone-100">
                            <img
                              src={URL.createObjectURL(buktiBayarFile)}
                              alt="Preview Voucher OTA"
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ) : (
                          <div className="w-14 h-14 rounded-lg bg-rose-50 border border-rose-200 flex flex-col items-center justify-center text-rose-700 font-bold shrink-0">
                            <span className="text-base">📄</span>
                            <span className="text-[9px]">PDF</span>
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 inline-block mb-1">
                            ✓ Voucher OTA Terpilih
                          </span>
                          <p className="text-xs font-semibold text-stone-800 truncate" title={buktiBayarFile.name}>
                            {buktiBayarFile.name}
                          </p>
                          <p className="text-[10px] text-stone-500">{(buktiBayarFile.size / 1024).toFixed(1)} KB</p>
                          <button
                            type="button"
                            onClick={() => setBuktiBayarFile(null)}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800 underline mt-1 cursor-pointer block"
                          >
                            Hapus File
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {/* OTA_COLLECT info panel — shown only for OTA + OTA_COLLECT */}
                {channelType === 'OTA' && paymentResponsibility === 'OTA_COLLECT' && (
                  <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-200 space-y-1">
                    <p className="text-[12px] font-bold text-emerald-900 flex items-center gap-1.5">
                      <svg className="w-4 h-4 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      Skema OTA Collect Aktif
                    </p>
                    <p className="text-[11px] text-emerald-800">
                      Tamu telah membayar seluruh tagihan ke {selectedOtaSourceName || 'OTA'}.
                    </p>
                    {grandTotal > 0 && (
                      <p className="text-[11px] text-emerald-800">
                        Total tagihan hotel: <strong>Rp {grandTotal.toLocaleString('id-ID')}</strong> — dibayar oleh OTA, tidak ada pembayaran hotel.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right 30% Sticky Financial Summary & Gate Indicator */}
            <div className="lg:col-span-4 p-6 bg-stone-50/90 flex flex-col justify-between space-y-6 overflow-y-auto">
              <div inert={submitting || requestLocked} className="space-y-5">
                <div className="p-4 bg-white rounded-2xl border border-stone-200 shadow-xs space-y-3">
                  <div className="flex items-center justify-between border-b border-stone-100 pb-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-stone-700">
                      Ringkasan Finansial
                    </h4>
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-100 text-emerald-900 rounded-full">
                      {roomsList.length} Kamar
                    </span>
                  </div>

                  <div className="space-y-2 text-xs">
                    {roomCalculations.map((c, i) => (
                      <div key={i} className="flex justify-between text-stone-700 py-0.5 border-b border-stone-50">
                        <span>
                          <strong>{c.roomLabel}:</strong> {c.roomNumber} ({c.roomTypeName})
                        </span>
                        <span className="font-mono font-semibold">
                          Rp {c.roomCharge.toLocaleString('id-ID')}
                        </span>
                      </div>
                    ))}

                    {roomsList.map((draft, roomIdx) => {
                      const roomPrefix = roomsList.length > 1 ? `Kamar ${roomIdx + 1}: ` : '';
                      const extraBf = Math.max(0, Math.round(Number(draft.breakfastPackageMeta?.extra_charge_total || 0)));
                      const extraBfPax = Number(draft.breakfastPackageMeta?.extra_adults || 0) + Number(draft.breakfastPackageMeta?.extra_children || 0);
                      return (
                        <React.Fragment key={`sc-group-${draft.id || roomIdx}`}>
                          {draft.stayCharges.map((sc) => (
                            <div key={`sc-${draft.id}-${sc.id}`} className="flex justify-between text-stone-600 py-0.5">
                              <span>
                                {roomPrefix}{sc.description}
                                {sc.quantity > 1 && !String(sc.description).includes(`${sc.quantity}`) ? ` (${sc.quantity}x)` : ''}
                              </span>
                              <span className="font-mono font-semibold">
                                Rp {Math.round(Number(sc.amount || 0)).toLocaleString('id-ID')}
                              </span>
                            </div>
                          ))}
                          {extraBf > 0 && (
                            <div key={`bf-${draft.id || roomIdx}`} className="flex justify-between text-stone-600 py-0.5">
                              <span>
                                {roomPrefix}Tambahan Paket Sarapan
                                {extraBfPax > 0 ? ` (${extraBfPax} Pax)` : ''}
                              </span>
                              <span className="font-mono font-semibold">
                                Rp {extraBf.toLocaleString('id-ID')}
                              </span>
                            </div>
                          )}
                        </React.Fragment>
                      );
                    })}

                    <div className="flex justify-between text-stone-800 font-medium pt-1 border-t border-stone-100">
                      <span>Gross Total</span>
                      <span className="font-mono font-semibold">Rp {grossBookingTotal.toLocaleString('id-ID')}</span>
                    </div>

                    <div className="p-2.5 bg-stone-50 rounded-xl border border-stone-200 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                          Diskon Keseluruhan
                        </span>
                        <div className="flex gap-1 p-0.5 bg-stone-200/70 rounded-md text-[10px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setGlobalDiscountType('NOMINAL')}
                            className={'px-2 py-0.5 rounded transition cursor-pointer ' + (
                              globalDiscountType === 'NOMINAL' ? 'bg-white text-stone-900 shadow-2xs font-bold' : 'text-stone-600'
                            )}
                          >
                            Nominal (Rp)
                          </button>
                          <button
                            type="button"
                            onClick={() => setGlobalDiscountType('PERCENT')}
                            className={'px-2 py-0.5 rounded transition cursor-pointer ' + (
                              globalDiscountType === 'PERCENT' ? 'bg-white text-stone-900 shadow-2xs font-bold' : 'text-stone-600'
                            )}
                          >
                            Persentase (%)
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">
                            Nilai Diskon ({globalDiscountType === 'PERCENT' ? '%' : 'Rp'})
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={globalDiscountType === 'PERCENT' ? 100 : undefined}
                            value={globalDiscountValue}
                            onChange={e => setGlobalDiscountValue(Number(e.target.value))}
                            className="w-full text-xs px-2.5 py-1.5 bg-white border border-stone-300 rounded-lg font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">
                            Alasan Diskon{globalDiscountAmount > 0 ? ' *' : ''}
                          </label>
                          <input
                            type="text"
                            value={globalDiscountReason}
                            onChange={e => setGlobalDiscountReason(e.target.value)}
                            placeholder="Contoh: Promo Direct Booking..."
                            className="w-full text-xs px-2.5 py-1.5 bg-white border border-stone-300 rounded-lg"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-between text-emerald-800 font-medium">
                      <span>Total Diskon</span>
                      <span className="font-mono font-semibold">-Rp {globalDiscountAmount.toLocaleString('id-ID')}</span>
                    </div>

                    <div className="border-t border-stone-200 pt-2 flex justify-between text-stone-900 font-bold text-sm">
                      <span>Grand Total</span>
                      <span className="font-mono text-emerald-950">Rp {grandTotal.toLocaleString('id-ID')}</span>
                    </div>

                    <div className="flex justify-between text-stone-600 pt-1">
                      <span>Jumlah Dibayar</span>
                      <span className="font-mono font-semibold text-emerald-800">
                        Rp {paymentSummary.ordinaryPaid.toLocaleString('id-ID')}
                      </span>
                    </div>

                    {effectivePaymentMode === 'ADVANCE_PAYMENT' && <div className="flex justify-between text-stone-600">
                      <span>Uang Muka Diterima</span>
                      <span className="font-mono font-semibold text-emerald-800">Rp {paymentSummary.advanceReceived.toLocaleString('id-ID')}</span>
                    </div>}
                    <div className="flex justify-between text-stone-600">
                      <span>Sisa Tagihan</span>
                      <span className={'font-mono font-bold ' + (remainingBill > 0 ? 'text-amber-800' : 'text-emerald-800')}>
                        Rp {remainingBill.toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Special Requests */}
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Catatan / Special Requests
                  </label>
                  <textarea
                    rows={2}
                    value={specialRequests}
                    onChange={e => setSpecialRequests(e.target.value)}
                    placeholder="Contoh: Permintaan lantai atas, connecting room..."
                    className="w-full text-xs p-3 bg-white border border-stone-300 rounded-xl focus:ring-2 focus:ring-emerald-600 outline-none"
                  />
                </div>

                {/* Validation Gate Checklist */}
                <div className="p-4 bg-white rounded-2xl border border-stone-200 text-xs space-y-2">
                  <h5 className="font-bold text-stone-800 text-[11px] uppercase tracking-wider">
                    Kelayakan Reservasi (Gate Check)
                  </h5>
                  {rulesLoading ? (
                    <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                      <svg className="animate-spin w-3 h-3" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                      </svg>
                      <span className="font-semibold">Memuat konfigurasi Front Office...</span>
                    </div>
                  ) : rulesLoadError ? (
                    <div className="p-2.5 bg-rose-50 rounded-xl border border-rose-200 text-rose-900 text-xs">
                      <span className="font-semibold">Konfigurasi Front Office gagal dimuat</span>
                      <p className="text-[11px] mt-1 text-rose-700">{rulesLoadError}</p>
                    </div>
                  ) : isValid ? (
                    <div className="p-2.5 bg-emerald-50 rounded-xl border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
                      <span className="font-semibold">Semua dokumen & data wajib lengkap ({roomsList.length} kamar).</span>
                    </div>
                  ) : (
                    <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-rose-900 text-xs space-y-1">
                      <p className="font-semibold text-rose-800">Harap lengkapi:</p>
                      <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-700">
                        {validationIssues.map((issue, idx) => (
                          <li key={idx}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-4 mt-6 border-t border-stone-200 shrink-0">
                {requestLocked && !submitting && <p role="status" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
                  {errorMsg || 'Pengiriman belum selesai.'} Isian dikunci agar pengiriman yang sama dapat diperiksa dengan aman.
                </p>}
                <button
                  type="button"
                  disabled={submitting || completedRef.current || (requestLocked ? attemptRef.current?.propertyId !== propertyId : (!isValid || rulesLoading || !!rulesLoadError))}
                  onClick={handleSubmit}
                  className="w-full py-3 px-4 bg-emerald-800 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  {submitting ? (
                    <>
                      <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                      </svg>
                      Memproses Booking ({roomsList.length} Kamar)...
                    </>
                  ) : (
                    completedRef.current ? 'Reservasi Berhasil Dibuat' : requestLocked ? 'Coba Lagi — Periksa Pengiriman' : 'Buat Reservasi (' + roomsList.length + ' Kamar)'
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-stone-200 hover:bg-stone-300 text-stone-700 rounded-xl font-semibold text-xs transition-colors cursor-pointer"
                >
                  {requestLocked ? 'Tutup Sementara' : 'Batal'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* OCR Identity Extraction Review Modal */}
      <IdentityExtractionModal
        isOpen={isIdentityModalOpen}
        onClose={() => { setIsIdentityModalOpen(false); setIdentityModalMode('UPLOAD'); }}
        guestName={guestName}
        guestPhone={guestPhone}
        guestId={selectedCrmGuest?.id}
        propertyId={propertyId}
        onScanSuccess={handleIdentityConfirmed}
        onIdentityConfirmed={handleIdentityConfirmed}
        mode={identityModalMode}
        initialIdentityData={initialIdentityDataForModal}
      />

      {/* OTA Sources Master Manager Modal */}
      <OtaSourceManagerModal
        isOpen={isOtaModalOpen}
        onClose={() => setIsOtaModalOpen(false)}
        propertyId={propertyId}
        onSourceUpdated={loadInitialData}
      />

      {/* Duplicate Candidate Warning Modal */}
      {showDuplicateModal && duplicateCandidates.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-amber-300 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in duration-150">
            <div className="p-4 bg-amber-500 text-white flex items-center gap-2">
              <span className="text-xl">⚠️</span>
              <h4 className="text-sm font-bold">Data Tamu Serupa Ditemukan di CRM</h4>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-stone-600">
                Sistem menemukan tamu terdaftar dengan data yang serupa. Pilih untuk menautkan reservasi ke profil tamu terdaftar atau tetap lanjutkan membuat tamu baru.
              </p>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {duplicateCandidates.map((cand) => (
                  <div key={cand.id} className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-stone-900 text-sm">{cand.full_name}</span>
                        {cand.guest_code && (
                          <span className="text-[10px] px-1.5 py-0.2 bg-stone-200 text-stone-700 font-mono rounded font-medium">
                            {cand.guest_code}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-semibold">
                        {cand.match_reason}
                      </span>
                    </div>
                    <div className="text-stone-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      {cand.phone && <span>HP: <strong className="text-stone-700 font-mono">{cand.phone}</strong></span>}
                      {cand.identity_number && <span>NIK: <strong className="text-stone-700 font-mono">{cand.identity_number}</strong></span>}
                    </div>
                    <div className="text-[11px] text-stone-500 flex gap-2 pt-1 border-t border-stone-200/60">
                      <span>Total Stay: <strong>{cand.visit_count ?? 0}x</strong></span>
                      {cand.last_stay && <span>Stay Terakhir: <strong>{cand.last_stay.slice(0, 10)}</strong></span>}
                    </div>
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectGuest(cand as any);
                          setShowDuplicateModal(false);
                          setDuplicateCandidates([]);
                        }}
                        className="px-3 py-1.5 bg-[#1E392A] hover:bg-[#162a1f] text-white font-semibold rounded-lg text-xs transition-colors"
                      >
                        ✓ Gunakan Tamu Terdaftar Ini
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="p-4 bg-stone-50 border-t border-stone-200 flex justify-between items-center">
              <button
                type="button"
                onClick={() => {
                  setShowDuplicateModal(false);
                }}
                className="px-3.5 py-2 text-stone-600 hover:text-stone-800 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  setDuplicateBypassed(true);
                  setShowDuplicateModal(false);
                  setDuplicateCandidates([]);
                }}
                className="px-4 py-2 bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-semibold rounded-xl transition-colors"
              >
                Tetap Buat Sebagai Tamu Baru →
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
