import type { Pool, PoolClient } from 'pg';
import { shouldApplyPostedCommercialDiscount } from './reservationBilling';
import {
  getEffectivePaymentStateForReservation,
  type EffectivePaymentState
} from '../payments/paymentAllocationService';

// ============================================================================
// CANONICAL READ-ONLY FINANCIAL CALCULATORS
// ============================================================================
// This module is intentionally neutral: it depends only on pg types, pricing
// settings, reservation billing helpers, and the payment allocation read engine.
// It MUST NOT depend on transactionService, stayChargesService, or paymentDomainService
// to avoid circular imports.
// ============================================================================

export type ReservationPaymentSource =
  | 'CANONICAL_TRANSACTIONS'
  | 'LEGACY_FOLIO_FALLBACK'
  | 'LEGACY_SNAPSHOT_FALLBACK'
  | 'OVERRIDE_FALLBACK'
  | 'NONE';

/**
 * Read-only canonical financial calculator.
 *
 * Computes total_price, amount_paid, applied_deposit, remaining_balance,
 * and payment_status from folio_entries + payment_transactions without
 * mutating any rows. Used by GET /api/reservations/:id/folio.
 *
 * Same canonical rules as recalculateReservationFinancials but NO FOR UPDATE,
 * NO UPDATE/INSERT/DELETE.
 */
export async function calculateReservationFinancials(
  client: PoolClient | Pool,
  reservationId: number,
  propertyId: number,
  ordinaryFallbackOverride?: number
): Promise<{
  total_price: number;
  amount_paid: number;
  applied_deposit: number;
  remaining_balance: number;
  payment_status: 'UNPAID' | 'PARTIAL' | 'PAID';
  payment_source: ReservationPaymentSource;
  legacy_unreconciled_payment_exists: boolean;
  reservation: any;
}> {
  // 1. Fetch current reservation details (read-only, no lock)
  const resCheck = await client.query(
    `SELECT r.*, b.property_id AS booking_property_id
     FROM reservations r
     LEFT JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1`,
    [reservationId]
  );
  if ((resCheck.rowCount ?? 0) === 0) {
    const err: any = new Error(`Reservasi #${reservationId} tidak ditemukan`);
    err.statusCode = 404;
    throw err;
  }
  const resRow = resCheck.rows[0];
  const bookingPropId = Number(resRow.booking_property_id || resRow.property_id || propertyId);
  if (propertyId && bookingPropId && bookingPropId !== propertyId) {
    const err: any = new Error('Reservasi milik properti yang berbeda');
    err.statusCode = 403;
    err.code = 'CROSS_PROPERTY_ACCESS';
    throw err;
  }

  // 2. Calculate Total Charges (Debits) from folio_entries:
  // Charges = Sum of DEBIT entries that are NOT payment voids/reversals
  // Reversals = Sum of CREDIT entries that are reversals of charges (reversal_of_entry_id IS NOT NULL OR entry_type = 'REVERSAL')
  // Net Charges = Charges - Reversals
  const folioDebitsRes = await client.query(
    `SELECT
       COALESCE(SUM(CASE
         WHEN direction = 'DEBIT'
          AND entry_type NOT IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY')
          AND (
            COALESCE(is_voided, FALSE) = FALSE
            OR EXISTS (
              SELECT 1 FROM folio_entries rev
              WHERE rev.reversal_of_entry_id = folio_entries.id
                AND rev.direction = 'CREDIT'
            )
          )
         THEN amount
         ELSE 0
       END), 0) AS gross_charges,
       COALESCE(SUM(CASE
         WHEN direction = 'CREDIT' AND (reversal_of_entry_id IS NOT NULL OR entry_type = 'REVERSAL' OR entry_type LIKE '%_REVERSAL') THEN amount
         ELSE 0
       END), 0) AS charge_reversals,
       COALESCE(SUM(CASE
         WHEN direction = 'DEBIT' AND entry_type = 'ROOM_CHARGE' AND COALESCE(is_voided, FALSE) = FALSE THEN amount
         ELSE 0
       END), 0) AS room_charge_posted,
       COALESCE(SUM(CASE
         WHEN direction = 'CREDIT'
          AND entry_type = 'DISCOUNT'
          AND COALESCE(is_voided, FALSE) = FALSE
          AND reversal_of_entry_id IS NULL
         THEN amount
         ELSE 0
       END), 0) AS commercial_discounts,
       COUNT(CASE
         WHEN direction = 'DEBIT'
          AND entry_type NOT IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY')
          AND (
            COALESCE(is_voided, FALSE) = FALSE
            OR EXISTS (
              SELECT 1 FROM folio_entries rev
              WHERE rev.reversal_of_entry_id = folio_entries.id
                AND rev.direction = 'CREDIT'
            )
          )
         THEN 1
       END)::int as charge_count
     FROM folio_entries
     WHERE reservation_id = $1`,
    [reservationId]
  );

  const grossCharges = Math.round(Number(folioDebitsRes.rows[0]?.gross_charges || 0));
  const chargeReversals = Math.round(Number(folioDebitsRes.rows[0]?.charge_reversals || 0));
  const roomChargePosted = Math.round(Number(folioDebitsRes.rows[0]?.room_charge_posted || 0));
  const commercialDiscounts = Math.round(Number(folioDebitsRes.rows[0]?.commercial_discounts || 0));
  const chargeCount = Number(folioDebitsRes.rows[0]?.charge_count || 0);

  let netTotalCharges: number;
  if (chargeCount > 0) {
    netTotalCharges = Math.max(0, grossCharges - chargeReversals);
    if (
      commercialDiscounts > 0
      && shouldApplyPostedCommercialDiscount({
        roomChargePosted,
        persistedSubtotal: resRow.subtotal_amount,
        persistedTotalPrice: resRow.total_price,
        persistedDiscountAmount: resRow.discount_amount
      })
    ) {
      netTotalCharges = Math.max(0, netTotalCharges - commercialDiscounts);
    }
  } else {
    // Fallback for legacy reservations where folio charges haven't been backfilled
    const nightlySumRes = await client.query(
      `SELECT COALESCE(SUM(total_amount), 0) as nightly_sum FROM reservation_nightly_rates WHERE reservation_id = $1`,
      [reservationId]
    );
    const nightlySum = Math.round(Number(nightlySumRes.rows[0]?.nightly_sum || 0));
    netTotalCharges = nightlySum > 0 ? nightlySum : Math.round(Number(resRow.total_price || 0));
  }

  // 3. Calculate Total Payments from canonical dual-source engine:
  //    A. Direct ROOM_RESERVATION payment_transactions
  //    B. Allocated BOOKING_GROUP payments via payment_allocations
  const payState = await getEffectivePaymentStateForReservation(
    client, reservationId, propertyId
  );
  let ordinaryAmountPaid = payState.totalEffectivePaid;
  let paymentSource: ReservationPaymentSource = payState.canonicalPaymentHistoryExists
    ? 'CANONICAL_TRANSACTIONS'
    : 'NONE';
  let legacyUnreconciledPaymentExists = false;

  const depositApplyRes = await client.query(
    `SELECT COALESCE(SUM(
      CASE
        WHEN entry_type = 'DEPOSIT_APPLY' AND direction = 'CREDIT' THEN amount
        WHEN entry_type = 'DEPOSIT_UNAPPLY' AND direction = 'DEBIT' THEN -amount
        ELSE 0
      END
    ), 0) AS applied_deposit
     FROM folio_entries
     WHERE reservation_id = $1
       AND property_id = $2
       AND entry_type IN ('DEPOSIT_APPLY', 'DEPOSIT_UNAPPLY')
       AND status = 'POSTED'
       AND is_voided = FALSE
       AND reversal_of_entry_id IS NULL`,
    [reservationId, propertyId]
  );
  const appliedDeposit = Math.round(Number(depositApplyRes.rows[0]?.applied_deposit || 0));

  // CRITICAL: We use canonicalPaymentHistoryExists (broad: any status), NOT
  // canonicalSourceExists (narrow: SUCCESS only). This preserves the pre-1B2
  // invariant: a reservation whose canonical payment was later voided/corrected
  // still does NOT fall back to stale folio or persisted amount_paid.
  if (!payState.canonicalPaymentHistoryExists) {
    const folioPmtRes = await client.query(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'CREDIT'
           AND entry_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
           AND reversal_of_entry_id IS NULL THEN amount ELSE 0 END), 0) -
         COALESCE(SUM(CASE WHEN direction = 'DEBIT'
           AND entry_type IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL') THEN amount ELSE 0 END), 0)
           AS folio_paid
       FROM folio_entries
       WHERE reservation_id = $1`,
      [reservationId]
    );
    const folioPaid = Math.round(Number(folioPmtRes.rows[0]?.folio_paid || 0));
    if (folioPaid > 0) {
      ordinaryAmountPaid = folioPaid;
      paymentSource = 'LEGACY_FOLIO_FALLBACK';
      legacyUnreconciledPaymentExists = true;
    } else if (ordinaryFallbackOverride !== undefined) {
      ordinaryAmountPaid = Math.max(0, Math.round(ordinaryFallbackOverride));
      if (ordinaryAmountPaid > 0) {
        paymentSource = 'OVERRIDE_FALLBACK';
        legacyUnreconciledPaymentExists = true;
      }
    } else if (chargeCount === 0) {
      // Legacy fallback: only when no folio charge entries exist (pre-folio legacy reservation)
      ordinaryAmountPaid = Math.max(0, Math.round(Number(resRow.amount_paid || 0)));
      if (ordinaryAmountPaid > 0) {
        paymentSource = 'LEGACY_SNAPSHOT_FALLBACK';
        legacyUnreconciledPaymentExists = true;
      }
    } else {
      ordinaryAmountPaid = 0;
    }
  }

  const effectiveSettlement = ordinaryAmountPaid + appliedDeposit;

  // 4. Calculate Remaining Balance & Payment Status
  const remainingBalance = Math.max(0, netTotalCharges - effectiveSettlement);

  let newPaymentStatus: 'UNPAID' | 'PARTIAL' | 'PAID' = 'UNPAID';
  if (remainingBalance <= 0.01) {
    newPaymentStatus = 'PAID';
  } else if (effectiveSettlement <= 0) {
    newPaymentStatus = 'UNPAID';
  } else {
    newPaymentStatus = 'PARTIAL';
  }

  return {
    total_price: netTotalCharges,
    amount_paid: ordinaryAmountPaid,
    applied_deposit: appliedDeposit,
    remaining_balance: remainingBalance,
    payment_status: newPaymentStatus,
    payment_source: paymentSource,
    legacy_unreconciled_payment_exists: legacyUnreconciledPaymentExists,
    reservation: resRow
  };
}

/**
 * Canonical hotel collectible balance calculator.
 *
 * HOTEL_COLLECT: hotel is fully responsible for the entire net amount.
 * OTA_COLLECT: original ROOM_CHARGE is settled outside the hotel; only
 *   non-ROOM_CHARGE folio entries (STAY_EXTENSION, manual charges, etc.)
 *   remain as hotel collectible.
 */
export async function calculateHotelCollectibleBalance(
  client: PoolClient | Pool,
  reservationId: number,
  propertyId: number,
  paymentResponsibility: unknown,
  precomputedCanonical?: Awaited<ReturnType<typeof calculateReservationFinancials>>
): Promise<{
  payment_responsibility: 'HOTEL_COLLECT' | 'OTA_COLLECT';
  hotel_collectible_total: number;
  hotel_collectible_remaining_balance: number;
  // Legacy aliases for backward compat with bookingSalesDetailService and other callers
  amount_paid: number;
  applied_deposit: number;
  // Canonical field names for transactionService UI-3 read model
  canonical_amount_paid: number;
  canonical_applied_deposit: number;
}> {
  const responsibility = String(paymentResponsibility || 'HOTEL_COLLECT')
    .trim()
    .toUpperCase();

  const canonical = precomputedCanonical ?? await calculateReservationFinancials(
    client,
    reservationId,
    propertyId
  );

  if (responsibility !== 'OTA_COLLECT') {
    return {
      payment_responsibility: 'HOTEL_COLLECT',
      hotel_collectible_total: canonical.total_price,
      hotel_collectible_remaining_balance: canonical.remaining_balance,
      amount_paid: canonical.amount_paid,
      applied_deposit: canonical.applied_deposit,
      canonical_amount_paid: canonical.amount_paid,
      canonical_applied_deposit: canonical.applied_deposit
    };
  }

  // OTA_COLLECT:
  // The original OTA room charge is settled outside the hotel and therefore
  // must not block checkout. Only exclude the original ROOM_CHARGE source.
  //
  // STAY_EXTENSION and all other manually-posted hotel charges remain
  // collectible by the hotel.
  const collectibleRes = await client.query(
    `SELECT
       COALESCE(SUM(CASE
         WHEN direction = 'DEBIT'
          AND entry_type NOT IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY')
          AND COALESCE(source_type, entry_type, '') <> 'ROOM_CHARGE'
          AND (
            COALESCE(is_voided, FALSE) = FALSE
            OR EXISTS (
              SELECT 1 FROM folio_entries rev
              WHERE rev.reversal_of_entry_id = folio_entries.id
                AND rev.direction = 'CREDIT'
            )
          )
         THEN amount
         ELSE 0
       END), 0) AS gross_collectible,
       COALESCE(SUM(CASE
         WHEN direction = 'CREDIT'
          AND (reversal_of_entry_id IS NOT NULL OR entry_type = 'REVERSAL' OR entry_type LIKE '%_REVERSAL')
          AND COALESCE(source_type, entry_type, '') <> 'ROOM_CHARGE'
         THEN amount
         ELSE 0
       END), 0) AS collectible_reversals
     FROM folio_entries
     WHERE reservation_id = $1`,
    [reservationId]
  );

  const grossCollectible = Math.round(
    Number(collectibleRes.rows[0]?.gross_collectible || 0)
  );
  const collectibleReversals = Math.round(
    Number(collectibleRes.rows[0]?.collectible_reversals || 0)
  );

  const hotelCollectibleTotal = Math.max(
    0,
    grossCollectible - collectibleReversals
  );

  const effectiveHotelSettlement =
    canonical.amount_paid + canonical.applied_deposit;

  return {
    payment_responsibility: 'OTA_COLLECT',
    hotel_collectible_total: hotelCollectibleTotal,
    hotel_collectible_remaining_balance: Math.max(
      0,
      hotelCollectibleTotal - effectiveHotelSettlement
    ),
    amount_paid: canonical.amount_paid,
    applied_deposit: canonical.applied_deposit,
    canonical_amount_paid: canonical.amount_paid,
    canonical_applied_deposit: canonical.applied_deposit
  };
}

/**
 * Single-query batch financial calculator for group sibling reservations.
 * Replaces N * 6 sequential/concurrent SQL queries with 1 lightweight batch query.
 */
export async function calculateBatchReservationFinancialsMap(
  client: PoolClient | Pool,
  reservationIds: number[],
  propertyId: number
): Promise<Map<number, {
  total_price: number;
  amount_paid: number;
  applied_deposit: number;
  remaining_balance: number;
  payment_status: 'UNPAID' | 'PARTIAL' | 'PAID';
}>> {
  const resultMap = new Map<number, {
    total_price: number;
    amount_paid: number;
    applied_deposit: number;
    remaining_balance: number;
    payment_status: 'UNPAID' | 'PARTIAL' | 'PAID';
  }>();
  const cleanIds = Array.from(new Set(reservationIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)));
  if (cleanIds.length === 0) return resultMap;

  const batchRes = await client.query(
    `WITH fe_agg AS (
       SELECT
         reservation_id,
         COALESCE(SUM(CASE
           WHEN direction = 'DEBIT'
            AND entry_type NOT IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY')
            AND (
              COALESCE(is_voided, FALSE) = FALSE
              OR EXISTS (
                SELECT 1 FROM folio_entries rev
                WHERE rev.reversal_of_entry_id = folio_entries.id
                  AND rev.direction = 'CREDIT'
              )
            )
           THEN amount ELSE 0 END), 0) AS gross_charges,
         COALESCE(SUM(CASE
           WHEN direction = 'CREDIT' AND (reversal_of_entry_id IS NOT NULL OR entry_type = 'REVERSAL' OR entry_type LIKE '%_REVERSAL')
           THEN amount ELSE 0 END), 0) AS charge_reversals,
         COALESCE(SUM(CASE
           WHEN direction = 'DEBIT' AND entry_type = 'ROOM_CHARGE' AND COALESCE(is_voided, FALSE) = FALSE
           THEN amount ELSE 0 END), 0) AS room_charge_posted,
         COALESCE(SUM(CASE
           WHEN direction = 'CREDIT' AND entry_type = 'DISCOUNT' AND COALESCE(is_voided, FALSE) = FALSE AND reversal_of_entry_id IS NULL
           THEN amount ELSE 0 END), 0) AS commercial_discounts,
         COUNT(CASE
           WHEN direction = 'DEBIT'
            AND entry_type NOT IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY')
            AND (
              COALESCE(is_voided, FALSE) = FALSE
              OR EXISTS (
                SELECT 1 FROM folio_entries rev
                WHERE rev.reversal_of_entry_id = folio_entries.id
                  AND rev.direction = 'CREDIT'
              )
            )
           THEN 1 END)::int AS charge_count,
         COALESCE(SUM(CASE
           WHEN property_id = $2 AND status = 'POSTED' AND COALESCE(is_voided, FALSE) = FALSE AND reversal_of_entry_id IS NULL THEN
             CASE
               WHEN entry_type = 'DEPOSIT_APPLY' AND direction = 'CREDIT' THEN amount
               WHEN entry_type = 'DEPOSIT_UNAPPLY' AND direction = 'DEBIT' THEN -amount
               ELSE 0
             END
           ELSE 0 END), 0) AS applied_deposit,
         COALESCE(SUM(CASE WHEN direction = 'CREDIT' AND entry_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT') AND reversal_of_entry_id IS NULL THEN amount ELSE 0 END), 0) -
         COALESCE(SUM(CASE WHEN direction = 'DEBIT' AND entry_type IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL') THEN amount ELSE 0 END), 0) AS folio_paid
       FROM folio_entries
       WHERE reservation_id = ANY($1::int[])
       GROUP BY reservation_id
     ),
     direct_pay AS (
       SELECT
         reservation_id,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS direct_paid,
         COUNT(*)::int AS direct_history_cnt
       FROM payment_transactions
       WHERE reservation_id = ANY($1::int[])
         AND property_id = $2
         AND COALESCE(scope, 'ROOM_RESERVATION') = 'ROOM_RESERVATION'
         AND COALESCE(payment_context, 'ORDINARY') = 'ORDINARY'
       GROUP BY reservation_id
     ),
     alloc_pay AS (
       SELECT
         pa.reservation_id,
         COALESCE(SUM(CASE WHEN pa.status = 'ACTIVE' AND pt.status = 'SUCCESS' THEN pa.allocated_amount ELSE 0 END), 0) AS alloc_paid,
         COUNT(*)::int AS alloc_history_cnt
       FROM payment_allocations pa
       JOIN payment_transactions pt ON pt.id = pa.payment_transaction_id
       WHERE pa.reservation_id = ANY($1::int[])
         AND pt.property_id = $2
         AND pt.scope = 'BOOKING_GROUP'
         AND COALESCE(pt.payment_context, 'ORDINARY') = 'ORDINARY'
       GROUP BY pa.reservation_id
     ),
     nr_agg AS (
       SELECT reservation_id, COALESCE(SUM(total_amount), 0) AS nightly_sum
       FROM reservation_nightly_rates
       WHERE reservation_id = ANY($1::int[])
       GROUP BY reservation_id
     )
     SELECT
       r.id AS reservation_id,
       r.subtotal_amount,
       r.total_price AS persisted_total_price,
       r.discount_amount AS persisted_discount_amount,
       r.amount_paid AS persisted_amount_paid,
       COALESCE(fe.gross_charges, 0) AS gross_charges,
       COALESCE(fe.charge_reversals, 0) AS charge_reversals,
       COALESCE(fe.room_charge_posted, 0) AS room_charge_posted,
       COALESCE(fe.commercial_discounts, 0) AS commercial_discounts,
       COALESCE(fe.charge_count, 0) AS charge_count,
       COALESCE(fe.applied_deposit, 0) AS applied_deposit,
       COALESCE(fe.folio_paid, 0) AS folio_paid,
       COALESCE(dp.direct_paid, 0) AS direct_paid,
       COALESCE(dp.direct_history_cnt, 0) AS direct_history_cnt,
       COALESCE(ap.alloc_paid, 0) AS alloc_paid,
       COALESCE(ap.alloc_history_cnt, 0) AS alloc_history_cnt,
       COALESCE(nr.nightly_sum, 0) AS nightly_sum
     FROM reservations r
     LEFT JOIN fe_agg fe ON fe.reservation_id = r.id
     LEFT JOIN direct_pay dp ON dp.reservation_id = r.id
     LEFT JOIN alloc_pay ap ON ap.reservation_id = r.id
     LEFT JOIN nr_agg nr ON nr.reservation_id = r.id
     WHERE r.id = ANY($1::int[])`,
    [cleanIds, propertyId]
  );

  for (const row of batchRes.rows) {
    const resId = Number(row.reservation_id);
    const grossCharges = Math.round(Number(row.gross_charges || 0));
    const chargeReversals = Math.round(Number(row.charge_reversals || 0));
    const roomChargePosted = Math.round(Number(row.room_charge_posted || 0));
    const commercialDiscounts = Math.round(Number(row.commercial_discounts || 0));
    const chargeCount = Number(row.charge_count || 0);
    const nightlySum = Math.round(Number(row.nightly_sum || 0));

    let netTotalCharges: number;
    if (chargeCount > 0) {
      netTotalCharges = Math.max(0, grossCharges - chargeReversals);
      if (
        commercialDiscounts > 0
        && shouldApplyPostedCommercialDiscount({
          roomChargePosted,
          persistedSubtotal: row.subtotal_amount,
          persistedTotalPrice: row.persisted_total_price,
          persistedDiscountAmount: row.persisted_discount_amount
        })
      ) {
        netTotalCharges = Math.max(0, netTotalCharges - commercialDiscounts);
      }
    } else {
      netTotalCharges = nightlySum > 0 ? nightlySum : Math.round(Number(row.persisted_total_price || 0));
    }

    const directPaid = Math.max(0, Math.round(Number(row.direct_paid || 0)));
    const allocPaid = Math.max(0, Math.round(Number(row.alloc_paid || 0)));
    const canonicalPaymentHistoryExists =
      Number(row.direct_history_cnt || 0) > 0 || Number(row.alloc_history_cnt || 0) > 0;

    let ordinaryAmountPaid = directPaid + allocPaid;
    if (!canonicalPaymentHistoryExists) {
      const folioPaid = Math.round(Number(row.folio_paid || 0));
      if (folioPaid > 0) {
        ordinaryAmountPaid = folioPaid;
      } else if (chargeCount === 0) {
        ordinaryAmountPaid = Math.max(0, Math.round(Number(row.persisted_amount_paid || 0)));
      } else {
        ordinaryAmountPaid = 0;
      }
    }

    const appliedDeposit = Math.max(0, Math.round(Number(row.applied_deposit || 0)));
    const effectiveSettlement = ordinaryAmountPaid + appliedDeposit;
    const remainingBalance = Math.max(0, netTotalCharges - effectiveSettlement);

    let paymentStatus: 'UNPAID' | 'PARTIAL' | 'PAID' = 'UNPAID';
    if (remainingBalance <= 0.01) {
      paymentStatus = 'PAID';
    } else if (effectiveSettlement <= 0) {
      paymentStatus = 'UNPAID';
    } else {
      paymentStatus = 'PARTIAL';
    }

    resultMap.set(resId, {
      total_price: netTotalCharges,
      amount_paid: ordinaryAmountPaid,
      applied_deposit: appliedDeposit,
      remaining_balance: remainingBalance,
      payment_status: paymentStatus
    });
  }

  return resultMap;
}
