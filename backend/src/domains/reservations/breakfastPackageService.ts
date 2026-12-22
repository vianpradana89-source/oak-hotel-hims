import type { Pool, PoolClient } from 'pg';
import { convertRecipeQtyToMasterUnit } from '../pos/posFoodCostService';
import { recalculateReservationFinancials } from '../stayCharges/stayChargesService';
import { projectFolioEntryToTransaction } from '../transactions/transactionService';

export interface BreakfastSelectionItem {
  product_id: number;
  item_code?: string | null;
  name: string;
  quantity: number;
  unit_hpp?: number;
}

export interface BreakfastPaxSelection {
  pax_index: number;
  pax_label: string;
  pax_type: 'INCLUDED' | 'EXTRA_ADULT' | 'EXTRA_CHILD';
  main_product_id: number | null;
  main_name?: string | null;
  drink_product_id: number | null;
  drink_name?: string | null;
  included_side_ids: number[];
}

export interface BreakfastPackageMeta {
  pax_selections?: BreakfastPaxSelection[];
  extra_adults?: number;
  extra_children?: number;
  adult_rate?: number;
  child_rate?: number;
  extra_charge_total?: number;
}

export interface BreakfastCatalogItem {
  id: number;
  product_id: number;
  item_code: string | null;
  name: string;
  base_unit: string;
  category_name: string;
  price: number;
  variants: any[];
  unit_hpp: number;
  is_breakfast_package_option: boolean;
  breakfast_option_role: 'MAIN' | 'AUTO_SIDE' | 'DRINK' | 'RATE_CARD';
  has_recipe: boolean;
  ingredients_summary: string;
}

export async function getBreakfastCatalogItems(
  poolOrClient: Pool | PoolClient,
  propertyId: number
): Promise<BreakfastCatalogItem[]> {
  const res = await poolOrClient.query(
    `SELECT
       pmi.id,
       pmi.item_code,
       pmi.name,
       COALESCE(pmi.price, 0)::numeric(14,2) AS price,
       pmi.variants,
       COALESCE(pmi.base_unit, 'Porsi') AS base_unit,
       COALESCE(pmc.name, 'BREAKFAST') AS category_name,
       COALESCE(pmi.is_breakfast_package_option, FALSE) AS is_breakfast_package_option,
       COALESCE(NULLIF(pmi.breakfast_option_role, ''),
         CASE
           WHEN UPPER(BTRIM(pmi.name)) = 'BREAKFAST' OR UPPER(BTRIM(COALESCE(pmi.item_code, ''))) = 'KCH.BF.000' THEN 'RATE_CARD'
           WHEN UPPER(BTRIM(pmi.name)) IN ('BF OMELET', 'BF POTONGAN BUAH') THEN 'AUTO_SIDE'
           WHEN UPPER(BTRIM(pmi.name)) IN ('BF COFFEE', 'BF TEA', 'BF KOPI', 'BF TEH') THEN 'DRINK'
           ELSE 'MAIN'
         END
       ) AS breakfast_option_role,
       COALESCE(
         NULLIF(
           (
             SELECT SUM(
               (
                 CASE
                   WHEN (
                     UPPER(BTRIM(COALESCE(u_ing.code, u_ing.name, ''))) IN ('G', 'GR', 'GRAM', 'GRAMS', 'GRM', 'ML', 'MILILITER', 'MILLILITER', 'CC', 'MILI')
                     OR r.quantity >= 5
                   )
                   AND UPPER(BTRIM(COALESCE(ing.canonical_base_unit_code, ing.base_unit, ''))) IN ('KG', 'KILO', 'KILOGRAM', 'KILOGRAMS', 'L', 'LT', 'LTR', 'LITER', 'LITRE', 'LITERS')
                   THEN r.quantity / 1000.0
                   WHEN UPPER(BTRIM(COALESCE(u_ing.code, u_ing.name, ''))) IN ('ONS', 'ON')
                   AND UPPER(BTRIM(COALESCE(ing.canonical_base_unit_code, ing.base_unit, ''))) IN ('KG', 'KILO', 'KILOGRAM', 'KILOGRAMS')
                   THEN r.quantity / 10.0
                   ELSE r.quantity
                 END
               ) * COALESCE(NULLIF(ing.average_cost, 0), NULLIF(ing.last_cost, 0), 0)
             )
             FROM pos_product_recipes r
             JOIN pos_menu_items ing ON ing.id = r.ingredient_product_id
             LEFT JOIN pos_product_uoms u_ing ON u_ing.id = r.uom_id
             WHERE r.property_id = pmi.property_id AND r.product_id = pmi.id
           ),
           0
         ),
         NULLIF(pmi.average_cost, 0),
         NULLIF(pmi.last_cost, 0),
         0
       )::numeric(14,2) AS unit_hpp,
       EXISTS (
         SELECT 1 FROM pos_product_recipes r
         WHERE r.property_id = pmi.property_id AND r.product_id = pmi.id
       ) AS has_recipe,
       COALESCE(
         (
           SELECT string_agg(ing.name || ' (' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM r.quantity::text)) || ' ' || COALESCE(u.code, ing.base_unit, '') || ')', ', ' ORDER BY r.id)
           FROM pos_product_recipes r
           JOIN pos_menu_items ing ON ing.id = r.ingredient_product_id
           LEFT JOIN pos_product_uoms u ON u.id = r.uom_id
           WHERE r.property_id = pmi.property_id AND r.product_id = pmi.id
         ),
         ''
       ) AS ingredients_summary
     FROM pos_menu_items pmi
     LEFT JOIN pos_menu_categories pmc ON pmc.id = pmi.category_id AND pmc.property_id = pmi.property_id
     WHERE pmi.property_id = $1
       AND COALESCE(pmi.is_active, TRUE) = TRUE
       AND COALESCE(pmi.is_raw_material, FALSE) = FALSE
       AND (
         UPPER(BTRIM(COALESCE(pmc.name, ''))) = 'BREAKFAST'
         OR UPPER(BTRIM(pmi.name)) LIKE 'BF %'
         OR UPPER(BTRIM(pmi.name)) = 'BREAKFAST'
       )
     ORDER BY
       CASE
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF NASI%' THEN 1
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF BAKMI%' OR UPPER(BTRIM(pmi.name)) LIKE 'BF MIE%' THEN 2
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF TOAST%' THEN 3
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF CREAM%' THEN 4
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF OMELET%' THEN 5
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF POTONGAN%' OR UPPER(BTRIM(pmi.name)) LIKE 'BF BUAH%' THEN 6
         WHEN UPPER(BTRIM(pmi.name)) LIKE 'BF COFFEE%' OR UPPER(BTRIM(pmi.name)) LIKE 'BF TEA%' THEN 7
         WHEN UPPER(BTRIM(pmi.name)) = 'BREAKFAST' THEN 99
         ELSE 10
       END,
       pmi.name ASC`,
    [propertyId]
  );

  return res.rows.map((r: any) => {
    let parsedVariants: any[] = [];
    if (Array.isArray(r.variants)) {
      parsedVariants = r.variants;
    } else if (typeof r.variants === 'string' && r.variants.trim()) {
      try {
        const pv = JSON.parse(r.variants);
        if (Array.isArray(pv)) parsedVariants = pv;
      } catch {}
    }
    const roleRaw = String(r.breakfast_option_role || 'MAIN').toUpperCase();
    const role: 'MAIN' | 'AUTO_SIDE' | 'DRINK' | 'RATE_CARD' =
      roleRaw === 'AUTO_SIDE' || roleRaw === 'DRINK' || roleRaw === 'RATE_CARD' ? roleRaw : 'MAIN';

    return {
      id: Number(r.id),
      product_id: Number(r.id),
      item_code: r.item_code || null,
      name: String(r.name || ''),
      base_unit: String(r.base_unit || 'Porsi'),
      category_name: String(r.category_name || 'BREAKFAST'),
      price: Number(r.price || 0),
      variants: parsedVariants,
      unit_hpp: Number(r.unit_hpp || 0),
      is_breakfast_package_option: Boolean(r.is_breakfast_package_option),
      breakfast_option_role: role,
      has_recipe: Boolean(r.has_recipe),
      ingredients_summary: String(r.ingredients_summary || ''),
    };
  });
}

export async function updateBreakfastCatalogOption(
  poolOrClient: Pool | PoolClient,
  propertyId: number,
  productId: number,
  updates: {
    is_breakfast_package_option?: boolean;
    breakfast_option_role?: string;
  }
): Promise<BreakfastCatalogItem | null> {
  const fields: string[] = [];
  const values: any[] = [propertyId, productId];
  if (typeof updates.is_breakfast_package_option === 'boolean') {
    values.push(updates.is_breakfast_package_option);
    fields.push(`is_breakfast_package_option = $${values.length}`);
  }
  if (typeof updates.breakfast_option_role === 'string' && updates.breakfast_option_role.trim()) {
    const cleanRole = updates.breakfast_option_role.trim().toUpperCase();
    values.push(cleanRole);
    fields.push(`breakfast_option_role = $${values.length}`);
  }
  if (fields.length > 0) {
    await poolOrClient.query(
      `UPDATE pos_menu_items
          SET ${fields.join(', ')}
        WHERE property_id = $1 AND id = $2`,
      values
    );
  }
  const all = await getBreakfastCatalogItems(poolOrClient, propertyId);
  return all.find((it) => it.product_id === Number(productId)) || null;
}

export function normalizeBreakfastSelectionItems(raw: unknown): BreakfastSelectionItem[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, BreakfastSelectionItem>();
  for (const el of raw) {
    if (!el || typeof el !== 'object') continue;
    const pid = Number((el as any).product_id ?? (el as any).id ?? 0);
    const qty = Math.round(Number((el as any).quantity ?? 0));
    const name = String((el as any).name || '').trim().toUpperCase();
    const itemCode = (el as any).item_code ? String((el as any).item_code).trim() : null;
    const unitHpp = Number((el as any).unit_hpp || 0);
    if (qty <= 0 || (!pid && !name)) continue;
    const key = pid > 0 ? `ID:${pid}` : `NAME:${name}`;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += qty;
    } else {
      merged.set(key, {
        product_id: pid > 0 ? pid : 0,
        item_code: itemCode,
        name: name || `ITEM #${pid}`,
        quantity: qty,
        unit_hpp: unitHpp > 0 ? unitHpp : undefined,
      });
    }
  }
  return Array.from(merged.values());
}

export function normalizeBreakfastPackageMeta(raw: unknown): BreakfastPackageMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as any;
  const extraAdults = Math.max(0, Math.round(Number(obj.extra_adults || 0)));
  const extraChildren = Math.max(0, Math.round(Number(obj.extra_children || 0)));
  const adultRate = Math.max(0, Math.round(Number(obj.adult_rate || 40000)));
  const childRate = Math.max(0, Math.round(Number(obj.child_rate || 30000)));
  const paxSelections: BreakfastPaxSelection[] = Array.isArray(obj.pax_selections)
    ? obj.pax_selections
        .filter((p: any) => p && typeof p === 'object')
        .map((p: any, idx: number) => ({
          pax_index: Number(p.pax_index ?? idx + 1),
          pax_label: String(p.pax_label || `Tamu ${String.fromCharCode(65 + idx)}`),
          pax_type:
            p.pax_type === 'EXTRA_ADULT' || p.pax_type === 'EXTRA_CHILD' ? p.pax_type : 'INCLUDED',
          main_product_id: p.main_product_id ? Number(p.main_product_id) : null,
          main_name: p.main_name ? String(p.main_name) : null,
          drink_product_id: p.drink_product_id ? Number(p.drink_product_id) : null,
          drink_name: p.drink_name ? String(p.drink_name) : null,
          included_side_ids: Array.isArray(p.included_side_ids)
            ? p.included_side_ids.map((id: any) => Number(id)).filter((id: number) => id > 0)
            : [],
        }))
    : [];

  return {
    pax_selections: paxSelections,
    extra_adults: extraAdults,
    extra_children: extraChildren,
    adult_rate: adultRate,
    child_rate: childRate,
    extra_charge_total: Math.max(0, Math.round(Number(obj.extra_charge_total || 0))),
  };
}

/**
 * Syncs the Extra Breakfast folio charge (`entry_type = 'EXTRA_BREAKFAST'`) on `folio_entries`
 * and recalculates the reservation's canonical financials (`total_price`, `remaining_balance`, `payment_status`).
 */
export async function syncReservationExtraBreakfastFolio(
  client: PoolClient,
  reservationId: number,
  propertyId: number,
  meta: BreakfastPackageMeta | null,
  actor = 'Front Office'
): Promise<{ extra_charge_total: number; folio_entry_id: number | null }> {
  const resRow = await client.query(
    `SELECT r.id, r.check_in, r.check_out, r.stay_type, r.status, r.subtotal_amount, r.total_price, r.discount_amount
       FROM reservations r
       JOIN bookings b ON b.id = r.booking_id
      WHERE r.id = $1 AND b.property_id = $2`,
    [reservationId, propertyId]
  );
  if (resRow.rows.length === 0) return { extra_charge_total: 0, folio_entry_id: null };
  const reservation = resRow.rows[0];
  if (String(reservation.status || '').toUpperCase() === 'CANCELLED') {
    return { extra_charge_total: 0, folio_entry_id: null };
  }

  // Safeguard: ensure baseline ROOM_CHARGE folio entry exists if reservation had no ROOM_CHARGE
  // (e.g. rooms added via + Tambah Kamar before ROOM_CHARGE folio posting was added)
  const existingRc = await client.query(
    `SELECT 1 FROM folio_entries
      WHERE reservation_id = $1
        AND entry_type = 'ROOM_CHARGE'
        AND direction = 'DEBIT'
        AND COALESCE(is_voided, FALSE) = FALSE
      LIMIT 1`,
    [reservationId]
  );
  if ((existingRc.rowCount ?? 0) === 0) {
    const nightlyRes = await client.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS nightly_sum FROM reservation_nightly_rates WHERE reservation_id = $1`,
      [reservationId]
    );
    const nightlySum = Math.round(Number(nightlyRes.rows[0]?.nightly_sum || 0));
    const baseRoomGross = nightlySum > 0 ? nightlySum : Math.round(Number(reservation.subtotal_amount || 0));
    if (baseRoomGross > 0) {
      const rcIns = await client.query(
        `INSERT INTO folio_entries (
           reservation_id, property_id, entry_type, source_type, description,
           amount, direction, base_amount, unit_price, quantity, status
         ) VALUES ($1, $2, 'ROOM_CHARGE', 'ROOM_CHARGE', 'Reservasi kamar', $3, 'DEBIT', $3, $3, 1, 'POSTED')
         RETURNING id`,
        [reservationId, propertyId, baseRoomGross]
      );
      if ((rcIns.rowCount ?? 0) > 0) {
        try {
          await projectFolioEntryToTransaction(client, Number(rcIns.rows[0].id), {
            propertyId,
            discountAmount: Math.round(Number(reservation.discount_amount || 0))
          });
        } catch (_projErr) {
          // Non-blocking projection
        }
      }
    }
  }

  const ci = new Date(reservation.check_in);
  const co = new Date(reservation.check_out);
  const nights =
    String(reservation.stay_type || '').toUpperCase() === 'DAY_USE'
      ? 1
      : Math.max(1, Math.round((co.getTime() - ci.getTime()) / 86400000) || 1);

  const extraAdults = Math.max(0, Number(meta?.extra_adults || 0));
  const extraChildren = Math.max(0, Number(meta?.extra_children || 0));
  const adultRate = Math.max(0, Number(meta?.adult_rate || 40000));
  const childRate = Math.max(0, Number(meta?.child_rate || 30000));

  const perNightCharge = extraAdults * adultRate + extraChildren * childRate;
  const totalExtraCharge = perNightCharge * nights;
  const totalExtraPax = (extraAdults + extraChildren) * nights;

  // Find existing active EXTRA_BREAKFAST folio entry
  const existingFolio = await client.query(
    `SELECT id, amount
       FROM folio_entries
      WHERE reservation_id = $1
        AND property_id = $2
        AND entry_type = 'EXTRA_BREAKFAST'
        AND direction = 'DEBIT'
        AND COALESCE(is_voided, FALSE) = FALSE
      ORDER BY id DESC
      LIMIT 1`,
    [reservationId, propertyId]
  );

  let folioEntryId: number | null = null;

  if (totalExtraCharge > 0) {
    const descParts: string[] = [];
    if (extraAdults > 0) descParts.push(`${extraAdults} Adult @ Rp ${adultRate.toLocaleString('id-ID')}`);
    if (extraChildren > 0) descParts.push(`${extraChildren} Child @ Rp ${childRate.toLocaleString('id-ID')}`);
    const description = `Extra Breakfast (${descParts.join(' + ')}${nights > 1 ? ` × ${nights} malam` : ''})`;
    const avgUnitPrice = totalExtraPax > 0 ? Math.round(totalExtraCharge / totalExtraPax) : totalExtraCharge;

    if (existingFolio.rows.length > 0) {
      folioEntryId = Number(existingFolio.rows[0].id);
      await client.query(
        `UPDATE folio_entries
            SET description = $1,
                amount = $2,
                base_amount = $2,
                unit_price = $3,
                quantity = $4,
                revenue_category = 'POS_SALES',
                actor_name_snapshot = $5
          WHERE id = $6`,
        [description, totalExtraCharge, avgUnitPrice, Math.max(1, totalExtraPax), actor, folioEntryId]
      );
    } else {
      const ins = await client.query(
        `INSERT INTO folio_entries (
           reservation_id, property_id, entry_type, source_type, source_id,
           description, amount, direction, base_amount, unit_price, quantity,
           tax_amount, service_amount, status, revenue_category, actor_name_snapshot
         ) VALUES (
           $1, $2, 'EXTRA_BREAKFAST', 'EXTRA_BREAKFAST', 'BREAKFAST_PACKAGE',
           $3, $4, 'DEBIT', $4, $5, $6,
           0, 0, 'POSTED', 'POS_SALES', $7
         ) RETURNING id`,
        [
          reservationId,
          propertyId,
          description,
          totalExtraCharge,
          avgUnitPrice,
          Math.max(1, totalExtraPax),
          actor,
        ]
      );
      folioEntryId = Number(ins.rows[0].id);
    }
    await recalculateReservationFinancials(client, reservationId, propertyId);
  } else if (existingFolio.rows.length > 0) {
    // Void all active EXTRA_BREAKFAST entries if extra pax reset to 0
    await client.query(
      `UPDATE folio_entries
          SET is_voided = TRUE,
              voided_at = NOW(),
              voided_by = $3,
              void_reason = 'Extra Breakfast dibatalkan / diubah ke 0 pax'
        WHERE reservation_id = $1
          AND property_id = $2
          AND entry_type = 'EXTRA_BREAKFAST'
          AND direction = 'DEBIT'
          AND COALESCE(is_voided, FALSE) = FALSE`,
      [reservationId, propertyId, actor]
    );
    await recalculateReservationFinancials(client, reservationId, propertyId);
  }

  return { extra_charge_total: totalExtraCharge, folio_entry_id: folioEntryId };
}

/**
 * Deducts raw material ingredients (BOM) from Kitchen warehouse (KCH) for a reservation's
 * breakfast items when the reservation is CHECKED_IN or CHECKED_OUT.
 * If the reservation's breakfast selection changed after a previous deduction, reverses the previous
 * deduction first and applies the new one.
 */
export async function syncReservationBreakfastInventoryDeduction(
  poolOrClient: Pool | PoolClient,
  reservationId: number,
  propertyId: number,
  actor = 'SYSTEM_BREAKFAST_BOM'
): Promise<{ deducted: boolean; movements_count: number }> {
  const resRow = await poolOrClient.query(
    `SELECT r.id, r.status, r.check_in, r.check_out, r.rate_plan_id, r.breakfast_items_json,
            b.bid, rm.room_number,
            rp.code AS rp_code, rp.name AS rp_name, rp.meal_plan AS rp_meal_plan
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     LEFT JOIN rooms rm ON rm.id = r.room_id
     LEFT JOIN rate_plans rp ON rp.id = r.rate_plan_id
     WHERE r.id = $1 AND b.property_id = $2`,
    [reservationId, propertyId]
  );
  if (resRow.rows.length === 0) return { deducted: false, movements_count: 0 };

  const reservation = resRow.rows[0];
  const st = String(reservation.status || '').toUpperCase();
  if (st !== 'CHECKED_IN' && st !== 'CHECKED_OUT') {
    return { deducted: false, movements_count: 0 };
  }

  let items = normalizeBreakfastSelectionItems(reservation.breakfast_items_json);

  // Resolve product_id by name if any item was saved with product_id = 0
  if (items.some((i) => !i.product_id || i.product_id <= 0)) {
    const cat = await getBreakfastCatalogItems(poolOrClient, propertyId);
    for (const it of items) {
      if (!it.product_id || it.product_id <= 0) {
        const match = cat.find(
          (c) => c.name.trim().toUpperCase() === it.name.trim().toUpperCase()
        );
        if (match) it.product_id = match.product_id;
      }
    }
    items = items.filter((i) => i.product_id > 0);
  }

  const selectionSig = items
    .slice()
    .sort((a, b) => a.product_id - b.product_id)
    .map((i) => `${i.product_id}x${i.quantity}`)
    .join('_');
  const sigPrefix = `BF-PKG-RES-${reservationId}-${selectionSig}`.slice(0, 82);

  // If items were Selected, check if this exact selection is already the active deduction
  if (items.length > 0) {
    const existingOp = await poolOrClient.query(
      `SELECT id FROM stock_operations
        WHERE property_id = $1
          AND (operation_key = $2 OR operation_key LIKE $3)
          AND COALESCE(metadata->>'reversed', 'false') <> 'true'
        LIMIT 1`,
      [propertyId, sigPrefix, `${sigPrefix}-%`]
    );
    if (existingOp.rows.length > 0) {
      return { deducted: false, movements_count: 0 };
    }
  }

  // Check if there was a previous BF-PKG-RES-{reservationId}-% deduction that hasn't been reversed yet
  const oldOps = await poolOrClient.query(
    `SELECT id, operation_key FROM stock_operations
      WHERE property_id = $1
        AND operation_key LIKE $2
        AND COALESCE(metadata->>'reversed', 'false') <> 'true'`,
    [propertyId, `BF-PKG-RES-${reservationId}-%`]
  );
  for (const oldOp of oldOps.rows) {
    const oldMovs = await poolOrClient.query(
      `SELECT product_id, location_id, quantity_delta, base_unit_code, unit_cost
         FROM stock_movements
        WHERE operation_id = $1 AND property_id = $2 AND quantity_delta < 0`,
      [oldOp.id, propertyId]
    );
    if (oldMovs.rows.length > 0) {
      const revKey = `BF-REV-${oldOp.id}-${Date.now()}`.slice(0, 95);
      const revOpRes = await poolOrClient.query(
        `INSERT INTO stock_operations (
           property_id, operation_type, operation_key, payload_fingerprint,
           notes, metadata, created_at
         ) VALUES ($1, 'ADJUSTMENT', $2, $3, $4, $5, NOW())
         ON CONFLICT (property_id, operation_key) DO NOTHING
         RETURNING id`,
        [
          propertyId,
          revKey,
          revKey,
          `Reversal perubahan menu sarapan reservasi #${reservationId}`,
          JSON.stringify({ reservation_id: reservationId, reversed_operation_id: oldOp.id, actor }),
        ]
      );
      if (revOpRes.rows.length > 0) {
        const revOpId = Number(revOpRes.rows[0].id);
        for (const mov of oldMovs.rows) {
          const restoreQty = Math.abs(Number(mov.quantity_delta || 0));
          if (restoreQty > 0) {
            await poolOrClient.query(
              `UPDATE stock_balances
                  SET quantity = quantity + $1, updated_at = NOW()
                WHERE property_id = $2 AND product_id = $3 AND location_id = $4`,
              [restoreQty, propertyId, mov.product_id, mov.location_id]
            );
            await poolOrClient.query(
              `INSERT INTO stock_movements (
                 operation_id, property_id, product_id, location_id,
                 quantity_delta, base_unit_code, unit_cost, created_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
              [
                revOpId,
                propertyId,
                mov.product_id,
                mov.location_id,
                restoreQty,
                mov.base_unit_code || 'PCS',
                Number(mov.unit_cost || 0),
              ]
            );
          }
        }
      }
    }
    await poolOrClient.query(
      `UPDATE stock_operations
          SET metadata = COALESCE(metadata, '{}'::jsonb) || '{"reversed": true}'::jsonb
        WHERE id = $1 AND property_id = $2`,
      [oldOp.id, propertyId]
    );
  }

  if (items.length === 0) return { deducted: false, movements_count: 0 };

  // Find Kitchen location (KCH) or fallback active warehouse
  const locRes = await poolOrClient.query(
    `SELECT id FROM stock_locations
     WHERE property_id = $1 AND COALESCE(is_active, TRUE) = TRUE
     ORDER BY CASE
       WHEN UPPER(code) = 'KCH' OR location_type = 'KITCHEN' THEN 0
       WHEN location_type = 'WAREHOUSE' THEN 1
       ELSE 2
     END, id ASC
     LIMIT 1`,
    [propertyId]
  );
  if (locRes.rows.length === 0) return { deducted: false, movements_count: 0 };
  const kitchenLocId = Number(locRes.rows[0].id);

  const operationKey = `${sigPrefix}-${Date.now().toString(36)}`.slice(0, 95);

  // Load BOM recipes for selected breakfast products
  const productIds = items.map((i) => i.product_id).filter((id) => id > 0);
  if (productIds.length === 0) return { deducted: false, movements_count: 0 };

  const recRes = await poolOrClient.query(
    `SELECT r.product_id, r.ingredient_product_id, r.quantity AS recipe_quantity, r.notes AS recipe_notes,
            u.code AS uom_code, u.name AS uom_name,
            ing.name AS ing_name,
            COALESCE(ing.canonical_base_unit_code, UPPER(BTRIM(ing.base_unit)), 'PCS') AS ing_unit_code,
            COALESCE(NULLIF(ing.average_cost, 0), NULLIF(ing.last_cost, 0), 0) AS ing_unit_cost
     FROM pos_product_recipes r
     JOIN pos_menu_items ing ON ing.id = r.ingredient_product_id AND ing.property_id = r.property_id
     LEFT JOIN pos_product_uoms u ON u.id = r.uom_id
     WHERE r.property_id = $1 AND r.product_id = ANY($2::int[])`,
    [propertyId, productIds]
  );

  if (recRes.rows.length === 0) return { deducted: false, movements_count: 0 };

  const qtyByProduct = new Map<number, BreakfastSelectionItem>();
  for (const it of items) qtyByProduct.set(it.product_id, it);

  // Aggregate required deductions per ingredient
  const deductions = new Map<
    number,
    { ingredientId: number; deltaQty: number; unitCode: string; unitCost: number; descParts: string[] }
  >();

  for (const r of recRes.rows) {
    const parentItem = qtyByProduct.get(Number(r.product_id));
    if (!parentItem) continue;
    const conv = convertRecipeQtyToMasterUnit({
      quantity: Number(r.recipe_quantity || 0),
      uom_code: r.uom_code,
      uom_name: r.uom_name,
      notes: r.recipe_notes,
      ingredient_base_unit: r.ing_unit_code,
      ingredient_canonical_unit: r.ing_unit_code,
    });
    const totalIngQty = Number((conv.converted_quantity * parentItem.quantity).toFixed(3));
    if (totalIngQty <= 0) continue;

    const ingId = Number(r.ingredient_product_id);
    const cur = deductions.get(ingId) || {
      ingredientId: ingId,
      deltaQty: 0,
      unitCode: String(r.ing_unit_code || 'PCS').slice(0, 20),
      unitCost: Number(r.ing_unit_cost || 0),
      descParts: [],
    };
    cur.deltaQty = Number((cur.deltaQty + totalIngQty).toFixed(3));
    cur.descParts.push(`${parentItem.quantity}x ${parentItem.name}`);
    deductions.set(ingId, cur);
  }

  if (deductions.size === 0) return { deducted: false, movements_count: 0 };

  const opRes = await poolOrClient.query(
    `INSERT INTO stock_operations (
       property_id, operation_type, operation_key, payload_fingerprint,
       notes, metadata, created_at
     ) VALUES ($1, 'POS_SALE', $2, $3, $4, $5, NOW())
     ON CONFLICT (property_id, operation_key) DO NOTHING
     RETURNING id`,
    [
      propertyId,
      operationKey,
      operationKey,
      `BOM Paket Breakfast Kamar ${reservation.room_number || '-'} (${reservation.bid || 'RES-' + reservationId}): ${items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}`,
      JSON.stringify({ reservation_id: reservationId, bid: reservation.bid, room_number: reservation.room_number, breakfast_items: items, actor }),
    ]
  );

  if (opRes.rows.length === 0) return { deducted: false, movements_count: 0 };
  const operationId = Number(opRes.rows[0].id);

  let movementsCount = 0;
  for (const ded of deductions.values()) {
    await poolOrClient.query(
      `INSERT INTO stock_balances (property_id, product_id, location_id, quantity, updated_at)
       VALUES ($1, $2, $3, 0, NOW())
       ON CONFLICT (property_id, product_id, location_id)
       DO UPDATE SET
         quantity = GREATEST(0, stock_balances.quantity - $4),
         updated_at = NOW()`,
      [propertyId, ded.ingredientId, kitchenLocId, ded.deltaQty]
    );

    await poolOrClient.query(
      `INSERT INTO stock_movements (
         operation_id, property_id, product_id, location_id,
         quantity_delta, base_unit_code, unit_cost, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
      [
        operationId,
        propertyId,
        ded.ingredientId,
        kitchenLocId,
        -Math.abs(ded.deltaQty),
        ded.unitCode,
        ded.unitCost,
      ]
    );
    movementsCount++;
  }

  return { deducted: true, movements_count: movementsCount };
}

export async function saveReservationBreakfastSelection(
  pool: Pool,
  reservationId: number,
  propertyId: number,
  rawItems: unknown,
  actor = 'FO',
  rawMeta?: unknown
): Promise<{
  reservation_id: number;
  breakfast_items: BreakfastSelectionItem[];
  breakfast_package_meta: BreakfastPackageMeta | null;
  extra_charge_total: number;
  inventory_deducted: boolean;
}> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const catalog = await getBreakfastCatalogItems(client, propertyId);
    const items = normalizeBreakfastSelectionItems(rawItems).map((it) => {
      if (!it.product_id || it.product_id <= 0) {
        const match = catalog.find(
          (c) => c.name.trim().toUpperCase() === it.name.trim().toUpperCase()
        );
        if (match) {
          return {
            ...it,
            product_id: match.product_id,
            item_code: match.item_code,
            unit_hpp: match.unit_hpp,
          };
        }
      }
      return it;
    });
    const meta = normalizeBreakfastPackageMeta(rawMeta);

    const upd = await client.query(
      `UPDATE reservations r
       SET breakfast_items_json = $1::jsonb,
           breakfast_package_meta = COALESCE($2::jsonb, r.breakfast_package_meta)
       FROM bookings b
       WHERE r.id = $3 AND b.id = r.booking_id AND b.property_id = $4
       RETURNING r.id`,
      [
        items.length > 0 ? JSON.stringify(items) : null,
        meta ? JSON.stringify(meta) : null,
        reservationId,
        propertyId,
      ]
    );
    if (upd.rows.length === 0) {
      throw Object.assign(new Error(`Reservasi #${reservationId} tidak ditemukan`), { statusCode: 404 });
    }

    let extraChargeTotal = 0;
    if (meta !== null) {
      const folioSync = await syncReservationExtraBreakfastFolio(
        client,
        reservationId,
        propertyId,
        meta,
        actor
      );
      extraChargeTotal = folioSync.extra_charge_total;
    }

    await client.query('COMMIT');
    let deducted = false;
    try {
      const ded = await syncReservationBreakfastInventoryDeduction(pool, reservationId, propertyId, actor);
      deducted = ded.deducted;
    } catch (_bfErr) {
      // Non-blocking after commit
    }
    return {
      reservation_id: reservationId,
      breakfast_items: items,
      breakfast_package_meta: meta,
      extra_charge_total: extraChargeTotal,
      inventory_deducted: deducted,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
