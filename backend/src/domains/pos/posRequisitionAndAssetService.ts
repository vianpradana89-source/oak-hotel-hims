/**
 * Service & HTTP Handlers: Unified Item Requisition (Permintaan Barang) & Asset Register
 * OAK HIMS - Integrated Management System
 *
 * Mendukung alur terpadu:
 * 1. Departemen membuat Permintaan Barang (Ambil Stok Gudang / Beli Baru)
 * 2. Persetujuan Manager/Admin:
 *    - Jalur A (Barang Ada di Gudang): READY_TO_PICKUP -> COMPLETED (otomatis potong stok gudang)
 *    - Jalur B (Barang Kosong / Beli Baru): APPROVED_FOR_PURCHASE -> Masuk antrean PO
 * 3. Serah Terima Akhir (Closed)
 * 4. Buku Inventaris Aset Hotel (otomatis terisi saat GRN item bertipe ASSET diterima)
 */

import { Request, Response } from 'express';
import { Pool, PoolClient } from 'pg';
import crypto from 'crypto';

export interface PosRequisitionDeps {
  pool: Pool;
  assertPropertyScope?: (req: any, resOrPropId: any, maybePropId?: any) => Promise<void>;
}

async function invokeAssertPropertyScope(
  fn: PosRequisitionDeps['assertPropertyScope'],
  req: any,
  res: any,
  propertyId: number
): Promise<void> {
  if (typeof fn !== 'function') return;
  if (fn.length >= 3) {
    await (fn as (req: any, res: any, propertyId: number) => Promise<void>)(req, res, propertyId);
  } else {
    await (fn as (req: any, propertyId: number) => Promise<void>)(req, propertyId);
  }
}

async function generateRequisitionNumber(client: PoolClient | Pool, propertyId: number): Promise<string> {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const prefix = `REQ-${yyyy}${mm}${dd}-`;

  const seqRes = await client.query(
    `SELECT COUNT(*)::int AS cnt
       FROM pos_item_requisitions
      WHERE property_id = $1 AND req_number LIKE $2`,
    [propertyId, `${prefix}%`]
  );
  const nextSeq = Number(seqRes.rows[0]?.cnt || 0) + 1;
  return `${prefix}${String(nextSeq).padStart(4, '0')}`;
}

export async function getPosRequisitions(pool: Pool, propertyId: number) {
  const reqRes = await pool.query(
    `SELECT r.*,
            sl.name AS source_location_name,
            sl.code AS source_location_code,
            tl.name AS target_location_name,
            tl.code AS target_location_code,
            po.po_number AS linked_po_number,
            po.status AS linked_po_status,
            po.approval_status AS linked_po_approval_status,
            po.receiving_status AS linked_po_receiving_status,
            po.handover_status AS linked_po_handover_status,
            po.total_amount AS linked_po_total_amount,
            po.supplier_id AS linked_po_supplier_id
       FROM pos_item_requisitions r
       LEFT JOIN stock_locations sl ON sl.id = r.source_location_id
       LEFT JOIN stock_locations tl ON tl.id = r.target_location_id
       LEFT JOIN pos_purchase_orders po ON po.id = r.linked_po_id
      WHERE r.property_id = $1
      ORDER BY r.created_at DESC, r.id DESC`,
    [propertyId]
  );

  const reqIds = reqRes.rows.map((r: any) => Number(r.id)).filter((id: number) => id > 0);
  const itemsByReqId = new Map<number, any[]>();
  const linkedPosByReqId = new Map<number, any[]>();

  if (reqIds.length > 0) {
    const itemsRes = await pool.query(
      `SELECT ri.*,
              pmi.name AS product_name,
              pmi.item_code AS product_code,
              COALESCE(pmi.item_destination, ri.item_destination_snapshot, 'INVENTORY') AS item_destination,
              COALESCE(pmi.last_cost, pmi.average_cost, ri.estimated_unit_cost, 0) AS latest_unit_cost,
              COALESCE(sb_agg.total_qty, 0) AS current_stock_qty,
              po_item.po_number AS linked_po_number,
              po_item.status AS linked_po_status,
              po_item.approval_status AS linked_po_approval_status,
              po_item.receiving_status AS linked_po_receiving_status,
              sup_item.name AS linked_supplier_name
         FROM pos_item_requisition_items ri
         JOIN pos_menu_items pmi ON pmi.id = ri.product_id
         LEFT JOIN pos_purchase_orders po_item ON po_item.id = ri.linked_po_id
         LEFT JOIN suppliers sup_item ON sup_item.id = po_item.supplier_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(sb.quantity), 0) AS total_qty
             FROM stock_balances sb
            WHERE sb.property_id = pmi.property_id
              AND sb.product_id = pmi.id
         ) sb_agg ON TRUE
        WHERE ri.requisition_id = ANY($1::int[])
        ORDER BY ri.id ASC`,
      [reqIds]
    );
    for (const row of itemsRes.rows) {
      const rid = Number(row.requisition_id);
      const list = itemsByReqId.get(rid) || [];
      list.push({
        id: Number(row.id),
        requisition_id: rid,
        product_id: Number(row.product_id),
        product_name: row.product_name,
        product_code: row.product_code || null,
        requested_qty: Number(row.requested_qty),
        issued_qty: Number(row.issued_qty || 0),
        unit_code: row.unit_code || 'PCS',
        estimated_unit_cost: Number(row.estimated_unit_cost || row.latest_unit_cost || 0),
        item_destination: row.item_destination || 'INVENTORY',
        current_stock_qty: Number(row.current_stock_qty || 0),
        notes: row.notes || null,
        linked_po_id: row.linked_po_id ? Number(row.linked_po_id) : null,
        linked_po_number: row.linked_po_number || null,
        linked_po_status: row.linked_po_status || null,
        linked_po_approval_status: row.linked_po_approval_status || null,
        linked_po_receiving_status: row.linked_po_receiving_status || null,
        linked_supplier_name: row.linked_supplier_name || null,
      });
      itemsByReqId.set(rid, list);
    }

    const posRes = await pool.query(
      `SELECT DISTINCT po.id, po.po_number, po.status, po.approval_status, po.receiving_status,
              po.handover_status, po.total_amount, po.requisition_id,
              s.name AS supplier_name
         FROM pos_purchase_orders po
         LEFT JOIN suppliers s ON s.id = po.supplier_id
        WHERE po.requisition_id = ANY($1::int[])
           OR po.id IN (
             SELECT DISTINCT linked_po_id
               FROM pos_item_requisition_items
              WHERE requisition_id = ANY($1::int[])
                AND linked_po_id IS NOT NULL
           )
        ORDER BY po.id ASC`,
      [reqIds]
    );

    const poToReqMap = new Map<number, Set<number>>();
    for (const poRow of posRes.rows) {
      const pId = Number(poRow.id);
      if (poRow.requisition_id) {
        const rId = Number(poRow.requisition_id);
        if (!poToReqMap.has(pId)) poToReqMap.set(pId, new Set());
        poToReqMap.get(pId)!.add(rId);
      }
    }
    for (const row of itemsRes.rows) {
      if (row.linked_po_id) {
        const pId = Number(row.linked_po_id);
        const rId = Number(row.requisition_id);
        if (!poToReqMap.has(pId)) poToReqMap.set(pId, new Set());
        poToReqMap.get(pId)!.add(rId);
      }
    }

    for (const poRow of posRes.rows) {
      const pId = Number(poRow.id);
      const reqSet = poToReqMap.get(pId);
      if (reqSet) {
        for (const rId of reqSet) {
          const list = linkedPosByReqId.get(rId) || [];
          if (!list.some(p => p.id === pId)) {
            list.push({
              id: pId,
              po_number: poRow.po_number,
              status: poRow.status,
              approval_status: poRow.approval_status,
              receiving_status: poRow.receiving_status,
              handover_status: poRow.handover_status,
              total_amount: Number(poRow.total_amount || 0),
              supplier_name: poRow.supplier_name || null,
            });
          }
          linkedPosByReqId.set(rId, list);
        }
      }
    }
  }

  return reqRes.rows.map((r: any) => {
    const items = itemsByReqId.get(Number(r.id)) || [];
    const linkedPos = linkedPosByReqId.get(Number(r.id)) || [];
    const totalItemsCount = items.length;
    const orderedItemsCount = items.filter(it => it.linked_po_id != null).length;
    const remainingItemsCount = Math.max(0, totalItemsCount - orderedItemsCount);

    let calculatedStatus = String(r.status || 'PENDING_APPROVAL');
    if (['APPROVED_FOR_PURCHASE', 'PARTIAL_PO', 'ORDERED_PO'].includes(calculatedStatus)) {
      if (orderedItemsCount === 0) {
        calculatedStatus = 'APPROVED_FOR_PURCHASE';
      } else if (orderedItemsCount < totalItemsCount) {
        calculatedStatus = 'PARTIAL_PO';
      } else {
        calculatedStatus = 'ORDERED_PO';
      }
    }

    const estimatedTotal = items.reduce(
      (acc, it) => acc + Number(it.requested_qty || 0) * Number(it.estimated_unit_cost || 0),
      0
    );
    return {
      id: Number(r.id),
      property_id: Number(r.property_id),
      req_number: String(r.req_number),
      department: String(r.department || 'Housekeeping'),
      request_type: String(r.request_type || 'STOCK_OUT'),
      status: calculatedStatus,
      requested_by: r.requested_by || 'Staf Departemen',
      approved_by: r.approved_by || null,
      approved_at: r.approved_at || null,
      completed_by: r.completed_by || null,
      completed_at: r.completed_at || null,
      source_location_id: r.source_location_id ? Number(r.source_location_id) : null,
      source_location_name: r.source_location_name || null,
      source_location_code: r.source_location_code || null,
      target_location_id: r.target_location_id ? Number(r.target_location_id) : null,
      target_location_name: r.target_location_name || null,
      target_location_code: r.target_location_code || null,
      linked_po_id: r.linked_po_id ? Number(r.linked_po_id) : null,
      linked_po_number: r.linked_po_number || null,
      linked_po_status: r.linked_po_status || null,
      linked_po_approval_status: r.linked_po_approval_status || null,
      linked_po_receiving_status: r.linked_po_receiving_status || null,
      linked_po_handover_status: r.linked_po_handover_status || null,
      linked_po_total_amount: r.linked_po_total_amount != null ? Number(r.linked_po_total_amount) : null,
      linked_pos: linkedPos,
      total_items_count: totalItemsCount,
      ordered_items_count: orderedItemsCount,
      remaining_items_count: remainingItemsCount,
      notes: r.notes || null,
      rejection_reason: r.rejection_reason || null,
      created_at: r.created_at,
      updated_at: r.updated_at,
      estimated_total: estimatedTotal,
      items,
    };
  });
}

export function createPosRequisitionsListHandler(deps: PosRequisitionDeps) {
  return async function handlePosRequisitionsList(req: Request, res: Response) {
    try {
      const propertyId = Number(req.query?.property_id || 1);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id tidak valid' });
      }
      await invokeAssertPropertyScope(deps.assertPropertyScope, req, res, propertyId);
      if (res.headersSent) return;

      const data = await getPosRequisitions(deps.pool, propertyId);
      return res.json({ status: 'OK', data });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memuat daftar permintaan barang',
      });
    }
  };
}

export function createPosRequisitionCreateHandler(deps: PosRequisitionDeps) {
  return async function handlePosRequisitionCreate(req: Request, res: Response) {
    const client = await deps.pool.connect();
    try {
      const body = req.body || {};
      const propertyId = Number(body.property_id || 1);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id tidak valid' });
      }
      await invokeAssertPropertyScope(deps.assertPropertyScope, req, res, propertyId);
      if (res.headersSent) return;

      const department = String(body.department || 'Housekeeping').trim() || 'Housekeeping';
      const requestTypeRaw = String(body.request_type || 'STOCK_OUT').trim().toUpperCase();
      const requestType = ['STOCK_OUT', 'TRANSFER', 'PURCHASE', 'DIRECT_PURCHASE'].includes(requestTypeRaw)
        ? requestTypeRaw
        : 'STOCK_OUT';
      const initialStatus = body.is_draft ? 'DRAFT' : 'PENDING_APPROVAL';
      const authUser = (req as any).user;
      const requestedBy = String(
        body.requested_by || authUser?.full_name || authUser?.username || 'Staf Departemen'
      ).trim();
      const sourceLocationId = body.source_location_id ? Number(body.source_location_id) : null;
      const targetLocationId = body.target_location_id ? Number(body.target_location_id) : null;

      if (requestType === 'TRANSFER') {
        if (!sourceLocationId || !targetLocationId) {
          return res.status(400).json({
            status: 'ERROR',
            message: 'Untuk pindah stok antar-gudang, Gudang Asal dan Gudang Tujuan wajib dipilih.',
          });
        }
        if (sourceLocationId === targetLocationId) {
          return res.status(400).json({
            status: 'ERROR',
            message: 'Gudang Asal dan Gudang Tujuan tidak boleh sama.',
          });
        }
      }

      const notes = body.notes ? String(body.notes).trim() : null;
      const rawItems = Array.isArray(body.items) ? body.items : [];

      if (rawItems.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Minimal 1 barang wajib diisi dalam permintaan barang.',
        });
      }

      await client.query('BEGIN');
      const reqNumber = await generateRequisitionNumber(client, propertyId);

      const insRes = await client.query(
        `INSERT INTO pos_item_requisitions (
           property_id, req_number, department, request_type, status,
           requested_by, source_location_id, target_location_id, notes, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
         RETURNING *`,
        [propertyId, reqNumber, department, requestType, initialStatus, requestedBy, sourceLocationId, targetLocationId, notes]
      );
      const reqRow = insRes.rows[0];

      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i];
        const prodId = Number(it.product_id);
        const qty = Number(it.requested_qty);
        if (!Number.isInteger(prodId) || prodId <= 0 || !Number.isFinite(qty) || qty <= 0) {
          throw Object.assign(
            new Error(`Baris #${i + 1}: Pilih produk dan jumlah permintaan (> 0) dengan benar.`),
            { statusCode: 400 }
          );
        }
        const prodCheck = await client.query(
          `SELECT id, canonical_base_unit_code, base_unit, COALESCE(last_cost, average_cost, 0) AS cost,
                  COALESCE(item_destination, 'INVENTORY') AS item_destination
             FROM pos_menu_items
            WHERE id = $1 AND property_id = $2`,
          [prodId, propertyId]
        );
        if ((prodCheck.rowCount ?? 0) === 0) {
          throw Object.assign(new Error(`Baris #${i + 1}: Produk #${prodId} tidak ditemukan.`), { statusCode: 404 });
        }
        const p = prodCheck.rows[0];
        const unitCode = String(it.unit_code || p.canonical_base_unit_code || p.base_unit || 'PCS').trim().toUpperCase();
        const estCost = it.estimated_unit_cost !== undefined ? Number(it.estimated_unit_cost) : Number(p.cost || 0);
        const itemDest = String(p.item_destination || 'INVENTORY').trim().toUpperCase();

        await client.query(
          `INSERT INTO pos_item_requisition_items (
             requisition_id, product_id, requested_qty, issued_qty,
             unit_code, estimated_unit_cost, item_destination_snapshot, notes
           ) VALUES ($1, $2, $3, 0, $4, $5, $6, $7)`,
          [
            reqRow.id,
            prodId,
            qty,
            unitCode,
            Math.max(0, estCost),
            itemDest,
            it.notes ? String(it.notes).trim() : null,
          ]
        );
      }

      await client.query('COMMIT');
      const all = await getPosRequisitions(deps.pool, propertyId);
      const created = all.find((r) => r.id === Number(reqRow.id)) || reqRow;
      return res.status(201).json({ status: 'OK', data: created });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return res.status(err?.statusCode || 500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal menyimpan permintaan barang',
      });
    } finally {
      client.release();
    }
  };
}

export function createPosRequisitionUpdateHandler(deps: PosRequisitionDeps) {
  return async function handlePosRequisitionUpdate(req: Request, res: Response) {
    const client = await deps.pool.connect();
    try {
      const reqId = Number(req.params.id);
      const body = req.body || {};
      const propertyId = Number(body.property_id || req.query?.property_id || 1);
      if (!Number.isInteger(reqId) || reqId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'ID permintaan barang tidak valid' });
      }
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id tidak valid' });
      }
      await invokeAssertPropertyScope(deps.assertPropertyScope, req, res, propertyId);
      if (res.headersSent) return;

      const department = String(body.department || 'Housekeeping').trim() || 'Housekeeping';
      const requestTypeRaw = String(body.request_type || 'STOCK_OUT').trim().toUpperCase();
      const requestType = ['STOCK_OUT', 'TRANSFER', 'PURCHASE', 'DIRECT_PURCHASE'].includes(requestTypeRaw)
        ? requestTypeRaw
        : 'STOCK_OUT';
      const notes = body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : undefined;
      const sourceLocationId =
        body.source_location_id !== undefined
          ? (body.source_location_id ? Number(body.source_location_id) : null)
          : null;
      const targetLocationId =
        body.target_location_id !== undefined
          ? (body.target_location_id ? Number(body.target_location_id) : null)
          : null;

      if (requestType === 'TRANSFER') {
        if (!sourceLocationId || !targetLocationId) {
          return res.status(400).json({
            status: 'ERROR',
            message: 'Untuk pindah stok antar-gudang, Gudang Asal dan Gudang Tujuan wajib dipilih.',
          });
        }
        if (sourceLocationId === targetLocationId) {
          return res.status(400).json({
            status: 'ERROR',
            message: 'Gudang Asal dan Gudang Tujuan tidak boleh sama.',
          });
        }
      }

      const rawItems = Array.isArray(body.items) ? body.items : [];

      if (rawItems.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Minimal 1 barang wajib diisi dalam permintaan barang.',
        });
      }

      await client.query('BEGIN');
      const curRes = await client.query(
        `SELECT id, status, property_id, req_number FROM pos_item_requisitions WHERE id = $1 FOR UPDATE`,
        [reqId]
      );
      if ((curRes.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', message: 'Data permintaan barang tidak ditemukan.' });
      }
      const curReq = curRes.rows[0];
      if (Number(curReq.property_id) !== propertyId) {
        await client.query('ROLLBACK');
        return res.status(403).json({ status: 'ERROR', message: 'Akses properti tidak valid.' });
      }
      if (!['PENDING_APPROVAL', 'DRAFT'].includes(curReq.status)) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          status: 'ERROR',
          message: `Permintaan #${curReq.req_number} berstatus '${curReq.status}' dan sudah diproses, sehingga tidak dapat diubah lagi.`,
        });
      }

      await client.query(
        `UPDATE pos_item_requisitions
            SET department = $1,
                request_type = $2,
                notes = COALESCE($3, notes),
                source_location_id = $4,
                target_location_id = $5,
                updated_at = NOW()
          WHERE id = $6`,
        [department, requestType, notes, sourceLocationId, targetLocationId, reqId]
      );

      // Re-sync items
      await client.query(`DELETE FROM pos_item_requisition_items WHERE requisition_id = $1`, [reqId]);

      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i];
        const prodId = Number(it.product_id);
        const qty = Number(it.requested_qty);
        if (!Number.isInteger(prodId) || prodId <= 0 || !Number.isFinite(qty) || qty <= 0) {
          throw Object.assign(
            new Error(`Baris #${i + 1}: Pilih produk dan jumlah permintaan (> 0) dengan benar.`),
            { statusCode: 400 }
          );
        }
        const prodCheck = await client.query(
          `SELECT id, canonical_base_unit_code, base_unit, COALESCE(last_cost, average_cost, 0) AS cost,
                  COALESCE(item_destination, 'INVENTORY') AS item_destination
             FROM pos_menu_items
            WHERE id = $1 AND property_id = $2`,
          [prodId, propertyId]
        );
        if ((prodCheck.rowCount ?? 0) === 0) {
          throw Object.assign(new Error(`Baris #${i + 1}: Produk #${prodId} tidak ditemukan.`), { statusCode: 404 });
        }
        const p = prodCheck.rows[0];
        const unitCode = String(it.unit_code || p.canonical_base_unit_code || p.base_unit || 'PCS').trim().toUpperCase();
        const estCost = it.estimated_unit_cost !== undefined ? Number(it.estimated_unit_cost) : Number(p.cost || 0);
        const itemDest = String(p.item_destination || 'INVENTORY').trim().toUpperCase();

        await client.query(
          `INSERT INTO pos_item_requisition_items (
             requisition_id, product_id, requested_qty, issued_qty,
             unit_code, estimated_unit_cost, item_destination_snapshot, notes
           ) VALUES ($1, $2, $3, 0, $4, $5, $6, $7)`,
          [
            reqId,
            prodId,
            qty,
            unitCode,
            Math.max(0, estCost),
            itemDest,
            it.notes ? String(it.notes).trim() : null,
          ]
        );
      }

      await client.query('COMMIT');
      const all = await getPosRequisitions(deps.pool, propertyId);
      const updated = all.find((r) => r.id === reqId);
      return res.status(200).json({ status: 'OK', data: updated });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return res.status(err?.statusCode || 500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memperbarui permintaan barang',
      });
    } finally {
      client.release();
    }
  };
}

export function createPosRequisitionActionHandler(deps: PosRequisitionDeps) {
  return async function handlePosRequisitionAction(req: Request, res: Response) {
    const client = await deps.pool.connect();
    try {
      const reqId = Number(req.params.id);
      const body = req.body || {};
      const propertyId = Number(body.property_id || req.query?.property_id || 1);
      const action = String(body.action || '').trim().toUpperCase();
      const authUser = (req as any).user;
      const actorName = String(
        body.actor_name || authUser?.full_name || authUser?.username || 'Manager / Admin'
      ).trim();

      if (!Number.isInteger(reqId) || reqId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'ID permintaan tidak valid' });
      }
      await invokeAssertPropertyScope(deps.assertPropertyScope, req, res, propertyId);
      if (res.headersSent) return;

      await client.query('BEGIN');
      const reqRes = await client.query(
        `SELECT * FROM pos_item_requisitions WHERE id = $1 AND property_id = $2 FOR UPDATE`,
        [reqId, propertyId]
      );
      if ((reqRes.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', message: 'Permintaan barang tidak ditemukan' });
      }
      const reqRow = reqRes.rows[0];

      if (action === 'SUBMIT') {
        await client.query(
          `UPDATE pos_item_requisitions SET status = 'PENDING_APPROVAL', updated_at = NOW() WHERE id = $1`,
          [reqId]
        );
      } else if (action === 'APPROVE_STOCK_OUT') {
        // Jalur A: Barang ada di gudang -> Ready to Pickup
        await client.query(
          `UPDATE pos_item_requisitions
              SET status = 'READY_TO_PICKUP',
                  request_type = CASE WHEN request_type = 'TRANSFER' THEN 'TRANSFER' ELSE 'STOCK_OUT' END,
                  approved_by = $1,
                  approved_at = NOW(),
                  updated_at = NOW()
            WHERE id = $2`,
          [actorName, reqId]
        );
      } else if (action === 'APPROVE_PURCHASE') {
        // Jalur B: Barang kosong / Beli Baru -> Approved for Purchase (Masuk antrean PO)
        await client.query(
          `UPDATE pos_item_requisitions
              SET status = 'APPROVED_FOR_PURCHASE',
                  request_type = 'PURCHASE',
                  approved_by = $1,
                  approved_at = NOW(),
                  updated_at = NOW()
            WHERE id = $2`,
          [actorName, reqId]
        );
      } else if (action === 'COMPLETE_PICKUP') {
        // Serah terima barang dari gudang ke departemen -> potong stok otomatis (atau pindah stok jika TRANSFER)
        const isTransfer = reqRow.request_type === 'TRANSFER' && Boolean(reqRow.target_location_id);
        const opType = isTransfer ? 'TRANSFER' : 'ADJUSTMENT';

        const itemsRes = await client.query(
          `SELECT ri.*, pmi.name AS product_name,
                  COALESCE(pmi.canonical_base_unit_code, pmi.base_unit, ri.unit_code, 'PCS') AS base_unit_code,
                  COALESCE(pmi.average_cost, pmi.last_cost, 0) AS unit_cost,
                  COALESCE(pmi.item_destination, 'INVENTORY') AS item_destination
             FROM pos_item_requisition_items ri
             JOIN pos_menu_items pmi ON pmi.id = ri.product_id
            WHERE ri.requisition_id = $1
            ORDER BY ri.id ASC`,
          [reqId]
        );

        const opKey = `REQ-${isTransfer ? 'TRANSFER' : 'PICKUP'}-${propertyId}-${reqId}-${Date.now()}`;
        const fp = crypto.createHash('sha256').update(opKey).digest('hex');
        const opIns = await client.query(
          `INSERT INTO stock_operations (
             property_id, operation_type, operation_key, payload_fingerprint, created_at
           ) VALUES ($1, $2, $3, $4, NOW())
           RETURNING id`,
          [propertyId, opType, opKey, fp]
        );
        const operationId = opIns.rows[0].id;

        for (const item of itemsRes.rows) {
          const reqQty = Number(item.requested_qty || 0);
          if (reqQty <= 0) continue;

          // Cari lokasi gudang yang memiliki stok cukup (prioritaskan source_location_id jika dipilih)
          let targetLocationId: number | null = reqRow.source_location_id ? Number(reqRow.source_location_id) : null;
          let availableInLoc = 0;

          if (targetLocationId) {
            const balRes = await client.query(
              `SELECT quantity FROM stock_balances WHERE property_id = $1 AND product_id = $2 AND location_id = $3 FOR UPDATE`,
              [propertyId, item.product_id, targetLocationId]
            );
            availableInLoc = Number(balRes.rows[0]?.quantity || 0);
          }

          if (!targetLocationId || availableInLoc < reqQty) {
            const bestLocRes = await client.query(
              `SELECT location_id, quantity
                 FROM stock_balances
                WHERE property_id = $1 AND product_id = $2 AND quantity >= $3
                ORDER BY quantity DESC
                LIMIT 1
                  FOR UPDATE`,
              [propertyId, item.product_id, reqQty]
            );
            if ((bestLocRes.rowCount ?? 0) > 0) {
              targetLocationId = Number(bestLocRes.rows[0].location_id);
              availableInLoc = Number(bestLocRes.rows[0].quantity);
            } else {
              const totalStockRes = await client.query(
                `SELECT COALESCE(SUM(quantity), 0) AS total_qty FROM stock_balances WHERE property_id = $1 AND product_id = $2`,
                [propertyId, item.product_id]
              );
              const totalAvail = Number(totalStockRes.rows[0]?.total_qty || 0);
              throw Object.assign(
                new Error(
                  `Stok gudang untuk "${item.product_name}" tidak mencukupi (Tersedia: ${totalAvail} ${item.base_unit_code}, Diminta: ${reqQty} ${item.base_unit_code}). Silakan klik "Setujui Beli (PO)" untuk menerbitkan pembelian.`
                ),
                { statusCode: 400 }
              );
            }
          }

          // 1. Kurangi stok di gudang asal
          await client.query(
            `UPDATE stock_balances
                SET quantity = quantity - $1,
                    updated_at = NOW()
              WHERE property_id = $2 AND product_id = $3 AND location_id = $4`,
            [reqQty, propertyId, item.product_id, targetLocationId]
          );

          await client.query(
            `INSERT INTO stock_movements (
               operation_id, property_id, product_id, location_id,
               quantity_delta, base_unit_code, unit_cost, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
            [
              operationId,
              propertyId,
              item.product_id,
              targetLocationId,
              -reqQty,
              item.base_unit_code,
              Number(item.unit_cost || 0).toFixed(2),
            ]
          );

          // 2. Jika alur TRANSFER, tambahkan stok ke gudang tujuan
          if (isTransfer) {
            const destLocId = Number(reqRow.target_location_id);
            await client.query(
              `INSERT INTO stock_balances (
                 property_id, product_id, location_id, quantity, updated_at
               ) VALUES ($1, $2, $3, $4, NOW())
               ON CONFLICT (property_id, product_id, location_id)
               DO UPDATE SET quantity = stock_balances.quantity + EXCLUDED.quantity, updated_at = NOW()`,
              [propertyId, item.product_id, destLocId, reqQty]
            );

            await client.query(
              `INSERT INTO stock_movements (
                 operation_id, property_id, product_id, location_id,
                 quantity_delta, base_unit_code, unit_cost, created_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
              [
                operationId,
                propertyId,
                item.product_id,
                destLocId,
                reqQty,
                item.base_unit_code,
                Number(item.unit_cost || 0).toFixed(2),
              ]
            );
          }

          await client.query(
            `UPDATE pos_item_requisition_items SET issued_qty = $1 WHERE id = $2`,
            [reqQty, item.id]
          );
        }

        await client.query(
          `UPDATE pos_item_requisitions
              SET status = 'COMPLETED',
                  completed_by = $1,
                  completed_at = NOW(),
                  updated_at = NOW()
            WHERE id = $2`,
          [actorName, reqId]
        );
      } else if (action === 'COMPLETE_HANDOVER') {
        await client.query(
          `UPDATE pos_item_requisitions
              SET status = 'COMPLETED',
                  completed_by = $1,
                  completed_at = NOW(),
                  updated_at = NOW()
            WHERE id = $2`,
          [actorName, reqId]
        );
        if (reqRow.linked_po_id) {
          await client.query(
            `UPDATE pos_purchase_orders
                SET handover_status = 'CLOSED',
                    handover_by = $1,
                    handover_at = NOW(),
                    updated_at = NOW()
              WHERE id = $2`,
            [actorName, reqRow.linked_po_id]
          );
        }
      } else if (action === 'REJECT') {
        await client.query(
          `UPDATE pos_item_requisitions
              SET status = 'REJECTED',
                  rejection_reason = $1,
                  updated_at = NOW()
            WHERE id = $2`,
          [body.rejection_reason ? String(body.rejection_reason).trim() : 'Ditolak oleh manajemen', reqId]
        );
      } else if (action === 'CANCEL') {
        await client.query(
          `UPDATE pos_item_requisitions
              SET status = 'CANCELLED',
                  updated_at = NOW()
            WHERE id = $1`,
          [reqId]
        );
      } else {
        throw Object.assign(new Error(`Aksi "${action}" tidak dikenali`), { statusCode: 400 });
      }

      await client.query('COMMIT');
      const all = await getPosRequisitions(deps.pool, propertyId);
      const updated = all.find((r) => r.id === reqId);
      return res.json({ status: 'OK', data: updated });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return res.status(err?.statusCode || 500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memproses aksi permintaan barang',
      });
    } finally {
      client.release();
    }
  };
}

export function createPosPurchaseOrderHandoverHandler(deps: PosRequisitionDeps) {
  return async function handlePoHandover(req: Request, res: Response) {
    const client = await deps.pool.connect();
    try {
      const poId = Number(req.params.id);
      const body = req.body || {};
      const propertyId = Number(body.property_id || req.query?.property_id || 1);
      const authUser = (req as any).user;
      const actorName = String(
        body.actor_name || authUser?.full_name || authUser?.username || 'Petugas Receiving'
      ).trim();

      await invokeAssertPropertyScope(deps.assertPropertyScope, req, res, propertyId);
      if (res.headersSent) return;

      await client.query('BEGIN');
      await client.query(
        `UPDATE pos_purchase_orders
            SET handover_status = 'CLOSED',
                handover_by = $1,
                handover_at = NOW(),
                updated_at = NOW()
          WHERE id = $2 AND property_id = $3`,
        [actorName, poId, propertyId]
      );
      await client.query(
        `UPDATE pos_item_requisitions
            SET status = 'COMPLETED',
                completed_by = $1,
                completed_at = NOW(),
                updated_at = NOW()
          WHERE property_id = $2 AND linked_po_id = $3`,
        [actorName, propertyId, poId]
      );
      await client.query('COMMIT');
      return res.json({ status: 'OK', data: { po_id: poId, handover_status: 'CLOSED' } });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      return res.status(err?.statusCode || 500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal menyelesaikan serah terima PO',
      });
    } finally {
      client.release();
    }
  };
}

export function createPosAssetsListHandler(deps: PosRequisitionDeps) {
  return async function handlePosAssetsList(req: Request, res: Response) {
    try {
      const propertyId = Number(req.query?.property_id || 1);
      await invokeAssertPropertyScope(deps.assertPropertyScope, req, res, propertyId);
      if (res.headersSent) return;

      const assetsRes = await deps.pool.query(
        `SELECT a.*,
                po.po_number,
                gr.grn_number
           FROM pos_asset_register a
           LEFT JOIN pos_purchase_orders po ON po.id = a.source_po_id
           LEFT JOIN pos_goods_receipts gr ON gr.id = a.source_grn_id
          WHERE a.property_id = $1
          ORDER BY a.received_date DESC, a.id DESC`,
        [propertyId]
      );
      return res.json({ status: 'OK', data: assetsRes.rows });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memuat daftar inventaris aset',
      });
    }
  };
}
