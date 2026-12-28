/**
 * POS RECEIPT â€” Read-only endpoint untuk menampilkan receipt order POS final (PAID).
 *
 * Route: GET /api/pos/orders/:id/receipt?property_id=<id>
 *
 * Invariant:
 * - Read-only: TIDAK BEGIN/COMMIT, TIDAK INSERT/UPDATE/DELETE, TIDAK audit write.
 * - Item identity selalu dari immutable snapshot (item_name_snapshot, item_code_snapshot).
 * - TIDAK JOIN pos_menu_items untuk nama/kode receipt â€” receipt historical.
 * - Auth + property scope dijamin oleh middleware global + assertPropertyScope.
 */

import { Request, Response } from 'express';
import { Pool, PoolClient } from 'pg';
import { getPropertyBranding } from '../propertyBranding/propertyBrandingService';

// =============================================================================
// Dependencies (injected â€” zero import-time side effects)
// =============================================================================

export interface PosReceiptDeps {
  pool: Pool;
  connect: () => Promise<PoolClient>;
  release: (client: PoolClient) => void;
  assertPropertyScope: (req: Request, propertyId: number) => Promise<void>;
}

// =============================================================================
// Internal helpers
// =============================================================================

function integrityError(res: Response, detail: string): void {
  res.status(500).json({
    status: 'ERROR',
    code: 'RECEIPT_INTEGRITY_ERROR',
    message: `Receipt integrity error: ${detail}`,
  });
}

/**
 * Canonical whole-rupiah serialization for receipt monetary fields.
 *
 * PostgreSQL numeric(p,s) columns are returned by the pg driver as raw
 * decimal strings (e.g. "45000.00"); the receipt contract, however, is a
 * canonical whole-rupiah string ("45000"). This helper validates that the
 * raw value represents a non-negative safe integer, then serializes it
 * canonically.
 *
 * Returns null for null/undefined inputs (caller decides how to render).
 * Throws an Error (message prefixed with the column label) when the value
 * is not a non-negative safe integer — callers must convert this to
 * RECEIPT_INTEGRITY_ERROR (fail-closed).
 */
function toWholeRupiahNumber(raw: unknown, label: string): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(String(raw));
  if (!Number.isFinite(n) || !Number.isSafeInteger(n) || n < 0) {
    throw new Error(`${label} non-canonical whole-rupiah value: ${String(raw)}`);
  }
  return n;
}

/**
 * Read-only: query tunggal, kembalikan row atau null.
 * Client di-release di finally.
 */
async function queryOne<T = Record<string, unknown>>(
  deps: PosReceiptDeps,
  sql: string,
  params: unknown[],
): Promise<T | null> {
  const client = await deps.connect();
  try {
    const r = await client.query(sql, params);
    return (r.rows[0] as T) ?? null;
  } finally {
    deps.release(client);
  }
}

/**
 * Read-only: query multiple rows.
 */
async function queryAll<T = Record<string, unknown>>(
  deps: PosReceiptDeps,
  sql: string,
  params: unknown[],
): Promise<T[]> {
  const client = await deps.connect();
  try {
    const r = await client.query(sql, params);
    return r.rows as T[];
  } finally {
    deps.release(client);
  }
}

// =============================================================================
// Handler factory
// =============================================================================

export function createPosReceiptHandler(deps: PosReceiptDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    // â”€â”€ 1. Validasi :id (order ID) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const orderIdRaw = req.params.id;
    if (orderIdRaw === undefined || orderIdRaw === null || String(orderIdRaw).trim() === '') {
      res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'order id is required' });
      return;
    }
    if (!/^\d+$/.test(String(orderIdRaw))) {
      res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Invalid order id' });
      return;
    }
    const orderId = Number(orderIdRaw);
    if (!Number.isInteger(orderId) || orderId <= 0 || orderId > 2147483647) {
      res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Invalid order id' });
      return;
    }

    // â”€â”€ 2. Validasi property_id (query parameter) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const propertyIdRaw = req.query.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
      return;
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
      return;
    }

    // â”€â”€ 3. assertPropertyScope SEBELUM membaca data scoped â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // Cross-property tidak membocorkan existence order.
    try {
      await deps.assertPropertyScope(req, propertyId);
    } catch (scopeErr: any) {
      const sc = scopeErr?.statusCode ?? 403;
      res.status(sc).json({
        status: 'ERROR',
        code: scopeErr?.code || 'PROPERTY_SCOPE_REQUIRED',
        message: scopeErr?.message || 'Tidak memiliki akses ke properti ini',
      });
      return;
    }

    // â”€â”€ 4. Query order (read-only) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // pos_orders tidak memiliki created_by di schema;
    // hanya SELECT kolom yang memang ada.
    let order: Record<string, unknown> | null;
    try {
      order = await queryOne(
        deps,
        `SELECT id, property_id, reservation_id, order_number,
                table_number, guest_name, guest_phone,
                status, total_amount,
                service_amount, tax_amount,
                service_charge_percent_snapshot, tax_percent_snapshot,
                service_charge_enabled_snapshot, tax_enabled_snapshot,
                notes,
                discount_type, discount_value, discount_reason, discount_amount,
                created_at, updated_at
         FROM pos_orders
         WHERE id = $1 AND property_id = $2`,
        [orderId, propertyId],
      );
    } catch {
      res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: 'Database error' });
      return;
    }

    if (!order) {
      res.status(404).json({ status: 'ERROR', code: 'ORDER_NOT_FOUND', message: 'Order tidak ditemukan' });
      return;
    }

    // ── 5. Receipt untuk order PAID, COMPLETED, POSTED, CLOSED, SETTLED, BILLED_TO_ROOM, atau OPEN ──
    const orderStatus = String(order.status ?? '').toUpperCase();
    const isSettledStatus = ['PAID', 'COMPLETED', 'POSTED', 'CLOSED', 'SETTLED'].includes(orderStatus);
    if (!isSettledStatus && orderStatus !== 'BILLED_TO_ROOM' && orderStatus !== 'OPEN') {
      res.status(409).json({
        status: 'CONFLICT',
        code: 'RECEIPT_NOT_AVAILABLE',
        message: `Receipt tidak tersedia untuk status order saat ini: ${orderStatus || 'UNKNOWN'}`,
      });
      return;
    }

    // ── 6. Read items dari immutable snapshot (fallback ke pos_menu_items bila snapshot kosong) ─
    let items: Record<string, unknown>[];
    try {
      items = await queryAll(
        deps,
        `SELECT poi.menu_item_id,
                COALESCE(NULLIF(TRIM(poi.item_name_snapshot), ''), pmi.name, 'Menu Item') AS item_name_snapshot,
                COALESCE(NULLIF(TRIM(poi.item_code_snapshot), ''), pmi.item_code, '') AS item_code_snapshot,
                poi.quantity,
                poi.unit_price,
                poi.notes,
                poi.discount_type,
                poi.discount_value,
                poi.discount_amount
         FROM pos_order_items poi
         LEFT JOIN pos_menu_items pmi ON pmi.id = poi.menu_item_id
         WHERE poi.order_id = $1
         ORDER BY poi.id`,
        [orderId],
      );
    } catch {
      res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: 'Database error' });
      return;
    }

    let settlement: Record<string, unknown> | null = null;
    let sale: Record<string, unknown> | null = null;
    let saleTxType = 'SALE';
    let saleSourceType = 'POS_ORDER';
    let saleSourceId = String(orderId);
    let salePaymentStatus = orderStatus;
    let salePaymentMethod = orderStatus === 'BILLED_TO_ROOM' ? 'TAGIH KE KAMAR' : 'BELUM BAYAR (OPEN)';
    let orderTotalNum = Math.round(Number(String(order.total_amount ?? '0')));
    let orderServiceNum = 0;
    let orderTaxNum = 0;

    let useFallbackReceipt = !isSettledStatus;
    if (isSettledStatus) {
      // ── 7. Query canonical settlement (status='SUCCESS') ──────────────────
      try {
        const countRes = await queryOne<{ n: string }>(
          deps,
          `SELECT COUNT(*)::text AS n
           FROM pos_settlements
           WHERE property_id = $1 AND pos_order_id = $2 AND status = 'SUCCESS'`,
          [propertyId, orderId],
        );
        const settlementCount = Number(countRes?.n ?? '0');

        if (settlementCount === 0) {
          if (orderStatus === 'PAID') {
            res.status(409).json({
              status: 'CONFLICT',
              code: 'RECEIPT_NOT_AVAILABLE',
              message: 'Tidak ada settlement SUCCESS untuk order ini',
            });
            return;
          }
          useFallbackReceipt = true;
        } else if (settlementCount > 1) {
          integrityError(res, `Lebih dari satu settlement SUCCESS untuk order ${orderId} (ditemukan ${settlementCount}). Invariant satu settlement per order dilanggar.`);
          return;
        } else {
          settlement = await queryOne(
            deps,
            `SELECT id, property_id, pos_order_id,
                    transaction_id, amount,
                    payment_method, status,
                    cash_received, change_due, payment_reference,
                    created_by, created_at,
                    verified_by, verified_at
             FROM pos_settlements
             WHERE property_id = $1 AND pos_order_id = $2 AND status = 'SUCCESS'
             LIMIT 1`,
            [propertyId, orderId],
          );
        }
      } catch {
        res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: 'Database error' });
        return;
      }

      if (!useFallbackReceipt) {
        if (!settlement) {
          res.status(409).json({
            status: 'CONFLICT',
            code: 'RECEIPT_NOT_AVAILABLE',
            message: 'Settlement tidak ditemukan untuk order ini',
          });
          return;
        }

        // ── 8. Query SALE transaction dari settlement.transaction_id ──────────
        const settlementTxId = String(settlement.transaction_id);

        try {
          sale = await queryOne(
            deps,
            `SELECT id, property_id, transaction_no,
                    transaction_type, source_type, source_id,
                    payment_status, payment_method,
                    amount, discount_amount, service_amount, tax_amount, net_amount,
                    created_at
             FROM transactions
             WHERE id = $1 AND property_id = $2 AND deleted_at IS NULL
             LIMIT 1`,
            [settlementTxId, propertyId],
          );
        } catch {
          res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: 'Database error' });
          return;
        }

        if (!sale) {
          integrityError(res, `SALE transaction ${settlementTxId} tidak ditemukan atau terhapus untuk property ${propertyId}`);
          return;
        }

        // ── 9. Integrity checks: settlement ↔ SALE transaction ────────────────
        saleTxType = String(sale.transaction_type ?? '').toUpperCase();
        saleSourceType = String(sale.source_type ?? '').toUpperCase();
        saleSourceId = String(sale.source_id ?? '');
        salePaymentStatus = String(sale.payment_status ?? '').toUpperCase();
        salePaymentMethod = String(sale.payment_method ?? '').toUpperCase();
        const settlementPaymentMethod = String(settlement.payment_method ?? '').toUpperCase();

        if (saleTxType !== 'SALE') {
          integrityError(res, `Transaction ${settlementTxId} transaction_type='${saleTxType}', expected 'SALE'`);
          return;
        }
        if (saleSourceType !== 'POS_ORDER' && saleSourceType !== 'POS') {
          integrityError(res, `Transaction ${settlementTxId} source_type='${saleSourceType}', expected 'POS_ORDER' or 'POS'`);
          return;
        }
        if (saleSourceId !== String(orderId)) {
          integrityError(res, `Transaction ${settlementTxId} source_id='${saleSourceId}', expected '${orderId}'`);
          return;
        }
        if (salePaymentStatus !== 'PAID') {
          integrityError(res, `Transaction ${settlementTxId} payment_status='${salePaymentStatus}', expected 'PAID'`);
          return;
        }
        if (settlementPaymentMethod !== salePaymentMethod) {
          integrityError(res, `Payment method mismatch: settlement='${settlementPaymentMethod}' vs transaction='${salePaymentMethod}'`);
          return;
        }

        orderTotalNum = Number(String(order.total_amount ?? '0'));
        const settlementAmountNum = Number(String(settlement.amount ?? '0'));
        const saleNetAmountNum = Number(String(sale.net_amount ?? '0'));

        for (const [label, val] of [
          ['order.total_amount', orderTotalNum],
          ['settlement.amount', settlementAmountNum],
          ['transaction.net_amount', saleNetAmountNum],
        ] as const) {
          if (!Number.isFinite(val) || !Number.isSafeInteger(val) || val <= 0) {
            integrityError(res, `${label} invalid: ${val} (harus finite safe-integer positif)`);
            return;
          }
        }
        if (orderTotalNum !== settlementAmountNum || orderTotalNum !== saleNetAmountNum) {
          integrityError(res,
            `Amount mismatch: order.total_amount=${orderTotalNum} vs settlement.amount=${settlementAmountNum} vs transaction.net_amount=${saleNetAmountNum}`);
          return;
        }

        let saleServiceNum: number;
        let saleTaxNum: number;
        try {
          orderServiceNum = toWholeRupiahNumber(order.service_amount ?? '0', 'pos_orders.service_amount') ?? 0;
          orderTaxNum     = toWholeRupiahNumber(order.tax_amount ?? '0', 'pos_orders.tax_amount') ?? 0;
          saleServiceNum  = toWholeRupiahNumber(sale.service_amount ?? '0', 'transactions.service_amount') ?? 0;
          saleTaxNum      = toWholeRupiahNumber(sale.tax_amount ?? '0', 'transactions.tax_amount') ?? 0;
        } catch (canonErr) {
          integrityError(res, canonErr instanceof Error ? canonErr.message : String(canonErr));
          return;
        }
        if (orderServiceNum !== saleServiceNum) {
          integrityError(res, `service_amount mismatch: order=${orderServiceNum} vs transaction=${saleServiceNum}`);
          return;
        }
        if (orderTaxNum !== saleTaxNum) {
          integrityError(res, `tax_amount mismatch: order=${orderTaxNum} vs transaction=${saleTaxNum}`);
          return;
        }
      }
    }

    if (useFallbackReceipt) {
      // ── 7b. BILLED_TO_ROOM, OPEN, atau COMPLETED tanpa settlement ─
      orderTotalNum = Math.max(1, Math.round(Number(String(order.total_amount ?? '0'))));
      orderServiceNum = Math.max(0, Math.round(Number(String(order.service_amount ?? '0'))));
      orderTaxNum = Math.max(0, Math.round(Number(String(order.tax_amount ?? '0'))));

      let roomRef: string | null = null;
      if (order.reservation_id) {
        try {
          const rmRow = await queryOne<{ room_number: string | null }>(
            deps,
            `SELECT rm.room_number
             FROM reservations r
             LEFT JOIN rooms rm ON rm.id = r.room_id
             WHERE r.id = $1
             LIMIT 1`,
            [order.reservation_id],
          );
          if (rmRow?.room_number) {
            roomRef = `Kamar ${rmRow.room_number} (Res #${order.reservation_id})`;
          } else {
            roomRef = `Reservasi #${order.reservation_id}`;
          }
        } catch {
          roomRef = `Reservasi #${order.reservation_id}`;
        }
      }

      // Cari transaksi SALE aktual di tabel transactions bila sudah ada (mis. untuk BILLED_TO_ROOM / COMPLETED)
      let existingSaleTx: { id: string | number; transaction_no: string | null; payment_method?: string | null } | null = null;
      try {
        existingSaleTx = await queryOne<{ id: string | number; transaction_no: string | null; payment_method?: string | null }>(
          deps,
          `SELECT id, transaction_no, payment_method
           FROM transactions
           WHERE property_id = $1
             AND deleted_at IS NULL
             AND transaction_type = 'SALE'
             AND (
               (source_type IN ('POS_ORDER', 'POS') AND (source_id = $2 OR source_reference = $4))
               OR (source_type = 'FOLIO_ENTRY' AND source_id IN (
                 SELECT id::text FROM folio_entries WHERE pos_order_id = $3 AND is_voided = false
               ))
             )
           ORDER BY id DESC
           LIMIT 1`,
          [propertyId, String(orderId), orderId, String(order.order_number || '')],
        );
      } catch {
        // Fallback aman
      }

      const shortOrderDisplayNo = `POS-${String(order.id).padStart(6, '0')}`;
      const resolvedTxNo =
        existingSaleTx?.transaction_no && String(existingSaleTx.transaction_no).trim() !== ''
          ? String(existingSaleTx.transaction_no).trim()
          : shortOrderDisplayNo;

      const methodStr =
        orderStatus === 'BILLED_TO_ROOM'
          ? 'TAGIH KE KAMAR'
          : orderStatus === 'OPEN'
          ? 'BELUM BAYAR (OPEN)'
          : (existingSaleTx?.payment_method ? String(existingSaleTx.payment_method).toUpperCase() : 'CASH');
      const effectiveStatus = isSettledStatus ? 'PAID' : orderStatus;
      salePaymentMethod = methodStr;
      salePaymentStatus = effectiveStatus;
      settlement = {
        id: Number(order.id),
        amount: String(orderTotalNum),
        payment_method: methodStr,
        status: 'SUCCESS',
        cash_received: null,
        change_due: null,
        payment_reference: roomRef,
        created_by: null,
        created_at: order.updated_at ?? order.created_at ?? null,
        verified_by: null,
        verified_at: null,
      };
      sale = {
        id: existingSaleTx ? String(existingSaleTx.id) : String(order.id),
        transaction_no: resolvedTxNo,
        transaction_type: 'SALE',
        source_type: 'POS_ORDER',
        source_id: String(orderId),
        payment_status: effectiveStatus,
        payment_method: methodStr,
        net_amount: String(orderTotalNum),
        created_at: order.created_at ?? null,
      };
    }

    if (!settlement || !sale) {
      res.status(409).json({
        status: 'CONFLICT',
        code: 'RECEIPT_NOT_AVAILABLE',
        message: 'Settlement tidak ditemukan untuk order ini',
      });
      return;
    }

    // 9c. B4.1: Validate snapshot percentage & boolean fields (with safe fallback for non-PAID orders)
    const snapPct = (raw: unknown, label: string): number => {
      if ((raw === null || raw === undefined) && orderStatus !== 'PAID') return 0;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        throw new Error(`${label} snapshot invalid: ${String(raw)} (harus finite 0-100)`);
      }
      return n;
    };
    const snapBool = (raw: unknown, label: string): boolean => {
      if ((raw === null || raw === undefined) && orderStatus !== 'PAID') return false;
      if (raw !== true && raw !== false) {
        throw new Error(`${label} snapshot invalid: ${String(raw)} (harus strict boolean)`);
      }
      return raw;
    };
    let svcPctSnap: number;
    let taxPctSnap: number;
    let svcEnabledSnap: boolean;
    let taxEnabledSnap: boolean;
    try {
      svcPctSnap     = snapPct(order.service_charge_percent_snapshot, 'service_charge_percent_snapshot');
      taxPctSnap     = snapPct(order.tax_percent_snapshot, 'tax_percent_snapshot');
      svcEnabledSnap = snapBool(order.service_charge_enabled_snapshot, 'service_charge_enabled_snapshot');
      taxEnabledSnap = snapBool(order.tax_enabled_snapshot, 'tax_enabled_snapshot');
    } catch (snapErr) {
      integrityError(res, snapErr instanceof Error ? snapErr.message : String(snapErr));
      return;
    }
    // â”€â”€ 10. Property + Branding (read-only) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    let propertyRow: Record<string, unknown> | null;
    let branding: Record<string, unknown> | null = null;
    try {
      propertyRow = await queryOne(
        deps,
        `SELECT id, name, property_code, address, phone, timezone, currency
         FROM properties WHERE id = $1`,
        [propertyId],
      );
    } catch {
      res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: 'Database error' });
      return;
    }

    if (!propertyRow) {
      integrityError(res, `Property row ${propertyId} tidak ditemukan meskipun scoped PAID order sudah ada. Keadaan referential/integrity tidak normal.`);
      return;
    }

    try {
      branding = (await getPropertyBranding(deps.pool, propertyId)) as unknown as Record<string, unknown>;
    } catch {
      // Jika getPropertyBranding gagal (mis. property_brandings table belum ada),
      // receipt tetap bisa dikembalikan tanpa branding (null).
      // Fail-open untuk optional display data.
      branding = null;
    }

    // â”€â”€ 11. Build response â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // Canonical whole-rupiah serialization:
    // The triple authoritative amounts above are validated finite,
    // safe-integer, > 0 and numerically equal. Serialize them from the
    // validated numbers (NOT from the raw driver strings — numeric(12,2)
    // columns come back as "45000.00").
    const totalCanonical = String(orderTotalNum);

    // Secondary monetary fields are normalized to canonical whole-rupiah
    // strings as well (fail-closed: non-whole-rupiah value → integrity
    // error).  discount_value is intentionally NOT normalized: when
    // discount_type='PERCENT' it is a decimal percentage, not an amount.
    let orderDiscountNum: number;
    let cashReceivedNum: number | null;
    let changeDueNum: number | null;
    let canonicalItems: Array<Record<string, unknown>>;
    try {
      orderDiscountNum = toWholeRupiahNumber(order.discount_amount ?? '0', 'pos_orders.discount_amount') ?? 0;
      cashReceivedNum = toWholeRupiahNumber(settlement.cash_received, 'pos_settlements.cash_received');
      changeDueNum = toWholeRupiahNumber(settlement.change_due, 'pos_settlements.change_due');
      canonicalItems = items.map((item) => {
        const unitPrice = toWholeRupiahNumber(item.unit_price, 'pos_order_items.unit_price');
        if (unitPrice === null) {
          throw new Error('pos_order_items.unit_price NULL (kolom NOT NULL; keadaan tidak normal)');
        }
        const itemDiscount = toWholeRupiahNumber(item.discount_amount ?? '0', 'pos_order_items.discount_amount') ?? 0;
        return {
          ...item,
          unit_price: String(unitPrice),
          discount_amount: String(itemDiscount),
        };
      });
    } catch (canonErr) {
      integrityError(res, canonErr instanceof Error ? canonErr.message : String(canonErr));
      return;
    }

    // ── 10b. Resolusi nomor kamar & nomor WhatsApp tamu dari reservasi bila terhubung ──
    let resolvedRoomNumber: string | null = null;
    let resolvedGuestPhone: string | null = String(order.guest_phone ?? '').trim() || null;
    let resolvedReservationId: number | null =
      order.reservation_id != null ? Number(order.reservation_id) : null;

    if (resolvedReservationId != null) {
      try {
        const resInfo = await queryOne<{
          reservation_id: number | null;
          room_number: string | null;
          res_phone: string | null;
        }>(
          deps,
          `SELECT r.id AS reservation_id,
                  rm.room_number,
                  COALESCE(
                    NULLIF(BTRIM(r.guest_phone), ''),
                    NULLIF(BTRIM(r.booker_phone), ''),
                    NULLIF(BTRIM(b.booker_phone), '')
                  ) AS res_phone
             FROM reservations r
             JOIN bookings b ON b.id = r.booking_id
             LEFT JOIN rooms rm ON rm.id = r.room_id
            WHERE b.property_id = $1
              AND r.id = $2::int
            LIMIT 1`,
          [propertyId, resolvedReservationId],
        );
        if (resInfo) {
          if (resInfo.room_number && String(resInfo.room_number).trim() !== '') {
            resolvedRoomNumber = String(resInfo.room_number).trim();
          }
          if (!resolvedGuestPhone && resInfo.res_phone && String(resInfo.res_phone).trim() !== '') {
            resolvedGuestPhone = String(resInfo.res_phone).trim();
          }
        }
      } catch {
        // Fallback aman bila tabel reservasi belum ada di test terisolasi
      }
    } else if (order.guest_name && String(order.guest_name).trim() !== '') {
      try {
        const resInfo = await queryOne<{
          reservation_id: number | null;
          room_number: string | null;
          res_phone: string | null;
        }>(
          deps,
          `SELECT r.id AS reservation_id,
                  rm.room_number,
                  COALESCE(
                    NULLIF(BTRIM(r.guest_phone), ''),
                    NULLIF(BTRIM(r.booker_phone), ''),
                    NULLIF(BTRIM(b.booker_phone), ''),
                    (SELECT NULLIF(BTRIM(g.phone), '') FROM guests g WHERE LOWER(BTRIM(g.full_name)) = LOWER(BTRIM(r.guest_name)) LIMIT 1)
                  ) AS res_phone
             FROM reservations r
             JOIN bookings b ON b.id = r.booking_id
             LEFT JOIN rooms rm ON rm.id = r.room_id
            WHERE b.property_id = $1
              AND r.status IN ('CHECKED_IN', 'BOOKED')
              AND LOWER(BTRIM(r.guest_name)) = LOWER(BTRIM($2::text))
            ORDER BY
              CASE WHEN r.status = 'CHECKED_IN' THEN 0 ELSE 1 END,
              r.id DESC
            LIMIT 1`,
          [propertyId, String(order.guest_name)],
        );
        if (resInfo) {
          if (resInfo.reservation_id != null) {
            resolvedReservationId = Number(resInfo.reservation_id);
          }
          if (resInfo.room_number && String(resInfo.room_number).trim() !== '') {
            resolvedRoomNumber = String(resInfo.room_number).trim();
          }
          if (!resolvedGuestPhone && resInfo.res_phone && String(resInfo.res_phone).trim() !== '') {
            resolvedGuestPhone = String(resInfo.res_phone).trim();
          }
        }
      } catch {
        // Fallback aman bila tabel reservasi belum ada di test terisolasi
      }
    }

    const rawReceiptTableNum = String(order.table_number ?? '').trim();
    const isGenericWalkInReceiptTable =
      rawReceiptTableNum === '' ||
      /^walk[\s_-]*in$/i.test(rawReceiptTableNum) ||
      /^takeaway$/i.test(rawReceiptTableNum);
    const effectiveReceiptTableNumber =
      resolvedRoomNumber && isGenericWalkInReceiptTable
        ? resolvedRoomNumber
        : (rawReceiptTableNum || null);

    res.status(200).json({
      status: 'SUCCESS',
      data: {
        property: {
          id: Number(propertyRow.id),
          name: String(propertyRow.name ?? ''),
          property_code: String(propertyRow.property_code ?? ''),
          address: String(propertyRow.address ?? '') || null,
          phone: String(propertyRow.phone ?? '') || null,
          timezone: String(propertyRow.timezone ?? ''),
          currency: String(propertyRow.currency ?? 'IDR'),
          branding: branding,
        },
        order: {
          id: Number(order.id),
          order_number: String(order.order_number ?? ''),
          property_id: Number(order.property_id),
          reservation_id: resolvedReservationId,
          room_number: resolvedRoomNumber,
          status: String(order.status ?? ''),
          guest_name: String(order.guest_name ?? '') || null,
          guest_phone: resolvedGuestPhone,
          table_number: effectiveReceiptTableNumber,
          notes: String(order.notes ?? '') || null,
          total_amount: totalCanonical,
          discount_type: String(order.discount_type ?? '') || null,
          discount_value: order.discount_value !== null ? String(order.discount_value) : null,
          discount_reason: String(order.discount_reason ?? '') || null,
          discount_amount: String(orderDiscountNum),
          created_at: order.created_at ? String(order.created_at) : null,
          updated_at: order.updated_at ? String(order.updated_at) : null,
          service_amount: String(orderServiceNum),
          tax_amount: String(orderTaxNum),
          service_charge_percent_snapshot: String(svcPctSnap),
          tax_percent_snapshot: String(taxPctSnap),
          service_charge_enabled_snapshot: svcEnabledSnap,
          tax_enabled_snapshot: taxEnabledSnap,
        },
        items: canonicalItems,
        settlement: {
          id: Number(settlement.id),
          amount: totalCanonical,
          payment_method: String(settlement.payment_method ?? ''),
          status: String(settlement.status ?? ''),
          cash_received: cashReceivedNum !== null ? String(cashReceivedNum) : null,
          change_due: changeDueNum !== null ? String(changeDueNum) : null,
          payment_reference: String(settlement.payment_reference ?? '') || null,
          created_by: String(settlement.created_by ?? '') || null,
          created_at: settlement.created_at ? String(settlement.created_at) : null,
          verified_by: String(settlement.verified_by ?? '') || null,
          verified_at: settlement.verified_at ? String(settlement.verified_at) : null,
        },
        sale: {
          // BIGINT â†’ string, jangan Number()
          id: String(sale.id),
          transaction_no: String(sale.transaction_no ?? ''),
          transaction_type: saleTxType,
          source_type: saleSourceType,
          source_id: saleSourceId,
          payment_status: salePaymentStatus,
          payment_method: salePaymentMethod,
          net_amount: totalCanonical,
          created_at: sale.created_at ? String(sale.created_at) : null,
        },
      },
    });
  };
}
