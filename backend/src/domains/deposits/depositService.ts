import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { deleteEvidenceFile, saveEvidenceFile, validateEvidenceUpload } from '../payments/evidenceStorageService';
import { recalculateReservationFinancials } from '../stayCharges/stayChargesService';
import { generateDepositNumber } from './depositNumberService';
import { enrichGroupRowsWithReleaseMetadata, deriveGroupGuaranteeStateFromChildren } from '../guarantees/bookingGroupReleaseEligibility';
import type {
  ApplyDepositInput,
  ApplyGroupDepositInput,
  DepositBalanceSummary,
  DepositEventType,
  DepositPurpose,
  DepositReconciliationIssue,
  DepositScope,
  DepositStatus,
  EvidenceUpload,
  ReceiveDepositInput,
  RefundDepositInput,
  ReverseDepositInput,
  UnapplyDepositInput
} from './depositTypes';

const SUPPORTED_PAYMENT_METHODS = new Set([
  'CASH',
  'TRANSFER',
  'BANK_TRANSFER',
  'QRIS',
  'CARD',
  'DEBIT_CARD',
  'CREDIT_CARD'
]);

const SUPPORTED_DEPOSIT_PURPOSES = new Set<string>([
  'ADVANCE_PAYMENT',
  'SECURITY_DEPOSIT'
]);

function domainError(statusCode: number, code: string, message: string, details?: unknown): Error {
  return Object.assign(new Error(message), { statusCode, code, details });
}

function requirePositiveInteger(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw domainError(400, 'VALIDATION_ERROR', `${field} must be a positive integer`);
  }
  return parsed;
}

function normalizePaymentMethod(value: unknown): string {
  const method = String(value || '').trim().toUpperCase();
  if (!SUPPORTED_PAYMENT_METHODS.has(method)) {
    throw domainError(400, 'UNSUPPORTED_PAYMENT_METHOD', 'Unsupported payment method');
  }
  return method;
}

function validateIdempotencyKey(value: unknown): string {
  const key = String(value || '').trim();
  if (!key || key.length > 150) {
    throw domainError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid idempotency key is required');
  }
  return key;
}

function validateScope(value: unknown): DepositScope {
  if (value === undefined || value === null) return 'ROOM_RESERVATION';
  const s = String(value);
  if (s === 'ROOM_RESERVATION' || s === 'BOOKING_GROUP') return s as DepositScope;
  throw domainError(400, 'INVALID_SCOPE', `Invalid deposit scope: ${value}. Allowed values: ROOM_RESERVATION, BOOKING_GROUP`);
}

/**
 * DEPOSIT-PURPOSE-PHASE-A:
 * Semua deposit create baru WAJIB purpose explicit (ADVANCE_PAYMENT | SECURITY_DEPOSIT).
 * Missing / NULL / invalid -> 400 VALIDATION_ERROR (fail-closed, tanpa default).
 * Deposit lama (baris existing dengan purpose NULL) tetap readable sebagai
 * LEGACY/UNKNOWN di read path (hydrateDeposit SELECT *); tidak ada backfill.
 */
function normalizeDepositPurpose(value: unknown): DepositPurpose {
  const purpose = String(value ?? '').trim().toUpperCase();
  if (!SUPPORTED_DEPOSIT_PURPOSES.has(purpose)) {
    throw domainError(400, 'VALIDATION_ERROR', `Deposit purpose is required for new deposits. Allowed values: ADVANCE_PAYMENT, SECURITY_DEPOSIT (got: ${value === undefined ? 'missing' : JSON.stringify(value)})`);
  }
  return purpose as DepositPurpose;
}

function validateEvidence(file?: EvidenceUpload | null): void {
  if (!file) return;
  const validation = validateEvidenceUpload(file);
  if (!validation.valid) {
    throw domainError(400, validation.code || 'INVALID_FILE', validation.error || 'Invalid payment evidence');
  }
}

function asInteger(value: unknown): number {
  const parsed = Number(value || 0);
  if (!Number.isSafeInteger(parsed)) {
    throw domainError(409, 'DEPOSIT_INVARIANT_VIOLATION', 'Deposit amount exceeds safe integer range');
  }
  return parsed;
}

export function deriveDepositBalance(events: any[]): DepositBalanceSummary {
  let effectiveReceived = 0;
  let applied = 0;
  let refunded = 0;
  let reversedReceived = 0;
  let unapplied = 0;

  for (const event of events) {
    const amount = asInteger(event.amount);
    switch (String(event.event_type) as DepositEventType) {
      case 'RECEIVED':
        effectiveReceived += amount;
        break;
      case 'APPLY':
        applied += amount;
        break;
      case 'UNAPPLY':
        // DEPOSIT-PURPOSE-PHASE-A (schema support only):
        // UNAPPLY events are now permitted by the schema. Balance projection
        // must remain total over the extended event set: an UNAPPLY reverses a
        // prior APPLY, so it decrements applied and returns the amount to
        // remaining custody. The unapplyDeposit service/endpoint itself is
        // Phase B and is NOT exposed yet — no UNAPPLY event can be created
        // through any runtime path in Phase A.
        applied -= amount;
        unapplied += amount;
        break;
      case 'REFUND':
        refunded += amount;
        break;
      case 'REVERSAL':
        if (String(event.reversed_event_type || 'RECEIVED') !== 'RECEIVED') {
          throw domainError(409, 'UNSUPPORTED_REVERSAL', 'Phase 1A only supports reversal of RECEIVED events');
        }
        reversedReceived += amount;
        break;
      default:
        throw domainError(409, 'DEPOSIT_INVARIANT_VIOLATION', `Unknown deposit event type ${event.event_type}`);
    }
  }

  effectiveReceived -= reversedReceived;
  const remaining = effectiveReceived - applied - refunded;
  if (effectiveReceived < 0 || remaining < 0 || applied < 0 || applied + refunded > effectiveReceived) {
    throw domainError(409, 'DEPOSIT_INVARIANT_VIOLATION', 'Derived deposit balance is negative or over-consumed', {
      effective_received: effectiveReceived,
      applied,
      refunded,
      reversed_received: reversedReceived,
      unapplied,
      remaining
    });
  }

  let status: DepositStatus;
  if (reversedReceived > 0 && effectiveReceived === 0 && applied === 0 && refunded === 0) {
    status = 'CANCELLED';
  } else if (remaining === 0 && (applied > 0 || refunded > 0)) {
    status = 'CLOSED';
  } else if (remaining > 0 && remaining < effectiveReceived) {
    status = 'PARTIALLY_USED';
  } else {
    status = 'RECEIVED';
  }

  return {
    effective_received: effectiveReceived,
    applied,
    refunded,
    reversed_received: reversedReceived,
    remaining,
    status
  };
}

async function lockReservation(client: PoolClient, propertyId: number, reservationId: number): Promise<any> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('oak_deposit_' || $1))`,
    [reservationId]
  );
  const result = await client.query(
    `SELECT r.*, b.property_id AS booking_property_id, b.id AS booking_id
     FROM reservations r
     LEFT JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1
     FOR UPDATE OF r`,
    [reservationId]
  );
  if ((result.rowCount ?? 0) === 0) {
    throw domainError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found');
  }
  const reservation = result.rows[0];
  if (Number(reservation.booking_property_id) !== propertyId) {
    throw domainError(403, 'CROSS_PROPERTY_RESERVATION', 'Reservation belongs to a different property');
  }
  return reservation;
}

async function validateGroupOwnership(client: PoolClient, propertyId: number, reservationId: number, bookingId: number): Promise<void> {
  const result = await client.query(
    `SELECT 1 FROM bookings WHERE id = $1 AND property_id = $2 LIMIT 1`,
    [bookingId, propertyId]
  );
  if ((result.rowCount ?? 0) === 0) {
    throw domainError(403, 'BOOKING_NOT_FOUND', 'Booking not found or does not belong to this property');
  }
}

async function lockIdempotencyKey(client: PoolClient, propertyId: number, idempotencyKey: string): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('oak_deposit_idempotency_' || $1 || '_' || $2))`,
    [propertyId, idempotencyKey]
  );
}

function assertReservationOpenForDeposit(reservation: any, operation: 'receive' | 'apply'): void {
  const status = String(reservation.status || '').toUpperCase();
  if (status === 'CHECKED_OUT' || status === 'CANCELLED') {
    throw domainError(409, 'RESERVATION_CLOSED_FOR_DEPOSIT', `Cannot ${operation} deposit on a closed reservation`);
  }
}

// ---------------------------------------------------------------------------
// Lock-strategy for BOOKING_GROUP mutations (shared with identityCustodyService)
// ---------------------------------------------------------------------------
// Uses booking-first ordering with NOWAIT on children to prevent deadlock
// against checkout (which locks reservation → booking → siblings).
// ---------------------------------------------------------------------------

const PG_LOCK_NOT_AVAILABLE = '55P03';

function isLockNotAvailable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return String((err as Record<string, unknown>).code) === PG_LOCK_NOT_AVAILABLE;
}

/**
 * Lock all children of a booking in deterministic order using FOR UPDATE NOWAIT.
 */
async function lockGroupChildrenNowait(
  client: PoolClient,
  bookingId: number
): Promise<Array<{ id: number; status: string }>> {
  const res = await client.query(
    `SELECT id, status
     FROM reservations
     WHERE booking_id = $1
     ORDER BY stay_sequence ASC, id ASC
     FOR UPDATE NOWAIT`,
    [bookingId]
  );
  return res.rows as Array<{ id: number; status: string }>;
}

/**
 * Verify no BOOKING_GROUP custody row remains HELD for the given booking/property.
 * Locks relevant custody rows in deterministic order (id ASC) to serialize
 * returnIdentity vs refundDeposit concurrently.
 * Returns true when a HELD custody still exists (caller should reject).
 */
async function hasHeldGroupCustody(
  client: PoolClient,
  propertyId: number,
  bookingId: number
): Promise<boolean> {
  const res = await client.query(
    `SELECT id FROM identity_custody
     WHERE property_id = $1 AND booking_id = $2 AND scope = 'BOOKING_GROUP'
       AND status = 'HELD'
     ORDER BY id ASC
     FOR UPDATE NOWAIT`,
    [propertyId, bookingId]
  );
  return (res.rowCount ?? 0) > 0;
}

async function findIdempotentEvent(
  client: PoolClient,
  propertyId: number,
  idempotencyKey: string,
  expectedType: DepositEventType
): Promise<any | null> {
  const result = await client.query(
    `SELECT e.*, d.deposit_number, pt.payment_method
     FROM deposit_events e
     JOIN deposits d ON d.id = e.deposit_id
     LEFT JOIN payment_transactions pt ON pt.id = e.payment_transaction_id
     WHERE e.property_id = $1 AND e.idempotency_key = $2`,
    [propertyId, idempotencyKey]
  );
  if ((result.rowCount ?? 0) === 0) return null;
  if (String(result.rows[0].event_type) !== expectedType) {
    throw domainError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key was already used for a different operation');
  }
  return result.rows[0];
}

function assertReplayMatches(event: any, expected: {
  reservationId: number;
  depositId?: number;
  amount?: number;
  paymentMethod?: string;
  notes?: string;
  /** DEPOSIT-PURPOSE-PHASE-B: bind UNAPPLY replay to a specific apply event.
   *  When provided, the replayed UNAPPLY event's reversal_of_event_id must match. */
  applyEventId?: number | null;
}): void {
  const mismatch =
    Number(event.reservation_id) !== expected.reservationId
    || (expected.depositId !== undefined && Number(event.deposit_id) !== expected.depositId)
    || (expected.amount !== undefined && asInteger(event.amount) !== expected.amount)
    || (expected.paymentMethod !== undefined && String(event.payment_method || '').toUpperCase() !== expected.paymentMethod)
    || (expected.notes !== undefined && String(event.notes || '') !== expected.notes)
    || (expected.applyEventId !== undefined
      && Number(event.reversal_of_event_id ?? 0) !== expected.applyEventId);
  if (mismatch) {
    throw domainError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key was already used with a different request');
  }
}

async function getEvents(client: PoolClient | Pool, depositId: number): Promise<any[]> {
  const result = await client.query(
    `SELECT e.*, original.event_type AS reversed_event_type
     FROM deposit_events e
     LEFT JOIN deposit_events original ON original.id = e.reversal_of_event_id
     WHERE e.deposit_id = $1
     ORDER BY e.id`,
    [depositId]
  );
  return result.rows;
}

async function updateStatusProjection(client: PoolClient, depositId: number): Promise<DepositBalanceSummary> {
  const summary = deriveDepositBalance(await getEvents(client, depositId));
  await client.query(
    'UPDATE deposits SET status = $1, updated_at = NOW() WHERE id = $2',
    [summary.status, depositId]
  );
  return summary;
}

async function lockDeposit(
  client: PoolClient,
  depositId: number,
  propertyId: number,
  reservationId: number
): Promise<any> {
  const result = await client.query(
    `SELECT * FROM deposits
     WHERE id = $1 AND property_id = $2 AND reservation_id = $3
     FOR UPDATE`,
    [depositId, propertyId, reservationId]
  );
  if ((result.rowCount ?? 0) === 0) {
    throw domainError(404, 'DEPOSIT_NOT_FOUND', 'Deposit not found for this property and reservation');
  }
  return result.rows[0];
}

async function insertEvidence(
  client: PoolClient,
  propertyId: number,
  reservationId: number,
  paymentTransactionId: number,
  file: EvidenceUpload,
  storageKey: string,
  note: string | null,
  actor: { userId: string; name: string; role: string }
): Promise<any> {
  const result = await client.query(
    `INSERT INTO payment_evidences (
       property_id, reservation_id, payment_transaction_id, evidence_type,
       storage_key, original_filename, mime_type, file_size_bytes, note,
       is_active, uploaded_by_user_id, uploaded_by_name_snapshot,
       uploaded_by_role_snapshot, uploaded_at
     ) VALUES ($1, $2, $3, 'DEPOSIT_PROOF', $4, $5, $6, $7, $8, TRUE, $9, $10, $11, NOW())
     RETURNING *`,
    [
      propertyId,
      reservationId,
      paymentTransactionId,
      storageKey,
      file.originalname,
      file.mimetype,
      file.size,
      note,
      actor.userId,
      actor.name,
      actor.role
    ]
  );
  return result.rows[0];
}

async function logDepositAudit(
  client: PoolClient,
  action: string,
  propertyId: number,
  reservationId: number,
  payload: Record<string, unknown>,
  correlationId: string
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
     VALUES ('DEPOSIT', $1, 'RESERVATION', $2, $3, $4, $5)`,
    [action, String(reservationId), JSON.stringify(payload), correlationId, propertyId]
  );
}

async function hydrateDeposit(client: PoolClient | Pool, depositId: number): Promise<any> {
  const result = await client.query('SELECT * FROM deposits WHERE id = $1', [depositId]);
  if ((result.rowCount ?? 0) === 0) return null;
  const deposit = result.rows[0];
  const events = await getEvents(client, depositId);
  return { ...deposit, original_amount: asInteger(deposit.original_amount), events, balance: deriveDepositBalance(events) };
}

type EvidenceResourceOwner = {
  registerStorageKey(storageKey: string): void;
  isOwnedByCaller(): boolean;
  releaseOwnedEvidence(): Promise<void>;
};

type EvidenceRegisteringOwner = Pick<EvidenceResourceOwner, 'registerStorageKey' | 'isOwnedByCaller'>;

export async function receiveDeposit(pool: Pool, input: ReceiveDepositInput): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const reservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const amount = requirePositiveInteger(input.amount, 'amount');
  const method = normalizePaymentMethod(input.paymentMethod);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  validateEvidence(input.evidence);
  const scope = validateScope(input.scope);
  const purpose = normalizeDepositPurpose(input.purpose);

  const client = await pool.connect();
  let ownedStorageKey: string | null = null;
  const owner: EvidenceResourceOwner = {
    registerStorageKey(storageKey) {
      ownedStorageKey = storageKey;
    },
    isOwnedByCaller() {
      return true;
    },
    releaseOwnedEvidence() {
      const key = ownedStorageKey;
      ownedStorageKey = null;
      return key ? deleteEvidenceFile(key).catch(() => {}) : Promise.resolve();
    }
  };
  try {
    await client.query('BEGIN');
    const result = await receiveDepositInTransaction(client, input, owner);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    await owner.releaseOwnedEvidence();
    throw error;
  } finally {
    client.release();
  }
}

export async function receiveDepositInTransaction(
  client: PoolClient,
  input: ReceiveDepositInput,
  owner?: EvidenceRegisteringOwner
): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const reservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const amount = requirePositiveInteger(input.amount, 'amount');
  const method = normalizePaymentMethod(input.paymentMethod);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  validateEvidence(input.evidence);
  const scope = validateScope(input.scope);
  const purpose = normalizeDepositPurpose(input.purpose);

  await lockIdempotencyKey(client, propertyId, idempotencyKey);
  const reservation = await lockReservation(client, propertyId, reservationId);

  const replay = await findIdempotentEvent(client, propertyId, idempotencyKey, 'RECEIVED');
  if (replay) {
    assertReplayMatches(replay, { reservationId, amount, paymentMethod: method });
    const existing = await hydrateDeposit(client, Number(replay.deposit_id));
    return { ...existing, idempotent_replay: true };
  }
  assertReservationOpenForDeposit(reservation, 'receive');

  // For BOOKING_GROUP: validate booking ownership
  const resolvedBookingId = reservation.booking_id ? Number(reservation.booking_id) : null;
  if (scope === 'BOOKING_GROUP') {
    if (!resolvedBookingId) {
      throw domainError(400, 'BOOKING_REQUIRED', 'BOOKING_GROUP deposit requires reservation to be linked to a booking');
    }
    await validateGroupOwnership(client, propertyId, reservationId, resolvedBookingId);
  }

  // New evidence requires a registration owner before numbering/receipt writes.
  // Replay above creates no file and remains compatible without an owner.
  if (input.evidence && (!owner || typeof owner.registerStorageKey !== 'function')) {
    throw domainError(400, 'EVIDENCE_OWNER_REQUIRED',
      'Evidence receipt requires a registering owner to track storage keys');
  }

  const depositNumber = await generateDepositNumber(client, propertyId, 'DEP');
  const paymentResult = await client.query(
    `INSERT INTO payment_transactions (
       reservation_id, property_id, transaction_type, amount, payment_method,
       reference_code, status, created_by, booking_id, scope
     ) VALUES ($1, $2, 'DEPOSIT', $3, $4, $5, 'SUCCESS', $6, $7, $8)
     RETURNING *`,
    [reservationId, propertyId, amount, method, depositNumber, input.actor.name, resolvedBookingId, scope]
  );
  const payment = paymentResult.rows[0];

  let evidence: any = null;
  if (input.evidence) {
    const saved = await saveEvidenceFile(propertyId, input.evidence);
    // Ownership evidence is registered immediately after save so that the
    // caller can compensate even if a later query inside this core throws.
    owner!.registerStorageKey(saved.storageKey);
    evidence = await insertEvidence(
      client,
      propertyId,
      reservationId,
      Number(payment.id),
      input.evidence,
      saved.storageKey,
      input.evidenceNote || null,
      input.actor
    );
  }

  const depositResult = await client.query(
    `INSERT INTO deposits (
       property_id, reservation_id, deposit_number, original_amount,
       payment_method, status, received_by, notes, booking_id, scope, purpose
     ) VALUES ($1, $2, $3, $4, $5, 'RECEIVED', $6, $7, $8, $9, $10)
     RETURNING *`,
    [propertyId, reservationId, depositNumber, amount, method, input.actor.name, input.notes || null, resolvedBookingId, scope, purpose]
  );
  const deposit = depositResult.rows[0];

  const eventResult = await client.query(
    `INSERT INTO deposit_events (
       deposit_id, property_id, reservation_id, event_type, amount,
       payment_transaction_id, idempotency_key, performed_by, notes
     ) VALUES ($1, $2, $3, 'RECEIVED', $4, $5, $6, $7, $8)
     RETURNING *`,
    [deposit.id, propertyId, reservationId, amount, payment.id, idempotencyKey, input.actor.name, input.notes || null]
  );

  const balance = await updateStatusProjection(client, Number(deposit.id));
  await logDepositAudit(client, 'DEPOSIT_RECEIVED', propertyId, reservationId, {
    deposit_id: deposit.id,
    deposit_number: depositNumber,
    deposit_event_id: eventResult.rows[0].id,
    payment_transaction_id: payment.id,
    amount,
    payment_method: method,
    purpose,
    evidence_id: evidence?.id || null,
    actor_user_id: input.actor.userId,
    actor_name: input.actor.name
  }, idempotencyKey);

  return { ...deposit, original_amount: amount, event: eventResult.rows[0], payment, evidence, balance };
}

export async function applyDeposit(pool: Pool, input: ApplyDepositInput): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const reservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const depositId = requirePositiveInteger(input.depositId, 'deposit_id');
  const amount = requirePositiveInteger(input.amount, 'amount');
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockIdempotencyKey(client, propertyId, idempotencyKey);
    const reservation = await lockReservation(client, propertyId, reservationId);
    const deposit = await lockDeposit(client, depositId, propertyId, reservationId);

    // DEPOSIT-PURPOSE-PHASE-A: SECURITY_DEPOSIT is custody-only. It may never be
    // applied to outstanding charges — the only exit is REFUND after check-out.
    // Legacy deposits (purpose NULL) are permissive and keep their original
    // apply behavior (backward-compatible).
    const depositPurpose = deposit.purpose === undefined || deposit.purpose === null
      ? null
      : String(deposit.purpose).trim().toUpperCase();
    if (depositPurpose !== null && depositPurpose !== 'ADVANCE_PAYMENT') {
      // Covers SECURITY_DEPOSIT explicitly, and fails closed on any unexpected
      // non-legacy purpose value so it can never silently apply.
      throw domainError(409, 'SECURITY_DEPOSIT_APPLY_FORBIDDEN',
        depositPurpose === 'SECURITY_DEPOSIT'
          ? 'Jaminan (SECURITY_DEPOSIT) tidak dapat digunakan ke tagihan. Jaminan bersifat custody dan dikembalikan setelah check-out via Refund Deposit.'
          : `Deposit dengan purpose ${depositPurpose} tidak dapat diterapkan ke tagihan.`);
    }

    const replay = await findIdempotentEvent(client, propertyId, idempotencyKey, 'APPLY');
    if (replay) {
      assertReplayMatches(replay, { reservationId, depositId, amount });
      const existing = await hydrateDeposit(client, depositId);
      await client.query('COMMIT');
      return { ...existing, event: replay, idempotent_replay: true };
    }
    assertReservationOpenForDeposit(reservation, 'apply');

    const before = deriveDepositBalance(await getEvents(client, depositId));
    if (before.status === 'CANCELLED' || before.status === 'CLOSED') {
      throw domainError(409, 'DEPOSIT_NOT_OPEN', 'Deposit is not available for application');
    }
    if (amount > before.remaining) {
      throw domainError(409, 'INSUFFICIENT_DEPOSIT_BALANCE', 'Apply amount exceeds remaining deposit balance');
    }

    const currentFinancials = await recalculateReservationFinancials(client, reservationId, propertyId);
    if (amount > currentFinancials.remaining_balance) {
      throw domainError(409, 'DEPOSIT_APPLY_EXCEEDS_OUTSTANDING', 'Apply amount exceeds eligible reservation outstanding', {
        apply_amount: amount,
        eligible_outstanding: currentFinancials.remaining_balance
      });
    }

    const folioResult = await client.query(
      `INSERT INTO folio_entries (
         reservation_id, property_id, entry_type, description, amount, direction,
         source_type, source_id, status, actor_user_id, actor_name_snapshot,
         actor_role_snapshot, base_amount, unit_price, quantity, notes
       ) VALUES ($1, $2, 'DEPOSIT_APPLY', $3, $4, 'CREDIT',
         'DEPOSIT', $5, 'POSTED', $6, $7, $8, $4, $4, 1, $9)
       RETURNING *`,
      [
        reservationId,
        propertyId,
        `Deposit applied: ${deposit.deposit_number}`,
        amount,
        String(depositId),
        input.actor.userId,
        input.actor.name,
        input.actor.role,
        input.notes || null
      ]
    );
    const folio = folioResult.rows[0];
    const eventResult = await client.query(
      `INSERT INTO deposit_events (
         deposit_id, property_id, reservation_id, event_type, amount,
         folio_entry_id, idempotency_key, performed_by, notes
       ) VALUES ($1, $2, $3, 'APPLY', $4, $5, $6, $7, $8)
       RETURNING *`,
      [depositId, propertyId, reservationId, amount, folio.id, idempotencyKey, input.actor.name, input.notes || null]
    );

    const balance = await updateStatusProjection(client, depositId);
    const ordinaryFallback = Math.max(0, currentFinancials.amount_paid);
    const financials = await recalculateReservationFinancials(client, reservationId, propertyId, ordinaryFallback);
    await logDepositAudit(client, 'DEPOSIT_APPLIED', propertyId, reservationId, {
      deposit_id: depositId,
      deposit_number: deposit.deposit_number,
      deposit_event_id: eventResult.rows[0].id,
      folio_entry_id: folio.id,
      amount,
      // DEPOSIT-PURPOSE-PHASE-A: record the deposit's purpose on every APPLY
      // audit row so classification (advance vs security vs legacy) is explicit.
      deposit_purpose: deposit.purpose === undefined || deposit.purpose === null
        ? null
        : String(deposit.purpose).trim().toUpperCase(),
      actor_user_id: input.actor.userId,
      actor_name: input.actor.name
    }, idempotencyKey);

    const hydrated = await hydrateDeposit(client, depositId);
    await client.query('COMMIT');
    return { deposit: hydrated, event: eventResult.rows[0], folio_entry: folio, balance, reservation_financials: financials };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function applyGroupDeposit(pool: Pool, input: ApplyGroupDepositInput): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const callerReservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const depositId = requirePositiveInteger(input.depositId, 'deposit_id');
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const mode = input.mode === 'SINGLE' ? 'SINGLE' : 'AUTO_GROUP';
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockIdempotencyKey(client, propertyId, idempotencyKey);

    const depositRes = await client.query(
      `SELECT * FROM deposits WHERE id = $1 AND property_id = $2 FOR UPDATE`,
      [depositId, propertyId]
    );
    if ((depositRes.rowCount ?? 0) === 0) {
      throw domainError(404, 'DEPOSIT_NOT_FOUND', 'Deposit grup tidak ditemukan untuk properti ini');
    }
    const deposit = depositRes.rows[0];
    const depositScope = String(deposit.scope || 'ROOM_RESERVATION').toUpperCase();
    if (depositScope !== 'BOOKING_GROUP') {
      throw domainError(409, 'DEPOSIT_SCOPE_MISMATCH', 'Deposit ini bukan Deposit Grup (BOOKING_GROUP)');
    }

    const depositPurpose =
      deposit.purpose === undefined || deposit.purpose === null
        ? null
        : String(deposit.purpose).trim().toUpperCase();
    if (depositPurpose === 'SECURITY_DEPOSIT') {
      // Allow converting group security deposit to advance payment when operator explicitly applies it to group bill
      await client.query(
        `UPDATE deposits SET purpose = 'ADVANCE_PAYMENT' WHERE id = $1`,
        [depositId]
      );
      deposit.purpose = 'ADVANCE_PAYMENT';
    } else if (depositPurpose !== null && depositPurpose !== 'ADVANCE_PAYMENT') {
      throw domainError(
        409,
        'SECURITY_DEPOSIT_APPLY_FORBIDDEN',
        `Deposit dengan purpose ${depositPurpose} tidak dapat diterapkan ke tagihan.`
      );
    }

    const bookingId = Number(deposit.booking_id || 0);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw domainError(400, 'BOOKING_GROUP_INTEGRITY_ERROR', 'Deposit grup tidak memiliki booking_id yang valid');
    }

    // Lock booking & active children in deterministic order
    const bookingRes = await client.query(
      `SELECT id, bid FROM bookings WHERE id = $1 AND property_id = $2 FOR UPDATE`,
      [bookingId, propertyId]
    );
    if ((bookingRes.rowCount ?? 0) === 0) {
      throw domainError(404, 'BOOKING_NOT_FOUND', 'Booking grup tidak ditemukan');
    }

    const childrenRes = await client.query(
      `SELECT r.id, r.room_id, rm.room_number, r.guest_name, r.status, r.stay_status,
              r.total_price, r.amount_paid, r.applied_deposit, r.remaining_balance
         FROM reservations r
         LEFT JOIN rooms rm ON rm.id = r.room_id
        WHERE r.booking_id = $1
        ORDER BY r.stay_sequence ASC, r.id ASC
        FOR UPDATE OF r`,
      [bookingId]
    );
    const allChildren = childrenRes.rows;
    if (!allChildren.some((c: any) => Number(c.id) === callerReservationId)) {
      throw domainError(403, 'BOOKING_MISMATCH', 'Reservasi ini bukan bagian dari booking grup pemilik deposit');
    }

    const replay = await findIdempotentEvent(client, propertyId, idempotencyKey, 'APPLY');
    if (replay) {
      const existing = await hydrateDeposit(client, depositId);
      await client.query('COMMIT');
      return { deposit: existing, event: replay, idempotent_replay: true };
    }

    const before = deriveDepositBalance(await getEvents(client, depositId));
    if (before.status === 'CANCELLED' || before.status === 'CLOSED' || before.remaining <= 0) {
      throw domainError(409, 'DEPOSIT_NOT_OPEN', 'Saldo deposit grup sudah tidak tersedia untuk digunakan');
    }

    const eligibleChildren = allChildren.filter((c: any) => {
      const st = String(c.status || '').toUpperCase();
      const staySt = String(c.stay_status || '').toUpperCase();
      return (st === 'BOOKED' || st === 'CHECKED_IN') && staySt !== 'CANCELLED' && staySt !== 'NO_SHOW';
    });
    if (eligibleChildren.length === 0) {
      throw domainError(409, 'NO_ELIGIBLE_GROUP_ROOMS', 'Tidak ada kamar aktif (BOOKED / CHECKED_IN) dalam grup ini');
    }

    // Compute authoritative financials for each eligible child
    const childFinancialsMap = new Map<number, { row: any; fin: any }>();
    for (const child of eligibleChildren) {
      const fin = await recalculateReservationFinancials(client, Number(child.id), propertyId);
      childFinancialsMap.set(Number(child.id), { row: child, fin });
    }

    // Build allocation plan
    const plannedAllocations: Array<{ reservationId: number; roomNumber: string; amount: number }> = [];
    if (Array.isArray(input.allocations) && input.allocations.length > 0) {
      for (const item of input.allocations) {
        const resId = requirePositiveInteger(item.reservationId, 'allocations.reservationId');
        const allocAmt = requirePositiveInteger(item.amount, 'allocations.amount');
        const entry = childFinancialsMap.get(resId);
        if (!entry) {
          throw domainError(409, 'RESERVATION_NOT_ELIGIBLE', `Reservasi #${resId} tidak aktif atau bukan anggota grup ini`);
        }
        const rem = Math.max(0, Math.round(Number(entry.fin.remaining_balance || 0)));
        if (allocAmt > rem) {
          throw domainError(409, 'DEPOSIT_APPLY_EXCEEDS_OUTSTANDING', `Nominal alokasi untuk Kamar ${entry.row.room_number || resId} melebihi sisa tagihan kamar (Rp ${rem.toLocaleString('id-ID')})`, {
            reservation_id: resId,
            apply_amount: allocAmt,
            eligible_outstanding: rem
          });
        }
        plannedAllocations.push({
          reservationId: resId,
          roomNumber: String(entry.row.room_number || resId),
          amount: allocAmt
        });
      }
    } else if (mode === 'SINGLE') {
      const requestedAmount = requirePositiveInteger(input.amount, 'amount');
      const entry = childFinancialsMap.get(callerReservationId);
      if (!entry) {
        throw domainError(409, 'RESERVATION_NOT_ELIGIBLE', 'Kamar ini tidak aktif untuk penggunaan deposit');
      }
      const rem = Math.max(0, Math.round(Number(entry.fin.remaining_balance || 0)));
      if (requestedAmount > rem) {
        throw domainError(409, 'DEPOSIT_APPLY_EXCEEDS_OUTSTANDING', `Nominal melebihi sisa tagihan kamar ini (Rp ${rem.toLocaleString('id-ID')})`);
      }
      plannedAllocations.push({
        reservationId: callerReservationId,
        roomNumber: String(entry.row.room_number || callerReservationId),
        amount: requestedAmount
      });
    } else {
      // AUTO_GROUP: distribute requested amount (or max available) across unpaid rooms in group
      const totalGroupOutstanding = Array.from(childFinancialsMap.values()).reduce(
        (sum, { fin }) => sum + Math.max(0, Math.round(Number(fin.remaining_balance || 0))),
        0
      );
      if (totalGroupOutstanding <= 0) {
        throw domainError(409, 'GROUP_ALREADY_PAID', 'Seluruh kamar aktif dalam grup ini sudah lunas (sisa tagihan Rp 0)');
      }
      const targetTotal =
        input.amount !== undefined && input.amount !== null && Number(input.amount) > 0
          ? requirePositiveInteger(input.amount, 'amount')
          : Math.min(before.remaining, totalGroupOutstanding);

      if (targetTotal > before.remaining) {
        throw domainError(409, 'INSUFFICIENT_DEPOSIT_BALANCE', 'Nominal yang dimasukkan melebihi sisa saldo deposit grup');
      }
      if (targetTotal > totalGroupOutstanding) {
        throw domainError(409, 'DEPOSIT_APPLY_EXCEEDS_OUTSTANDING', `Nominal melebihi total sisa tagihan seluruh kamar grup (Rp ${totalGroupOutstanding.toLocaleString('id-ID')})`);
      }

      // Put callerReservationId first if it has unpaid balance, then remaining rooms in stay_sequence order
      const orderedEntries = Array.from(childFinancialsMap.entries()).sort(([idA], [idB]) => {
        if (idA === callerReservationId) return -1;
        if (idB === callerReservationId) return 1;
        return 0;
      });

      let remainingToAllocate = targetTotal;
      for (const [resId, { row, fin }] of orderedEntries) {
        if (remainingToAllocate <= 0) break;
        const roomRem = Math.max(0, Math.round(Number(fin.remaining_balance || 0)));
        if (roomRem <= 0) continue;
        const slice = Math.min(remainingToAllocate, roomRem);
        if (slice > 0) {
          plannedAllocations.push({
            reservationId: resId,
            roomNumber: String(row.room_number || resId),
            amount: slice
          });
          remainingToAllocate -= slice;
        }
      }
    }

    const totalAllocated = plannedAllocations.reduce((s, a) => s + a.amount, 0);
    if (totalAllocated <= 0) {
      throw domainError(400, 'VALIDATION_ERROR', 'Tidak ada nominal alokasi deposit yang valid');
    }
    if (totalAllocated > before.remaining) {
      throw domainError(409, 'INSUFFICIENT_DEPOSIT_BALANCE', 'Total alokasi melebihi sisa saldo deposit grup');
    }

    const anchorReservationId = Number(deposit.reservation_id);
    const createdEvents: any[] = [];
    const createdFolios: any[] = [];
    const updatedFinancials: Record<number, any> = {};

    for (let i = 0; i < plannedAllocations.length; i++) {
      const alloc = plannedAllocations[i];
      const entry = childFinancialsMap.get(alloc.reservationId)!;
      const eventKey = i === 0 ? idempotencyKey : `${idempotencyKey}#${i + 1}`;
      const noteText = input.notes
        ? `${input.notes} (Kamar ${alloc.roomNumber})`
        : `Alokasi Deposit Grup ${deposit.deposit_number} ke Kamar ${alloc.roomNumber}`;

      const folioResult = await client.query(
        `INSERT INTO folio_entries (
           reservation_id, property_id, entry_type, description, amount, direction,
           source_type, source_id, status, actor_user_id, actor_name_snapshot,
           actor_role_snapshot, base_amount, unit_price, quantity, notes
         ) VALUES ($1, $2, 'DEPOSIT_APPLY', $3, $4, 'CREDIT',
           'DEPOSIT', $5, 'POSTED', $6, $7, $8, $4, $4, 1, $9)
         RETURNING *`,
        [
          alloc.reservationId,
          propertyId,
          `Deposit Grup diterapkan: ${deposit.deposit_number} (Kamar ${alloc.roomNumber})`,
          alloc.amount,
          String(depositId),
          input.actor.userId,
          input.actor.name,
          input.actor.role,
          noteText
        ]
      );
      const folio = folioResult.rows[0];
      createdFolios.push(folio);

      const eventResult = await client.query(
        `INSERT INTO deposit_events (
           deposit_id, property_id, reservation_id, event_type, amount,
           folio_entry_id, idempotency_key, performed_by, notes
         ) VALUES ($1, $2, $3, 'APPLY', $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          depositId,
          propertyId,
          anchorReservationId,
          alloc.amount,
          folio.id,
          eventKey,
          input.actor.name,
          noteText
        ]
      );
      createdEvents.push(eventResult.rows[0]);

      const ordinaryFallback = Math.max(0, Number(entry.fin.amount_paid || 0));
      const newFin = await recalculateReservationFinancials(client, alloc.reservationId, propertyId, ordinaryFallback);
      updatedFinancials[alloc.reservationId] = newFin;

      await logDepositAudit(
        client,
        'DEPOSIT_APPLIED',
        propertyId,
        alloc.reservationId,
        {
          deposit_id: depositId,
          deposit_number: deposit.deposit_number,
          deposit_scope: 'BOOKING_GROUP',
          deposit_event_id: eventResult.rows[0].id,
          folio_entry_id: folio.id,
          amount: alloc.amount,
          room_number: alloc.roomNumber,
          deposit_purpose: depositPurpose,
          actor_user_id: input.actor.userId,
          actor_name: input.actor.name
        },
        eventKey
      );
    }

    const balance = await updateStatusProjection(client, depositId);
    const hydrated = await hydrateDeposit(client, depositId);
    await client.query('COMMIT');
    return {
      deposit: hydrated,
      events: createdEvents,
      folio_entries: createdFolios,
      allocations: plannedAllocations,
      total_allocated: totalAllocated,
      balance,
      reservation_financials: updatedFinancials
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function refundDeposit(pool: Pool, input: RefundDepositInput): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const reservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const depositId = requirePositiveInteger(input.depositId, 'deposit_id');
  const amount = requirePositiveInteger(input.amount, 'amount');
  const method = normalizePaymentMethod(input.paymentMethod);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  validateEvidence(input.evidence);
  let savedStorageKey: string | null = null;
  const client = await pool.connect();

  try {
    // ── Explicit transaction boundary ──────────────────────────────────────────
    // ALL row locks (preview is advisory-read-only) and ALL financial mutations
    // for both scopes execute inside this single transaction.
    await client.query('BEGIN');
    await lockIdempotencyKey(client, propertyId, idempotencyKey);

    // ── Determine scope early to pick safe lock path ───────────────────────────
    //
    // DEADLOCK FIX (Phase 1B-final):
    //
    // The old lock order for BOOKING_GROUP refunds was:
    //   reservation FOR UPDATE  ← acquired BEFORE knowing scope
    //   → deposit FOR UPDATE
    //   → booking FOR UPDATE
    //   → children FOR UPDATE NOWAIT
    //
    // This creates a deadlock with checkout when refund holds reservation A and
    // checkout (for sibling B) holds booking and tries to lock reservation A:
    //   refund: holds A, waits booking
    //   checkout: holds booking, waits A  ← cycle!
    //
    // Fix: for BOOKING_GROUP, skip the early lockReservation. Instead we read
    // the deposit WITHOUT locking (advisory only, to choose the path), then lock
    // booking → children NOWAIT → custody → anchor reservation → target deposit.
    // For ROOM_RESERVATION the existing lock order is kept unchanged.
    // --------------------------------------------------------------------------
    const scopePreview = await client.query(
      `SELECT scope, booking_id, reservation_id FROM deposits
       WHERE id = $1 AND property_id = $2`,
      [depositId, propertyId]
    );
    if ((scopePreview.rowCount ?? 0) === 0) {
      throw domainError(404, 'DEPOSIT_NOT_FOUND', 'Deposit not found for this property and reservation');
    }
    const scopeRow = scopePreview.rows[0];
    const depositScope = String(scopeRow.scope || '');

    let reservation: any = null;
    let groupBookingId: number | null = null;
    let lockedDepositRow: any = null;

    if (depositScope === 'BOOKING_GROUP') {
      // ── BOOKING_GROUP path: no reservation lock before booking lock ────────
      const rawBookingId = scopeRow.booking_id ? Number(scopeRow.booking_id) : null;
      if (!Number.isInteger(rawBookingId) || (rawBookingId ?? 0) <= 0) {
        throw domainError(400, 'BOOKING_GROUP_INTEGRITY_ERROR', 'BOOKING_GROUP deposit requires a valid positive booking_id');
      }
      const lockedBookingId: number = rawBookingId as number;
      groupBookingId = lockedBookingId;

      // Lock owning booking first (no reservation held yet — prevents deadlock).
      const bookingCheck = await client.query(
        `SELECT id FROM bookings WHERE id = $1 AND property_id = $2 LIMIT 1 FOR UPDATE`,
        [lockedBookingId, propertyId]
      );
      if ((bookingCheck.rowCount ?? 0) === 0) {
        throw domainError(404, 'BOOKING_NOT_FOUND', 'Booking not found or does not belong to this property');
      }

      // Lock children with NOWAIT — fail fast if checkout holds any sibling.
      let children: Array<{ id: number; status: string }>;
      try {
        children = await lockGroupChildrenNowait(client, lockedBookingId);
      } catch (err: unknown) {
        if (isLockNotAvailable(err)) {
          throw domainError(409, 'BOOKING_GROUP_LIFECYCLE_BUSY', 'Group lifecycle is currently being modified by another operation (e.g. checkout). Please retry.');
        }
        throw err;
      }

      const state = deriveGroupGuaranteeStateFromChildren(children, lockedBookingId, propertyId);
      if (!state.releaseEligible) {
        throw domainError(409, 'BOOKING_GROUP_GUARANTEE_NOT_RELEASE_ELIGIBLE',
          state.releaseBlockReason || 'Group guarantee is not eligible for release');
      }

      // Lock group custody rows if present to serialize concurrent operations,
      // without blocking deposit refund when identity custody is still held.
      try {
        await hasHeldGroupCustody(client, propertyId, lockedBookingId);
      } catch (err: unknown) {
        if (isLockNotAvailable(err)) {
          throw domainError(409, 'BOOKING_GROUP_LIFECYCLE_BUSY',
            'Group guarantee is currently being modified by another operation. Please retry.');
        }
        throw err;
      }

      // Lock the anchor reservation NOW — booking and children are already secured,
      // so this cannot create a deadlock cycle (checkout would need booking first).
      reservation = await lockReservation(client, propertyId, reservationId);

      // Validate the anchor reservation belongs to the locked booking.
      const actualBookingId = reservation.booking_id ? Number(reservation.booking_id) : null;
      if (actualBookingId !== lockedBookingId) {
        throw domainError(403, 'BOOKING_MISMATCH', 'Anchor reservation does not belong to the group booking');
      }

      // ── Lock the TARGET DEPOSIT — the locked row is authoritative ──────────
      // The scopePreview above is advisory only. This FOR UPDATE lock serializes
      // concurrent refunds/applies/reversals on the same deposit row and is
      // acquired AFTER booking/children/custody/reservation, so it cannot form
      // a cycle with the checkout path (checkout never locks deposits).
      lockedDepositRow = await lockDeposit(client, depositId, propertyId, reservationId);
      const lockedScope = String(lockedDepositRow.scope || '');
      const lockedDepositBookingId = lockedDepositRow.booking_id ? Number(lockedDepositRow.booking_id) : null;
      if (lockedScope !== 'BOOKING_GROUP' || lockedDepositBookingId !== lockedBookingId) {
        // Preview/locked mismatch: the deposit changed between preview and lock
        // (scope flip or booking re-link). Fail safely — never mutate on stale preview.
        throw domainError(409, 'DEPOSIT_SCOPE_CONFLICT',
          'Deposit scope/booking changed during refund; the locked deposit no longer matches the group booking. Please retry.');
      }
    } else {
      // ── ROOM_RESERVATION path: preserve existing lock order ──────────────
      reservation = await lockReservation(client, propertyId, reservationId);
      lockedDepositRow = await lockDeposit(client, depositId, propertyId, reservationId);
      // Revalidate the locked row against the preview: if scope flipped to
      // BOOKING_GROUP after the non-locking preview, the old reservation-first
      // lock order would be unsafe — fail deterministically instead.
      const lockedScope = String(lockedDepositRow.scope || '');
      if (lockedScope === 'BOOKING_GROUP') {
        throw domainError(409, 'DEPOSIT_SCOPE_CONFLICT',
          'Deposit became BOOKING_GROUP scoped between preview and lock. Please retry with the group refund flow.');
      }
    }

    const replay = await findIdempotentEvent(client, propertyId, idempotencyKey, 'REFUND');
    if (replay) {
      assertReplayMatches(replay, { reservationId, depositId, amount, paymentMethod: method });
      const existing = await hydrateDeposit(client, depositId);
      await client.query('COMMIT');
      return { ...existing, event: replay, idempotent_replay: true };
    }

    const before = deriveDepositBalance(await getEvents(client, depositId));
    if (before.status === 'CANCELLED' || before.status === 'CLOSED') {
      throw domainError(409, 'DEPOSIT_NOT_OPEN', 'Deposit is not available for refund');
    }
    if (amount > before.remaining) {
      throw domainError(409, 'INSUFFICIENT_DEPOSIT_BALANCE', 'Refund amount exceeds remaining deposit balance');
    }

    const refundNumber = await generateDepositNumber(client, propertyId, 'RFD');
    const bookingId = reservation.booking_id ? Number(reservation.booking_id) : null;
    // Scope must match the deposit's scope, not hard-coded to ROOM_RESERVATION.
    const paymentScope: string = groupBookingId !== null ? 'BOOKING_GROUP' : 'ROOM_RESERVATION';
    const paymentResult = await client.query(
      `INSERT INTO payment_transactions (
         reservation_id, property_id, transaction_type, amount, payment_method,
         reference_code, status, created_by, booking_id, scope
       ) VALUES ($1, $2, 'DEPOSIT_REFUND', $3, $4, $5, 'SUCCESS', $6, $7, $8)
       RETURNING *`,
      [reservationId, propertyId, amount, method, refundNumber, input.actor.name, bookingId, paymentScope]
    );
    const payment = paymentResult.rows[0];

    let evidence: any = null;
    if (input.evidence) {
      const saved = await saveEvidenceFile(propertyId, input.evidence);
      savedStorageKey = saved.storageKey;
      evidence = await insertEvidence(client, propertyId, reservationId, Number(payment.id), input.evidence, saved.storageKey, input.evidenceNote || null, input.actor);
    }

    const eventResult = await client.query(
      `INSERT INTO deposit_events (
         deposit_id, property_id, reservation_id, event_type, amount,
         payment_transaction_id, idempotency_key, performed_by, notes
       ) VALUES ($1, $2, $3, 'REFUND', $4, $5, $6, $7, $8)
       RETURNING *`,
      [depositId, propertyId, reservationId, amount, payment.id, idempotencyKey, input.actor.name, input.notes || null]
    );
    const balance = await updateStatusProjection(client, depositId);
    await logDepositAudit(client, 'DEPOSIT_REFUNDED', propertyId, reservationId, {
      deposit_id: depositId,
      deposit_event_id: eventResult.rows[0].id,
      payment_transaction_id: payment.id,
      refund_number: refundNumber,
      amount,
      payment_method: method,
      evidence_id: evidence?.id || null,
      actor_user_id: input.actor.userId,
      actor_name: input.actor.name
    }, idempotencyKey);

    const hydrated = await hydrateDeposit(client, depositId);
    await client.query('COMMIT');
    return { deposit: hydrated, event: eventResult.rows[0], payment, evidence, balance };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (savedStorageKey) await deleteEvidenceFile(savedStorageKey).catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function reverseDeposit(pool: Pool, input: ReverseDepositInput): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const reservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const depositId = requirePositiveInteger(input.depositId, 'deposit_id');
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const reason = String(input.reason || '').trim();
  if (!reason) throw domainError(400, 'REVERSAL_REASON_REQUIRED', 'Reversal reason is required');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockIdempotencyKey(client, propertyId, idempotencyKey);
    const reservation = await lockReservation(client, propertyId, reservationId);
    const deposit = await lockDeposit(client, depositId, propertyId, reservationId);

    const replay = await findIdempotentEvent(client, propertyId, idempotencyKey, 'REVERSAL');
    if (replay) {
      assertReplayMatches(replay, { reservationId, depositId, notes: reason });
      const existing = await hydrateDeposit(client, depositId);
      await client.query('COMMIT');
      return { ...existing, event: replay, idempotent_replay: true };
    }

    const events = await getEvents(client, depositId);
    const receivedEvents = events.filter(event => event.event_type === 'RECEIVED');
    const usageEvents = events.filter(event => event.event_type === 'APPLY' || event.event_type === 'REFUND');
    const reversalEvents = events.filter(event => event.event_type === 'REVERSAL');
    if (receivedEvents.length !== 1) throw domainError(409, 'DEPOSIT_INVARIANT_VIOLATION', 'Deposit must have exactly one RECEIVED event');
    if (usageEvents.length > 0) throw domainError(409, 'DEPOSIT_REVERSAL_NOT_ALLOWED_AFTER_USAGE', 'Used deposits must be resolved through apply/refund workflows');
    if (reversalEvents.length > 0) throw domainError(409, 'DEPOSIT_ALREADY_REVERSED', 'Deposit receipt has already been reversed');

    const before = deriveDepositBalance(events);
    const original = receivedEvents[0];
    if (before.remaining !== before.effective_received || before.remaining !== asInteger(original.amount)) {
      throw domainError(409, 'DEPOSIT_REVERSAL_NOT_ALLOWED_AFTER_USAGE', 'Only a fully unused received deposit can be reversed');
    }

    const refundNumber = await generateDepositNumber(client, propertyId, 'RFD');
    const correctionGroupId = `dep_reverse_${depositId}_${crypto.randomUUID()}`;
    const bookingId = reservation.booking_id ? Number(reservation.booking_id) : null;
    const paymentResult = await client.query(
      `INSERT INTO payment_transactions (
         reservation_id, property_id, transaction_type, amount, payment_method,
         reference_code, status, reference_payment_id, correction_group_id,
         reason_code, reason_text, created_by, booking_id, scope
       ) VALUES ($1, $2, 'DEPOSIT_REFUND', $3, $4, $5, 'SUCCESS', $6, $7,
         'PAYMENT_CANCELLED', $8, $9, $10, 'ROOM_RESERVATION')
       RETURNING *`,
      [
        reservationId,
        propertyId,
        original.amount,
        deposit.payment_method,
        refundNumber,
        original.payment_transaction_id,
        correctionGroupId,
        reason,
        input.actor.name,
        bookingId
      ]
    );
    const payment = paymentResult.rows[0];
    const eventResult = await client.query(
      `INSERT INTO deposit_events (
         deposit_id, property_id, reservation_id, event_type, amount,
         payment_transaction_id, reversal_of_event_id, idempotency_key,
         performed_by, notes
       ) VALUES ($1, $2, $3, 'REVERSAL', $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [depositId, propertyId, reservationId, original.amount, payment.id, original.id, idempotencyKey, input.actor.name, reason]
    );
    const balance = await updateStatusProjection(client, depositId);
    if (balance.status !== 'CANCELLED') throw domainError(409, 'DEPOSIT_INVARIANT_VIOLATION', 'Reversed unused deposit did not derive CANCELLED status');

    await logDepositAudit(client, 'DEPOSIT_REVERSED', propertyId, reservationId, {
      deposit_id: depositId,
      reversed_event_id: original.id,
      reversal_event_id: eventResult.rows[0].id,
      original_payment_transaction_id: original.payment_transaction_id,
      reversing_payment_transaction_id: payment.id,
      refund_number: refundNumber,
      amount: asInteger(original.amount),
      reason,
      actor_user_id: input.actor.userId,
      actor_name: input.actor.name
    }, idempotencyKey);

    const hydrated = await hydrateDeposit(client, depositId);
    await client.query('COMMIT');
    return { deposit: hydrated, event: eventResult.rows[0], payment, balance };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function unapplyDeposit(pool: Pool, input: UnapplyDepositInput): Promise<any> {
  const propertyId = requirePositiveInteger(input.propertyId, 'property_id');
  const reservationId = requirePositiveInteger(input.reservationId, 'reservation_id');
  const depositId = requirePositiveInteger(input.depositId, 'deposit_id');
  const applyEventId = requirePositiveInteger(input.applyEventId, 'apply_event_id');
  const amount = requirePositiveInteger(input.amount, 'amount');
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockIdempotencyKey(client, propertyId, idempotencyKey);
    const reservation = await lockReservation(client, propertyId, reservationId);
    const deposit = await lockDeposit(client, depositId, propertyId, reservationId);

    // ── Idempotent replay check (DEPOSIT-PURPOSE-PHASE-B: bind to applyEventId) ─
    const replay = await findIdempotentEvent(client, propertyId, idempotencyKey, 'UNAPPLY');
    if (replay) {
      assertReplayMatches(replay, { reservationId, depositId, amount, applyEventId });
      const existing = await hydrateDeposit(client, depositId);
      await client.query('COMMIT');
      return { ...existing, event: replay, idempotent_replay: true };
    }

    // ── Reservation must not be terminal ───────────────────────────────────
    assertReservationOpenForDeposit(reservation, 'apply'); // unapply is semantically "undoing an apply"; reservation must be open

    // ── Balance check: must have enough applied to unapply ─────────────────
    // DEPOSIT-PURPOSE-PHASE-B: a fully-applied deposit derives CLOSED status,
    // but CLOSED with applied > 0 is a VALID unapply state. Only CANCELLED
    // (fully reversed receipt) or a deposit with zero applied amount blocks.
    const events = await getEvents(client, depositId);
    const before = deriveDepositBalance(events);
    if (before.status === 'CANCELLED') {
      throw domainError(409, 'DEPOSIT_NOT_OPEN', 'Deposit is not available for unapply');
    }
    if (before.applied <= 0) {
      throw domainError(409, 'INSUFFICIENT_APPLIED_BALANCE', 'Deposit has no applied amount to unapply', {
        unapply_amount: amount,
        applied_balance: before.applied
      });
    }
    if (amount > before.applied) {
      throw domainError(409, 'UNAPPLY_EXCEEDS_APPLIED', 'Unapply amount exceeds the applied deposit balance', {
        unapply_amount: amount,
        applied_balance: before.applied
      });
    }

    // ── Verify no REVERSAL event has already cancelled the receipt ────────
    // (REVERSAL implies the whole receipt was undone; unapply is meaningless)
    const reversalCount = events.filter(e => e.event_type === 'REVERSAL').length;
    if (reversalCount > 0) {
      throw domainError(409, 'DEPOSIT_REVERSAL_ALREADY_PROCESSED', 'A reversal of the receipt has already occurred; unapply is not possible');
    }

    // ── DEPOSIT-PURPOSE-PHASE-B: resolve & validate the target APPLY event ─
    // `applyEventId` is MANDATORY (no backend auto-select fallback).
    // It must point to an APPLY event on the SAME deposit, property, and
    // reservation. Multiple partial UNAPPLY events may target the same APPLY
    // event; the per-target cumulative cap is enforced here, not at DB level.
    const targetRes = await client.query(
      `SELECT e.id, e.event_type, e.amount, e.folio_entry_id,
              fe.status AS folio_status, fe.is_voided AS folio_is_voided,
              fe.entry_type AS folio_type, fe.direction AS folio_direction
       FROM deposit_events e
       LEFT JOIN folio_entries fe ON fe.id = e.folio_entry_id
       WHERE e.id = $1
         AND e.deposit_id = $2
         AND e.property_id = $3
         AND e.reservation_id = $4
         AND e.event_type = 'APPLY'
         FOR UPDATE OF e`,
      [applyEventId, depositId, propertyId, reservationId]
    );
    if ((targetRes.rowCount ?? 0) === 0) {
      throw domainError(409, 'APPLY_TARGET_NOT_FOUND', 'The target apply event was not found for this deposit', {
        apply_event_id: applyEventId,
        deposit_id: depositId
      });
    }
    const target = targetRes.rows[0];
    if (target.folio_type !== 'DEPOSIT_APPLY' || target.folio_direction !== 'CREDIT' || target.folio_status !== 'POSTED' || target.folio_is_voided === true) {
      throw domainError(409, 'APPLY_TARGET_NOT_EFFECTIVE', 'The target apply event is not an effective posted DEPOSIT_APPLY credit');
    }
    const targetAmount = asInteger(target.amount);

    // Per-target cumulative UNAPPLY cap: total already-unapplied against this
    // specific APPLY event must not be exceeded by the new UNAPPLY amount.
    const priorUnapplyRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS total_unapplied
       FROM deposit_events
       WHERE reversal_of_event_id = $1
         AND event_type = 'UNAPPLY'`,
      [applyEventId]
    );
    const priorUnapplied = asInteger(priorUnapplyRes.rows[0]?.total_unapplied || 0);
    const activeTargetAmount = targetAmount - priorUnapplied;
    if (amount > activeTargetAmount) {
      throw domainError(409, 'UNAPPLY_EXCEEDS_APPLIED', 'Unapply amount exceeds the active applied amount of the target apply event', {
        unapply_amount: amount,
        active_target_amount: activeTargetAmount,
        apply_event_id: applyEventId
      });
    }

    // ── Insert DEPOSIT_UNAPPLY folio entry (DEBIT direction) ──────────────
    const folioResult = await client.query(
      `INSERT INTO folio_entries (
         reservation_id, property_id, entry_type, description, amount, direction,
         source_type, source_id, status, actor_user_id, actor_name_snapshot,
         actor_role_snapshot, base_amount, unit_price, quantity, notes
       ) VALUES ($1, $2, 'DEPOSIT_UNAPPLY', $3, $4, 'DEBIT',
         'DEPOSIT', $5, 'POSTED', $6, $7, $8, $4, $4, 1, $9)
       RETURNING *`,
      [
        reservationId,
        propertyId,
        `Deposit unapplied: ${deposit.deposit_number}`,
        amount,
        String(depositId),
        input.actor.userId,
        input.actor.name,
        input.actor.role,
        input.notes || null
      ]
    );
    const folio = folioResult.rows[0];

    // ── Insert the UNAPPLY deposit event (DEPOSIT-PURPOSE-PHASE-B:
    //    reversal_of_event_id is MANDATORY for the UNAPPLY projection branch
    //    of chk_deposit_event_projection — schema_v3.ts:3696) ───────────
    const eventResult = await client.query(
      `INSERT INTO deposit_events (
         deposit_id, property_id, reservation_id, event_type, amount,
         folio_entry_id, reversal_of_event_id, idempotency_key, performed_by, notes
       ) VALUES ($1, $2, $3, 'UNAPPLY', $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [depositId, propertyId, reservationId, amount, folio.id, applyEventId, idempotencyKey, input.actor.name, input.notes || null]
    );

    // ── Recalculate deposit status projection ─────────────────────────────
    const balance = await updateStatusProjection(client, depositId);

    // ── Recalculate reservation financials (DEPOSIT_UNAPPLY is not a charge) ─
    const currentFinancials = await recalculateReservationFinancials(client, reservationId, propertyId);
    const ordinaryFallback = Math.max(0, currentFinancials.amount_paid);
    const financials = await recalculateReservationFinancials(client, reservationId, propertyId, ordinaryFallback);

    // ── Audit log ──────────────────────────────────────────────────────────
    await logDepositAudit(client, 'DEPOSIT_UNAPPLIED', propertyId, reservationId, {
      deposit_id: depositId,
      deposit_number: deposit.deposit_number,
      deposit_event_id: eventResult.rows[0].id,
      folio_entry_id: folio.id,
      reversal_of_event_id: applyEventId,
      amount,
      actor_user_id: input.actor.userId,
      actor_name: input.actor.name
    }, idempotencyKey);

    const hydrated = await hydrateDeposit(client, depositId);
    await client.query('COMMIT');
    return { deposit: hydrated, event: eventResult.rows[0], folio_entry: folio, balance, reservation_financials: financials };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function reconcileDeposit(client: PoolClient | Pool, depositId: number): Promise<DepositReconciliationIssue[]> {
  const result = await client.query(
    `SELECT
       e.*,
       d.property_id AS deposit_property_id,
       d.reservation_id AS deposit_reservation_id,
       d.scope AS deposit_scope,
       pt.amount AS payment_amount,
       pt.transaction_type AS payment_type,
       pt.status AS payment_status,
       pt.property_id AS payment_property_id,
       pt.reservation_id AS payment_reservation_id,
       fe.amount AS folio_amount,
       fe.entry_type AS folio_type,
       fe.direction AS folio_direction,
       fe.status AS folio_status,
       fe.is_voided AS folio_is_voided,
       fe.property_id AS folio_property_id,
       fe.reservation_id AS folio_reservation_id,
       fe.source_type AS folio_source_type,
       fe.source_id AS folio_source_id,
       original.event_type AS reversed_event_type
     FROM deposit_events e
     JOIN deposits d ON d.id = e.deposit_id
     LEFT JOIN payment_transactions pt ON pt.id = e.payment_transaction_id
     LEFT JOIN folio_entries fe ON fe.id = e.folio_entry_id
     LEFT JOIN deposit_events original ON original.id = e.reversal_of_event_id
     WHERE e.deposit_id = $1
     ORDER BY e.id`,
    [depositId]
  );

  const issues: DepositReconciliationIssue[] = [];
  const paymentProjectionOwners = new Map<number, number>();
  const folioProjectionOwners = new Map<number, number>();

  // DEPOSIT-PURPOSE-PHASE-B: Precompute per-target UNAPPLY cumulative amounts
  // so we can verify that total UNAPPLY against any single APPLY event never
  // exceeds that APPLY event's amount (service-layer cap, per schema design).
  const applyEventAmounts = new Map<number, number>(); // applyEventId -> APPLY event amount
  const unappliedPerTarget = new Map<number, number>(); // applyEventId -> cumulative UNAPPLY amount
  for (const row of result.rows) {
    if (row.event_type === 'APPLY') {
      applyEventAmounts.set(Number(row.id), asInteger(row.amount));
    } else if (row.event_type === 'UNAPPLY' && row.reversal_of_event_id) {
      const targetId = Number(row.reversal_of_event_id);
      unappliedPerTarget.set(targetId, (unappliedPerTarget.get(targetId) || 0) + asInteger(row.amount));
    }
  }

  for (const event of result.rows) {
    const amount = asInteger(event.amount);
    const fail = (code: string, message: string) => issues.push({ event_id: Number(event.id), code, message });
    if (event.payment_transaction_id) {
      const projectionId = Number(event.payment_transaction_id);
      const existingOwner = paymentProjectionOwners.get(projectionId);
      if (existingOwner !== undefined) fail('DUPLICATE_PAYMENT_PROJECTION', `Payment projection is already linked to event ${existingOwner}`);
      else paymentProjectionOwners.set(projectionId, Number(event.id));
    }
    if (event.folio_entry_id) {
      const projectionId = Number(event.folio_entry_id);
      const existingOwner = folioProjectionOwners.get(projectionId);
      if (existingOwner !== undefined) fail('DUPLICATE_FOLIO_PROJECTION', `Folio projection is already linked to event ${existingOwner}`);
      else folioProjectionOwners.set(projectionId, Number(event.id));
    }
    if (Number(event.property_id) !== Number(event.deposit_property_id) || Number(event.reservation_id) !== Number(event.deposit_reservation_id)) {
      fail('EVENT_OWNERSHIP_MISMATCH', 'Event ownership differs from deposit ownership');
    }
    if (event.event_type === 'RECEIVED' || event.event_type === 'REFUND' || event.event_type === 'REVERSAL') {
      const expectedType = event.event_type === 'RECEIVED' ? 'DEPOSIT' : 'DEPOSIT_REFUND';
      if (!event.payment_transaction_id) fail('PAYMENT_PROJECTION_MISSING', 'Payment projection is missing');
      if (event.payment_type !== expectedType || event.payment_status !== 'SUCCESS') fail('PAYMENT_PROJECTION_INVALID', `Expected successful ${expectedType} payment projection`);
      if (asInteger(event.payment_amount) !== amount) fail('PAYMENT_AMOUNT_MISMATCH', 'Payment projection amount differs from deposit event');
      if (Number(event.payment_property_id) !== Number(event.property_id)) fail('PAYMENT_PROPERTY_MISMATCH', 'Payment projection property differs from event');
      if (Number(event.payment_reservation_id) !== Number(event.reservation_id)) fail('PAYMENT_RESERVATION_MISMATCH', 'Payment projection reservation differs from event');
    } else if (event.event_type === 'APPLY') {
      if (!event.folio_entry_id) fail('FOLIO_PROJECTION_MISSING', 'Folio projection is missing');
      if (event.folio_type !== 'DEPOSIT_APPLY' || event.folio_direction !== 'CREDIT' || event.folio_status !== 'POSTED' || event.folio_is_voided === true) {
        fail('FOLIO_PROJECTION_INVALID', 'Expected effective posted DEPOSIT_APPLY folio credit');
      }
      if (asInteger(event.folio_amount) !== amount) fail('FOLIO_AMOUNT_MISMATCH', 'Folio projection amount differs from deposit event');
      if (Number(event.folio_property_id) !== Number(event.property_id)) fail('FOLIO_PROPERTY_MISMATCH', 'Folio projection property differs from event');
      if (event.deposit_scope !== 'BOOKING_GROUP' && Number(event.folio_reservation_id) !== Number(event.reservation_id)) fail('FOLIO_RESERVATION_MISMATCH', 'Folio projection reservation differs from event');
      if (event.folio_source_type !== 'DEPOSIT' || String(event.folio_source_id) !== String(depositId)) fail('FOLIO_SOURCE_MISMATCH', 'Folio projection does not identify the deposit source');
    } else if (event.event_type === 'UNAPPLY') {
      // DEPOSIT-PURPOSE-PHASE-B: UNAPPLY reverses a prior DEPOSIT_APPLY CREDIT.
      // It posts a DEPOSIT_UNAPPLY DEBIT folio entry that is NOT a new charge.
      // The event's folio_entry_id must point to a DEPOSIT_UNAPPLY DEBIT entry.
      if (!event.folio_entry_id) fail('FOLIO_PROJECTION_MISSING', 'UNAPPLY event folio projection is missing');
      if (event.folio_type !== 'DEPOSIT_UNAPPLY' || event.folio_direction !== 'DEBIT' || event.folio_status !== 'POSTED' || event.folio_is_voided === true) {
        fail('FOLIO_PROJECTION_INVALID', 'UNAPPLY event expects effective posted DEPOSIT_UNAPPLY folio debit');
      }
      if (asInteger(event.folio_amount) !== amount) fail('FOLIO_AMOUNT_MISMATCH', 'UNAPPLY folio projection amount differs from deposit event');
      if (Number(event.folio_property_id) !== Number(event.property_id)) fail('FOLIO_PROPERTY_MISMATCH', 'UNAPPLY folio projection property differs from event');
      if (Number(event.folio_reservation_id) !== Number(event.reservation_id)) fail('FOLIO_RESERVATION_MISMATCH', 'UNAPPLY folio projection reservation differs from event');
      if (event.folio_source_type !== 'DEPOSIT' || String(event.folio_source_id) !== String(depositId)) fail('FOLIO_SOURCE_MISMATCH', 'UNAPPLY folio projection does not identify the deposit source');
      // UNAPPLY does not have a payment_transaction_id — verify it is absent.
      if (event.payment_transaction_id) fail('PAYMENT_PROJECTION_UNEXPECTED', 'UNAPPLY event must not have a payment projection');

      // DEPOSIT-PURPOSE-PHASE-B (schema_v3.ts:3696): UNAPPLY projection branch
      // requires reversal_of_event_id IS NOT NULL and must point at an APPLY
      // event on the same deposit.
      if (!event.reversal_of_event_id) {
        fail('UNAPPLY_TARGET_MISSING', 'UNAPPLY event must reference a target APPLY event via reversal_of_event_id');
      } else if (event.reversed_event_type !== 'APPLY') {
        fail('UNAPPLY_TARGET_INVALID_TYPE', 'UNAPPLY reversal_of_event_id must point to an APPLY event');
      } else {
        const targetId = Number(event.reversal_of_event_id);
        const targetAmount = applyEventAmounts.get(targetId);
        if (targetAmount === undefined) {
          fail('UNAPPLY_TARGET_NOT_FOUND', `UNAPPLY references APPLY event ${targetId} which is not found in this deposit`);
        } else {
          const cumulativeUnapplied = unappliedPerTarget.get(targetId) || 0;
          if (cumulativeUnapplied > targetAmount) {
            fail('UNAPPLY_EXCEEDS_APPLY_TARGET', `Cumulative UNAPPLY (${cumulativeUnapplied}) exceeds the target APPLY amount (${targetAmount})`);
          }
        }
      }
    }
  }

  try {
    deriveDepositBalance(result.rows);
  } catch (error: any) {
    issues.push({ event_id: 0, code: error.code || 'DEPOSIT_INVARIANT_VIOLATION', message: error.message });
  }
  return issues;
}

export async function getDepositsByReservation(clientOrPool: Pool | PoolClient, propertyId: number, reservationId: number): Promise<any[]> {
  requirePositiveInteger(propertyId, 'property_id');
  requirePositiveInteger(reservationId, 'reservation_id');
  // Canonical ownership: reservation -> booking -> property (INNER JOIN; schema enforces booking_id NOT NULL)
  const ownership = await clientOrPool.query(
    `SELECT b.id AS booking_id FROM reservations r
     INNER JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1 AND b.property_id = $2`,
    [reservationId, propertyId]
  );
  if ((ownership.rowCount ?? 0) === 0) throw domainError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found for this property');
  const targetBookingId = ownership.rows[0].booking_id;
  // ROOM_RESERVATION: direct deposit for this reservation
  const resDeposits = await clientOrPool.query(
    'SELECT id FROM deposits WHERE property_id = $1 AND reservation_id = $2 AND scope = \'ROOM_RESERVATION\'',
    [propertyId, reservationId]
  );
  // BOOKING_GROUP: shared deposit for this booking
  let groupDeposits: any = { rows: [] };
  if (targetBookingId != null && Number(targetBookingId) > 0) {
    groupDeposits = await clientOrPool.query(
      'SELECT id FROM deposits WHERE property_id = $1 AND booking_id = $2 AND scope = \'BOOKING_GROUP\'',
      [propertyId, targetBookingId]
    );
  }
  // Merge, deduplicate, and globally sort by numeric id ascending
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const row of [...resDeposits.rows, ...groupDeposits.rows]) {
    const id = Number(row.id);
    if (!seen.has(id)) { seen.add(id); ids.push(id); }
  }
  ids.sort((a, b) => a - b);
  // Enrich group-scope rows with release metadata (read-only, no lock required).
  const hydrated = await Promise.all(ids.map(id => hydrateDeposit(clientOrPool, id)));
  // If clientOrPool is already a PoolClient (e.g. running in an isolated snapshot transaction), reuse it directly.
  // Otherwise check out a temporary client from the pool.
  if ('release' in clientOrPool && typeof (clientOrPool as any).release === 'function') {
    await enrichGroupRowsWithReleaseMetadata(hydrated, clientOrPool as PoolClient, propertyId);
  } else {
    const pool = clientOrPool as Pool;
    const client = await pool.connect();
    try {
      await enrichGroupRowsWithReleaseMetadata(hydrated, client, propertyId);
    } finally {
      client.release();
    }
  }
  return hydrated;
}
