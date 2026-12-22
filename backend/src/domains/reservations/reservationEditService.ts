import { Pool, PoolClient } from 'pg';
import { addDays, calculatePriceQuote, createReservationRateSnapshots, toHotelDateString } from '../pricing/pricingService';
import { normalizeQuoteToCommercialRoomGross } from '../pricing/bookingPricingAuthority';
import { validateEvidenceUpload, saveEvidenceFile, deleteEvidenceFile } from '../payments/evidenceStorageService';
import { createPaymentInTransaction } from '../payments/paymentDomainService';
import { syncPrimaryGuestFromReservation, normalizePhone, normalizeDigitsOnly, assertGuestBelongsToProperty, writeGuestAudit } from '../guests/guestService';
import { validateDayUseInterval } from '../../utils/dayUseInterval';
import { DEFAULT_PROPERTY_TIMEZONE, resolvePropertyTimezone } from '../../utils/propertyTimezone';
import { assertNoApprovedComplimentaryForMutation } from './complimentaryMutationGuard';
import { requirePrimaryGuestIdentity } from './reservationEditIdentityGuard';
import { recalculateReservationFinancials } from '../stayCharges/stayChargesService';
import { projectFolioEntryToTransaction } from '../transactions/transactionService';
import {
  normalizeBreakfastSelectionItems,
  normalizeBreakfastPackageMeta,
  syncReservationBreakfastInventoryDeduction,
  syncReservationExtraBreakfastFolio
} from './breakfastPackageService';

export interface ReservationEditPayload {
  property_id?: number;
  guest_name?: string;
  guest_phone?: string;
  guest_segment?: string;
  booker_name?: string;
  booker_phone?: string;
  referral?: string;
  notes?: string;
  adults?: number;
  children?: number;
  room_id?: number | null;
  room_type_id?: number;
  rate_plan_id?: number | null;
  check_in?: string;
  check_out?: string;
  stay_type?: 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT';
  check_in_time?: string;
  check_out_time?: string;
  ota_source_id?: number | null;
  guest_id?: number;
  booker_guest_id?: number;
  actor?: string;
  allow_checked_in?: boolean;
  is_manual_override?: boolean;
  manual_override_price?: number;
  manual_override_reason?: string;
  discount_type?: string;
  discount_value?: number;
  discount_percent?: number;
  discount_amount?: number;
  discount_reason?: string;
  booking_source?: string;
  payment_responsibility?: string;
  /**
   * UI helper flag (RE-F01): set when the payload was produced by the edit
   * modal WITHOUT the operator explicitly choosing a rate plan in this
   * session — i.e. the plan value in `rate_plan_id` is merely the
   * reservation's original plan echoed back by the form (possibly re-
   * selected by the compatibility effect). When true, the server resolves
   * `rate_plan_id` to the reservation's current plan so that a catalog
   * quote for the same plan cannot trigger a hidden reprice. The UI only
   * omits this flag when the operator actually picked a different plan.
   */
  preserve_rate_plan?: boolean;
  breakfast_items?: Array<{ product_id: number; name: string; quantity: number }> | null;
  breakfast_package_meta?: unknown;
  apply_rate_plan_to_group?: boolean;
}

export interface ReservationEditAvailability {
  property_id: number;
  check_in: string;
  check_out: string;
  stay_type: 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT';
  room_types: Array<{
    id: number;
    code: string;
    name: string;
    rooms: Array<{
      id: number;
      room_number: string;
      floor: string | null;
      name: string | null;
    }>;
  }>;
}

export type BookingCreateAvailability = ReservationEditAvailability;

export interface BookingCreateAvailabilityInput {
  propertyId: number;
  checkIn: string;
  checkOut?: string | null;
  stayType?: 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT';
  startAt?: string | null;
  endAt?: string | null;
}

/** Must stay aligned with findActiveRoomOverlap() in index.ts. */
export const CREATE_AVAILABILITY_DAY_USE_BUFFER_MINUTES = 60;

// ============================================================================
// SHARED CANONICAL EDIT RESULT (returned by internal applyReservationEdit)
// ============================================================================

interface CanonicalEditResult {
  reservation: any;
  old_total_price: number;
  new_total_price: number;
  price_difference: number;
  quoted_total_price: number;
  quoted_price_difference: number;
  current_row: any;
  property_id: number;
  booking_id: number;
}

function normalizeHotelDate(value: unknown): string {
  if (value instanceof Date) return toHotelDateString(value);
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : toHotelDateString(new Date(String(value)));
}

function isValidHotelDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Read-only selector projection for BOOKED reservation edits. This uses the
 * same half-open room-overlap predicate as preview/save and excludes only the
 * reservation currently being edited.
 */
export async function getReservationEditAvailability(
  pool: Pool,
  reservationId: number,
  propertyId: number,
  checkIn: string,
  checkOut: string,
  stayType: 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT' = 'OVERNIGHT',
  allowCheckedIn: boolean = false
): Promise<ReservationEditAvailability> {
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    const err: any = new Error('ID reservasi tidak valid.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    const err: any = new Error('property_id tidak valid.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  if (!['OVERNIGHT', 'DAY_USE', 'TRANSIT'].includes(stayType) || !isValidHotelDate(checkIn) || !isValidHotelDate(checkOut)) {
    const err: any = new Error('Tanggal atau tipe menginap tidak valid.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const effectiveCheckOut = stayType === 'DAY_USE' && checkIn === checkOut
    ? addDays(checkIn, 1)
    : checkOut;
  if (!checkIn || !effectiveCheckOut || checkIn >= effectiveCheckOut) {
    const err: any = new Error('Rentang tanggal menginap tidak valid.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const reservation = await pool.query(
    `SELECT r.id, r.status, b.property_id
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1`,
    [reservationId]
  );
  if (reservation.rows.length === 0) {
    const err: any = new Error(`Reservasi #${reservationId} tidak ditemukan.`);
    err.statusCode = 404;
    err.code = 'RESERVATION_NOT_FOUND';
    throw err;
  }
  if (Number(reservation.rows[0].property_id) !== propertyId) {
    const err: any = new Error(`Reservasi #${reservationId} bukan milik properti #${propertyId}`);
    err.statusCode = 403;
    err.code = 'PROPERTY_MISMATCH';
    throw err;
  }
  const resStatusUpper = String(reservation.rows[0].status || '').toUpperCase();
  const allowedStatuses = allowCheckedIn ? ['BOOKED', 'CHECKED_IN'] : ['BOOKED'];
  if (!allowedStatuses.includes(resStatusUpper)) {
    const err: any = new Error('Pemilihan kamar untuk edit hanya tersedia untuk reservasi BOOKED.');
    err.statusCode = 409;
    err.code = 'BOOKED_RESERVATION_REQUIRED';
    throw err;
  }

  const result = await pool.query(
    `SELECT rt.id AS room_type_id, rt.code AS room_type_code, rt.name AS room_type_name,
            r.id AS room_id, r.room_number, r.floor, r.name AS room_name
     FROM room_types rt
     JOIN rooms r ON r.room_type_id = rt.id
     WHERE rt.property_id = $1
       AND rt.is_active = TRUE
       AND COALESCE(r.is_active, TRUE) = TRUE
       AND UPPER(COALESCE(r.status, 'READY')) NOT IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')
       AND NOT EXISTS (
         SELECT 1
         FROM room_operational_blocks rob
         WHERE rob.room_id = r.id
           AND rob.property_id = $1
           AND rob.status = 'ACTIVE'
           AND rob.start_date < $3::date
           AND rob.end_date > $2::date
       )
       AND NOT EXISTS (
         SELECT 1
         FROM reservations conflict
         WHERE conflict.room_id = r.id
           AND conflict.id <> $4
           AND conflict.status IN ('BOOKED', 'CHECKED_IN', 'GUARANTEED', 'CONFIRMED')
           AND conflict.check_in < $3::date
           AND conflict.check_out > $2::date
       )
     ORDER BY rt.display_order, rt.id, r.room_number`,
    [propertyId, checkIn, effectiveCheckOut, reservationId]
  );

  const roomTypes = new Map<number, ReservationEditAvailability['room_types'][number]>();
  for (const row of result.rows) {
    const roomTypeId = Number(row.room_type_id);
    let roomType = roomTypes.get(roomTypeId);
    if (!roomType) {
      roomType = { id: roomTypeId, code: row.room_type_code, name: row.room_type_name, rooms: [] };
      roomTypes.set(roomTypeId, roomType);
    }
    roomType.rooms.push({
      id: Number(row.room_id),
      room_number: String(row.room_number),
      floor: row.floor === null || row.floor === undefined ? null : String(row.floor),
      name: row.room_name || null
    });
  }

  return {
    property_id: propertyId,
    check_in: checkIn,
    check_out: effectiveCheckOut,
    stay_type: stayType,
    room_types: [...roomTypes.values()]
  };
}

function groupEligibleRooms(
  rows: Array<{
    room_type_id: unknown;
    room_type_code: unknown;
    room_type_name: unknown;
    room_id: unknown;
    room_number: unknown;
    floor: unknown;
    room_name: unknown;
  }>
): BookingCreateAvailability['room_types'] {
  const roomTypes = new Map<number, BookingCreateAvailability['room_types'][number]>();
  for (const row of rows) {
    const roomTypeId = Number(row.room_type_id);
    let roomType = roomTypes.get(roomTypeId);
    if (!roomType) {
      roomType = { id: roomTypeId, code: String(row.room_type_code), name: String(row.room_type_name), rooms: [] };
      roomTypes.set(roomTypeId, roomType);
    }
    roomType.rooms.push({
      id: Number(row.room_id),
      room_number: String(row.room_number),
      floor: row.floor === null || row.floor === undefined ? null : String(row.floor),
      name: row.room_name ? String(row.room_name) : null
    });
  }
  return [...roomTypes.values()];
}

function throwAvailabilityValidation(message: string, code = 'VALIDATION_ERROR', statusCode = 400): never {
  const err: any = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  throw err;
}

/**
 * Read-only physical-room selector for Quick Booking create.
 * Reuses Room Master + operational-block filters from edit-availability.
 * Reservation overlap predicates must match findActiveRoomOverlap() (create submit).
 */
export async function getBookingCreateAvailability(
  pool: Pool,
  input: BookingCreateAvailabilityInput
): Promise<BookingCreateAvailability> {
  const propertyId = Number(input.propertyId);
  const stayType = String(input.stayType || 'OVERNIGHT').toUpperCase() as 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT';
  const checkIn = String(input.checkIn || '');
  const checkOutInput = String(input.checkOut || checkIn);

  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    throwAvailabilityValidation('property_id tidak valid.');
  }
  if (!['OVERNIGHT', 'DAY_USE', 'TRANSIT'].includes(stayType) || !isValidHotelDate(checkIn)) {
    throwAvailabilityValidation('Tanggal atau tipe menginap tidak valid.');
  }

  const property = await pool.query(
    'SELECT id, timezone FROM properties WHERE id = $1',
    [propertyId]
  );
  if (property.rows.length === 0) {
    throwAvailabilityValidation(`Properti #${propertyId} tidak ditemukan.`, 'PROPERTY_NOT_FOUND', 404);
  }
  const propertyTimezone = resolvePropertyTimezone(property.rows[0].timezone || DEFAULT_PROPERTY_TIMEZONE);

  let overlapResult: { rows: any[] };
  if (stayType === 'DAY_USE') {
    const interval = validateDayUseInterval(input.startAt, input.endAt, propertyTimezone);
    const effectiveCheckOut = isValidHotelDate(checkOutInput) && checkOutInput > checkIn
      ? checkOutInput
      : addDays(checkIn, 1);
    overlapResult = await pool.query(
      `SELECT rt.id AS room_type_id, rt.code AS room_type_code, rt.name AS room_type_name,
              r.id AS room_id, r.room_number, r.floor, r.name AS room_name
       FROM room_types rt
       JOIN rooms r ON r.room_type_id = rt.id AND r.property_id = rt.property_id
       WHERE rt.property_id = $1
         AND r.property_id = $1
         AND rt.is_active = TRUE
         AND COALESCE(r.is_active, TRUE) = TRUE
         AND UPPER(COALESCE(r.status, 'READY')) NOT IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')
         AND NOT EXISTS (
           SELECT 1
           FROM room_operational_blocks rob
           WHERE rob.room_id = r.id
             AND rob.property_id = $1
             AND rob.status IN ('ACTIVE', 'RELEASED')
             AND rob.start_date < $3::date
             AND rob.end_date > $2::date
         )
         AND NOT EXISTS (
           SELECT 1
           FROM reservations conflict
           WHERE conflict.room_id = r.id
             AND conflict.status IN ('BOOKED', 'CHECKED_IN')
             AND (
               (conflict.stay_type = 'DAY_USE' AND conflict.start_at < ($5::timestamptz + ($6 || ' minutes')::interval) AND (conflict.end_at + ($6 || ' minutes')::interval) > $4::timestamptz)
               OR
               (conflict.stay_type = 'OVERNIGHT' AND
                ((conflict.check_in::date + TIME '14:00:00') AT TIME ZONE $7)
                  < ($5::timestamptz + ($6 || ' minutes')::interval)
                AND (((conflict.check_out::date + TIME '12:00:00') AT TIME ZONE $7)
                  + ($6 || ' minutes')::interval) > $4::timestamptz)
             )
         )
       ORDER BY rt.display_order, rt.id, r.room_number`,
      [propertyId, checkIn, effectiveCheckOut, interval.startAt, interval.endAt, CREATE_AVAILABILITY_DAY_USE_BUFFER_MINUTES, propertyTimezone]
    );
    return {
      property_id: propertyId,
      check_in: checkIn,
      check_out: effectiveCheckOut,
      stay_type: stayType,
      room_types: groupEligibleRooms(overlapResult.rows)
    };
  }

  if (!isValidHotelDate(checkOutInput) || checkIn >= checkOutInput) {
    throwAvailabilityValidation('Rentang tanggal menginap tidak valid.');
  }

  overlapResult = await pool.query(
    `SELECT rt.id AS room_type_id, rt.code AS room_type_code, rt.name AS room_type_name,
            r.id AS room_id, r.room_number, r.floor, r.name AS room_name
     FROM room_types rt
     JOIN rooms r ON r.room_type_id = rt.id AND r.property_id = rt.property_id
     WHERE rt.property_id = $1
       AND r.property_id = $1
       AND rt.is_active = TRUE
       AND COALESCE(r.is_active, TRUE) = TRUE
       AND UPPER(COALESCE(r.status, 'READY')) NOT IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')
       AND NOT EXISTS (
         SELECT 1
         FROM room_operational_blocks rob
         WHERE rob.room_id = r.id
           AND rob.property_id = $1
           AND rob.status IN ('ACTIVE', 'RELEASED')
           AND rob.start_date < $3::date
           AND rob.end_date > $2::date
       )
       AND NOT EXISTS (
         SELECT 1
         FROM reservations conflict
         WHERE conflict.room_id = r.id
           AND conflict.status IN ('BOOKED', 'CHECKED_IN')
           AND (
             (conflict.stay_type = 'OVERNIGHT' AND conflict.check_in < $3::date AND conflict.check_out > $2::date)
             OR
             (conflict.stay_type = 'DAY_USE' AND conflict.start_at::date >= $2::date AND conflict.start_at::date < $3::date)
           )
       )
     ORDER BY rt.display_order, rt.id, r.room_number`,
    [propertyId, checkIn, checkOutInput]
  );

  return {
    property_id: propertyId,
    check_in: checkIn,
    check_out: checkOutInput,
    stay_type: stayType,
    room_types: groupEligibleRooms(overlapResult.rows)
  };
}

async function refreshPreservedPriceSnapshotContext(
  client: PoolClient,
  reservationId: number,
  propertyId: number,
  roomTypeId: number,
  ratePlanId: number | null,
  manualOverrideReason: string
): Promise<void> {
  const roomTypeRes = await client.query(
    `SELECT id, code, name FROM room_types WHERE id = $1 AND property_id = $2`,
    [roomTypeId, propertyId]
  );
  if (roomTypeRes.rows.length === 0) {
    const err: any = new Error(`Tipe kamar #${roomTypeId} bukan milik properti #${propertyId}`);
    err.statusCode = 403;
    err.code = 'PROPERTY_MISMATCH';
    throw err;
  }

  let ratePlan: any = null;
  if (ratePlanId) {
    const ratePlanRes = await client.query(
      `SELECT rp.id, rp.code, rp.name, rp.meal_plan_id,
              mp.code AS meal_plan_code, mp.name AS meal_plan_name
       FROM rate_plans rp
       LEFT JOIN meal_plans mp ON mp.id = rp.meal_plan_id
       WHERE rp.id = $1 AND rp.property_id = $2 AND rp.room_type_id = $3`,
      [ratePlanId, propertyId, roomTypeId]
    );
    if (ratePlanRes.rows.length === 0) {
      const err: any = new Error('Rate Plan tidak sesuai dengan tipe kamar yang dipilih.');
      err.statusCode = 400;
      err.code = 'RATE_PLAN_ROOM_TYPE_MISMATCH';
      throw err;
    }
    ratePlan = ratePlanRes.rows[0];
  }

  const roomType = roomTypeRes.rows[0];
  await client.query(
    `UPDATE reservation_nightly_rates
     SET room_type_id = $1,
         room_type_code_snapshot = $2,
         room_type_name_snapshot = $3,
         rate_plan_id = $4,
         rate_plan_code_snapshot = $5,
         rate_plan_name_snapshot = $6,
         meal_plan_id = $7,
         meal_plan_code_snapshot = $8,
         meal_plan_name_snapshot = $9,
         is_manual_override = TRUE,
         manual_override_reason = $10
     WHERE reservation_id = $11`,
    [
      roomType.id,
      roomType.code,
      roomType.name,
      ratePlan?.id || null,
      ratePlan?.code || null,
      ratePlan?.name || null,
      ratePlan?.meal_plan_id || null,
      ratePlan?.meal_plan_code || null,
      ratePlan?.meal_plan_name || null,
      manualOverrideReason,
      reservationId
    ]
  );

  await client.query(
    `UPDATE reservations
     SET rate_plan_code_snapshot = $1,
         rate_plan_name_snapshot = $2,
         meal_plan_id = $3,
         meal_plan_code_snapshot = $4,
         meal_plan_name_snapshot = $5,
         is_manual_override = TRUE,
         manual_override_reason = $6
     WHERE id = $7`,
    [
      ratePlan?.code || null,
      ratePlan?.name || null,
      ratePlan?.meal_plan_id || null,
      ratePlan?.meal_plan_code || null,
      ratePlan?.meal_plan_name || null,
      manualOverrideReason,
      reservationId
    ]
  );
}

// ============================================================================
// SHARED CANONICAL RESERVATION EDIT (single source of truth)
// ============================================================================

/**
 * Internal shared canonical reservation edit operation.
 *
 * Called by both executeReservationEdit and executeReservationEditWithPayment.
 * Caller owns the transaction boundary (BEGIN/COMMIT/ROLLBACK).
 *
 * When keepCurrentPrice=true: the quote is validated, metadata changes apply,
 * and the existing selling price and snapshots are preserved.
 * When isOta=true: manual OTA rate is authoritative, no reprice from BAR/Rate Calendar.
 */
export async function applyReservationEdit(
  client: PoolClient,
  reservationId: number,
  payload: ReservationEditPayload,
  opts: { keepCurrentPrice?: boolean; bookedOnly?: boolean; requireAssignedRoom?: boolean; actor?: string } = {}
): Promise<CanonicalEditResult> {
  const { keepCurrentPrice = false, bookedOnly = false, requireAssignedRoom = false, actor = 'USER' } = opts;

  // 1. Lock reservation row
  const rRes = await client.query(
    `SELECT r.*, b.property_id, b.booker_name AS b_booker_name, b.booker_phone AS b_booker_phone,
            rm.room_number, COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot) AS current_room_type_id
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     LEFT JOIN rooms rm ON rm.id = r.room_id
     WHERE r.id = $1
     FOR UPDATE OF r, b`,
    [reservationId]
  );

  if (rRes.rows.length === 0) {
    throw new Error(`Reservasi #${reservationId} tidak ditemukan.`);
  }

  const current = rRes.rows[0];
  const propertyId = Number(current.property_id);
  const bookingId = Number(current.booking_id);
  const isOta = current.ota_source_id != null;

  if (payload.property_id !== undefined && payload.property_id !== null && Number(payload.property_id) !== propertyId) {
    const err: any = new Error(`Reservasi #${reservationId} bukan milik properti #${payload.property_id}`);
    err.statusCode = 403;
    err.code = 'PROPERTY_MISMATCH';
    throw err;
  }

  if (['CHECKED_OUT', 'CANCELLED'].includes(String(current.status).toUpperCase())) {
    throw new Error(`Reservasi berstatus ${current.status} tidak dapat diedit.`);
  }
  if (bookedOnly && String(current.status).toUpperCase() !== 'BOOKED') {
    const err: any = new Error('Alur edit dan pembayaran selisih hanya tersedia untuk reservasi BOOKED.');
    err.statusCode = 409;
    err.code = 'BOOKED_RESERVATION_REQUIRED';
    throw err;
  }

  // 2. Determine targets
  let targetGuestName = payload.guest_name !== undefined ? payload.guest_name.trim() : current.guest_name;
  let targetGuestPhone = payload.guest_phone !== undefined ? payload.guest_phone.trim() : current.guest_phone;
  const targetGuestSegment = payload.guest_segment !== undefined ? payload.guest_segment : current.guest_segment;
  const targetBookerName = payload.booker_name !== undefined ? payload.booker_name.trim() : current.booker_name;
  const targetBookerPhone = payload.booker_phone !== undefined ? payload.booker_phone.trim() : current.booker_phone;
  const targetReferral = payload.referral !== undefined ? payload.referral : current.referral;
  const targetAdults = payload.adults !== undefined ? Number(payload.adults) : current.adults;
  const targetChildren = payload.children !== undefined ? Number(payload.children) : current.children;
  const targetOtaSourceId = payload.ota_source_id !== undefined ? payload.ota_source_id : current.ota_source_id;
  // Notes are the canonical special_requests field. Metadata-only edits must
  // not be silently dropped, and must not touch pricing.
  const targetSpecialRequests = payload.notes !== undefined
    ? (String(payload.notes ?? '').trim() ? String(payload.notes).trim() : null)
    : (current.special_requests ?? null);

  // 2.5. Handle canonical guest swap (guest_id / booker_guest_id)
  const initialPgRes = await client.query(
    `SELECT rg.id AS relation_id, rg.guest_id, g.full_name, g.phone,
            g.identity_number, g.identity_path, g.has_valid_identity
     FROM reservation_guests rg
     JOIN guests g ON g.id = rg.guest_id
     WHERE rg.reservation_id = $1 AND rg.role = 'PRIMARY_GUEST'
     FOR UPDATE OF rg, g`,
    [reservationId]
  );
  const initialPrimaryRel = initialPgRes.rows[0] || null;
  const initialPrimaryGuestId = initialPrimaryRel ? Number(initialPrimaryRel.guest_id) : null;

  let guestSwapped = false;
  let bookerSwapped = false;
  if (payload.guest_id !== undefined && payload.guest_id !== null) {
    const newGuestId = Number(payload.guest_id);
    if (Number.isInteger(newGuestId) && newGuestId > 0) {
      // Validate new guest exists and belongs to property scope
      await assertGuestBelongsToProperty(client, newGuestId, propertyId);
      const currentGuestId = initialPrimaryGuestId;
      if (currentGuestId !== newGuestId) {
        let relationId: number;
        if (currentGuestId !== null && initialPrimaryRel) {
          relationId = Number(initialPrimaryRel.relation_id);
          await client.query(
            `UPDATE reservation_guests SET guest_id = $1, updated_at = NOW() WHERE reservation_id = $2 AND role = 'PRIMARY_GUEST'`,
            [newGuestId, reservationId]
          );
        } else {
          const insertedRel = await client.query(
            `INSERT INTO reservation_guests (reservation_id, guest_id, role, relationship, is_staying, identity_verified, relation_source, created_at, updated_at)
             VALUES ($1, $2, 'PRIMARY_GUEST', 'STAYING', TRUE, FALSE, 'RESERVATION_EDIT', NOW(), NOW())
             RETURNING id`,
            [reservationId, newGuestId]
          );
          relationId = Number(insertedRel.rows[0].id);
        }
        const guestSync = await client.query(
          `SELECT full_name, phone, identity_number, identity_path, has_valid_identity FROM guests WHERE id = $1`,
          [newGuestId]
        );
        if (guestSync.rows.length > 0) {
          targetGuestName = guestSync.rows[0].full_name;
          targetGuestPhone = guestSync.rows[0].phone;
        }
        await writeGuestAudit(client, {
          action: 'PRIMARY_GUEST_REPLACE',
          entity: 'RESERVATION_GUEST',
          recordId: relationId,
          newValue: {
            reservation_id: reservationId,
            previous_guest_id: currentGuestId,
            new_guest_id: newGuestId,
            role: 'PRIMARY_GUEST',
            relation_source: 'RESERVATION_EDIT'
          },
          propertyId,
          correlationId: `${reservationId}-edit-${Date.now()}`
        });
        guestSwapped = true;
      }
    }
  }

  // 2.6. Free-text staying guest: detect name change WITHOUT a selected CRM guest_id,
  //      create a new CRM guest row and replace the PRIMARY_GUEST link so the old guest
  //      is never renamed. Old guest KTP stays untouched. Identity/KTP is empty for the
  //      newly created guest (no identity_number / identity_path provided).
  //      Uses canonical normalization helpers (normalizePhone, normalizeDigitsOnly)
  //      and matches invariants of createGuest() (guest_code, audit, normalized fields).
  const originalGuestName = String(current.guest_name || '').trim();
  const newFreeTextName = (payload.guest_name !== undefined ? String(payload.guest_name).trim() : null);
  const guestNameChangedFreeText = newFreeTextName !== null
    && newFreeTextName.length > 0
    && payload.guest_id === undefined
    && (newFreeTextName.toLowerCase() !== originalGuestName.toLowerCase());
  if (guestNameChangedFreeText) {
    const rawPhone = payload.guest_phone !== undefined && payload.guest_phone !== null
      ? String(payload.guest_phone).trim() : null;
    const normPhone = normalizeDigitsOnly(rawPhone);
    const guestSegment = payload.guest_segment || current.guest_segment || 'Reguler';
    // Insert guest using canonical invariants aligned with createGuest()
    const insertRes = await client.query(
      `INSERT INTO guests (
         full_name, normalized_name, phone, normalized_phone,
         guest_segment, nationality, country, vip_status,
         identity_type, identity_number, normalized_identity_number,
         identity_path, has_valid_identity,
         is_archived, is_active, created_property_id, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, 'ID', 'Indonesia', 'STANDARD',
                'KTP', NULL, NULL, NULL, FALSE,
                FALSE, TRUE, $6, NOW(), NOW())
       RETURNING id`,
      [
        newFreeTextName,
        newFreeTextName.toLowerCase(),
        normalizePhone(rawPhone),
        normPhone,
        guestSegment,
        propertyId
      ]
    );
    const newGuestId = Number(insertRes.rows[0].id);
    // Write canonical audit log
    await writeGuestAudit(client, {
      action: 'GUEST_CREATE',
      entity: 'GUEST',
      recordId: newGuestId,
      newValue: { id: newGuestId, full_name: newFreeTextName },
      propertyId,
      correlationId: `${reservationId}-edit-${Date.now()}`
    });
    // Assign guest_code following canonical convention
    await client.query(
      `UPDATE guests SET guest_code = $1 WHERE id = $2`,
      [`GST-${String(newGuestId).padStart(5, '0')}`, newGuestId]
    );
    // Update reservation_guests PRIMARY_GUEST to point to the new guest
    const existingPg = await client.query(
      `SELECT id FROM reservation_guests WHERE reservation_id = $1 AND role = 'PRIMARY_GUEST'`,
      [reservationId]
    );
    if (existingPg.rows.length > 0) {
      await client.query(
        `UPDATE reservation_guests SET guest_id = $1, updated_at = NOW() WHERE id = $2`,
        [newGuestId, existingPg.rows[0].id]
      );
    } else {
      await client.query(
        `INSERT INTO reservation_guests (reservation_id, guest_id, role, relationship, is_staying, identity_verified, relation_source, created_at, updated_at)
         VALUES ($1, $2, 'PRIMARY_GUEST', 'STAYING', TRUE, FALSE, 'RESERVATION_EDIT', NOW(), NOW())`,
        [reservationId, newGuestId]
      );
    }
    targetGuestName = newFreeTextName;
    targetGuestPhone = normalizePhone(rawPhone);
    guestSwapped = true;
  }
  if (payload.booker_guest_id !== undefined && payload.booker_guest_id !== null) {
    const newBookerId = Number(payload.booker_guest_id);
    if (Number.isInteger(newBookerId) && newBookerId > 0) {
      const bkCheck = await client.query(
        `SELECT rg.guest_id FROM reservation_guests rg WHERE rg.reservation_id = $1 AND rg.role = 'BOOKER'`,
        [reservationId]
      );
      const currentBookerId = bkCheck.rows.length > 0 ? Number(bkCheck.rows[0].guest_id) : null;
      if (currentBookerId !== newBookerId) {
        if (currentBookerId !== null) {
          await client.query(
            `UPDATE reservation_guests SET guest_id = $1, updated_at = NOW() WHERE reservation_id = $2 AND role = 'BOOKER'`,
            [newBookerId, reservationId]
          );
        } else {
          await client.query(
            `INSERT INTO reservation_guests (reservation_id, guest_id, role, relationship, is_staying, identity_verified, relation_source, created_at, updated_at)
             VALUES ($1, $2, 'BOOKER', 'BOOKER', FALSE, FALSE, 'RESERVATION_EDIT', NOW(), NOW())`,
            [reservationId, newBookerId]
          );
        }
        bookerSwapped = true;
      }
    }
  }

  // 2.7. Identity document guard — mirrors checkinGate Gate 3.
  // Placed after guest resolution so a swapped/newly-created guest without
  // a stored document is rejected BEFORE any price/billing/overlap mutations.
  // Applies only to BOOKED-save paths (bookedOnly=true); the preview path
  // (previewReservationEdit) is not affected.
  // A missing PRIMARY_GUEST link fails closed; the selected guest_id (when
  // supplied) must be the guest that ends up linked.
  if (bookedOnly) {
    const requestedGuestId = payload.guest_id !== undefined && payload.guest_id !== null
      ? Number(payload.guest_id)
      : null;
    await requirePrimaryGuestIdentity(client, reservationId, propertyId, requestedGuestId);
  }

  // 2.8. Enforce target guest name consistency and synchronize canonical identity snapshot
  // so that:
  // - an explicit old/shared guest_id cannot be silently renamed to a different person, and
  // - a newly linked guest (including one without KTP) never inherits the old guest's KTP.
  const finalPgRes = await client.query(
    `SELECT rg.id AS relation_id, rg.guest_id, g.full_name, g.phone,
            g.identity_number, g.identity_path, g.has_valid_identity
     FROM reservation_guests rg
     JOIN guests g ON g.id = rg.guest_id
     WHERE rg.reservation_id = $1 AND rg.role = 'PRIMARY_GUEST'
     LIMIT 1`,
    [reservationId]
  );
  const finalPrimaryGuest = finalPgRes.rows[0] || null;
  let targetIdentityNumber: string | null = current.identity_number ?? null;
  let targetHasValidIdentity: boolean = Boolean(current.has_valid_identity);
  let targetKtpPath: string | null = current.ktp_path ?? null;

  if (finalPrimaryGuest) {
    const explicitGuestName =
      payload.guest_name !== undefined && payload.guest_name !== null
        ? String(payload.guest_name).trim()
        : null;
    const finalNormName = String(finalPrimaryGuest.full_name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    const explicitNormName = explicitGuestName
      ? explicitGuestName.replace(/\s+/g, ' ').toLowerCase()
      : null;

    if (explicitNormName && finalNormName && explicitNormName !== finalNormName) {
      const sharedRes = await client.query(
        `SELECT COUNT(*)::int AS other_count
         FROM reservation_guests
         WHERE guest_id = $1 AND reservation_id <> $2`,
        [finalPrimaryGuest.guest_id, reservationId]
      );
      const isSharedPrimaryGuest = Number(sharedRes.rows[0]?.other_count || 0) > 0;
      const err: any = new Error(
        isSharedPrimaryGuest
          ? 'Profil tamu utama digunakan pada reservasi lain. Untuk mengganti tamu menginap pada reservasi ini, pilih profil tamu yang sesuai atau unggah KTP tamu baru.'
          : 'Nama tamu menginap berbeda dengan profil tamu yang dipilih. Pilih profil tamu yang sesuai atau lengkapi KTP tamu baru.'
      );
      err.statusCode = 409;
      err.code = isSharedPrimaryGuest
        ? 'SHARED_PRIMARY_GUEST_CONFLICT'
        : 'GUEST_IDENTITY_TARGET_MISMATCH';
      throw err;
    }

    targetGuestName = finalPrimaryGuest.full_name;
    if (guestSwapped) {
      targetGuestPhone =
        payload.guest_phone !== undefined &&
        payload.guest_phone !== null &&
        String(payload.guest_phone).trim() !== '' &&
        String(payload.guest_phone).trim() !== String(current.guest_phone || '').trim()
          ? String(payload.guest_phone).trim()
          : finalPrimaryGuest.phone || targetGuestPhone;
    }
    targetIdentityNumber = finalPrimaryGuest.identity_number ?? null;
    targetHasValidIdentity = Boolean(finalPrimaryGuest.has_valid_identity);
    targetKtpPath = finalPrimaryGuest.identity_path ?? null;
  }

  // Targets must be resolved before the metadata-only determination so the
  // shared pricing logic can tell which price-affecting dimensions actually moved.
  // Use `payload.X !== undefined ? payload.X : current.X` so that re-saving the
  // same dimension values (including a different physical room id) does NOT
  // mark the save as non-metadata-only — only a *changed* value does.
  const targetRoomTypeId = payload.room_type_id || current.current_room_type_id;
  // RE-F01: When the UI signals preserve_rate_plan, the plan value in
  // payload.rate_plan_id is the reservation's original plan echoed back by the
  // form (or a compatibility auto-select). The server resolves it to the
  // reservation's current plan so a catalog quote for the same plan cannot
  // trigger a hidden reprice. The flag is omitted only when the operator
  // actually picked a different plan.
  const preserveRatePlan = payload.preserve_rate_plan === true;
  let targetRatePlanId: number | null = preserveRatePlan
    ? Number(current.rate_plan_id || 0) || null
    : (payload.rate_plan_id !== undefined ? payload.rate_plan_id : current.rate_plan_id);
  const targetRoomId = payload.room_id !== undefined ? payload.room_id : current.room_id;
  const currentCheckIn = normalizeHotelDate(current.check_in);
  const currentCheckOut = normalizeHotelDate(current.check_out);
  const targetCheckIn = payload.check_in || currentCheckIn;
  const targetCheckOut = payload.check_out || currentCheckOut;
  const targetStayType = payload.stay_type || current.stay_type || 'OVERNIGHT';
  const targetCheckInTime = payload.check_in_time !== undefined ? payload.check_in_time : current.check_in_time;
  const targetCheckOutTime = payload.check_out_time !== undefined ? payload.check_out_time : current.check_out_time;
  const currentCheckInTimeVal = current.check_in_time ?? null;
  const currentCheckOutTimeVal = current.check_out_time ?? null;

  const datesChanged = targetCheckIn !== currentCheckIn || targetCheckOut !== currentCheckOut;
  const roomTypeChanged = Number(targetRoomTypeId) !== Number(current.current_room_type_id);
  const ratePlanChanged = Number(targetRatePlanId || 0) !== Number(current.rate_plan_id || 0);
  const roomChanged = payload.room_id !== undefined && Number(payload.room_id) !== Number(current.room_id);
  const stayTypeChanged = payload.stay_type !== undefined && String(payload.stay_type) !== String(current.stay_type || 'OVERNIGHT');
  const checkInTimeChanged = payload.check_in_time !== undefined && String(targetCheckInTime) !== String(currentCheckInTimeVal);
  const checkOutTimeChanged = payload.check_out_time !== undefined && String(targetCheckOutTime) !== String(currentCheckOutTimeVal);
  const otaChanged = payload.ota_source_id !== undefined && Number(targetOtaSourceId || 0) !== Number(current.ota_source_id || 0);
  const manualOverrideChanged =
    (payload.is_manual_override !== undefined && Boolean(payload.is_manual_override) !== Boolean(current.is_manual_override)) ||
    (payload.manual_override_price !== undefined && Number.isFinite(Number(payload.manual_override_price)));
  const discountChanged = payload.discount_amount !== undefined && Math.round(Number(payload.discount_amount || 0)) !== Math.round(Number(current.discount_amount || 0));
  const effectiveIsOta = targetOtaSourceId != null;

  // Metadata-only: no price-affecting dimension changed. A new catalog quote
  // must not overwrite the saved selling price for these edits.
  const metadataOnlyEdit = !datesChanged && !roomTypeChanged && !ratePlanChanged
    && !roomChanged && !stayTypeChanged && !checkInTimeChanged && !checkOutTimeChanged
    && !otaChanged && !manualOverrideChanged && !discountChanged;

  const availabilityCheckOut = targetStayType === 'DAY_USE' && targetCheckIn === targetCheckOut
    ? addDays(targetCheckIn, 1)
    : targetCheckOut;

  if (requireAssignedRoom && !targetRoomId) {
    const err: any = new Error('Kamar fisik yang tersedia wajib dipilih.');
    err.statusCode = 400;
    err.code = 'ROOM_ASSIGNMENT_REQUIRED';
    throw err;
  }

  const roomTypeCheck = await client.query(
    'SELECT is_active FROM room_types WHERE id = $1 AND property_id = $2',
    [targetRoomTypeId, propertyId]
  );
  if (roomTypeCheck.rows.length === 0 || (requireAssignedRoom && roomTypeCheck.rows[0].is_active === false)) {
    const err: any = new Error('Tipe kamar tidak aktif atau bukan milik properti ini.');
    err.statusCode = 400;
    err.code = 'ROOM_TYPE_NOT_SELLABLE';
    throw err;
  }

  // Preserve an explicit catalog rate plan for metadata-only saves; only clear
  // it when a price-affecting dimension actually moves.
  if (!metadataOnlyEdit && targetRatePlanId !== null && targetRatePlanId !== 0 && (roomTypeChanged || isOta)) {
    const rpCheck = await client.query(
      'SELECT id, room_type_id FROM rate_plans WHERE id = $1 AND property_id = $2',
      [targetRatePlanId, propertyId]
    );
    if (rpCheck.rows.length === 0 || Number(rpCheck.rows[0].room_type_id) !== Number(targetRoomTypeId)) {
      targetRatePlanId = null;
    }
  }

  // 3.5. Complimentary APPROVED mutation guard — only when protected fields actually change
  const hasProtectedMutation = datesChanged || roomTypeChanged || roomChanged || ratePlanChanged || stayTypeChanged || checkInTimeChanged || checkOutTimeChanged;
  if (hasProtectedMutation) {
    await assertNoApprovedComplimentaryForMutation(client, reservationId, propertyId);
  }

  // 4. Overlap validation if physical room is assigned
  if (targetRoomId) {
    const roomPropRes = await client.query(
      'SELECT property_id, room_type_id, is_active, status FROM rooms WHERE id = $1',
      [targetRoomId]
    );
    if (roomPropRes.rows.length === 0 || Number(roomPropRes.rows[0].property_id) !== propertyId) {
      const err: any = new Error(`Kamar #${targetRoomId} bukan milik properti #${propertyId}`);
      err.statusCode = 403;
      err.code = 'PROPERTY_MISMATCH';
      throw err;
    }
    if (Number(roomPropRes.rows[0].room_type_id) !== Number(targetRoomTypeId)) {
      const err: any = new Error(`Kamar #${targetRoomId} tidak sesuai dengan tipe kamar yang dipilih.`);
      err.statusCode = 400;
      err.code = 'ROOM_TYPE_MISMATCH';
      throw err;
    }
    if (requireAssignedRoom && (
      roomPropRes.rows[0].is_active === false
      || ['OUT_OF_ORDER', 'OUT_OF_SERVICE'].includes(String(roomPropRes.rows[0].status || '').toUpperCase())
    )) {
      const err: any = new Error('Kamar fisik tidak aktif atau tidak dapat dijual.');
      err.statusCode = 409;
      err.code = 'ROOM_NOT_SELLABLE';
      throw err;
    }

    if (requireAssignedRoom) {
      const blockRes = await client.query(
        `SELECT 1 FROM room_operational_blocks
         WHERE room_id = $1
           AND property_id = $2
           AND status = 'ACTIVE'
           AND start_date < $4::date
           AND end_date > $3::date
         LIMIT 1`,
        [targetRoomId, propertyId, targetCheckIn, availabilityCheckOut]
      );
      if (blockRes.rows.length > 0) {
        const err: any = new Error('Kamar fisik sedang diblokir untuk tanggal menginap yang dipilih.');
        err.statusCode = 409;
        err.code = 'ROOM_OPERATIONALLY_BLOCKED';
        throw err;
      }
    }

    const overlapRes = await client.query(
      `SELECT r.id, r.guest_name
       FROM reservations r
       WHERE r.room_id = $1
         AND r.id != $2
         AND r.status IN ('BOOKED', 'CHECKED_IN', 'GUARANTEED', 'CONFIRMED')
         AND r.check_in < $3 AND r.check_out > $4`,
      [targetRoomId, reservationId, availabilityCheckOut, targetCheckIn]
    );

    if (overlapRes.rows.length > 0) {
      throw new Error(`Kamar sudah ditempati oleh reservasi lain (#${overlapRes.rows[0].id} - ${overlapRes.rows[0].guest_name})`);
    }
  }

  // 5. Inventory Ledger updates if dates or room_type changed
  if (datesChanged || roomTypeChanged) {
    await client.query(
      `UPDATE availability_dates SET reserved_qty = GREATEST(0, reserved_qty - 1)
       WHERE room_type_id = $1 AND date >= $2::date AND date < $3::date`,
      [current.current_room_type_id, currentCheckIn, currentCheckOut]
    );
    await client.query(
      `UPDATE availability_dates SET reserved_qty = reserved_qty + 1
       WHERE room_type_id = $1 AND date >= $2::date AND date < $3::date`,
      [targetRoomTypeId, targetCheckIn, targetCheckOut]
    );
  }

  // 6. Pricing calculation
  const oldTotalPrice = Number(current.total_price || 0);
  const nightlySnapRes = await client.query(
    `SELECT COALESCE(SUM(total_amount), 0) AS nightly_room_sum
       FROM reservation_nightly_rates
      WHERE reservation_id = $1`,
    [reservationId]
  );
  const nightlyRoomSum = Math.round(Number(nightlySnapRes.rows[0]?.nightly_room_sum || 0));
  const rawStoredSubtotal = Number(current.subtotal_amount || current.total_price || 0);
  let finalSubtotal =
    !Boolean(current.is_manual_override) && !effectiveIsOta && nightlyRoomSum > 0
      ? nightlyRoomSum
      : rawStoredSubtotal;
  let finalService = Number(current.service_amount || 0);
  let finalTax = Number(current.tax_amount || 0);
  const currentRoomGross = finalSubtotal > 0
    ? Math.max(0, finalSubtotal + finalService + finalTax)
    : oldTotalPrice;
  let finalGrandTotal = currentRoomGross;
  let quoteResult: any = null;

  const hasExplicitManualOverridePrice =
    payload.manual_override_price !== undefined &&
    Number.isFinite(Number(payload.manual_override_price)) &&
    Number(payload.manual_override_price) >= 0 &&
    (effectiveIsOta || payload.is_manual_override === true);

  const needsQuote =
    !effectiveIsOta &&
    !hasExplicitManualOverridePrice &&
    !metadataOnlyEdit &&
    (datesChanged || roomTypeChanged || ratePlanChanged || stayTypeChanged || (payload.is_manual_override === false && Boolean(current.is_manual_override)));

  if (hasExplicitManualOverridePrice) {
    const rawOverridePrice = Math.round(Number(payload.manual_override_price));
    if (effectiveIsOta) {
      finalSubtotal = rawOverridePrice;
      finalService = 0;
      finalTax = 0;
      finalGrandTotal = rawOverridePrice;
    } else {
      const stayNights = targetStayType === 'DAY_USE'
        ? 1
        : Math.max(1, Math.round((new Date(targetCheckOut).getTime() - new Date(targetCheckIn).getTime()) / 86400000));
      const overrideGross = rawOverridePrice * stayNights;
      finalSubtotal = overrideGross;
      finalService = 0;
      finalTax = 0;
      finalGrandTotal = overrideGross;
    }
  } else if (needsQuote) {
    quoteResult = normalizeQuoteToCommercialRoomGross(await calculatePriceQuote(client, {
      property_id: propertyId,
      room_type_id: Number(targetRoomTypeId),
      rate_plan_id: targetRatePlanId ? Number(targetRatePlanId) : undefined,
      check_in: String(targetCheckIn),
      check_out: String(targetCheckOut),
      stay_type: targetStayType,
      adults: targetAdults ? Number(targetAdults) : undefined,
      children: targetChildren ? Number(targetChildren) : undefined
    }));

    if (!keepCurrentPrice) {
      finalSubtotal = quoteResult.room_subtotal;
      finalService = quoteResult.service_amount;
      finalTax = quoteResult.tax_amount;
      finalGrandTotal = quoteResult.grand_total;
    }
  } else if (discountChanged && !quoteResult && !keepCurrentPrice) {
    // Only discount changed: use room gross subtotal + tax + service as finalGrandTotal
    finalGrandTotal = Math.max(0, finalSubtotal + finalService + finalTax);
  }

  const rawDiscountTypeUpper = String(payload.discount_type || '').toUpperCase();
  const discountPercent = payload.discount_percent !== undefined
    ? Math.max(0, Number(payload.discount_percent || 0))
    : (rawDiscountTypeUpper === 'PERCENT' || rawDiscountTypeUpper === 'PERCENTAGE')
      ? Math.max(0, Number(payload.discount_value || 0))
      : rawDiscountTypeUpper === 'NOMINAL' || rawDiscountTypeUpper === 'NONE'
        ? 0
        : Number(current.discount_percent || 0);
  const discountAmount = discountPercent > 0 && finalGrandTotal > 0
    ? Math.min(finalGrandTotal, Math.max(0, Math.round((finalGrandTotal * discountPercent) / 100)))
    : payload.discount_amount !== undefined
      ? Math.max(0, Math.round(Number(payload.discount_amount || 0)))
      : Number(current.discount_amount || 0);
  const targetDiscountReason = payload.discount_reason !== undefined
    ? (String(payload.discount_reason || '').trim() || null)
    : (current.discount_reason ?? null);
  const amountPaid = Number(current.amount_paid || 0);
  const appliedDeposit = Number(current.applied_deposit || 0);
  const finalTotalAfterDiscount = (quoteResult || hasExplicitManualOverridePrice || discountChanged) && !keepCurrentPrice
    ? Math.max(0, finalGrandTotal - discountAmount)
    : oldTotalPrice;
  const effectiveSettlement = amountPaid + appliedDeposit;
  const remainingBalance = Math.max(0, finalTotalAfterDiscount - effectiveSettlement);
  const paymentStatus = effectiveSettlement >= finalTotalAfterDiscount ? 'PAID' : (effectiveSettlement > 0 ? 'PARTIAL' : 'UNPAID');

  const priceDifference = finalTotalAfterDiscount - oldTotalPrice;
  const quotedTotalAfterDiscount = quoteResult
    ? Math.max(0, Number(quoteResult.grand_total) - discountAmount)
    : (hasExplicitManualOverridePrice || discountChanged ? finalTotalAfterDiscount : oldTotalPrice);
  const quotedPriceDifference = quotedTotalAfterDiscount - oldTotalPrice;

  if (keepCurrentPrice && !isOta && !metadataOnlyEdit && quotedPriceDifference >= 0) {
    const err: any = new Error('Harga lama hanya dapat dipertahankan ketika quote baru lebih rendah.');
    err.statusCode = 409;
    err.code = 'KEEP_PRICE_NOT_APPLICABLE';
    throw err;
  }
  if (keepCurrentPrice && datesChanged) {
    const err: any = new Error('Harga lama hanya dapat dipertahankan untuk perubahan kamar atau rate plan tanpa mengubah tanggal menginap.');
    err.statusCode = 409;
    err.code = 'KEEP_PRICE_DATE_CHANGE_NOT_SUPPORTED';
    throw err;
  }

  let startAt: string | null = null;
  let endAt: string | null = null;
  if (targetStayType === 'DAY_USE') {
    startAt = targetCheckInTime ? `${targetCheckIn}T${targetCheckInTime}:00` : null;
    endAt = targetCheckOutTime ? `${targetCheckOut}T${targetCheckOutTime}:00` : null;
  }

  const targetIsManualOverride = payload.is_manual_override !== undefined
    ? Boolean(payload.is_manual_override)
    : Boolean(current.is_manual_override);
  const targetManualOverrideReason = payload.manual_override_reason !== undefined
    ? (String(payload.manual_override_reason || '').trim() || null)
    : (current.manual_override_reason ?? null);

  // 7. Update reservation record
  const updatedRes = await client.query(
    `UPDATE reservations
     SET guest_name = $1, guest_phone = $2, guest_segment = $3,
         booker_name = $4, booker_phone = $5, referral = $6,
         ota_source_id = $7, room_id = $8, booked_room_type_id_snapshot = $9,
         rate_plan_id = $10, check_in = $11, check_out = $12,
         stay_type = $13, start_at = $14, end_at = $15,
         subtotal_amount = $16, service_amount = $17, tax_amount = $18,
         total_price = $19, remaining_balance = $20, payment_status = $21,
         special_requests = $22, identity_number = $23, has_valid_identity = $24,
         ktp_path = $25, discount_amount = $26, discount_reason = $27,
         is_manual_override = $28, manual_override_reason = $29,
         discount_percent = $30
     WHERE id = $31
     RETURNING *`,
    [
      targetGuestName, targetGuestPhone, targetGuestSegment,
      targetBookerName, targetBookerPhone, targetReferral,
      targetOtaSourceId, targetRoomId, targetRoomTypeId,
      targetRatePlanId, targetCheckIn, targetCheckOut,
      targetStayType, startAt, endAt,
      finalSubtotal, finalService, finalTax,
      finalTotalAfterDiscount, remainingBalance, paymentStatus,
      targetSpecialRequests, targetIdentityNumber, targetHasValidIdentity,
      targetKtpPath, discountAmount, targetDiscountReason,
      targetIsManualOverride, targetManualOverrideReason,
      discountPercent,
      reservationId
    ]
  );

  if (payload.breakfast_items !== undefined || payload.breakfast_package_meta !== undefined) {
    const normBf = normalizeBreakfastSelectionItems(payload.breakfast_items);
    const normMeta = normalizeBreakfastPackageMeta(payload.breakfast_package_meta);
    await client.query(
      `UPDATE reservations
          SET breakfast_items_json = $1::jsonb,
              breakfast_package_meta = COALESCE($2::jsonb, breakfast_package_meta)
        WHERE id = $3`,
      [normBf.length > 0 ? JSON.stringify(normBf) : null, normMeta ? JSON.stringify(normMeta) : null, reservationId]
    );
    updatedRes.rows[0].breakfast_items_json = normBf.length > 0 ? normBf : null;
    if (normMeta) {
      updatedRes.rows[0].breakfast_package_meta = normMeta;
      await syncReservationExtraBreakfastFolio(client, reservationId, propertyId, normMeta, actor || 'FO_EDIT');
    }
    try {
      await client.query('SAVEPOINT sp_edit_bf_bom');
      await syncReservationBreakfastInventoryDeduction(client, reservationId, propertyId, actor || 'FO_EDIT');
      await client.query('RELEASE SAVEPOINT sp_edit_bf_bom');
    } catch (_bfErr) {
      await client.query('ROLLBACK TO SAVEPOINT sp_edit_bf_bom').catch(() => {});
    }
  }

  // If reservation is CHECKED_IN and physical room changed, update physical room statuses
  if (String(current.status || '').toUpperCase() === 'CHECKED_IN' && roomChanged) {
    if (current.room_id) {
      const otherActiveRes = await client.query(
        `SELECT 1 FROM reservations WHERE room_id = $1 AND id <> $2 AND status = 'CHECKED_IN' LIMIT 1`,
        [current.room_id, reservationId]
      );
      if (otherActiveRes.rows.length === 0) {
        await client.query(`UPDATE rooms SET status = 'VACANT_DIRTY' WHERE id = $1`, [current.room_id]);
      }
    }
    if (targetRoomId) {
      await client.query(`UPDATE rooms SET status = 'OCCUPIED_CLEAN' WHERE id = $1`, [targetRoomId]);
    }
  }

  // Synchronize primary staying guest phone to canonical guests table if guest phone or name was edited
  // Skip if guest_id was swapped (identity now comes from new guest)
  if ((payload.guest_phone !== undefined || payload.guest_name !== undefined) && !guestSwapped) {
    await syncPrimaryGuestFromReservation(client, reservationId, {
      guestPhone: targetGuestPhone,
      guestName: targetGuestName,
      propertyId,
      relationSource: 'RESERVATION_EDIT'
    });
  }

  // 8. Keep snapshot identity aligned with the selected assignment. The money
  // remains unchanged only for an explicit preserved-price, metadata-only, or
  // OTA-manual edit. When APPROVED complimentary exists, skip snapshot mutation
  // for metadata-only edits.
  //
  // RE-F01: metadata-only edits must NOT call refreshPreservedPriceSnapshotContext
  // because it sets is_manual_override = TRUE, turning a purely metadata save
  // into a manual-override state. Deliberate price preservation (keepCurrentPrice)
  // and OTA manual-rate edits still use the refresh helper as before.
  if ((keepCurrentPrice || (isOta && hasProtectedMutation && !hasExplicitManualOverridePrice)) && !metadataOnlyEdit) {
    await refreshPreservedPriceSnapshotContext(
      client,
      reservationId,
      propertyId,
      Number(targetRoomTypeId),
      targetRatePlanId ? Number(targetRatePlanId) : null,
      keepCurrentPrice
        ? 'Harga lama dipertahankan saat perubahan reservasi.'
        : 'Tarif OTA manual dipertahankan saat perubahan reservasi.'
    );
    const refreshed = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
    updatedRes.rows[0] = refreshed.rows[0];
  } else if (metadataOnlyEdit) {
    // Pure metadata: no price dimension changed; snapshot/override state is
    // intentionally untouched. Re-read the row so the response reflects the
    // canonical NET values already written by the main UPDATE.
    const refreshed = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
    updatedRes.rows[0] = refreshed.rows[0];
  } else if (quoteResult && quoteResult.nightly_breakdown) {
    await client.query(`DELETE FROM reservation_nightly_rates WHERE reservation_id = $1`, [reservationId]);
    await createReservationRateSnapshots(client, reservationId, propertyId, quoteResult);

    // RE-F01: createReservationRateSnapshots writes GROSS total_price and
    // recalculates remaining_balance from GROSS, clobbering the NET values
    // (total after discount) that the main UPDATE just wrote. Restore the
    // canonical NET financial state so the row, response, and folio agree.
    await client.query(
      `UPDATE reservations
       SET total_price = $1,
           remaining_balance = $2,
           payment_status = $3,
           discount_amount = $4,
           discount_reason = $5,
           discount_percent = $6
       WHERE id = $7`,
      [finalTotalAfterDiscount, remainingBalance, paymentStatus, discountAmount, targetDiscountReason, discountPercent, reservationId]
    );

    const rcAmountToPost = payload.allow_checked_in ? finalGrandTotal : finalTotalAfterDiscount;
    await client.query(
      `UPDATE folio_entries
       SET amount = $1, base_amount = $2, tax_amount = $3, service_amount = $4
       WHERE reservation_id = $5 AND entry_type = 'ROOM_CHARGE' AND is_voided = FALSE`,
      [rcAmountToPost, finalSubtotal, finalTax, finalService, reservationId]
    );

    // Re-read the final row after all helper writes so the response and audit
    // reflect the authoritative end-state, not a stale pre-helper object.
    const finalRow = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
    updatedRes.rows[0] = finalRow.rows[0];
  } else if (hasExplicitManualOverridePrice || discountChanged) {
    const rcAmountToPost = payload.allow_checked_in ? finalGrandTotal : finalTotalAfterDiscount;
    await client.query(
      `UPDATE folio_entries
       SET amount = $1, base_amount = $2, unit_price = $2, tax_amount = $3, service_amount = $4
       WHERE reservation_id = $5 AND entry_type = 'ROOM_CHARGE' AND is_voided = FALSE`,
      [rcAmountToPost, finalSubtotal, finalTax, finalService, reservationId]
    );
  }

  // 8.5. When Quick Booking Edit mode (allow_checked_in) updates discount or room price,
  // synchronize DISCOUNT folio entry, recalculate reservation financials (including non-room folio charges),
  // and update ROOM_CHARGE transaction projection.
  if (payload.allow_checked_in) {
    if (payload.discount_amount !== undefined) {
      await client.query(
        `DELETE FROM folio_entries
         WHERE reservation_id = $1 AND entry_type = 'DISCOUNT' AND direction = 'CREDIT' AND COALESCE(is_voided, FALSE) = FALSE`,
        [reservationId]
      );
      if (discountAmount > 0) {
        const discountDesc = targetDiscountReason
          ? `Diskon Keseluruhan: ${targetDiscountReason}`
          : 'Diskon Keseluruhan';
        await client.query(
          `INSERT INTO folio_entries (
             reservation_id, property_id, entry_type, source_type, source_id, description, amount, direction
           ) VALUES ($1, $2, 'DISCOUNT', 'GLOBAL_DISCOUNT', $3, $4, $5, 'CREDIT')`,
          [reservationId, propertyId, String(bookingId), discountDesc, discountAmount]
        );
      }
    }

    await client.query(
      `UPDATE folio_entries
       SET amount = $1, base_amount = $2, tax_amount = $3, service_amount = $4
       WHERE reservation_id = $5 AND entry_type = 'ROOM_CHARGE' AND COALESCE(is_voided, FALSE) = FALSE`,
      [finalGrandTotal, finalSubtotal, finalTax, finalService, reservationId]
    );
    await client.query(
      `UPDATE reservations SET subtotal_amount = $1, discount_amount = $2, discount_reason = $3, discount_percent = $4 WHERE id = $5`,
      [finalGrandTotal, discountAmount, targetDiscountReason, discountPercent, reservationId]
    );

    try {
      const rcEntryRes = await client.query(
        `SELECT id FROM folio_entries WHERE reservation_id = $1 AND entry_type = 'ROOM_CHARGE' AND COALESCE(is_voided, FALSE) = FALSE ORDER BY id ASC LIMIT 1`,
        [reservationId]
      );
      if ((rcEntryRes.rowCount ?? 0) > 0) {
        await projectFolioEntryToTransaction(client, Number(rcEntryRes.rows[0].id), {
          propertyId,
          discountAmount
        });
      }
    } catch (_projErr) {
      // Non-blocking projection sync
    }

    try {
      const recalc = await recalculateReservationFinancials(client, reservationId, propertyId);
      if (recalc?.reservation) {
        updatedRes.rows[0] = recalc.reservation;
      }
    } catch (_recalcErr) {
      // Fallback to already-updated row
    }
  }

  // 9. Update parent booking info
  if (
    targetBookerName ||
    targetBookerPhone ||
    payload.ota_source_id !== undefined ||
    payload.booking_source !== undefined ||
    payload.payment_responsibility !== undefined ||
    payload.referral !== undefined
  ) {
    const nextBookingSource = payload.booking_source !== undefined
      ? payload.booking_source
      : (payload.ota_source_id !== undefined ? (targetOtaSourceId ? 'ota' : 'walkin') : null);
    const nextPaymentResp = payload.payment_responsibility !== undefined
      ? payload.payment_responsibility
      : (payload.ota_source_id !== undefined ? (targetOtaSourceId ? 'OTA_COLLECT' : 'HOTEL_COLLECT') : null);
    await client.query(
      `UPDATE bookings
       SET booker_name = COALESCE($1, booker_name),
           booker_phone = COALESCE($2, booker_phone),
           ota_source_id = CASE WHEN $4::boolean THEN $5::int ELSE ota_source_id END,
           booking_source = COALESCE($6, booking_source),
           payment_responsibility = COALESCE($7, payment_responsibility),
           referral = CASE WHEN $8::boolean THEN $9 ELSE referral END,
           guest_name_snapshot = COALESCE($10, guest_name_snapshot),
           guest_phone_snapshot = COALESCE($11, guest_phone_snapshot),
           updated_at = NOW()
       WHERE id = $3`,
      [
        targetBookerName || null,
        targetBookerPhone || null,
        bookingId,
        payload.ota_source_id !== undefined,
        targetOtaSourceId ?? null,
        nextBookingSource,
        nextPaymentResp,
        payload.referral !== undefined,
        targetReferral ?? null,
        targetGuestName || null,
        targetGuestPhone || null
      ]
    );
  }

  // 10. Audit log
  await client.query(
    `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      'PMS', 'UPDATE_RESERVATION_DETAIL', 'RESERVATION', reservationId,
      JSON.stringify({
        before: {
          total_price: oldTotalPrice,
          amount_paid: amountPaid,
          payment_status: current.payment_status,
          primary_guest_id: initialPrimaryGuestId,
          guest_name: current.guest_name,
          guest_phone: current.guest_phone,
          has_valid_identity: Boolean(current.has_valid_identity),
          ktp_path: current.ktp_path ?? null,
          room_id: current.room_id ?? null,
          check_in: current.check_in ?? null,
          check_out: current.check_out ?? null,
          discount_amount: Number(current.discount_amount || 0)
        },
        after: {
          total_price: finalTotalAfterDiscount,
          amount_paid: updatedRes.rows[0].amount_paid,
          payment_status: updatedRes.rows[0].payment_status,
          primary_guest_id: finalPrimaryGuest ? Number(finalPrimaryGuest.guest_id) : null,
          guest_name: updatedRes.rows[0].guest_name,
          guest_phone: updatedRes.rows[0].guest_phone,
          has_valid_identity: Boolean(updatedRes.rows[0].has_valid_identity),
          ktp_path: updatedRes.rows[0].ktp_path ?? null,
          room_id: updatedRes.rows[0].room_id ?? null,
          check_in: updatedRes.rows[0].check_in ?? null,
          check_out: updatedRes.rows[0].check_out ?? null,
          discount_amount: Number(updatedRes.rows[0].discount_amount || 0)
        },
        price_difference: priceDifference,
        quoted_price_difference: quotedPriceDifference,
        keep_current_price: keepCurrentPrice,
        edited_by: actor,
        actor: actor,
        actor_name_snapshot: actor
      }),
      `EDIT-RES-${reservationId}-${Date.now()}`,
      propertyId
    ]
  );

  return {
    reservation: updatedRes.rows[0],
    old_total_price: oldTotalPrice,
    new_total_price: finalTotalAfterDiscount,
    price_difference: priceDifference,
    quoted_total_price: quotedTotalAfterDiscount,
    quoted_price_difference: quotedPriceDifference,
    current_row: current,
    property_id: propertyId,
    booking_id: bookingId
  };
}

// ============================================================================
// PREVIEW (read-only, no mutation)
// ============================================================================

/**
 * Preview reservation edit changes and pricing comparison
 */
export async function previewReservationEdit(
  pool: Pool,
  reservationId: number,
  payload: ReservationEditPayload
) {
  const rRes = await pool.query(
    `SELECT r.*, b.property_id, b.booker_name AS b_booker_name, b.booker_phone AS b_booker_phone,
            rm.room_number, COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot) AS current_room_type_id
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     LEFT JOIN rooms rm ON rm.id = r.room_id
     WHERE r.id = $1`,
    [reservationId]
  );

  if (rRes.rows.length === 0) {
    throw new Error(`Reservasi #${reservationId} tidak ditemukan.`);
  }

  const current = rRes.rows[0];
  const propertyId = Number(current.property_id);

  if (payload.property_id !== undefined && payload.property_id !== null && Number(payload.property_id) !== propertyId) {
    const err: any = new Error(`Reservasi #${reservationId} bukan milik properti #${payload.property_id}`);
    err.statusCode = 403;
    err.code = 'PROPERTY_MISMATCH';
    throw err;
  }

  const targetRoomTypeId = payload.room_type_id || current.current_room_type_id;
  // RE-F01: same logic as apply path — when preserve_rate_plan is set, the
  // server resolves the plan to the reservation's current plan so no catalog
  // quote for a changed plan can trigger a hidden reprice.
  const preserveRatePlan = payload.preserve_rate_plan === true;
  let targetRatePlanId: number | null = preserveRatePlan
    ? Number(current.rate_plan_id || 0) || null
    : (payload.rate_plan_id !== undefined ? payload.rate_plan_id : current.rate_plan_id);
  const targetCheckIn = payload.check_in || normalizeHotelDate(current.check_in);
  const targetCheckOut = payload.check_out || normalizeHotelDate(current.check_out);
  const targetStayType = payload.stay_type || current.stay_type || 'OVERNIGHT';
  const targetAdults = payload.adults !== undefined ? payload.adults : current.adults;
  const targetChildren = payload.children !== undefined ? payload.children : current.children;

  // OTA stale rate plan guard in preview too
  const roomTypeChanged = Number(targetRoomTypeId) !== Number(current.current_room_type_id || current.room_type_id);
  const ratePlanChanged = Number(targetRatePlanId || 0) !== Number(current.rate_plan_id || 0);
  const roomChanged = payload.room_id !== undefined && Number(payload.room_id) !== Number(current.room_id);
  const stayTypeChanged = payload.stay_type !== undefined && String(payload.stay_type) !== String(current.stay_type || 'OVERNIGHT');
  const datesChanged = targetCheckIn !== normalizeHotelDate(current.check_in) || targetCheckOut !== normalizeHotelDate(current.check_out);
  // Metadata-only preview: no price-affecting dimension moved. For these, the
  // UI knows no price decision modal is needed (preserve_price_context: true).
  const previewMetadataOnly = !datesChanged && !roomTypeChanged && !ratePlanChanged
    && !roomChanged && !stayTypeChanged;

  const isOta = current.ota_source_id != null;
  if (!preserveRatePlan && targetRatePlanId && (roomTypeChanged || isOta)) {
    const rpCheck = await pool.query(
      'SELECT id, room_type_id FROM rate_plans WHERE id = $1 AND property_id = $2',
      [targetRatePlanId, propertyId]
    );
    if (rpCheck.rows.length === 0 || Number(rpCheck.rows[0].room_type_id) !== Number(targetRoomTypeId)) {
      targetRatePlanId = null;
    }
  }

  // Check room overlap if physical room is provided/changed
  let roomOverlapConflict = false;
  let overlapMessage: string | null = null;
  const targetRoomId = payload.room_id !== undefined ? payload.room_id : current.room_id;

  if (targetRoomId) {
    const roomPropRes = await pool.query('SELECT property_id, room_type_id FROM rooms WHERE id = $1', [targetRoomId]);
    if (roomPropRes.rows.length === 0 || Number(roomPropRes.rows[0].property_id) !== propertyId) {
      const err: any = new Error(`Kamar #${targetRoomId} bukan milik properti #${propertyId}`);
      err.statusCode = 403;
      err.code = 'PROPERTY_MISMATCH';
      throw err;
    }
    if (Number(roomPropRes.rows[0].room_type_id) !== Number(targetRoomTypeId)) {
      const err: any = new Error(`Kamar #${targetRoomId} tidak sesuai dengan tipe kamar yang dipilih.`);
      err.statusCode = 400;
      err.code = 'ROOM_TYPE_MISMATCH';
      throw err;
    }

    const overlapRes = await pool.query(
      `SELECT r.id, r.guest_name, r.check_in, r.check_out
       FROM reservations r
       WHERE r.room_id = $1
         AND r.id != $2
         AND r.status IN ('BOOKED', 'CHECKED_IN', 'GUARANTEED', 'CONFIRMED')
         AND r.check_in < $3 AND r.check_out > $4`,
      [targetRoomId, reservationId, targetCheckOut, targetCheckIn]
    );

    if (overlapRes.rows.length > 0) {
      roomOverlapConflict = true;
      overlapMessage = `Kamar sudah ditempati oleh reservasi lain (#${overlapRes.rows[0].id} - ${overlapRes.rows[0].guest_name})`;
    }
  }

  // Calculate new quote (skip for OTA — manual rate is authoritative;
  // also skip for metadata-only non-OTA — no price dimension changed, so
  // the stored price must not be overwritten by a catalog recalculation)
  let quote: any;
  const currentTotalPrice = Number(current.total_price || 0);
  const previewNightlyRes = await pool.query(
    `SELECT COALESCE(SUM(total_amount), 0) AS nightly_room_sum
       FROM reservation_nightly_rates
      WHERE reservation_id = $1`,
    [reservationId]
  );
  const previewNightlySum = Math.round(Number(previewNightlyRes.rows[0]?.nightly_room_sum || 0));
  const rawPreviewSubtotal = Number(current.subtotal_amount || current.total_price || 0);
  const currentSubtotal =
    !Boolean(current.is_manual_override) && !isOta && previewNightlySum > 0
      ? previewNightlySum
      : rawPreviewSubtotal;

  if (isOta) {
    quote = {
      rate_plan: { name: 'OTA Manual Rate' },
      nights: Math.max(1, Math.round((new Date(targetCheckOut).getTime() - new Date(targetCheckIn).getTime()) / 86400000)),
      room_subtotal: currentSubtotal,
      service_amount: Number(current.service_amount || 0),
      tax_amount: Number(current.tax_amount || 0),
      grand_total: currentTotalPrice,
      nightly_breakdown: []
    };
  } else if (previewMetadataOnly) {
    // Metadata-only: use the stored price directly — no catalog quote.
    quote = {
      rate_plan: { name: 'Preserved Price' },
      nights: Math.max(1, Math.round((new Date(targetCheckOut).getTime() - new Date(targetCheckIn).getTime()) / 86400000)),
      room_subtotal: currentSubtotal,
      service_amount: Number(current.service_amount || 0),
      tax_amount: Number(current.tax_amount || 0),
      grand_total: currentTotalPrice,
      nightly_breakdown: []
    };
  } else {
    quote = normalizeQuoteToCommercialRoomGross(await calculatePriceQuote(pool, {
      property_id: propertyId,
      room_type_id: Number(targetRoomTypeId),
      rate_plan_id: targetRatePlanId ? Number(targetRatePlanId) : undefined,
      check_in: String(targetCheckIn),
      check_out: String(targetCheckOut),
      stay_type: targetStayType,
      adults: targetAdults ? Number(targetAdults) : undefined,
      children: targetChildren ? Number(targetChildren) : undefined
    }));
  }

  const newTotalPrice = isOta || previewMetadataOnly
    ? currentTotalPrice
    : Math.max(0, Number(quote.grand_total || 0) - Number(current.discount_amount || 0));
  const settlement = calculateEditSettlement(
    currentTotalPrice,
    newTotalPrice,
    Number(current.amount_paid || 0),
    Number(current.applied_deposit || 0)
  );

  return {
    reservation_id: reservationId,
    property_id: propertyId,
    is_ota: isOta,
    // RE-F01: UI uses this flag to suppress the price-decision modal when
    // no price dimension changed and the operator did not explicitly pick a
    // different rate plan.
    preserve_price_context: previewMetadataOnly && !isOta && preserveRatePlan,
    current: {
      room_type_id: current.current_room_type_id || current.room_type_id,
      room_id: current.room_id,
      room_number: current.room_number,
      rate_plan_id: current.rate_plan_id,
      check_in: current.check_in,
      check_out: current.check_out,
      stay_type: current.stay_type,
      subtotal_amount: currentSubtotal,
      total_price: currentTotalPrice,
      amount_paid: Number(current.amount_paid || 0),
      applied_deposit: Number(current.applied_deposit || 0),
      remaining_balance: Number(current.remaining_balance || 0)
    },
    quote: {
      room_type_id: targetRoomTypeId,
      room_id: targetRoomId,
      rate_plan_id: targetRatePlanId,
      rate_plan_name: quote.rate_plan?.name || 'Standard Rate',
      check_in: targetCheckIn,
      check_out: targetCheckOut,
      stay_type: targetStayType,
      nights: quote.nights,
      room_subtotal: quote.room_subtotal,
      service_amount: quote.service_amount,
      tax_amount: quote.tax_amount,
      grand_total: newTotalPrice,
      nightly_breakdown: quote.nightly_breakdown
    },
    old_total: currentTotalPrice,
    new_total: newTotalPrice,
    price_difference: settlement.priceDifference,
    amount_paid: Number(current.amount_paid || 0),
    applied_deposit: Number(current.applied_deposit || 0),
    effective_settlement: settlement.effectiveSettlement,
    new_remaining_before_payment: settlement.newRemainingBeforePayment,
    payment_required: settlement.paymentRequired,
    room_overlap_conflict: roomOverlapConflict,
    overlap_message: overlapMessage
  };
}

// ============================================================================
// PUBLIC: NORMAL EDIT (no payment)
// ============================================================================

/**
 * Execute reservation edit with full ledger, rate snapshot, and folio reconciliation.
 * Used for standard edit-save (no difference payment).
 */
export async function executeReservationEdit(
  pool: Pool,
  reservationId: number,
  payload: ReservationEditPayload,
  actor: string = 'USER'
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await applyReservationEdit(client, reservationId, payload, {
      keepCurrentPrice: false,
      bookedOnly: true,
      requireAssignedRoom: true,
      actor
    });
    await client.query('COMMIT');
    return { ...result.reservation, property_id: result.property_id };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ============================================================================
// PUBLIC: EDIT + DIFFERENCE PAYMENT (atomic)
// ============================================================================

export interface EditWithPaymentPayload extends ReservationEditPayload {
  payment_method?: string;
  payment_amount?: number;
  amount_tendered?: number;
  evidence_note?: string | null;
  evidence_type?: string;
  keep_current_price?: boolean;
  idempotency_key?: string;
  expected_new_total?: number;
}

export interface EditWithPaymentFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

export interface EditWithPaymentResult {
  reservation: any;
  payment: any | null;
  evidence: any | null;
  price_difference: number;
  old_total_price: number;
  new_total_price: number;
  effective_settlement: number;
  new_remaining_before_payment: number;
  payment_required: number;
}

function isBreakfastRatePlanRow(rp: any): boolean {
  if (!rp) return false;
  const mp = String(rp.meal_plan || '').trim().toUpperCase();
  if (['WB', 'BB', 'HB', 'FB', 'AI', 'INCLUDE_BREAKFAST', 'WITH_BREAKFAST', 'BREAKFAST'].includes(mp)) {
    return true;
  }
  const combined = `${rp.code || ''} ${rp.name || ''} ${rp.meal_plan_name || ''}`.toUpperCase();
  if (combined.includes('ROOM ONLY') || combined.includes('TANPA SARAPAN')) {
    return false;
  }
  return (
    combined.includes('BREAKFAST') ||
    combined.includes('SARAPAN') ||
    combined.includes('- BF') ||
    combined.includes('-WB') ||
    /\bBF\b/.test(combined)
  );
}

async function applyRatePlanToActiveGroupSiblings(
  client: PoolClient,
  propertyId: number,
  sourceReservationId: number,
  bookingId: number,
  chosenRatePlanId: number,
  payload: EditWithPaymentPayload,
  actor: string
): Promise<number> {
  if (!bookingId || !chosenRatePlanId) return 0;

  const chosenRpRes = await client.query(
    `SELECT id, room_type_id, code, name, meal_plan, rate_type
       FROM rate_plans
      WHERE id = $1 AND property_id = $2`,
    [chosenRatePlanId, propertyId]
  );
  if ((chosenRpRes.rowCount ?? 0) === 0) return 0;
  const chosenRp = chosenRpRes.rows[0];
  const targetIncludesBreakfast = isBreakfastRatePlanRow(chosenRp);

  const allRpRes = await client.query(
    `SELECT id, room_type_id, code, name, meal_plan, rate_type, is_active, is_archived, sort_order
       FROM rate_plans
      WHERE property_id = $1 AND is_active = TRUE AND COALESCE(is_archived, FALSE) = FALSE
      ORDER BY sort_order ASC, id ASC`,
    [propertyId]
  );
  const allRatePlans = allRpRes.rows;

  const siblingsRes = await client.query(
    `SELECT r.*, COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot) AS current_room_type_id
       FROM reservations r
       LEFT JOIN rooms rm ON rm.id = r.room_id
      WHERE r.booking_id = $1
        AND r.id <> $2
        AND r.status IN ('BOOKED', 'CHECKED_IN')
        AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
      ORDER BY r.stay_sequence ASC, r.id ASC
      FOR UPDATE OF r`,
    [bookingId, sourceReservationId]
  );

  let updatedCount = 0;
  for (const sib of siblingsRes.rows) {
    const sibId = Number(sib.id);
    const sibRoomTypeId = Number(sib.current_room_type_id || 0);
    if (!sibRoomTypeId || sib.ota_source_id != null) continue;

    // Skip if approved complimentary exists
    const compRes = await client.query(
      `SELECT 1 FROM reservation_complimentary_requests WHERE reservation_id = $1 AND property_id = $2 AND status = 'APPROVED' LIMIT 1`,
      [sibId, propertyId]
    );
    if ((compRes.rowCount ?? 0) > 0) continue;

    const sibStayType = String(sib.stay_type || 'OVERNIGHT').toUpperCase() as 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT';
    const compatiblePlans = allRatePlans.filter(
      (rp: any) =>
        Number(rp.room_type_id) === sibRoomTypeId &&
        (sibStayType === 'DAY_USE' ? rp.rate_type === 'DAY_USE' : rp.rate_type !== 'DAY_USE')
    );
    if (compatiblePlans.length === 0) continue;

    let matchedRp: any = null;
    if (sibRoomTypeId === Number(chosenRp.room_type_id)) {
      matchedRp = compatiblePlans.find((rp: any) => Number(rp.id) === Number(chosenRp.id)) || null;
    }
    if (!matchedRp) {
      matchedRp = compatiblePlans.find((rp: any) => isBreakfastRatePlanRow(rp) === targetIncludesBreakfast) || null;
    }
    if (!matchedRp) continue;

    const sibCheckIn = normalizeHotelDate(sib.check_in);
    const sibCheckOut = normalizeHotelDate(sib.check_out);
    const sibQuote = normalizeQuoteToCommercialRoomGross(
      await calculatePriceQuote(client, {
        property_id: propertyId,
        room_type_id: sibRoomTypeId,
        rate_plan_id: Number(matchedRp.id),
        check_in: String(sibCheckIn),
        check_out: String(sibCheckOut),
        stay_type: sibStayType === 'DAY_USE' ? 'DAY_USE' : 'OVERNIGHT'
      })
    );

    const sibDiscountPct = Math.max(0, Number(sib.discount_percent || 0));
    const sibDiscount = sibDiscountPct > 0
      ? Math.min(sibQuote.grand_total, Math.max(0, Math.round((sibQuote.grand_total * sibDiscountPct) / 100)))
      : Math.max(0, Math.round(Number(sib.discount_amount || 0)));
    const sibFinalTotal = Math.max(0, sibQuote.grand_total - sibDiscount);
    const sibAmountPaid = Number(sib.amount_paid || 0);
    const sibAppliedDeposit = Number(sib.applied_deposit || 0);
    const sibEffectiveSettlement = sibAmountPaid + sibAppliedDeposit;
    const sibRemaining = Math.max(0, sibFinalTotal - sibEffectiveSettlement);
    const sibPayStatus =
      sibEffectiveSettlement >= sibFinalTotal
        ? 'PAID'
        : sibEffectiveSettlement > 0
        ? 'PARTIAL'
        : 'UNPAID';

    await client.query(`DELETE FROM reservation_nightly_rates WHERE reservation_id = $1`, [sibId]);
    await createReservationRateSnapshots(client, sibId, propertyId, sibQuote);

    await client.query(
      `UPDATE reservations
          SET rate_plan_id = $1,
              subtotal_amount = $2,
              service_amount = $3,
              tax_amount = $4,
              discount_amount = $5,
              total_price = $6,
              remaining_balance = $7,
              payment_status = $8,
              is_manual_override = FALSE,
              manual_override_reason = NULL
        WHERE id = $9`,
      [
        Number(matchedRp.id),
        sibQuote.grand_total,
        sibQuote.service_amount,
        sibQuote.tax_amount,
        sibDiscount,
        sibFinalTotal,
        sibRemaining,
        sibPayStatus,
        sibId
      ]
    );

    const sibRcUpdate = await client.query(
      `UPDATE folio_entries
          SET amount = $1, base_amount = $2, unit_price = $2, tax_amount = $3, service_amount = $4
        WHERE reservation_id = $5 AND entry_type = 'ROOM_CHARGE' AND COALESCE(is_voided, FALSE) = FALSE`,
      [sibQuote.grand_total, sibQuote.room_subtotal, sibQuote.tax_amount, sibQuote.service_amount, sibId]
    );
    if ((sibRcUpdate.rowCount ?? 0) === 0 && sibQuote.grand_total > 0) {
      await client.query(
        `INSERT INTO folio_entries (
           reservation_id, property_id, entry_type, source_type, description,
           amount, direction, base_amount, unit_price, quantity, tax_amount, service_amount, status
         ) VALUES ($1, $2, 'ROOM_CHARGE', 'ROOM_CHARGE', 'Reservasi kamar', $3, 'DEBIT', $4, $4, 1, $5, $6, 'POSTED')`,
        [sibId, propertyId, sibQuote.grand_total, sibQuote.room_subtotal, sibQuote.tax_amount, sibQuote.service_amount]
      );
    }

    if (sibDiscount > 0) {
      const sibDiscDesc = sib.discount_reason
        ? `Diskon Keseluruhan: ${sib.discount_reason}`
        : 'Diskon Keseluruhan';
      const sibDiscUpdate = await client.query(
        `UPDATE folio_entries
            SET amount = $1, description = $2
          WHERE reservation_id = $3 AND entry_type = 'DISCOUNT' AND direction = 'CREDIT' AND COALESCE(is_voided, FALSE) = FALSE`,
        [sibDiscount, sibDiscDesc, sibId]
      );
      if ((sibDiscUpdate.rowCount ?? 0) === 0) {
        await client.query(
          `INSERT INTO folio_entries (
             reservation_id, property_id, entry_type, source_type, source_id, description, amount, direction
           ) VALUES ($1, $2, 'DISCOUNT', 'GLOBAL_DISCOUNT', $3, $4, $5, 'CREDIT')`,
          [sibId, propertyId, String(bookingId), sibDiscDesc, sibDiscount]
        );
      }
    }

    if (targetIncludesBreakfast && Array.isArray(payload.breakfast_items) && payload.breakfast_items.length > 0) {
      const normBf = normalizeBreakfastSelectionItems(payload.breakfast_items);
      if (normBf.length > 0) {
        await client.query(
          `UPDATE reservations
              SET breakfast_items_json = COALESCE(breakfast_items_json, $1::jsonb)
            WHERE id = $2`,
          [JSON.stringify(normBf), sibId]
        );
      }
    }

    await recalculateReservationFinancials(client, sibId, propertyId, Math.max(0, sibAmountPaid));

    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ('PMS', 'GROUP_RATE_PLAN_BULK_UPDATE', 'RESERVATION', $1, $2, $3, $4)`,
      [
        String(sibId),
        JSON.stringify({
          source_reservation_id: sourceReservationId,
          booking_id: bookingId,
          new_rate_plan_id: Number(matchedRp.id),
          new_rate_plan_name: matchedRp.name,
          new_total_price: sibFinalTotal,
          actor
        }),
        `bulk-rp-${sourceReservationId}-${Date.now()}`,
        propertyId
      ]
    );

    updatedCount++;
  }

  return updatedCount;
}
function calculateEditSettlement(
  oldTotal: number,
  newTotal: number,
  amountPaid: number,
  appliedDeposit: number
) {
  const priceDifference = Math.round(newTotal - oldTotal);
  const effectiveSettlement = Math.max(0, Math.round(amountPaid) + Math.round(appliedDeposit));
  const newRemainingBeforePayment = Math.max(0, Math.round(newTotal) - effectiveSettlement);
  const paymentRequired = Math.min(Math.max(0, priceDifference), newRemainingBeforePayment);
  return { priceDifference, effectiveSettlement, newRemainingBeforePayment, paymentRequired };
}

/**
 * Atomic reservation edit + optional difference payment.
 *
 * Reuses applyReservationEdit for the core edit logic.
 * Adds payment orchestration in the SAME transaction.
 *
 * keep_current_price=true: metadata changes, price preserved, no payment.
 * keep_current_price=false + positive difference: PAYMENT required with evidence.
 * keep_current_price=false + negative difference: price lowered, no automatic refund.
 * OTA: manual rate is authoritative, no reprice regardless of keep_current_price.
 */
export async function executeReservationEditWithPayment(
  pool: Pool,
  reservationId: number,
  payload: EditWithPaymentPayload,
  file: EditWithPaymentFile | null,
  actor: string = 'USER'
): Promise<EditWithPaymentResult> {
  const client = await pool.connect();
  let savedStorageKey: string | null = null;

  try {
    await client.query('BEGIN');

    const idempotencyKey = String(payload.idempotency_key || '').trim();
    if (!idempotencyKey) {
      const err: any = new Error('Idempotency-Key wajib dikirim untuk menyimpan edit reservasi.');
      err.statusCode = 400;
      err.code = 'IDEMPOTENCY_KEY_REQUIRED';
      throw err;
    }
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('oak_edit_payment_' || $1 || '_' || $2))`,
      [reservationId, idempotencyKey]
    );

    const ownership = await client.query(
      `SELECT b.property_id
       FROM reservations r JOIN bookings b ON b.id = r.booking_id
       WHERE r.id = $1 FOR UPDATE OF r`,
      [reservationId]
    );
    if (ownership.rows.length === 0) {
      const err: any = new Error(`Reservasi #${reservationId} tidak ditemukan.`);
      err.statusCode = 404;
      throw err;
    }
    if (Number(ownership.rows[0].property_id) !== Number(payload.property_id)) {
      const err: any = new Error(`Reservasi #${reservationId} bukan milik properti #${payload.property_id}`);
      err.statusCode = 403;
      err.code = 'PROPERTY_MISMATCH';
      throw err;
    }

    const paymentCorrelationId = `edit-payment:${payload.property_id}:${reservationId}:${idempotencyKey}`;
    const existingPayment = await client.query(
      `SELECT * FROM payment_transactions
       WHERE reservation_id = $1 AND correction_group_id = $2 AND status = 'SUCCESS'
       ORDER BY id DESC LIMIT 1`,
      [reservationId, paymentCorrelationId]
    );
    if (existingPayment.rows.length > 0) {
      const existingReservation = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
      const existingEvidence = await client.query(
        `SELECT * FROM payment_evidences
         WHERE payment_transaction_id = $1 AND is_active = TRUE
         ORDER BY id DESC LIMIT 1`,
        [existingPayment.rows[0].id]
      );
      await client.query('COMMIT');
      const paymentAmount = Number(existingPayment.rows[0].amount || 0);
      const currentTotal = Number(existingReservation.rows[0].total_price || 0);
      const currentAmountPaid = Number(existingReservation.rows[0].amount_paid || 0);
      const currentAppliedDeposit = Number(existingReservation.rows[0].applied_deposit || 0);
      return {
        reservation: existingReservation.rows[0],
        payment: existingPayment.rows[0],
        evidence: existingEvidence.rows[0] || null,
        price_difference: paymentAmount,
        old_total_price: currentTotal - paymentAmount,
        new_total_price: currentTotal,
        effective_settlement: currentAmountPaid + currentAppliedDeposit,
        new_remaining_before_payment: Math.max(0, currentTotal - currentAmountPaid - currentAppliedDeposit),
        payment_required: paymentAmount
      };
    }

    // Apply canonical edit (reuses shared logic)
    const editResult = await applyReservationEdit(client, reservationId, payload, {
      keepCurrentPrice: payload.keep_current_price === true,
      bookedOnly: !payload.allow_checked_in,
      requireAssignedRoom: true,
      actor
    });

    if (
      payload.apply_rate_plan_to_group === true &&
      editResult.reservation?.booking_id &&
      editResult.reservation?.rate_plan_id
    ) {
      await applyRatePlanToActiveGroupSiblings(
        client,
        editResult.property_id,
        reservationId,
        Number(editResult.reservation.booking_id),
        Number(editResult.reservation.rate_plan_id),
        payload,
        actor
      );
    }

    const { old_total_price, new_total_price, price_difference } = editResult;
    const propertyId = editResult.property_id;
    if (
      !payload.allow_checked_in &&
      payload.expected_new_total !== undefined &&
      Math.round(Number(payload.expected_new_total)) !== Math.round(editResult.quoted_total_price)
    ) {
      const err: any = new Error('Quote harga telah berubah. Muat ulang quote sebelum menyimpan.');
      err.statusCode = 409;
      err.code = 'STALE_PRICE_QUOTE';
      err.details = {
        expected_new_total: Number(payload.expected_new_total),
        current_new_total: editResult.quoted_total_price
      };
      throw err;
    }

    const settlement = calculateEditSettlement(
      old_total_price,
      new_total_price,
      Number(editResult.current_row.amount_paid || 0),
      Number(editResult.current_row.applied_deposit || 0)
    );

    // Payment orchestration uses the server-derived required amount. A price
    // increase can be smaller than an existing outstanding balance, or fully
    // covered by prior settlement, so it must not post raw price_difference.
    //
    // Payment is OPTIONAL on save: when no payment details are supplied the
    // edit is committed with the recalculated remaining_balance and the
    // operator settles later from Detail Reservasi → Pembayaran. The existing
    // atomic payment validation still applies whenever payment is supplied.
    let paymentRow: any = null;
    let evidenceRow: any = null;
    let savedEvidence: { storageKey: string; absolutePath: string; fileSizeBytes: number } | null = null;

    const requestedPaymentMethod = String(payload.payment_method || '').trim();
    const explicitEditPaymentAmount = payload.allow_checked_in && Number(payload.payment_amount) > 0
      ? Math.round(Number(payload.payment_amount))
      : 0;
    const effectivePaymentAmount = explicitEditPaymentAmount > 0
      ? explicitEditPaymentAmount
      : settlement.paymentRequired;
    const paymentRequested = requestedPaymentMethod.length > 0 || Boolean(file);

    if (!payload.keep_current_price && effectivePaymentAmount > 0 && paymentRequested) {
      const paymentAmount = effectivePaymentAmount;
      const paymentMethod = requestedPaymentMethod;

      if (!paymentMethod) {
        const err: any = new Error('Metode pembayaran selisih wajib dipilih.');
        err.statusCode = 400;
        err.code = 'PAYMENT_METHOD_REQUIRED';
        throw err;
      }

      if (paymentMethod === 'CASH') {
        const tendered = Number(payload.amount_tendered);
        if (!Number.isInteger(tendered) || tendered < paymentAmount) {
          const shortage = Number.isFinite(tendered) ? Math.max(0, paymentAmount - tendered) : paymentAmount;
          const err: any = new Error(`Uang diterima kurang Rp${shortage.toLocaleString('id-ID')}.`);
          err.statusCode = 400;
          err.code = 'INSUFFICIENT_CASH_TENDER';
          err.details = { payment_required: paymentAmount, amount_tendered: Number.isFinite(tendered) ? tendered : null, shortage };
          throw err;
        }
      } else {
        const submittedAmount = Number(payload.payment_amount);
        if (!Number.isInteger(submittedAmount) || submittedAmount !== paymentAmount) {
          const err: any = new Error('Nominal pembayaran harus sama dengan jumlah yang wajib dibayar sekarang.');
          err.statusCode = 400;
          err.code = 'PAYMENT_AMOUNT_MISMATCH';
          err.details = { payment_required: paymentAmount, submitted_amount: Number.isFinite(submittedAmount) ? submittedAmount : null };
          throw err;
        }
      }

      // Backend evidence requirement
      if (!file) {
        const err: any = new Error('Bukti pembayaran selisih wajib dilampirkan.');
        err.statusCode = 400;
        err.code = 'PAYMENT_EVIDENCE_REQUIRED';
        throw err;
      }

      const fileValidation = validateEvidenceUpload(file);
      if (!fileValidation.valid) {
        const err: any = new Error(fileValidation.error || 'File bukti pembayaran tidak valid');
        err.statusCode = 400;
        err.code = fileValidation.code || 'INVALID_FILE';
        throw err;
      }

      // Save evidence file (outside transaction — filesystem)
      savedEvidence = await saveEvidenceFile(propertyId, file);
      savedStorageKey = savedEvidence.storageKey;

      const paymentResult = await createPaymentInTransaction(client, {
        propertyId,
        reservationId,
        amount: paymentAmount,
        paymentMethod,
        referenceCode: `TXN-EDIT-${idempotencyKey}`,
        transactionType: 'PAYMENT',
        requireEvidence: true,
        file,
        evidenceType: payload.evidence_type as any,
        evidenceNote: payload.evidence_note || null,
        actorNameSnapshot: actor,
        correlationId: paymentCorrelationId,
        recalculateFromFolio: true
      }, savedEvidence);
      paymentRow = paymentResult.payment;
      evidenceRow = paymentResult.evidence;
      editResult.reservation = paymentResult.reservation;
    }

    await client.query('COMMIT');

    return {
      reservation: editResult.reservation,
      payment: paymentRow,
      evidence: evidenceRow,
      price_difference,
      old_total_price,
      new_total_price,
      effective_settlement: settlement.effectiveSettlement,
      new_remaining_before_payment: settlement.newRemainingBeforePayment,
      payment_required: settlement.paymentRequired
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (savedStorageKey) {
      await deleteEvidenceFile(savedStorageKey).catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }
}
