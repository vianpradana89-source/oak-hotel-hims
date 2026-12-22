import type { Pool, PoolClient } from 'pg';
import {
  applyCancellationInventoryPlan,
  buildLegacyPreLedgerCancellationAudit,
  planReservationCancellationInventory,
} from './cancellationInventoryPolicy';
import { restoreAllReservationEffectsOnCancelOrVoid } from './reservationCancellationRestoreService';
import {
  buildBookingChildStatusSummary,
  buildBookingCompletionAuditPayload,
  deriveBookingLifecycleStatus,
  withReservationHotelDates,
} from './reservationLifecycleHelpers';
import { generateTransactionNumber, getHotelDateToday } from '../transactions/transactionNumberService';

let schemaEnsured = false;

export async function ensureReservationNoShowColumns(poolOrClient: Pool | PoolClient): Promise<void> {
  if (schemaEnsured) return;
  try {
    await poolOrClient.query(`
      ALTER TABLE reservations
        ADD COLUMN IF NOT EXISTS no_show_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS no_show_reason TEXT,
        ADD COLUMN IF NOT EXISTS no_show_penalty_mode VARCHAR(30),
        ADD COLUMN IF NOT EXISTS no_show_penalty_amount NUMERIC(14,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS no_show_by VARCHAR(150),
        ADD COLUMN IF NOT EXISTS no_show_tx_id INTEGER;
    `);
    schemaEnsured = true;
  } catch (err) {
    console.warn('[reservationNoShowService] ensureReservationNoShowColumns warning:', err);
  }
}

export interface MarkNoShowInput {
  propertyId: number;
  reservationId: number;
  penaltyMode?: 'ONE_NIGHT' | 'FULL_PAID' | 'CUSTOM' | 'WAIVE' | string;
  penaltyAmount?: number;
  paymentMethod?: string | null;
  reason?: string | null;
  actorUserId?: number | string | null;
  actorName?: string | null;
  correlationId?: string | null;
}

export interface MarkNoShowResult {
  reservation: any;
  alreadyNoShow: boolean;
  penaltyTransaction: any | null;
  depositDeductedAmount: number;
  inventoryPlanMode: string;
  legacyNoLedgerDates: string[];
  bookingTransition: { status: string; booking: any; payload: any } | null;
}

function computeDepositStatusFromEvents(events: Array<{ event_type: string; amount: string | number }>): string {
  let received = 0;
  let reversed = 0;
  let applied = 0;
  let unapplied = 0;
  let refunded = 0;
  for (const ev of events) {
    const amt = Number(ev.amount) || 0;
    switch (ev.event_type) {
      case 'RECEIVED': received += amt; break;
      case 'REVERSAL': reversed += amt; break;
      case 'APPLY': applied += amt; break;
      case 'UNAPPLY': unapplied += amt; break;
      case 'REFUND': refunded += amt; break;
    }
  }
  const effectiveReceived = Math.max(0, received - reversed);
  const netApplied = Math.max(0, applied - unapplied);
  const remaining = Math.max(0, effectiveReceived - netApplied - refunded);
  if (reversed > 0 && effectiveReceived === 0 && netApplied === 0 && refunded === 0) {
    return 'CANCELLED';
  }
  if (remaining === 0 && (netApplied > 0 || refunded > 0)) {
    return 'CLOSED';
  }
  if (remaining > 0 && remaining < effectiveReceived) {
    return 'PARTIALLY_USED';
  }
  return 'RECEIVED';
}

export async function markReservationNoShow(
  pool: Pool,
  input: MarkNoShowInput
): Promise<MarkNoShowResult> {
  await ensureReservationNoShowColumns(pool);

  const {
    propertyId,
    reservationId,
    actorUserId,
    actorName = 'Front Office',
    correlationId = null,
  } = input;

  const rawMode = String(input.penaltyMode || 'WAIVE').trim().toUpperCase();
  const penaltyMode = ['ONE_NIGHT', 'FULL_PAID', 'CUSTOM', 'WAIVE'].includes(rawMode)
    ? rawMode
    : 'WAIVE';
  const requestedPenalty =
    penaltyMode === 'WAIVE' ? 0 : Math.max(0, Math.round(Number(input.penaltyAmount) || 0));
  const noShowReason =
    input.reason && String(input.reason).trim() !== ''
      ? String(input.reason).trim()
      : 'Tamu tidak hadir hingga batas waktu check-in (No-Show)';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const reservationLookup = await client.query(
      'SELECT id, booking_id FROM reservations WHERE id = $1',
      [reservationId]
    );
    if ((reservationLookup.rowCount ?? 0) === 0) {
      const err: any = new Error('Reservasi tidak ditemukan');
      err.statusCode = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }

    const bookingId = Number(reservationLookup.rows[0].booking_id || 0);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      const err: any = new Error('Reservasi tidak terhubung ke booking yang valid');
      err.statusCode = 409;
      err.code = 'CONFLICT';
      throw err;
    }

    const bookingResult = await client.query(
      'SELECT * FROM bookings WHERE id = $1 FOR UPDATE',
      [bookingId]
    );
    if ((bookingResult.rowCount ?? 0) === 0) {
      const err: any = new Error('Booking tidak ditemukan');
      err.statusCode = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }

    const booking = bookingResult.rows[0];
    if (Number(booking.property_id) !== Number(propertyId)) {
      const err: any = new Error('Properti reservasi tidak sesuai');
      err.statusCode = 403;
      err.code = 'PROPERTY_SCOPE_REQUIRED';
      throw err;
    }

    const childrenResult = await client.query(
      `SELECT *
       FROM reservations
       WHERE booking_id = $1
       ORDER BY stay_sequence, id
       FOR UPDATE`,
      [bookingId]
    );
    const lockedChildren = childrenResult.rows;
    const targetIndex = lockedChildren.findIndex((row: any) => Number(row.id) === reservationId);
    if (targetIndex < 0) {
      throw new Error(
        `CANCELLATION_INTEGRITY_ERROR: reservation ${reservationId} does not belong to booking ${bookingId}`
      );
    }

    const current = lockedChildren[targetIndex];
    const currentStatus = String(current.status || '').toUpperCase();
    const currentStayStatus = String(current.stay_status || '').toUpperCase();

    if (currentStatus === 'CHECKED_IN') {
      const err: any = new Error('Reservasi yang sudah Check-In tidak dapat ditandai No-Show.');
      err.statusCode = 409;
      err.code = 'INVALID_STATE';
      throw err;
    }
    if (currentStatus === 'CHECKED_OUT') {
      const err: any = new Error('Reservasi yang sudah Check-Out tidak dapat ditandai No-Show.');
      err.statusCode = 409;
      err.code = 'INVALID_STATE';
      throw err;
    }
    if (currentStatus === 'CANCELLED' && currentStayStatus !== 'NO_SHOW') {
      const err: any = new Error('Reservasi sudah dibatalkan sebelumnya.');
      err.statusCode = 409;
      err.code = 'ALREADY_CANCELLED';
      throw err;
    }

    const alreadyNoShow = currentStatus === 'CANCELLED' && currentStayStatus === 'NO_SHOW';
    let updatedReservation = current;
    let inventoryPlan: Awaited<ReturnType<typeof planReservationCancellationInventory>> | null = null;
    let penaltyTx: any | null = null;
    let depositDeductedAmount = 0;

    if (!alreadyNoShow) {
      inventoryPlan = await planReservationCancellationInventory(client, current, booking, {
        lockRows: true,
      });
      if (!inventoryPlan.eligible) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: ${inventoryPlan.reason}`);
      }
      await applyCancellationInventoryPlan(client, inventoryPlan);

      // Restore auxiliary effects (Minibar, POS, Loyalty)
      await restoreAllReservationEffectsOnCancelOrVoid({
        client,
        propertyId,
        reservationId,
        actorUserId,
        actorName: actorName || 'Front Office',
      });

      // Resolve room number & guest name for financial snapshots
      let roomNumberSnapshot: string | null = null;
      if (current.room_id) {
        const rmRes = await client.query(
          `SELECT room_number, status FROM rooms WHERE id = $1 AND property_id = $2`,
          [current.room_id, propertyId]
        );
        if ((rmRes.rowCount ?? 0) > 0) {
          roomNumberSnapshot = rmRes.rows[0].room_number || null;
          if (String(rmRes.rows[0].status || '').toUpperCase() === 'BOOKED') {
            await client.query(
              `UPDATE rooms SET status = 'VACANT_CLEAN' WHERE id = $1 AND property_id = $2`,
              [current.room_id, propertyId]
            );
          }
        }
      }

      const guestNameSnapshot =
        String(current.guest_name || booking.guest_name_snapshot || 'Tamu Hotel').trim() || 'Tamu Hotel';
      const bidCode = String(booking.bid || current.booking_number || `RES-${reservationId}`).trim();

      // Determine payment method from input or reservation's existing payment history
      let resolvedPaymentMethod = input.paymentMethod
        ? String(input.paymentMethod).trim().toUpperCase()
        : '';

      if (!resolvedPaymentMethod || resolvedPaymentMethod === 'AUTO') {
        const lastPtRes = await client.query(
          `SELECT payment_method
             FROM payment_transactions
            WHERE (reservation_id = $1 OR booking_id = $2)
              AND status = 'SUCCESS'
              AND NULLIF(BTRIM(payment_method), '') IS NOT NULL
            ORDER BY id DESC
            LIMIT 1`,
          [reservationId, bookingId]
        );
        resolvedPaymentMethod =
          (lastPtRes.rows[0]?.payment_method
            ? String(lastPtRes.rows[0].payment_method).trim().toUpperCase()
            : '') || 'CASH';
      }

      // If penalty > 0 and paymentMethod === 'DEPOSIT' (or open deposit exists and covers penalty), deduct from open deposits
      if (requestedPenalty > 0 && resolvedPaymentMethod === 'DEPOSIT') {
        const openDepsRes = await client.query(
          `SELECT d.id, d.original_amount, d.payment_method,
                  COALESCE((
                    SELECT SUM(
                      CASE
                        WHEN de.event_type IN ('RECEIVED') THEN de.amount
                        WHEN de.event_type IN ('REVERSAL', 'APPLY', 'REFUND') THEN -de.amount
                        WHEN de.event_type IN ('UNAPPLY') THEN de.amount
                        ELSE 0
                      END
                    )
                    FROM deposit_events de
                    WHERE de.deposit_id = d.id
                  ), d.original_amount) AS remaining_balance
             FROM deposits d
            WHERE d.property_id = $1
              AND d.reservation_id = $2
              AND d.status IN ('RECEIVED', 'PARTIALLY_USED')
            ORDER BY d.id ASC
            FOR UPDATE`,
          [propertyId, reservationId]
        );

        let toDeduct = requestedPenalty;
        for (const dep of openDepsRes.rows) {
          if (toDeduct <= 0) break;
          const avail = Math.max(0, Math.round(Number(dep.remaining_balance || 0)));
          if (avail <= 0) continue;
          const applyAmt = Math.min(toDeduct, avail);

          const feRes = await client.query(
            `INSERT INTO folio_entries (
               property_id, reservation_id, entry_type, source_type, source_id,
               description, amount, base_amount, tax_amount, service_amount,
               payment_method, created_by, notes, status
             ) VALUES ($1, $2, 'DEPOSIT_APPLY', 'DEPOSIT', $3, $4, $5, $5, 0, 0, $6, $7, $8, 'POSTED')
             RETURNING id`,
            [
              propertyId,
              reservationId,
              String(dep.id),
              `Potong Deposit untuk Penalti No-Show (${bidCode})`,
              applyAmt,
              dep.payment_method || 'CASH',
              actorName || 'Front Office',
              noShowReason,
            ]
          );
          const folioEntryId = Number(feRes.rows[0].id);

          await client.query(
            `INSERT INTO deposit_events (
               deposit_id, property_id, reservation_id, event_type, amount,
               folio_entry_id, actor_name, notes
             ) VALUES ($1, $2, $3, 'APPLY', $4, $5, $6, $7)`,
            [
              dep.id,
              propertyId,
              reservationId,
              applyAmt,
              folioEntryId,
              actorName || 'Front Office',
              `Klaim Penalti No-Show Reservasi #${reservationId}`,
            ]
          );

          const nextEvs = await client.query(
            `SELECT event_type, amount FROM deposit_events WHERE deposit_id = $1 ORDER BY id ASC`,
            [dep.id]
          );
          const nextDepStatus = computeDepositStatusFromEvents(nextEvs.rows);
          await client.query(
            `UPDATE deposits SET status = $1, updated_at = NOW() WHERE id = $2`,
            [nextDepStatus, dep.id]
          );

          if (!resolvedPaymentMethod || resolvedPaymentMethod === 'DEPOSIT') {
            resolvedPaymentMethod = String(dep.payment_method || 'CASH').toUpperCase();
          }
          depositDeductedAmount += applyAmt;
          toDeduct -= applyAmt;
        }
      }

      // Record official INCOME transaction for No-Show Penalty so it flows into Financial Reports & Profit/Loss
      if (requestedPenalty > 0) {
        const txDate = getHotelDateToday();
        const txNumber = await generateTransactionNumber(client, propertyId, txDate);
        const finalMethod =
          resolvedPaymentMethod === 'DEPOSIT' ? 'CASH' : resolvedPaymentMethod || 'CASH';
        const txDesc = `Penalti No-Show Kamar ${roomNumberSnapshot ? roomNumberSnapshot + ' ' : ''}(${bidCode} - ${guestNameSnapshot})`;

        const txIns = await client.query(
          `INSERT INTO transactions (
             property_id, transaction_no, transaction_date, transaction_time,
             transaction_type, source_type, source_id, source_reference, party_name,
             category_code, category_name, department_code, description,
             amount, discount_amount, service_amount, tax_amount, net_amount,
             payment_status, payment_method, transaction_status,
             guest_name_snapshot, room_number_snapshot,
             notes, metadata, created_by
           ) VALUES (
             $1, $2, $3, CURRENT_TIMESTAMP,
             'INCOME', 'NO_SHOW_PENALTY', $4, $5, $6,
             'PENALTY_INCOME', 'Denda & Penggantian Fasilitas', 'FRONT_OFFICE', $7,
             $8, 0, 0, 0, $8,
             'PAID', $9, 'POSTED',
             $6, $10,
             $11, $12, $13
           ) RETURNING *`,
          [
            propertyId,
            txNumber,
            txDate,
            String(reservationId),
            bidCode,
            guestNameSnapshot,
            txDesc,
            requestedPenalty,
            finalMethod,
            roomNumberSnapshot,
            noShowReason,
            JSON.stringify({
              is_no_show_penalty: true,
              reservation_id: reservationId,
              booking_id: bookingId,
              bid: bidCode,
              guest_name: guestNameSnapshot,
              room_number: roomNumberSnapshot,
              penalty_mode: penaltyMode,
              penalty_amount: requestedPenalty,
              deposit_deducted_amount: depositDeductedAmount,
              no_show_reason: noShowReason,
              actor_name: actorName || 'Front Office',
            }),
            actorName || 'Front Office',
          ]
        );
        penaltyTx = txIns.rows[0];
      }

      // Append No-Show note to special_requests if not already present
      const prevNotes = current.special_requests ? String(current.special_requests).trim() : '';
      const noShowTag = `[NO-SHOW] ${noShowReason}${
        requestedPenalty > 0
          ? ` (Penalti: Rp ${requestedPenalty.toLocaleString('id-ID')})`
          : ' (Tanpa Penalti)'
      }`;
      const mergedNotes = prevNotes ? `${prevNotes} | ${noShowTag}` : noShowTag;

      const updated = await client.query(
        `UPDATE reservations
            SET status = 'CANCELLED',
                stay_status = 'NO_SHOW',
                cancelled_at = CURRENT_TIMESTAMP,
                no_show_at = CURRENT_TIMESTAMP,
                no_show_reason = $2,
                no_show_penalty_mode = $3,
                no_show_penalty_amount = $4,
                no_show_by = $5,
                no_show_tx_id = $6,
                special_requests = $7
          WHERE id = $1 AND status = 'BOOKED'
          RETURNING *`,
        [
          reservationId,
          noShowReason,
          penaltyMode,
          requestedPenalty,
          actorName || 'Front Office',
          penaltyTx?.id ?? null,
          mergedNotes,
        ]
      );
      if (updated.rowCount !== 1) {
        throw new Error(`CANCELLATION_INTEGRITY_ERROR: reservation ${reservationId} was not updated to NO_SHOW`);
      }
      updatedReservation = updated.rows[0];
      lockedChildren[targetIndex] = updatedReservation;

      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          'PMS',
          'NO_SHOW',
          'RESERVATION',
          reservationId,
          JSON.stringify({
            ...withReservationHotelDates(updatedReservation),
            actor: actorName,
            actor_name_snapshot: actorName,
            penalty_mode: penaltyMode,
            penalty_amount: requestedPenalty,
            penalty_transaction_id: penaltyTx?.id ?? null,
          }),
          correlationId,
          propertyId,
        ]
      );

      const legacyAudit = buildLegacyPreLedgerCancellationAudit(
        inventoryPlan,
        currentStatus,
        'CANCELLED'
      );
      if (legacyAudit) {
        await client.query(
          `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            'PMS',
            'LEGACY_PRE_LEDGER_CANCELLATION',
            'RESERVATION',
            reservationId,
            JSON.stringify(legacyAudit),
            correlationId,
            propertyId,
          ]
        );
      }
    }

    // Reconcile parent booking status
    const bookingStatusBefore = String(booking.booking_status || '').toUpperCase();
    const childSummary = buildBookingChildStatusSummary(lockedChildren);
    const derivedBookingStatus = deriveBookingLifecycleStatus(bookingStatusBefore, childSummary);
    let bookingTransition: { status: string; booking: any; payload: any } | null = null;

    if (derivedBookingStatus !== bookingStatusBefore) {
      const updatedBooking = await client.query(
        `UPDATE bookings
         SET booking_status = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [derivedBookingStatus, bookingId]
      );
      if (updatedBooking.rowCount !== 1) {
        throw new Error(`CANCELLATION_INTEGRITY_ERROR: booking ${bookingId} was not reconciled`);
      }

      const bookingAuditPayload =
        derivedBookingStatus === 'COMPLETED'
          ? buildBookingCompletionAuditPayload(
              updatedBooking.rows[0],
              bookingStatusBefore || 'ACTIVE',
              derivedBookingStatus,
              childSummary,
              reservationId
            )
          : {
              booking_id: bookingId,
              bid: booking.bid,
              previous_status: bookingStatusBefore,
              new_status: derivedBookingStatus,
              child_status_summary: childSummary,
              trigger_reservation_id: reservationId,
              reason: 'NO_SHOW',
            };

      bookingTransition = {
        status: derivedBookingStatus,
        booking: updatedBooking.rows[0],
        payload: bookingAuditPayload,
      };
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          'PMS',
          derivedBookingStatus === 'CANCELLED' ? 'CANCEL' : 'COMPLETE',
          'BOOKING',
          bookingId,
          JSON.stringify(bookingAuditPayload),
          correlationId,
          propertyId,
        ]
      );
    }

    await client.query('COMMIT');

    return {
      reservation: withReservationHotelDates(updatedReservation),
      alreadyNoShow,
      penaltyTransaction: penaltyTx,
      depositDeductedAmount,
      inventoryPlanMode: inventoryPlan?.mode || 'NONE_ALREADY_NO_SHOW',
      legacyNoLedgerDates: inventoryPlan?.legacyNoLedgerDates || [],
      bookingTransition,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
