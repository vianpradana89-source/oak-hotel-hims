import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { computePosPricing } from '../pos/posPricingCore';
import { getPropertyBranding } from '../propertyBranding/propertyBrandingService';
import { readProductPhoto, productPhotoMime } from '../pos/productPhotoStorage';
import {
  ensureDokuSchema,
  ensureRoomQrTokensForProperty,
  ensureTableQrTokensForProperty,
  computeDokuSignature,
  sanitizeDokuCustomerName,
  sanitizeDokuCustomerPhone,
  sanitizeDokuCustomerId,
  extractDokuErrorMessage,
  settleDokuTransactionToPos,
  ensurePosOrderProjectedAndSettled,
  syncPendingDokuTransactions,
  verifyDokuWebhookOrRemoteStatus,
  collectCandidateDokuInvoices,
  queryDokuInvoiceStatus,
  promoteMatchedDokuInvoice,
  maskPublicPhone,
  normalizeHhMm,
  evaluateQrOperatingHours,
  DOKU_DEFAULT_CHANNELS,
  DOKU_CHANNEL_CATALOG,
  type DokuDomainDeps,
} from './dokuService';

function parsePositiveInt(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseNonZeroInt(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n !== 0 ? n : null;
}

export function createDokuRouter(deps: DokuDomainDeps): Router {
  const router = Router();
  const { pool, assertPropertyScope, broadcastEvent } = deps;

  // ── 1. GET /api/doku/settings ─────────────────────────────────────────────
  router.get('/settings', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const q = await pool.query(
        `SELECT property_id, is_enabled, environment, client_id, secret_key, enabled_channels,
                room_order_hours_enabled, room_order_open_time, room_order_close_time, room_order_force_closed, room_order_closed_message,
                table_order_hours_enabled, table_order_open_time, table_order_close_time, table_order_force_closed, table_order_closed_message,
                updated_by, updated_at
           FROM property_doku_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const row = q.rows[0];
      const secretRaw = String(row?.secret_key || '');
      const hasSecretKey = secretRaw.trim().length > 0;
      const isValidSkFormat = /^SK-/i.test(secretRaw.trim());
      const secretMasked = hasSecretKey
        ? secretRaw.length > 8
          ? `${secretRaw.slice(0, 5)}••••••••••••${secretRaw.slice(-4)}`
          : '••••••••••••'
        : '';

      const roomHoursStatus = evaluateQrOperatingHours({
        channelLabel: 'QR Kamar (In-Room Dining)',
        isEnabled: row?.room_order_hours_enabled ?? true,
        openTime: row?.room_order_open_time ?? '07:00',
        closeTime: row?.room_order_close_time ?? '22:00',
        forceClosed: row?.room_order_force_closed ?? false,
        closedMessage: row?.room_order_closed_message ?? '',
      });
      const tableHoursStatus = evaluateQrOperatingHours({
        channelLabel: 'QR Meja Restoran',
        isEnabled: row?.table_order_hours_enabled ?? true,
        openTime: row?.table_order_open_time ?? '07:00',
        closeTime: row?.table_order_close_time ?? '22:00',
        forceClosed: row?.table_order_force_closed ?? false,
        closedMessage: row?.table_order_closed_message ?? '',
      });

      return res.json({
        status: 'OK',
        data: {
          property_id: propertyId,
          is_enabled: Boolean(row?.is_enabled ?? false),
          environment: String(row?.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
          client_id: String(row?.client_id || ''),
          has_secret_key: hasSecretKey,
          secret_key_valid_format: isValidSkFormat,
          secret_key_masked: secretMasked,
          enabled_channels: Array.isArray(row?.enabled_channels) ? row.enabled_channels : DOKU_DEFAULT_CHANNELS,
          channel_catalog: DOKU_CHANNEL_CATALOG,
          room_order_hours_enabled: roomHoursStatus.is_enabled,
          room_order_open_time: roomHoursStatus.open_time,
          room_order_close_time: roomHoursStatus.close_time,
          room_order_force_closed: roomHoursStatus.force_closed,
          room_order_closed_message: roomHoursStatus.closed_message,
          room_order_is_open_now: roomHoursStatus.is_open,
          table_order_hours_enabled: tableHoursStatus.is_enabled,
          table_order_open_time: tableHoursStatus.open_time,
          table_order_close_time: tableHoursStatus.close_time,
          table_order_force_closed: tableHoursStatus.force_closed,
          table_order_closed_message: tableHoursStatus.closed_message,
          table_order_is_open_now: tableHoursStatus.is_open,
          current_time_wib: roomHoursStatus.current_time_wib,
          updated_by: row?.updated_by || null,
          updated_at: row?.updated_at || null,
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat pengaturan DOKU' });
    }
  });

  // ── 2. PUT /api/doku/settings ─────────────────────────────────────────────
  router.put('/settings', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const existing = await pool.query(
        `SELECT * FROM property_doku_settings WHERE property_id = $1`,
        [propertyId]
      );
      const prevRow = existing.rows[0] || {};
      const currentSecret = String(prevRow.secret_key || '');
      const backupSecret = String(prevRow.secret_key_backup || '');
      const incomingSecret =
        req.body?.secret_key !== undefined ? String(req.body.secret_key).trim() : undefined;

      const isEnabled =
        req.body?.is_enabled !== undefined
          ? Boolean(req.body.is_enabled)
          : Boolean(prevRow.is_enabled ?? true);
      const environment =
        req.body?.environment !== undefined
          ? String(req.body.environment).toUpperCase() === 'PRODUCTION'
            ? 'PRODUCTION'
            : 'SANDBOX'
          : String(prevRow.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION'
          ? 'PRODUCTION'
          : 'SANDBOX';
      const clientId =
        req.body?.client_id !== undefined
          ? String(req.body.client_id).trim()
          : String(prevRow.client_id || '').trim();
      const enabledChannels = Array.isArray(req.body?.enabled_channels)
        ? req.body.enabled_channels.map((c: unknown) => String(c).trim()).filter(Boolean)
        : Array.isArray(prevRow.enabled_channels)
        ? prevRow.enabled_channels
        : DOKU_DEFAULT_CHANNELS;

      // Hanya izinkan perubahan secret_key jika dikirim eksplisit dan diawali SK- (mencegah autofill password browser)
      let nextSecret = currentSecret;
      if (incomingSecret !== undefined && incomingSecret !== '' && !incomingSecret.includes('••••')) {
        if (/^SK-/i.test(incomingSecret) || incomingSecret.length >= 24) {
          nextSecret = incomingSecret;
        } else if (/^SK-/i.test(currentSecret)) {
          // Abaikan nilai pendek yang tidak diawali SK- (autofill password browser)
          nextSecret = currentSecret;
        } else if (/^SK-/i.test(backupSecret)) {
          nextSecret = backupSecret;
        } else {
          nextSecret = incomingSecret;
        }
      } else if (!/^SK-/i.test(currentSecret) && /^SK-/i.test(backupSecret)) {
        nextSecret = backupSecret;
      }
      const nextBackupSecret = /^SK-/i.test(nextSecret) ? nextSecret : backupSecret || null;

      const roomOrderHoursEnabled =
        req.body?.room_order_hours_enabled !== undefined
          ? Boolean(req.body.room_order_hours_enabled)
          : Boolean(prevRow.room_order_hours_enabled ?? true);
      const roomOrderOpenTime = normalizeHhMm(
        req.body?.room_order_open_time ?? prevRow.room_order_open_time,
        '07:00'
      );
      const roomOrderCloseTime = normalizeHhMm(
        req.body?.room_order_close_time ?? prevRow.room_order_close_time,
        '22:00'
      );
      const roomOrderForceClosed =
        req.body?.room_order_force_closed !== undefined
          ? Boolean(req.body.room_order_force_closed)
          : Boolean(prevRow.room_order_force_closed ?? false);
      const roomOrderClosedMessage =
        req.body?.room_order_closed_message !== undefined
          ? String(req.body.room_order_closed_message || '').trim()
          : String(prevRow.room_order_closed_message || '').trim();

      const tableOrderHoursEnabled =
        req.body?.table_order_hours_enabled !== undefined
          ? Boolean(req.body.table_order_hours_enabled)
          : Boolean(prevRow.table_order_hours_enabled ?? true);
      const tableOrderOpenTime = normalizeHhMm(
        req.body?.table_order_open_time ?? prevRow.table_order_open_time,
        '07:00'
      );
      const tableOrderCloseTime = normalizeHhMm(
        req.body?.table_order_close_time ?? prevRow.table_order_close_time,
        '22:00'
      );
      const tableOrderForceClosed =
        req.body?.table_order_force_closed !== undefined
          ? Boolean(req.body.table_order_force_closed)
          : Boolean(prevRow.table_order_force_closed ?? false);
      const tableOrderClosedMessage =
        req.body?.table_order_closed_message !== undefined
          ? String(req.body.table_order_closed_message || '').trim()
          : String(prevRow.table_order_closed_message || '').trim();

      const actorName = (req as any).user?.full_name || (req as any).user?.username || 'Admin';

      const up = await pool.query(
        `INSERT INTO property_doku_settings (
           property_id, is_enabled, environment, client_id, secret_key, secret_key_backup, enabled_channels,
           room_order_hours_enabled, room_order_open_time, room_order_close_time, room_order_force_closed, room_order_closed_message,
           table_order_hours_enabled, table_order_open_time, table_order_close_time, table_order_force_closed, table_order_closed_message,
           updated_by, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW())
         ON CONFLICT (property_id) DO UPDATE
           SET is_enabled = EXCLUDED.is_enabled,
               environment = EXCLUDED.environment,
               client_id = EXCLUDED.client_id,
               secret_key = EXCLUDED.secret_key,
               secret_key_backup = COALESCE(EXCLUDED.secret_key_backup, property_doku_settings.secret_key_backup),
               enabled_channels = EXCLUDED.enabled_channels,
               room_order_hours_enabled = EXCLUDED.room_order_hours_enabled,
               room_order_open_time = EXCLUDED.room_order_open_time,
               room_order_close_time = EXCLUDED.room_order_close_time,
               room_order_force_closed = EXCLUDED.room_order_force_closed,
               room_order_closed_message = EXCLUDED.room_order_closed_message,
               table_order_hours_enabled = EXCLUDED.table_order_hours_enabled,
               table_order_open_time = EXCLUDED.table_order_open_time,
               table_order_close_time = EXCLUDED.table_order_close_time,
               table_order_force_closed = EXCLUDED.table_order_force_closed,
               table_order_closed_message = EXCLUDED.table_order_closed_message,
               updated_by = EXCLUDED.updated_by,
               updated_at = NOW()
         RETURNING *`,
        [
          propertyId,
          isEnabled,
          environment,
          clientId,
          nextSecret,
          nextBackupSecret,
          JSON.stringify(enabledChannels),
          roomOrderHoursEnabled,
          roomOrderOpenTime,
          roomOrderCloseTime,
          roomOrderForceClosed,
          roomOrderClosedMessage || null,
          tableOrderHoursEnabled,
          tableOrderOpenTime,
          tableOrderCloseTime,
          tableOrderForceClosed,
          tableOrderClosedMessage || null,
          actorName,
        ]
      );

      const row = up.rows[0];
      const hasSecretKey = String(row.secret_key || '').trim().length > 0;
      const isValidSkFormat = /^SK-/i.test(String(row.secret_key || '').trim());
      const secretMasked = hasSecretKey
        ? row.secret_key.length > 8
          ? `${row.secret_key.slice(0, 5)}••••••••••••${row.secret_key.slice(-4)}`
          : '••••••••••••'
        : '';

      const roomHoursStatus = evaluateQrOperatingHours({
        channelLabel: 'QR Kamar (In-Room Dining)',
        isEnabled: row.room_order_hours_enabled,
        openTime: row.room_order_open_time,
        closeTime: row.room_order_close_time,
        forceClosed: row.room_order_force_closed,
        closedMessage: row.room_order_closed_message,
      });
      const tableHoursStatus = evaluateQrOperatingHours({
        channelLabel: 'QR Meja Restoran',
        isEnabled: row.table_order_hours_enabled,
        openTime: row.table_order_open_time,
        closeTime: row.table_order_close_time,
        forceClosed: row.table_order_force_closed,
        closedMessage: row.table_order_closed_message,
      });

      return res.json({
        status: 'OK',
        message: 'Pengaturan DOKU & Jam Operasional QR berhasil disimpan',
        data: {
          property_id: propertyId,
          is_enabled: Boolean(row.is_enabled),
          environment: row.environment,
          client_id: row.client_id,
          has_secret_key: hasSecretKey,
          secret_key_valid_format: isValidSkFormat,
          secret_key_masked: secretMasked,
          enabled_channels: row.enabled_channels,
          room_order_hours_enabled: roomHoursStatus.is_enabled,
          room_order_open_time: roomHoursStatus.open_time,
          room_order_close_time: roomHoursStatus.close_time,
          room_order_force_closed: roomHoursStatus.force_closed,
          room_order_closed_message: roomHoursStatus.closed_message,
          room_order_is_open_now: roomHoursStatus.is_open,
          table_order_hours_enabled: tableHoursStatus.is_enabled,
          table_order_open_time: tableHoursStatus.open_time,
          table_order_close_time: tableHoursStatus.close_time,
          table_order_force_closed: tableHoursStatus.force_closed,
          table_order_closed_message: tableHoursStatus.closed_message,
          table_order_is_open_now: tableHoursStatus.is_open,
          current_time_wib: roomHoursStatus.current_time_wib,
          updated_by: row.updated_by,
          updated_at: row.updated_at,
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal menyimpan pengaturan DOKU' });
    }
  });

  // ── 3. GET /api/doku/transactions ─────────────────────────────────────────
  router.get('/transactions', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      // Sinkronisasi otomatis transaksi PENDING ke DOKU tanpa perlu klik Cek Status
      await syncPendingDokuTransactions(pool, propertyId, broadcastEvent);

      const startDate = req.query.start_date ? String(req.query.start_date).trim() : '';
      const endDate = req.query.end_date ? String(req.query.end_date).trim() : '';
      const search = req.query.search ? String(req.query.search).trim() : '';
      const statusFilter = req.query.status ? String(req.query.status).trim().toUpperCase() : '';

      const conds: string[] = ['dt.property_id = $1'];
      const params: any[] = [propertyId];

      if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        params.push(startDate);
        conds.push(`(dt.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $${params.length}::date`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        params.push(endDate);
        conds.push(`(dt.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $${params.length}::date`);
      }
      if (statusFilter && ['SUCCESS', 'PENDING', 'FAILED', 'EXPIRED'].includes(statusFilter)) {
        params.push(statusFilter);
        conds.push(`UPPER(dt.status) = $${params.length}`);
      }
      if (search) {
        params.push(`%${search.toLowerCase()}%`);
        const pIdx = params.length;
        conds.push(
          `(LOWER(dt.invoice_number) LIKE $${pIdx} OR LOWER(COALESCE(dt.guest_name, '')) LIKE $${pIdx} OR LOWER(COALESCE(dt.room_number, '')) LIKE $${pIdx} OR LOWER(COALESCE(dt.bid, '')) LIKE $${pIdx} OR LOWER(COALESCE(dt.outlet_name, '')) LIKE $${pIdx})`
        );
      }

      const listQ = await pool.query(
        `SELECT dt.*,
                po.order_number AS pos_order_number,
                po.status AS pos_order_status
           FROM doku_payment_transactions dt
           LEFT JOIN pos_orders po ON po.id = dt.pos_order_id
          WHERE ${conds.join(' AND ')}
          ORDER BY dt.created_at DESC
          LIMIT 500`,
        params
      );

      let successTotal = 0;
      let successCount = 0;
      let failedTotal = 0;
      let failedCount = 0;
      let pendingTotal = 0;
      let pendingCount = 0;

      for (const r of listQ.rows) {
        const amt = Math.round(Number(r.amount || 0));
        const st = String(r.status || '').toUpperCase();
        if (st === 'SUCCESS') {
          successTotal += amt;
          successCount += 1;
        } else if (st === 'FAILED' || st === 'EXPIRED') {
          failedTotal += amt;
          failedCount += 1;
        } else {
          pendingTotal += amt;
          pendingCount += 1;
        }
      }

      return res.json({
        status: 'OK',
        data: {
          summary: {
            success_amount: successTotal,
            success_count: successCount,
            failed_amount: failedTotal,
            failed_count: failedCount,
            pending_amount: pendingTotal,
            pending_count: pendingCount,
          },
          transactions: listQ.rows.map((r) => ({
            ...r,
            amount: Math.round(Number(r.amount || 0)),
            pos_display_ref: r.pos_order_id ? `POS-${String(r.pos_order_id).padStart(6, '0')}` : null,
          })),
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat transaksi DOKU' });
    }
  });

  // ── 4. GET /api/doku/settlements ──────────────────────────────────────────
  router.get('/settlements', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      await syncPendingDokuTransactions(pool, propertyId, broadcastEvent);

      const startDate = req.query.start_date ? String(req.query.start_date).trim() : '';
      const endDate = req.query.end_date ? String(req.query.end_date).trim() : '';
      const search = req.query.search ? String(req.query.search).trim() : '';

      const conds: string[] = [
        `dt.property_id = $1`,
        `UPPER(dt.status) = 'SUCCESS'`,
        `UPPER(COALESCE(dt.payment_channel, '')) <> 'CASHIER'`
      ];
      const params: any[] = [propertyId];

      if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        params.push(startDate);
        conds.push(`(COALESCE(dt.paid_at, dt.created_at) AT TIME ZONE 'Asia/Jakarta')::date >= $${params.length}::date`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        params.push(endDate);
        conds.push(`(COALESCE(dt.paid_at, dt.created_at) AT TIME ZONE 'Asia/Jakarta')::date <= $${params.length}::date`);
      }
      if (search) {
        params.push(`%${search.toLowerCase()}%`);
        const pIdx = params.length;
        conds.push(
          `(LOWER(dt.invoice_number) LIKE $${pIdx} OR LOWER(COALESCE(dt.guest_name, '')) LIKE $${pIdx} OR LOWER(COALESCE(dt.room_number, '')) LIKE $${pIdx} OR LOWER(COALESCE(dt.bid, '')) LIKE $${pIdx})`
        );
      }

      const groupQ = await pool.query(
        `SELECT to_char((COALESCE(dt.paid_at, dt.created_at) AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD') AS paid_date_wib,
                COUNT(*)::int AS transaction_count,
                COALESCE(SUM(dt.amount), 0)::numeric AS total_amount,
                json_agg(
                  json_build_object(
                    'id', dt.id,
                    'invoice_number', dt.invoice_number,
                    'pos_order_id', dt.pos_order_id,
                    'room_number', dt.room_number,
                    'guest_name', dt.guest_name,
                    'payment_channel', dt.payment_channel,
                    'amount', dt.amount,
                    'paid_at', COALESCE(dt.paid_at, dt.created_at)
                  ) ORDER BY COALESCE(dt.paid_at, dt.created_at) DESC
                ) AS items
           FROM doku_payment_transactions dt
          WHERE ${conds.join(' AND ')}
          GROUP BY 1
          ORDER BY 1 DESC`,
        params
      );

      let totalAmount = 0;
      let totalTxCount = 0;
      const rows = groupQ.rows.map((r) => {
        const amt = Math.round(Number(r.total_amount || 0));
        const cnt = Number(r.transaction_count || 0);
        totalAmount += amt;
        totalTxCount += cnt;
        return {
          paid_date_wib: r.paid_date_wib,
          transaction_count: cnt,
          total_amount: amt,
          status: 'SUCCESS',
          items: Array.isArray(r.items) ? r.items : [],
        };
      });

      return res.json({
        status: 'OK',
        data: {
          summary: {
            total_amount: totalAmount,
            total_transactions: totalTxCount,
            total_days: rows.length,
          },
          settlements: rows,
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat laporan settlement DOKU' });
    }
  });

  // ── 4B. GET /api/doku/notifications ───────────────────────────────────────
  router.get('/notifications', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      // Sinkronisasi otomatis transaksi PENDING di latar belakang tanpa memblokir respon notifikasi
      void syncPendingDokuTransactions(pool, propertyId, broadcastEvent).catch(() => {});

      const notifQ = await pool.query(
        `WITH combined_notifs AS (
           SELECT dt.id::text AS notif_key,
                  dt.id AS doku_tx_id,
                  dt.pos_order_id,
                  dt.table_number,
                  t.area_name,
                  dt.room_number,
                  dt.guest_name,
                  dt.guest_phone,
                  dt.outlet_name,
                  dt.bid,
                  dt.invoice_number,
                  dt.payment_channel,
                  dt.amount,
                  UPPER(dt.status) AS payment_status,
                  dt.paid_at,
                  dt.created_at,
                  dt.confirmed_at,
                  dt.confirmed_by,
                  dt.delivered_at,
                  dt.delivered_by,
                  po.status AS pos_order_status,
                  po.service_amount,
                  po.tax_amount,
                  po.service_charge_percent_snapshot,
                  po.tax_percent_snapshot,
                  po.notes AS order_notes,
                  p.name AS property_name,
                  p.address AS property_address,
                  p.phone AS property_phone
             FROM doku_payment_transactions dt
             LEFT JOIN pos_orders po ON po.id = dt.pos_order_id
             LEFT JOIN properties p ON p.id = dt.property_id
             LEFT JOIN table_qr_tokens t ON t.id = dt.table_qr_token_id
            WHERE dt.property_id = $1
              AND (
                -- Pesanan Kamar: WAJIB SUDAH LUNAS (SUCCESS)
                (dt.table_qr_token_id IS NULL AND dt.table_number IS NULL AND UPPER(dt.status) = 'SUCCESS')
                OR
                -- Pesanan Meja / Area: Boleh SUCCESS atau WAITING_CASHIER
                ((dt.table_qr_token_id IS NOT NULL OR dt.table_number IS NOT NULL) AND UPPER(dt.status) IN ('SUCCESS', 'WAITING_CASHIER'))
              )
              AND (
                (COALESCE(dt.paid_at, dt.created_at) AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
                OR (dt.delivered_at IS NULL AND COALESCE(dt.paid_at, dt.created_at) >= NOW() - INTERVAL '12 hours')
              )

           UNION ALL

           -- Standalone POS table orders (MANDATORI: reservation_id IS NULL & terdaftar di table_qr_tokens)
           SELECT ('pos_' || po.id)::text AS notif_key,
                  (-1000000 - po.id)::bigint AS doku_tx_id,
                  po.id AS pos_order_id,
                  po.table_number,
                  t.area_name,
                  NULL AS room_number,
                  po.guest_name,
                  COALESCE(po.guest_phone, '') AS guest_phone,
                  ('DINE-IN ' || po.table_number) AS outlet_name,
                  ('POS-' || LPAD(po.id::text, 6, '0')) AS bid,
                  po.order_number AS invoice_number,
                  'CASHIER' AS payment_channel,
                  po.total_amount AS amount,
                  (CASE WHEN UPPER(po.status) = 'PAID' THEN 'SUCCESS' ELSE 'WAITING_CASHIER' END) AS payment_status,
                  po.created_at AS paid_at,
                  po.created_at,
                  (CASE WHEN UPPER(po.status) IN ('PAID', 'COMPLETED') THEN po.created_at ELSE NULL END) AS confirmed_at,
                  NULL AS confirmed_by,
                  NULL AS delivered_at,
                  NULL AS delivered_by,
                  po.status AS pos_order_status,
                  po.service_amount,
                  po.tax_amount,
                  po.service_charge_percent_snapshot,
                  po.tax_percent_snapshot,
                  po.notes AS order_notes,
                  p.name AS property_name,
                  p.address AS property_address,
                  p.phone AS property_phone
             FROM pos_orders po
             LEFT JOIN properties p ON p.id = po.property_id
             LEFT JOIN table_qr_tokens t ON t.property_id = po.property_id AND LOWER(BTRIM(t.table_number)) = LOWER(BTRIM(po.table_number))
            WHERE po.property_id = $1
              AND po.reservation_id IS NULL
              AND po.table_number IS NOT NULL
              AND TRIM(po.table_number) <> ''
              AND COALESCE(po.status, 'OPEN') <> 'VOIDED'
              AND EXISTS (
                SELECT 1 FROM table_qr_tokens t2
                 WHERE t2.property_id = po.property_id
                   AND LOWER(BTRIM(t2.table_number)) = LOWER(BTRIM(po.table_number))
              )
              AND (po.created_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
              AND NOT EXISTS (
                SELECT 1 FROM doku_payment_transactions dt2 WHERE dt2.pos_order_id = po.id
              )
         )
         SELECT cn.*,
                COALESCE(
                  (
                    SELECT json_agg(
                      json_build_object(
                        'name', poi.item_name_snapshot,
                        'quantity', poi.quantity,
                        'unit_price', ROUND(COALESCE(poi.unit_price, 0)),
                        'subtotal', ROUND(COALESCE(poi.quantity * poi.unit_price - COALESCE(poi.discount_amount, 0), 0)),
                        'notes', poi.notes
                      ) ORDER BY poi.id ASC
                    )
                    FROM pos_order_items poi
                    WHERE poi.order_id = cn.pos_order_id
                  ),
                  '[]'::json
                ) AS items
           FROM combined_notifs cn
          ORDER BY COALESCE(cn.paid_at, cn.created_at) DESC
          LIMIT 50`,
        [propertyId]
      );

      const notifications = notifQ.rows.map((r) => ({
        id: Number(r.doku_tx_id ?? r.id),
        doku_tx_id: Number(r.doku_tx_id ?? r.id),
        pos_order_id: r.pos_order_id ? Number(r.pos_order_id) : null,
        pos_display_ref: r.pos_order_id ? `POS-${String(r.pos_order_id).padStart(6, '0')}` : r.bid || r.invoice_number,
        invoice_number: r.invoice_number,
        table_number: r.table_number || null,
        area_name: r.area_name || null,
        order_type: r.table_number ? 'TABLE' : 'ROOM',
        payment_status: (r.payment_status || 'SUCCESS').toUpperCase(),
        room_number: r.room_number || r.table_number || '-',
        guest_name: r.guest_name || (r.table_number ? `Tamu Meja ${r.table_number}` : `Tamu Kamar ${r.room_number || ''}`),
        guest_phone: r.guest_phone || '',
        amount: Math.round(Number(r.amount || 0)),
        service_amount: Math.round(Number(r.service_amount || 0)),
        tax_amount: Math.round(Number(r.tax_amount || 0)),
        service_charge_percent: Number(r.service_charge_percent_snapshot || 0),
        tax_percent: Number(r.tax_percent_snapshot || 0),
        order_notes: r.order_notes || null,
        payment_channel: r.payment_channel || (r.table_number ? 'CASHIER' : 'QRIS'),
        paid_at: r.paid_at || r.created_at,
        created_at: r.created_at,
        confirmed_at: r.confirmed_at || null,
        confirmed_by: r.confirmed_by || null,
        delivered_at: r.delivered_at || null,
        delivered_by: r.delivered_by || null,
        property_name: r.property_name || 'OAK Lawang',
        property_address: r.property_address || '',
        property_phone: r.property_phone || '',
        items: Array.isArray(r.items) ? r.items : [],
      }));

      const unconfirmedCount = notifications.filter((n) => !n.confirmed_at).length;
      const undeliveredCount = notifications.filter((n) => !n.delivered_at).length;

      return res.json({
        status: 'OK',
        data: {
          unconfirmed_count: unconfirmedCount,
          undelivered_count: undeliveredCount,
          notifications,
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat notifikasi pesanan kamar' });
    }
  });

  // ── 4C. POST /api/doku/notifications/:dokuTxId/confirm ────────────────────
  router.post('/notifications/:dokuTxId/confirm', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const dokuTxId = parseNonZeroInt(req.params.dokuTxId);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!dokuTxId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'ID transaksi dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const actorName =
        (req as any).user?.full_name ||
        (req as any).user?.username ||
        req.body?.confirmed_by ||
        'Petugas OAK Restaurant';

      let row: any;
      if (dokuTxId < 0) {
        const standalonePosId = -1000000 - dokuTxId;
        const posUpd = await pool.query(
          `UPDATE pos_orders
              SET status = 'PAID', updated_at = NOW()
            WHERE id = $1 AND property_id = $2
              AND COALESCE(UPPER(status), 'OPEN') NOT IN ('VOIDED', 'CANCELLED')
            RETURNING *`,
          [standalonePosId, propertyId]
        );
        if ((posUpd.rowCount ?? 0) === 0) {
          return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
        }
        const pRow = posUpd.rows[0];
        await ensurePosOrderProjectedAndSettled(pool, {
          propertyId,
          posOrderId: Number(pRow.id),
          actorName,
          paymentMethod: 'CASH',
        });
        row = {
          id: dokuTxId,
          pos_order_id: pRow.id,
          room_number: pRow.table_number || '-',
          confirmed_at: new Date(),
          confirmed_by: actorName,
        };
      } else {
        const upd = await pool.query(
          `UPDATE doku_payment_transactions
              SET confirmed_at = COALESCE(confirmed_at, NOW()),
                  confirmed_by = COALESCE(confirmed_by, $1),
                  status = (CASE WHEN UPPER(status) = 'WAITING_CASHIER' THEN 'SUCCESS' ELSE status END),
                  paid_at = COALESCE(paid_at, NOW()),
                  updated_at = NOW()
            WHERE id = $2 AND property_id = $3
            RETURNING *`,
          [actorName, dokuTxId, propertyId]
        );
        if ((upd.rowCount ?? 0) === 0) {
          return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
        }
        row = upd.rows[0];
        if (row.pos_order_id) {
          await pool.query(
            `UPDATE pos_orders SET status = 'PAID', updated_at = NOW() WHERE id = $1 AND property_id = $2 AND status = 'OPEN'`,
            [row.pos_order_id, propertyId]
          );
          await ensurePosOrderProjectedAndSettled(pool, {
            propertyId,
            posOrderId: Number(row.pos_order_id),
            actorName,
            paymentMethod: row.pos_payment_method || row.payment_channel || 'CASH',
            referenceLabel: row.invoice_number || null,
          });
        }
      }

      try {
        broadcastEvent(
          'InRoomOrderConfirmed',
          {
            property_id: propertyId,
            doku_tx_id: Number(row.id),
            pos_order_id: row.pos_order_id ? Number(row.pos_order_id) : null,
            room_number: row.room_number,
            table_number: row.table_number,
            status: row.status,
            confirmed_at: row.confirmed_at,
            confirmed_by: row.confirmed_by,
          },
          propertyId
        );
        broadcastEvent(
          'TableOrderConfirmed',
          {
            property_id: propertyId,
            doku_tx_id: Number(row.id),
            pos_order_id: row.pos_order_id ? Number(row.pos_order_id) : null,
            table_number: row.table_number,
            status: row.status,
            confirmed_at: row.confirmed_at,
            confirmed_by: row.confirmed_by,
          },
          propertyId
        );
      } catch {}

      return res.json({
        status: 'OK',
        message: `Pesanan ${row.room_number} telah dikonfirmasi.`,
        data: {
          doku_tx_id: Number(row.id),
          confirmed_at: row.confirmed_at,
          confirmed_by: row.confirmed_by,
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal mengonfirmasi pesanan' });
    }
  });

  // ── 4D. POST /api/doku/notifications/:dokuTxId/deliver ────────────────────
  router.post('/notifications/:dokuTxId/deliver', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const dokuTxId = parseNonZeroInt(req.params.dokuTxId);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!dokuTxId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'ID transaksi dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const actorName =
        (req as any).user?.full_name ||
        (req as any).user?.username ||
        req.body?.delivered_by ||
        'Petugas OAK Restaurant';

      let row: any;
      if (dokuTxId < 0) {
        const standalonePosId = -1000000 - dokuTxId;
        const posUpd = await pool.query(
          `UPDATE pos_orders
              SET status = 'COMPLETED', updated_at = NOW()
            WHERE id = $1 AND property_id = $2
              AND COALESCE(UPPER(status), 'OPEN') NOT IN ('VOIDED', 'CANCELLED')
            RETURNING *`,
          [standalonePosId, propertyId]
        );
        if ((posUpd.rowCount ?? 0) === 0) {
          return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
        }
        const pRow = posUpd.rows[0];
        await ensurePosOrderProjectedAndSettled(pool, {
          propertyId,
          posOrderId: Number(pRow.id),
          actorName,
          paymentMethod: 'CASH',
        });
        row = {
          id: dokuTxId,
          pos_order_id: pRow.id,
          room_number: pRow.table_number || '-',
          confirmed_at: new Date(),
          confirmed_by: actorName,
          delivered_at: new Date(),
          delivered_by: actorName,
        };
      } else {
        const upd = await pool.query(
          `UPDATE doku_payment_transactions
              SET confirmed_at = COALESCE(confirmed_at, NOW()),
                  confirmed_by = COALESCE(confirmed_by, $1),
                  delivered_at = COALESCE(delivered_at, NOW()),
                  delivered_by = COALESCE(delivered_by, $1),
                  status = (CASE WHEN UPPER(status) = 'WAITING_CASHIER' THEN 'SUCCESS' ELSE status END),
                  paid_at = COALESCE(paid_at, NOW()),
                  updated_at = NOW()
            WHERE id = $2 AND property_id = $3
            RETURNING *`,
          [actorName, dokuTxId, propertyId]
        );
        if ((upd.rowCount ?? 0) === 0) {
          return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
        }
        row = upd.rows[0];
        if (row.pos_order_id) {
          await pool.query(
            `UPDATE pos_orders SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1 AND property_id = $2 AND COALESCE(UPPER(status), 'OPEN') NOT IN ('VOIDED', 'CANCELLED')`,
            [row.pos_order_id, propertyId]
          );
          await ensurePosOrderProjectedAndSettled(pool, {
            propertyId,
            posOrderId: Number(row.pos_order_id),
            actorName,
            paymentMethod: row.pos_payment_method || row.payment_channel || 'CASH',
            referenceLabel: row.invoice_number || null,
          });
        }
      }

      try {
        broadcastEvent(
          'InRoomOrderDelivered',
          {
            property_id: propertyId,
            doku_tx_id: Number(row.id),
            pos_order_id: row.pos_order_id ? Number(row.pos_order_id) : null,
            room_number: row.room_number,
            delivered_at: row.delivered_at,
            delivered_by: row.delivered_by,
          },
          propertyId
        );
      } catch {}

      return res.json({
        status: 'OK',
        message: `Pesanan Kamar ${row.room_number} telah ditandai Sudah Diantar.`,
        data: {
          doku_tx_id: Number(row.id),
          confirmed_at: row.confirmed_at,
          confirmed_by: row.confirmed_by,
          delivered_at: row.delivered_at,
          delivered_by: row.delivered_by,
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memperbarui status pengantaran pesanan kamar' });
    }
  });

  // ── 5. POST /api/doku/transactions/:id/sync ───────────────────────────────
  router.post('/transactions/:id/sync', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const dokuTxId = parsePositiveInt(req.params.id);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!dokuTxId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'ID transaksi dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const txRes = await pool.query(
        `SELECT * FROM doku_payment_transactions WHERE id = $1 AND property_id = $2`,
        [dokuTxId, propertyId]
      );
      if ((txRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Transaksi DOKU tidak ditemukan' });
      }
      const dokuTx = txRes.rows[0];

      // Jika diminta simulasi pelunasan sandbox atau cek status ke API DOKU
      const forceSimulateSuccess = Boolean(req.body?.simulate_success);
      if (forceSimulateSuccess) {
        const settled = await settleDokuTransactionToPos(pool, {
          dokuTxId,
          paymentChannel: req.body?.payment_channel || dokuTx.payment_channel || 'QRIS',
          webhookPayload: { simulated_by: (req as any).user?.username || 'admin', timestamp: new Date().toISOString() },
          actorName: (req as any).user?.full_name || 'Simulasi Sandbox DOKU',
          broadcastEvent,
        });
        return res.json({
          status: 'OK',
          message: 'Pembayaran berhasil diselesaikan dan disinkronkan ke POS & Transaksi',
          data: settled.dokuTx,
        });
      }

      // Cek ke DOKU Status API jika kredensial tersedia (termasuk riwayat invoice jika pernah resume-pay)
      const cfgRes = await pool.query(
        `SELECT * FROM property_doku_settings WHERE property_id = $1`,
        [propertyId]
      );
      const cfg = cfgRes.rows[0];
      if (cfg && cfg.client_id && cfg.secret_key) {
        const candidates = collectCandidateDokuInvoices(dokuTx, req.body?.invoice_number);
        let latestTerminalStatus: string | null = null;
        let latestTerminalJson: any = null;

        for (const candInv of candidates) {
          try {
            const check = await queryDokuInvoiceStatus(cfg, candInv, dokuTx.payment_channel);
            if (!check.ok) continue;

            if (check.txStatus === 'SUCCESS') {
              await promoteMatchedDokuInvoice(pool, dokuTxId, dokuTx.invoice_number, candInv);
              const settled = await settleDokuTransactionToPos(pool, {
                dokuTxId,
                paymentChannel: check.channelId,
                webhookPayload: check.statusJson,
                actorName: 'DOKU Status Sync',
                broadcastEvent,
              });
              return res.json({
                status: 'OK',
                message: 'Status DOKU: SUCCESS (Telah dilunasi)',
                data: settled.dokuTx,
              });
            } else if (
              (check.txStatus === 'FAILED' || check.txStatus === 'EXPIRED') &&
              candInv === dokuTx.invoice_number
            ) {
              latestTerminalStatus = check.txStatus;
              latestTerminalJson = check.statusJson;
            }
          } catch (fetchErr: any) {
            console.warn('[DOKU Status Check] Warning:', fetchErr?.message || fetchErr);
          }
        }

        if (latestTerminalStatus) {
          const upd = await pool.query(
            `UPDATE doku_payment_transactions
                SET status = $1, webhook_payload = $2::jsonb, updated_at = NOW()
              WHERE id = $3 RETURNING *`,
            [latestTerminalStatus, JSON.stringify(latestTerminalJson), dokuTxId]
          );
          return res.json({
            status: 'OK',
            message: `Status DOKU: ${latestTerminalStatus}`,
            data: upd.rows[0],
          });
        }
      }

      return res.json({
        status: 'OK',
        message: `Status saat ini: ${dokuTx.status}`,
        data: dokuTx,
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal menyinkronkan status DOKU' });
    }
  });

  // ── 6. GET /api/doku/room-qr ──────────────────────────────────────────────
  router.get('/room-qr', async (req: Request, res: Response) => {
    try {
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const rooms = await ensureRoomQrTokensForProperty(pool, propertyId);
      return res.json({
        status: 'OK',
        data: rooms,
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat daftar QR kamar' });
    }
  });

  // ── 7. POST /api/doku/room-qr/:roomId/regenerate ──────────────────────────
  router.post('/room-qr/:roomId/regenerate', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const roomId = parsePositiveInt(req.params.roomId);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!roomId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'roomId dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const newToken = `OAK-RM${roomId}-${crypto.randomBytes(8).toString('hex')}`;
      const up = await pool.query(
        `INSERT INTO room_qr_tokens (property_id, room_id, qr_token, is_active, updated_at)
         VALUES ($1, $2, $3, TRUE, NOW())
         ON CONFLICT (property_id, room_id) DO UPDATE
           SET qr_token = EXCLUDED.qr_token,
               updated_at = NOW()
         RETURNING *`,
        [propertyId, roomId, newToken]
      );
      return res.json({
        status: 'OK',
        message: 'Token QR kamar berhasil diperbarui',
        data: up.rows[0],
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memperbarui token QR kamar' });
    }
  });

  // ── 7A. POST /api/doku/room-qr/regenerate-all ──────────────────────────────
  router.post('/room-qr/regenerate-all', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const roomsQ = await pool.query(
        `SELECT id FROM rooms WHERE property_id = $1 AND COALESCE(is_active, TRUE) = TRUE ORDER BY id ASC`,
        [propertyId]
      );
      let count = 0;
      for (const rm of roomsQ.rows) {
        const roomId = Number(rm.id);
        const newToken = `OAK-RM${roomId}-${crypto.randomBytes(8).toString('hex')}`;
        await pool.query(
          `INSERT INTO room_qr_tokens (property_id, room_id, qr_token, is_active, updated_at)
           VALUES ($1, $2, $3, TRUE, NOW())
           ON CONFLICT (property_id, room_id) DO UPDATE
             SET qr_token = EXCLUDED.qr_token,
                 updated_at = NOW()`,
          [propertyId, roomId, newToken]
        );
        count++;
      }
      const refreshed = await ensureRoomQrTokensForProperty(pool, propertyId);
      return res.json({
        status: 'OK',
        message: `${count} token QR kamar berhasil di-regenerasi.`,
        data: refreshed,
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal me-regenerasi seluruh token QR kamar' });
    }
  });

  // ── 7B. GET /api/doku/table-qr ─────────────────────────────────────────────
  router.get('/table-qr', async (req: Request, res: Response) => {
    try {
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const tables = await ensureTableQrTokensForProperty(pool, propertyId);
      return res.json({
        status: 'OK',
        data: tables,
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat daftar QR meja' });
    }
  });

  // ── 7C. POST /api/doku/table-qr ────────────────────────────────────────────
  router.post('/table-qr', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      const tableNumber = String(req.body?.table_number || '').trim();
      const areaName = String(req.body?.area_name || 'Restoran Indoor').trim();
      const capacity = Math.max(1, parseInt(req.body?.capacity, 10) || 4);
      const sortOrder = parseInt(req.body?.sort_order, 10) || 100;

      if (!propertyId || !tableNumber) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id dan table_number wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const token = `OAK-TBL-${propertyId}-${crypto.randomBytes(8).toString('hex')}`;
      const ins = await pool.query(
        `INSERT INTO table_qr_tokens (property_id, table_number, area_name, capacity, qr_token, is_active, sort_order)
         VALUES ($1, $2, $3, $4, $5, TRUE, $6)
         ON CONFLICT (property_id, table_number) DO UPDATE
           SET area_name = EXCLUDED.area_name,
               capacity = EXCLUDED.capacity,
               sort_order = EXCLUDED.sort_order,
               is_active = TRUE,
               updated_at = NOW()
         RETURNING *`,
        [propertyId, tableNumber, areaName, capacity, token, sortOrder]
      );
      return res.json({
        status: 'OK',
        message: `Meja ${tableNumber} berhasil ditambahkan/diperbarui`,
        data: ins.rows[0],
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal menambah meja' });
    }
  });

  // ── 7D. PUT /api/doku/table-qr/:id ─────────────────────────────────────────
  router.put('/table-qr/:id', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const tableId = parsePositiveInt(req.params.id);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!tableId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'id meja dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const tableNumber = req.body?.table_number !== undefined ? String(req.body.table_number).trim() : null;
      const areaName = req.body?.area_name !== undefined ? String(req.body.area_name).trim() : null;
      const capacity = req.body?.capacity !== undefined ? Math.max(1, parseInt(req.body.capacity, 10) || 4) : null;
      const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : null;
      const sortOrder = req.body?.sort_order !== undefined ? parseInt(req.body.sort_order, 10) || 100 : null;

      const up = await pool.query(
        `UPDATE table_qr_tokens
            SET table_number = COALESCE($1, table_number),
                area_name = COALESCE($2, area_name),
                capacity = COALESCE($3, capacity),
                is_active = COALESCE($4, is_active),
                sort_order = COALESCE($5, sort_order),
                updated_at = NOW()
          WHERE id = $6 AND property_id = $7
          RETURNING *`,
        [tableNumber, areaName, capacity, isActive, sortOrder, tableId, propertyId]
      );

      if ((up.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Meja tidak ditemukan' });
      }

      return res.json({
        status: 'OK',
        message: 'Data meja berhasil diperbarui',
        data: up.rows[0],
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memperbarui meja' });
    }
  });

  // ── 7E. POST /api/doku/table-qr/:id/regenerate ─────────────────────────────
  router.post('/table-qr/:id/regenerate', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const tableId = parsePositiveInt(req.params.id);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!tableId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'id meja dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const newToken = `OAK-TBL-${propertyId}-${crypto.randomBytes(8).toString('hex')}`;
      const up = await pool.query(
        `UPDATE table_qr_tokens
            SET qr_token = $1,
                updated_at = NOW()
          WHERE id = $2 AND property_id = $3
          RETURNING *`,
        [newToken, tableId, propertyId]
      );

      if ((up.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Meja tidak ditemukan' });
      }

      return res.json({
        status: 'OK',
        message: 'Token QR meja berhasil diperbarui',
        data: up.rows[0],
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memperbarui token QR meja' });
    }
  });

  // ── 7F. DELETE /api/doku/table-qr/:id ──────────────────────────────────────
  router.delete('/table-qr/:id', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const tableId = parsePositiveInt(req.params.id);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!tableId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'id meja dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      await pool.query(
        `DELETE FROM table_qr_tokens WHERE id = $1 AND property_id = $2`,
        [tableId, propertyId]
      );
      return res.json({ status: 'OK', message: 'Meja berhasil dihapus' });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal menghapus meja' });
    }
  });

  // ── 8. GET /api/doku/menu-curation ────────────────────────────────────────
  router.get('/menu-curation', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.query.property_id);
      if (!propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const rooms = await ensureRoomQrTokensForProperty(pool, propertyId);
      const firstQrToken = String(rooms[0]?.qr_token || '');

      const catQ = await pool.query(
        `SELECT pmc.id,
                pmc.name,
                COALESCE(pmc.product_type, 'FINISHED_GOOD') AS product_type,
                COALESCE(pmc.is_visible_in_room_dining, TRUE) AS is_visible_in_room_dining,
                COALESCE(pmc.in_room_dining_sort_order, 100)::int AS in_room_dining_sort_order,
                COUNT(mi.id)::int AS total_items,
                COUNT(mi.id) FILTER (WHERE COALESCE(mi.is_visible_in_room_dining, TRUE) = TRUE)::int AS visible_items
           FROM pos_menu_categories pmc
           LEFT JOIN pos_menu_items mi
             ON mi.category_id = pmc.id
            AND mi.property_id = pmc.property_id
            AND COALESCE(mi.is_deleted, FALSE) = FALSE
            AND mi.is_active = TRUE
            AND COALESCE(mi.is_sellable_pos, TRUE) = TRUE
          WHERE pmc.property_id = $1
            AND COALESCE(pmc.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
          GROUP BY pmc.id
          ORDER BY COALESCE(pmc.in_room_dining_sort_order, 100) ASC, pmc.id ASC`,
        [propertyId]
      );

      const itemsQ = await pool.query(
        `SELECT mi.id,
                mi.name,
                mi.item_code,
                mi.category_id,
                pmc.name AS category_name,
                COALESCE(pmc.is_visible_in_room_dining, TRUE) AS category_visible_in_room_dining,
                mi.price,
                mi.photo_storage_key,
                COALESCE(mi.is_visible_in_room_dining, TRUE) AS is_visible_in_room_dining,
                COALESCE(mi.description, '') AS description
           FROM pos_menu_items mi
           LEFT JOIN pos_menu_categories pmc ON pmc.id = mi.category_id
          WHERE mi.property_id = $1
            AND COALESCE(mi.is_deleted, FALSE) = FALSE
            AND mi.is_active = TRUE
            AND COALESCE(mi.is_sellable_pos, TRUE) = TRUE
            AND mi.price IS NOT NULL
            AND COALESCE(mi.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
          ORDER BY COALESCE(pmc.in_room_dining_sort_order, 100) ASC, pmc.name ASC NULLS LAST, mi.name ASC`,
        [propertyId]
      );

      return res.json({
        status: 'OK',
        data: {
          categories: catQ.rows,
          items: itemsQ.rows.map((it) => ({
            ...it,
            id: Number(it.id),
            category_id: it.category_id ? Number(it.category_id) : null,
            price: Math.round(Number(it.price || 0)),
            has_photo: Boolean(it.photo_storage_key),
            photo_url:
              it.photo_storage_key && firstQrToken
                ? `/api/public/room-order/menu-photo/${it.id}?token=${encodeURIComponent(firstQrToken)}&v=${encodeURIComponent(String(it.photo_storage_key).slice(-12))}`
                : null,
          })),
        },
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memuat kurasi menu In-Room Dining' });
    }
  });

  // ── 9. PATCH /api/doku/menu-curation/category/:categoryId ─────────────────
  router.patch('/menu-curation/category/:categoryId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const categoryId = parsePositiveInt(req.params.categoryId);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!categoryId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'categoryId dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const updates: string[] = [];
      const params: any[] = [];
      if (req.body?.is_visible_in_room_dining !== undefined) {
        params.push(Boolean(req.body.is_visible_in_room_dining));
        updates.push(`is_visible_in_room_dining = $${params.length}`);
      }
      if (req.body?.in_room_dining_sort_order !== undefined) {
        const sortNum = Math.round(Number(req.body.in_room_dining_sort_order));
        if (Number.isFinite(sortNum)) {
          params.push(sortNum);
          updates.push(`in_room_dining_sort_order = $${params.length}`);
        }
      }
      if (updates.length === 0) {
        return res.status(400).json({ status: 'ERROR', message: 'Tidak ada perubahan yang dikirim' });
      }

      params.push(categoryId, propertyId);
      const up = await pool.query(
        `UPDATE pos_menu_categories
            SET ${updates.join(', ')}
          WHERE id = $${params.length - 1} AND property_id = $${params.length}
          RETURNING id, name, is_visible_in_room_dining, in_room_dining_sort_order`,
        params
      );
      if ((up.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Kategori tidak ditemukan' });
      }

      try {
        await pool.query(
          `INSERT INTO audit_logs (module, action, entity, record_id, new_value, property_id)
           VALUES ('DOKU_IRD_MENU_CURATION', 'UPDATE_CATEGORY_VISIBILITY', 'pos_menu_categories', $1, $2, $3)`,
          [String(categoryId), JSON.stringify(up.rows[0]), propertyId]
        );
      } catch {}

      return res.json({
        status: 'OK',
        message: `Kategori "${up.rows[0].name}" berhasil diperbarui`,
        data: up.rows[0],
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal mengubah pengaturan kategori' });
    }
  });

  // ── 9b. PUT /api/doku/menu-curation/categories/reorder ────────────────────
  router.put('/menu-curation/categories/reorder', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      const orderedIds: number[] = Array.isArray(req.body?.category_ids)
        ? req.body.category_ids.map((id: any) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0)
        : [];
      if (!propertyId || orderedIds.length === 0) {
        return res.status(400).json({ status: 'ERROR', message: 'property_id dan category_ids wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (let idx = 0; idx < orderedIds.length; idx++) {
          await client.query(
            `UPDATE pos_menu_categories
                SET in_room_dining_sort_order = $1
              WHERE id = $2 AND property_id = $3`,
            [idx + 1, orderedIds[idx], propertyId]
          );
        }
        await client.query('COMMIT');
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch {}
        throw e;
      } finally {
        client.release();
      }

      return res.json({
        status: 'OK',
        message: 'Urutan posisi kategori di website pemesanan berhasil disimpan',
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal menyimpan urutan kategori' });
    }
  });

  // ── 10. PATCH /api/doku/menu-curation/item/:itemId ────────────────────────
  router.patch('/menu-curation/item/:itemId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const itemId = parsePositiveInt(req.params.itemId);
      const propertyId = parsePositiveInt(req.body?.property_id ?? req.query.property_id);
      if (!itemId || !propertyId) {
        return res.status(400).json({ status: 'ERROR', message: 'itemId dan property_id wajib diisi' });
      }
      await assertPropertyScope(req, propertyId);

      const updates: string[] = [];
      const params: any[] = [];
      if (req.body?.is_visible_in_room_dining !== undefined) {
        params.push(Boolean(req.body.is_visible_in_room_dining));
        updates.push(`is_visible_in_room_dining = $${params.length}`);
      }
      if (req.body?.description !== undefined) {
        params.push(req.body.description === null ? null : String(req.body.description).trim());
        updates.push(`description = $${params.length}`);
      }
      if (req.body?.price !== undefined) {
        const rawPrice = Number(req.body.price);
        if (isNaN(rawPrice) || rawPrice < 0) {
          return res.status(400).json({ status: 'ERROR', message: 'Harga harus berupa angka dan tidak boleh negatif' });
        }
        params.push(Math.round(rawPrice));
        updates.push(`price = $${params.length}`);
        updates.push(`updated_at = NOW()`);
      }
      if (updates.length === 0) {
        return res.status(400).json({ status: 'ERROR', message: 'Tidak ada perubahan yang dikirim' });
      }

      params.push(itemId, propertyId);
      const up = await pool.query(
        `UPDATE pos_menu_items
            SET ${updates.join(', ')}
          WHERE id = $${params.length - 1} AND property_id = $${params.length}
          RETURNING id, name, is_visible_in_room_dining, description, price`,
        params
      );
      if ((up.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Item menu tidak ditemukan' });
      }

      try {
        await pool.query(
          `INSERT INTO audit_logs (module, action, entity, record_id, new_value, property_id)
           VALUES ('DOKU_IRD_MENU_CURATION', 'UPDATE_ITEM_CURATION', 'pos_menu_items', $1, $2, $3)`,
          [String(itemId), JSON.stringify(up.rows[0]), propertyId]
        );
      } catch {}

      return res.json({
        status: 'OK',
        message: `Menu "${up.rows[0].name}" berhasil diperbarui`,
        data: up.rows[0],
      });
    } catch (err: any) {
      const sc = err?.statusCode || 500;
      return res.status(sc).json({ status: 'ERROR', message: err?.message || 'Gagal memperbarui item menu' });
    }
  });

  return router;
}

export function createPublicRoomOrderAndWebhookRouter(deps: DokuDomainDeps): Router {
  const router = Router();
  const { pool, broadcastEvent } = deps;

  // ── PUBLIC 1: GET /api/public/room-order/context/:qrToken ─────────────────
  router.get('/room-order/context/:qrToken', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const qrToken = String(req.params.qrToken || '').trim();
      if (!qrToken) {
        return res.status(400).json({ status: 'ERROR', message: 'Token QR tidak valid' });
      }

      const tokenRes = await pool.query(
        `SELECT rqt.property_id,
                rqt.room_id,
                rqt.qr_token,
                rqt.is_active,
                r.room_number,
                r.status AS room_status,
                rt.name AS room_type_name,
                p.name AS property_name,
                p.address AS property_address,
                p.phone AS property_phone
           FROM room_qr_tokens rqt
           JOIN rooms r ON r.id = rqt.room_id
           JOIN properties p ON p.id = rqt.property_id
           LEFT JOIN room_types rt ON rt.id = r.room_type_id
          WHERE rqt.qr_token = $1
          LIMIT 1`,
        [qrToken]
      );

      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).json({
          status: 'ERROR',
          code: 'QR_NOT_FOUND',
          message: 'QR Code Kamar tidak ditemukan atau sudah diganti. Silakan hubungi Resepsionis.',
        });
      }

      const roomInfo = tokenRes.rows[0];
      if (roomInfo.is_active === false) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'ROOM_QR_INACTIVE',
          message: `QR Code Kamar ${roomInfo.room_number} saat ini sedang dinonaktifkan. Silakan hubungi Resepsionis.`,
        });
      }
      const propertyId = Number(roomInfo.property_id);
      const roomId = Number(roomInfo.room_id);

      // Cari reservasi CHECKED_IN aktif di kamar ini
      const activeResQ = await pool.query(
        `SELECT res.id AS reservation_id,
                res.guest_name,
                COALESCE(
                  NULLIF(BTRIM(res.guest_phone), ''),
                  NULLIF(BTRIM(res.booker_phone), ''),
                  NULLIF(BTRIM(b.booker_phone), ''),
                  NULLIF(BTRIM(g.phone), '')
                ) AS guest_phone,
                res.check_in,
                res.check_out,
                b.bid
           FROM reservations res
           JOIN bookings b ON b.id = res.booking_id
           LEFT JOIN guests g ON LOWER(BTRIM(g.full_name)) = LOWER(BTRIM(res.guest_name))
          WHERE res.room_id = $1
            AND b.property_id = $2
            AND res.status = 'CHECKED_IN'
          ORDER BY res.id DESC
          LIMIT 1`,
        [roomId, propertyId]
      );
      const activeReservation = activeResQ.rows[0] || null;

      // Ambil pengaturan pajak & service charge POS
      const pricingQ = await pool.query(
        `SELECT service_charge_enabled, service_charge_percent, tax_enabled, tax_percent
           FROM property_pos_pricing_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const pricingRow = pricingQ.rows[0];
      const pricingSettings = {
        service_charge_enabled: Boolean(pricingRow?.service_charge_enabled ?? false),
        service_charge_percent: Number(pricingRow?.service_charge_percent ?? 0),
        tax_enabled: Boolean(pricingRow?.tax_enabled ?? false),
        tax_percent: Number(pricingRow?.tax_percent ?? 0),
      };

      // Ambil pengaturan DOKU & Jam Operasional QR Kamar
      const dokuQ = await pool.query(
        `SELECT is_enabled, environment, client_id, secret_key, enabled_channels,
                room_order_hours_enabled, room_order_open_time, room_order_close_time,
                room_order_force_closed, room_order_closed_message
           FROM property_doku_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const dokuCfg = dokuQ.rows[0];
      const roomOperatingHours = evaluateQrOperatingHours({
        channelLabel: 'QR Kamar (In-Room Dining)',
        isEnabled: dokuCfg?.room_order_hours_enabled ?? true,
        openTime: dokuCfg?.room_order_open_time ?? '07:00',
        closeTime: dokuCfg?.room_order_close_time ?? '22:00',
        forceClosed: dokuCfg?.room_order_force_closed ?? false,
        closedMessage: dokuCfg?.room_order_closed_message ?? '',
      });

      // Ambil kategori & item menu aktif yang diizinkan tampil di In-Room Dining
      const categoriesQ = await pool.query(
        `SELECT pmc.id, pmc.name, pmc.product_type, COALESCE(pmc.in_room_dining_sort_order, 100)::int AS sort_order
           FROM pos_menu_categories pmc
          WHERE pmc.property_id = $1
            AND COALESCE(pmc.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
            AND COALESCE(pmc.is_visible_in_room_dining, TRUE) = TRUE
            AND EXISTS (
              SELECT 1 FROM pos_menu_items mi
               WHERE mi.category_id = pmc.id
                 AND mi.property_id = pmc.property_id
                 AND COALESCE(mi.is_deleted, FALSE) = FALSE
                 AND mi.is_active = TRUE
                 AND COALESCE(mi.is_sellable_pos, TRUE) = TRUE
                 AND COALESCE(mi.is_visible_in_room_dining, TRUE) = TRUE
                 AND mi.price IS NOT NULL
                 AND COALESCE(mi.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
            )
          ORDER BY COALESCE(pmc.in_room_dining_sort_order, 100) ASC, pmc.id ASC`,
        [propertyId]
      );
      const itemsQ = await pool.query(
        `SELECT mi.id,
                mi.name,
                mi.item_code,
                mi.category_id,
                pmc.name AS category_name,
                mi.price,
                mi.photo_storage_key,
                mi.description
           FROM pos_menu_items mi
           LEFT JOIN pos_menu_categories pmc ON pmc.id = mi.category_id
          WHERE mi.property_id = $1
            AND COALESCE(mi.is_deleted, FALSE) = FALSE
            AND mi.is_active = TRUE
            AND COALESCE(mi.is_sellable_pos, TRUE) = TRUE
            AND COALESCE(mi.is_visible_in_room_dining, TRUE) = TRUE
            AND (mi.category_id IS NULL OR COALESCE(pmc.is_visible_in_room_dining, TRUE) = TRUE)
            AND mi.price IS NOT NULL
            AND COALESCE(mi.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
          ORDER BY COALESCE(pmc.in_room_dining_sort_order, 100) ASC, mi.photo_storage_key IS NULL ASC, mi.name ASC`,
        [propertyId]
      );

      let branding: any = null;
      try {
        branding = await getPropertyBranding(pool, propertyId);
      } catch {}

      // Sinkronisasi otomatis transaksi PENDING kamar ini
      await syncPendingDokuTransactions(pool, propertyId, broadcastEvent);

      // Riwayat pesanan kamar ini untuk reservasi aktif
      let recentOrders: any[] = [];
      if (activeReservation) {
        const ordersQ = await pool.query(
          `SELECT po.id,
                  po.order_number,
                  po.status,
                  po.total_amount,
                  po.created_at,
                  dt.id AS doku_tx_id,
                  dt.invoice_number,
                  dt.status AS doku_status,
                  dt.payment_url,
                  dt.payment_channel,
                  dt.confirmed_at,
                  dt.confirmed_by,
                  dt.delivered_at,
                  dt.delivered_by
             FROM pos_orders po
             LEFT JOIN doku_payment_transactions dt ON dt.pos_order_id = po.id
            WHERE po.property_id = $1
              AND po.reservation_id = $2
              AND COALESCE(po.status, 'OPEN') <> 'VOIDED'
            ORDER BY po.created_at DESC
            LIMIT 10`,
          [propertyId, activeReservation.reservation_id]
        );
        recentOrders = ordersQ.rows.map((o) => ({
          ...o,
          display_ref: `POS-${String(o.id).padStart(6, '0')}`,
          total_amount: Math.round(Number(o.total_amount || 0)),
          confirmed_at: o.confirmed_at || null,
          confirmed_by: o.confirmed_by || null,
          delivered_at: o.delivered_at || null,
          delivered_by: o.delivered_by || null,
        }));
      }

      return res.json({
        status: 'OK',
        data: {
          property: {
            id: propertyId,
            name: branding?.display_name || roomInfo.property_name,
            tagline: branding?.tagline || 'In-Room Dining Service',
            address: roomInfo.property_address,
            phone: roomInfo.property_phone,
          },
          room: {
            id: roomId,
            room_number: roomInfo.room_number,
            room_type_name: roomInfo.room_type_name,
          },
          guest: activeReservation
            ? {
                is_checked_in: true,
                reservation_id: Number(activeReservation.reservation_id),
                guest_name: activeReservation.guest_name,
                guest_phone: activeReservation.guest_phone || '',
                bid: activeReservation.bid || null,
              }
            : {
                is_checked_in: false,
                reservation_id: null,
                guest_name: null,
                guest_phone: '',
                bid: null,
              },
          pricing: pricingSettings,
          operating_hours: roomOperatingHours,
          doku: {
            is_enabled: Boolean(dokuCfg?.is_enabled ?? true),
            environment: String(dokuCfg?.environment || 'SANDBOX'),
            has_credentials: Boolean(dokuCfg?.client_id && dokuCfg?.secret_key),
            enabled_channels: Array.isArray(dokuCfg?.enabled_channels) ? dokuCfg.enabled_channels : DOKU_DEFAULT_CHANNELS,
            channel_catalog: DOKU_CHANNEL_CATALOG,
          },
          categories: categoriesQ.rows,
          items: itemsQ.rows.map((it) => ({
            id: Number(it.id),
            name: it.name,
            item_code: it.item_code,
            category_id: it.category_id ? Number(it.category_id) : null,
            category_name: it.category_name || 'Hidangan Pilihan',
            price: Math.round(Number(it.price || 0)),
            description: it.description || null,
            photo_url: it.photo_storage_key
              ? `/api/public/room-order/menu-photo/${it.id}?token=${encodeURIComponent(qrToken)}`
              : null,
          })),
          recent_orders: recentOrders,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal memuat halaman In-Room Dining' });
    }
  });

  // ── PUBLIC 2: GET /api/public/room-order/menu-photo/:itemId ───────────────
  router.get('/room-order/menu-photo/:itemId', async (req: Request, res: Response) => {
    try {
      const itemId = parsePositiveInt(req.params.itemId);
      const qrToken = String(req.query.token || req.query.qr_token || '').trim();
      if (!itemId || !qrToken) {
        return res.status(400).end();
      }
      const tokenRes = await pool.query(
        `SELECT property_id FROM room_qr_tokens WHERE qr_token = $1 LIMIT 1`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).end();
      }
      const propertyId = Number(tokenRes.rows[0].property_id);
      const itemRes = await pool.query(
        `SELECT photo_storage_key FROM pos_menu_items WHERE id = $1 AND property_id = $2 AND is_active = TRUE`,
        [itemId, propertyId]
      );
      const storageKey = itemRes.rows[0]?.photo_storage_key;
      if (!storageKey) {
        return res.status(404).end();
      }
      const bytes = await readProductPhoto(storageKey, propertyId, itemId);
      res.setHeader('Content-Type', productPhotoMime(storageKey));
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(bytes);
    } catch {
      return res.status(404).end();
    }
  });

  // ── PUBLIC 3: POST /api/public/room-order/checkout ────────────────────────
  router.post('/room-order/checkout', async (req: Request, res: Response) => {
    await ensureDokuSchema(pool);
    const qrToken = String(req.body?.qr_token || '').trim();
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const guestPhoneInput = String(req.body?.guest_phone || '').trim();
    const orderNotes = String(req.body?.notes || '').trim() || null;
    const selectedChannel = String(req.body?.payment_channel || 'QRIS').trim().toUpperCase();

    if (!qrToken) {
      return res.status(400).json({ status: 'ERROR', message: 'Token QR kamar tidak valid' });
    }
    if (rawItems.length === 0) {
      return res.status(400).json({ status: 'ERROR', message: 'Pilih minimal 1 item makanan/minuman' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const tokenRes = await client.query(
        `SELECT rqt.property_id, rqt.room_id, rqt.is_active, r.room_number
           FROM room_qr_tokens rqt
           JOIN rooms r ON r.id = rqt.room_id
          WHERE rqt.qr_token = $1
          FOR UPDATE`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', message: 'QR Kamar tidak ditemukan' });
      }
      if (tokenRes.rows[0].is_active === false) {
        await client.query('ROLLBACK');
        return res.status(403).json({
          status: 'ERROR',
          code: 'ROOM_QR_INACTIVE',
          message: `QR Code Kamar ${tokenRes.rows[0].room_number} saat ini sedang dinonaktifkan. Silakan hubungi Resepsionis.`,
        });
      }
      const { property_id: propertyId, room_id: roomId, room_number: roomNumber } = tokenRes.rows[0];

      // Cek jam operasional QR Kamar (In-Room Dining)
      const hoursCfgQ = await client.query(
        `SELECT room_order_hours_enabled, room_order_open_time, room_order_close_time,
                room_order_force_closed, room_order_closed_message
           FROM property_doku_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const hoursCfg = hoursCfgQ.rows[0];
      const roomHoursStatus = evaluateQrOperatingHours({
        channelLabel: 'QR Kamar (In-Room Dining)',
        isEnabled: hoursCfg?.room_order_hours_enabled ?? true,
        openTime: hoursCfg?.room_order_open_time ?? '07:00',
        closeTime: hoursCfg?.room_order_close_time ?? '22:00',
        forceClosed: hoursCfg?.room_order_force_closed ?? false,
        closedMessage: hoursCfg?.room_order_closed_message ?? '',
      });
      if (!roomHoursStatus.is_open) {
        await client.query('ROLLBACK');
        return res.status(403).json({
          status: 'ERROR',
          code: 'RESTAURANT_CLOSED',
          message: roomHoursStatus.display_message,
          data: { operating_hours: roomHoursStatus },
        });
      }

      // Pastikan ada tamu CHECKED_IN di kamar tersebut
      const resQ = await client.query(
        `SELECT res.id AS reservation_id,
                res.guest_name,
                COALESCE(
                  NULLIF(BTRIM(res.guest_phone), ''),
                  NULLIF(BTRIM(res.booker_phone), ''),
                  NULLIF(BTRIM(b.booker_phone), ''),
                  NULLIF(BTRIM(g.phone), '')
                ) AS guest_phone,
                b.bid
           FROM reservations res
           JOIN bookings b ON b.id = res.booking_id
           LEFT JOIN guests g ON LOWER(BTRIM(g.full_name)) = LOWER(BTRIM(res.guest_name))
          WHERE res.room_id = $1
            AND b.property_id = $2
            AND res.status = 'CHECKED_IN'
          ORDER BY res.id DESC
          LIMIT 1
          FOR UPDATE OF res`,
        [roomId, propertyId]
      );

      if ((resQ.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          code: 'ROOM_NOT_CHECKED_IN',
          message: `Kamar ${roomNumber} saat ini belum memiliki reservasi Check-In aktif. Silakan hubungi Resepsionis.`,
        });
      }

      const activeRes = resQ.rows[0];
      const reservationId = Number(activeRes.reservation_id);
      const guestName = String(activeRes.guest_name || `Tamu Kamar ${roomNumber}`).trim();
      const guestPhone = guestPhoneInput || String(activeRes.guest_phone || '').trim() || null;

      // Blokir pembuatan pesanan baru jika masih ada pesanan berstatus OPEN (Menunggu Bayar) di reservasi ini
      const unpaidQ = await client.query(
        `SELECT po.id, po.total_amount, dt.id AS doku_tx_id, dt.payment_url
           FROM pos_orders po
           LEFT JOIN doku_payment_transactions dt ON dt.pos_order_id = po.id
          WHERE po.property_id = $1
            AND po.reservation_id = $2
            AND COALESCE(po.status, 'OPEN') = 'OPEN'
          ORDER BY po.created_at DESC
          LIMIT 1`,
        [propertyId, reservationId]
      );
      if ((unpaidQ.rowCount ?? 0) > 0) {
        const unpaid = unpaidQ.rows[0];
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          code: 'UNPAID_ORDER_EXISTS',
          message: `Anda masih memiliki pesanan POS-${String(unpaid.id).padStart(6, '0')} yang menunggu pembayaran. Silakan selesaikan pembayaran atau batalkan pesanan tersebut terlebih dahulu.`,
          data: {
            pos_order_id: Number(unpaid.id),
            doku_tx_id: unpaid.doku_tx_id ? Number(unpaid.doku_tx_id) : null,
            payment_url: unpaid.payment_url || null,
          },
        });
      }

      // Validasi menu items
      const itemIds = Array.from(new Set(rawItems.map((i: any) => Number(i.menu_item_id)).filter((n) => Number.isInteger(n) && n > 0)));
      if (itemIds.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ status: 'ERROR', message: 'Item pesanan tidak valid' });
      }

      const menuQ = await client.query(
        `SELECT id, name, item_code, price
           FROM pos_menu_items
          WHERE property_id = $1
            AND id = ANY($2::int[])
            AND is_active = TRUE
            AND COALESCE(is_deleted, FALSE) = FALSE
            AND COALESCE(is_sellable_pos, TRUE) = TRUE`,
        [propertyId, itemIds]
      );
      const menuById = new Map<number, any>(menuQ.rows.map((m) => [Number(m.id), m]));

      const normalizedLines: Array<{
        menuItemId: number;
        name: string;
        code: string;
        unitPrice: number;
        quantity: number;
        notes: string | null;
      }> = [];

      for (const line of rawItems) {
        const mId = Number(line.menu_item_id);
        const qty = Math.round(Number(line.quantity || 0));
        if (!Number.isInteger(qty) || qty <= 0) continue;
        const m = menuById.get(mId);
        if (!m) {
          await client.query('ROLLBACK');
          return res.status(409).json({ status: 'ERROR', message: `Menu dengan ID ${mId} tidak tersedia` });
        }
        normalizedLines.push({
          menuItemId: mId,
          name: String(m.name || 'Menu'),
          code: String(m.item_code || ''),
          unitPrice: Math.round(Number(m.price || 0)),
          quantity: qty,
          notes: line.notes ? String(line.notes).trim() : null,
        });
      }

      if (normalizedLines.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ status: 'ERROR', message: 'Keranjang pesanan kosong' });
      }

      // Ambil setting pajak & service charge
      const pricingQ = await client.query(
        `SELECT service_charge_enabled, service_charge_percent, tax_enabled, tax_percent
           FROM property_pos_pricing_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const pRow = pricingQ.rows[0];
      const svcEnabled = Boolean(pRow?.service_charge_enabled ?? false);
      const svcPct = Number(pRow?.service_charge_percent ?? 0);
      const taxEnabled = Boolean(pRow?.tax_enabled ?? false);
      const taxPct = Number(pRow?.tax_percent ?? 0);

      const pricing = computePosPricing({
        items: normalizedLines.map((l) => ({
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountType: null,
          discountValue: null,
        })),
        orderDiscountType: null,
        orderDiscountValue: null,
        serviceChargeEnabled: svcEnabled,
        serviceChargePercent: svcPct,
        taxEnabled: taxEnabled,
        taxPercent: taxPct,
      });

      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const orderNumber = `POS-${todayStr}-${crypto.randomUUID()}`;
      const idempotencyKey = `ird-${crypto.randomUUID()}`;

      // Buat pos_orders dengan status OPEN terlebih dahulu (akan otomatis menjadi PAID saat DOKU lunas)
      const orderIns = await client.query(
        `INSERT INTO pos_orders (
           property_id, reservation_id, order_number, table_number,
           guest_name, guest_phone, notes, status,
           total_amount, discount_type, discount_value, discount_amount, discount_reason,
           service_amount, tax_amount,
           service_charge_percent_snapshot, tax_percent_snapshot,
           service_charge_enabled_snapshot, tax_enabled_snapshot,
           idempotency_key, version
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6, $7, 'OPEN',
           $8, NULL, NULL, 0, NULL,
           $9, $10,
           $11, $12,
           $13, $14,
           $15, 1
         ) RETURNING *`,
        [
          propertyId,
          reservationId,
          orderNumber,
          String(roomNumber),
          guestName,
          guestPhone,
          orderNotes ? `[IN-ROOM DINING KAMAR ${roomNumber}] ${orderNotes}` : `[IN-ROOM DINING KAMAR ${roomNumber}]`,
          pricing.totalAmount,
          pricing.serviceAmount,
          pricing.taxAmount,
          svcPct,
          taxPct,
          svcEnabled,
          taxEnabled,
          idempotencyKey,
        ]
      );
      const posOrder = orderIns.rows[0];
      const posOrderId = Number(posOrder.id);

      for (let i = 0; i < normalizedLines.length; i++) {
        const l = normalizedLines[i];
        await client.query(
          `INSERT INTO pos_order_items (
             order_id, menu_item_id, item_name_snapshot, item_code_snapshot,
             quantity, unit_price, notes,
             discount_type, discount_value, discount_amount
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL, 0)`,
          [
            posOrderId,
            l.menuItemId,
            l.name,
            l.code,
            l.quantity,
            l.unitPrice,
            l.notes,
          ]
        );
      }

      const invoiceNumber = `INV-OAK-${todayStr}-${String(posOrderId).padStart(6, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const dokuCfgQ = await client.query(
        `SELECT * FROM property_doku_settings WHERE property_id = $1`,
        [propertyId]
      );
      const dokuCfg = dokuCfgQ.rows[0];
      const envMode = String(dokuCfg?.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';

      const dokuIns = await client.query(
        `INSERT INTO doku_payment_transactions (
           property_id, pos_order_id, reservation_id, room_id, room_number,
           guest_name, guest_phone, outlet_name, bid,
           invoice_number, payment_channel, pos_payment_method,
           amount, status, environment, expired_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, 'QRIS',
           $12, 'PENDING', $13, NOW() + INTERVAL '60 minutes'
         ) RETURNING *`,
        [
          propertyId,
          posOrderId,
          reservationId,
          roomId,
          String(roomNumber),
          guestName,
          guestPhone,
          `KAMAR ${roomNumber} (IN-ROOM DINING)`,
          activeRes.bid || `POS-${String(posOrderId).padStart(6, '0')}`,
          invoiceNumber,
          selectedChannel || 'QRIS',
          pricing.totalAmount,
          envMode,
        ]
      );
      let dokuTx = dokuIns.rows[0];

      await client.query('COMMIT');

      // Jika kredensial DOKU (Client ID & Secret Key) sudah diisi, panggil Jokul Checkout API asli
      const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
      const host = req.get('host') || 'localhost';
      const protocol = host.includes('localhost') ? proto : 'https';
      const originUrl = `${protocol}://${host}`;
      const returnUrl = `${originUrl}/order/room/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}`;
      let paymentUrl = `${originUrl}/order/room/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}&pay_modal=1`;
      let dokuApiError: string | null = null;

      if (dokuCfg && dokuCfg.client_id && dokuCfg.secret_key) {
        const baseUrl = envMode === 'PRODUCTION' ? 'https://api.doku.com' : 'https://api-sandbox.doku.com';
        const requestTarget = '/checkout/v1/payment';
        const enabledChannels: string[] = Array.isArray(dokuCfg.enabled_channels)
          ? dokuCfg.enabled_channels.map((c: any) => String(c || '').trim()).filter(Boolean)
          : [];

        const sanitizedName = sanitizeDokuCustomerName(guestName);
        const sanitizedPhone = sanitizeDokuCustomerPhone(guestPhone);
        const sanitizedCustId = sanitizeDokuCustomerId(roomNumber);

        const callDokuCheckout = async (channelsFilter: string[]) => {
          const requestId = crypto.randomUUID();
          const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
          const dokuPayload = {
            order: {
              amount: pricing.totalAmount,
              invoice_number: invoiceNumber,
              currency: 'IDR',
              callback_url: returnUrl,
              callback_url_cancel: returnUrl,
              auto_redirect: true,
            },
            payment: {
              payment_due_date: 60,
              ...(channelsFilter.length > 0 ? { payment_method_types: channelsFilter } : {}),
            },
            customer: {
              id: sanitizedCustId,
              name: sanitizedName,
              phone: sanitizedPhone,
              country: 'ID',
            },
          };

          const bodyString = JSON.stringify(dokuPayload);
          const { signature, digest } = computeDokuSignature({
            clientId: dokuCfg.client_id,
            requestId,
            requestTimestamp,
            requestTarget,
            bodyString,
            secretKey: dokuCfg.secret_key,
          });

          const resp = await fetch(`${baseUrl}${requestTarget}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Client-Id': dokuCfg.client_id,
              'Request-Id': requestId,
              'Request-Timestamp': requestTimestamp,
              Signature: signature,
              Digest: digest,
            },
            body: bodyString,
          });
          const respJson: any = await resp.json().catch(() => ({}));
          return { resp, respJson, bodyString };
        };

        try {
          const primaryChannels = selectedChannel ? [selectedChannel] : enabledChannels;
          let { resp, respJson, bodyString } = await callDokuCheckout(primaryChannels);
          let checkoutUrl = respJson?.response?.payment?.url;

          if ((!resp.ok || !checkoutUrl) && primaryChannels.length > 0) {
            const fallbackResult = await callDokuCheckout([]);
            if (fallbackResult.resp.ok && fallbackResult.respJson?.response?.payment?.url) {
              resp = fallbackResult.resp;
              respJson = fallbackResult.respJson;
              bodyString = fallbackResult.bodyString;
              checkoutUrl = respJson?.response?.payment?.url;
            } else if (!checkoutUrl) {
              resp = fallbackResult.resp;
              respJson = fallbackResult.respJson;
              bodyString = fallbackResult.bodyString;
            }
          }

          const sessionId = respJson?.response?.uuid || respJson?.response?.order?.session_id || null;

          if (resp.ok && checkoutUrl) {
            paymentUrl = checkoutUrl;
            const upd = await pool.query(
              `UPDATE doku_payment_transactions
                  SET payment_url = $1,
                      doku_session_id = $2,
                      raw_request = $3::jsonb,
                      raw_response = $4::jsonb,
                      updated_at = NOW()
                WHERE id = $5 RETURNING *`,
              [checkoutUrl, sessionId, bodyString, JSON.stringify(respJson), dokuTx.id]
            );
            dokuTx = upd.rows[0];
          } else {
            dokuApiError = extractDokuErrorMessage(respJson, resp.status);
            await pool.query(
              `UPDATE doku_payment_transactions
                  SET raw_request = $1::jsonb,
                      raw_response = $2::jsonb,
                      updated_at = NOW()
                WHERE id = $3`,
              [bodyString, JSON.stringify(respJson), dokuTx.id]
            );
          }
        } catch (err: any) {
          dokuApiError = err?.message || 'Gagal menghubungi API DOKU';
        }
      }

      try {
        broadcastEvent(
          'PosOrderCreated',
          {
            order_id: posOrderId,
            reservation_id: reservationId,
            room_number: roomNumber,
            source: 'IN_ROOM_DINING_QR',
            status: 'OPEN',
          },
          propertyId
        );
      } catch {}

      return res.status(201).json({
        status: 'OK',
        data: {
          pos_order_id: posOrderId,
          pos_display_ref: `POS-${String(posOrderId).padStart(6, '0')}`,
          doku_tx_id: Number(dokuTx.id),
          invoice_number: invoiceNumber,
          amount: pricing.totalAmount,
          payment_url: paymentUrl,
          doku_api_error: dokuApiError,
          environment: envMode,
        },
      });
    } catch (err: any) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal membuat pesanan In-Room Dining' });
    } finally {
      client.release();
    }
  });

  // ── PUBLIC 4: GET /api/public/room-order/status/:dokuTxId ─────────────────
  router.get('/room-order/status/:dokuTxId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const dokuTxId = parsePositiveInt(req.params.dokuTxId);
      if (!dokuTxId) {
        return res.status(400).json({ status: 'ERROR', message: 'ID transaksi tidak valid' });
      }
      const q = await pool.query(
        `SELECT dt.*,
                po.status AS pos_order_status,
                po.service_amount,
                po.tax_amount,
                po.service_charge_percent_snapshot,
                po.tax_percent_snapshot,
                po.notes AS order_notes,
                p.name AS property_name,
                p.address AS property_address,
                p.phone AS property_phone
           FROM doku_payment_transactions dt
           LEFT JOIN pos_orders po ON po.id = dt.pos_order_id
           LEFT JOIN properties p ON p.id = dt.property_id
          WHERE dt.id = $1
          LIMIT 1`,
        [dokuTxId]
      );
      if ((q.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Transaksi tidak ditemukan' });
      }
      let row = q.rows[0];

      // Jika masih PENDING, cek langsung ke DOKU Status API (termasuk riwayat invoice) agar otomatis menjadi LUNAS
      if (String(row.status || '').toUpperCase() === 'PENDING' && row.invoice_number) {
        try {
          const cfgRes = await pool.query(
            `SELECT * FROM property_doku_settings WHERE property_id = $1`,
            [row.property_id]
          );
          const cfg = cfgRes.rows[0];
          if (cfg && cfg.client_id && cfg.secret_key) {
            const candidates = collectCandidateDokuInvoices(row);
            for (const candInv of candidates) {
              const check = await queryDokuInvoiceStatus(cfg, candInv, row.payment_channel);
              if (check.ok && check.txStatus === 'SUCCESS') {
                await promoteMatchedDokuInvoice(pool, Number(row.id), row.invoice_number, candInv);
                await settleDokuTransactionToPos(pool, {
                  dokuTxId: Number(row.id),
                  paymentChannel: check.channelId,
                  webhookPayload: check.statusJson,
                  actorName: 'DOKU Auto Status Sync',
                  broadcastEvent,
                });
                const refreshed = await pool.query(
                  `SELECT dt.*,
                          po.status AS pos_order_status,
                          po.service_amount,
                          po.tax_amount,
                          po.service_charge_percent_snapshot,
                          po.tax_percent_snapshot,
                          po.notes AS order_notes,
                          p.name AS property_name,
                          p.address AS property_address,
                          p.phone AS property_phone
                     FROM doku_payment_transactions dt
                     LEFT JOIN pos_orders po ON po.id = dt.pos_order_id
                     LEFT JOIN properties p ON p.id = dt.property_id
                    WHERE dt.id = $1
                    LIMIT 1`,
                  [dokuTxId]
                );
                if ((refreshed.rowCount ?? 0) > 0) {
                  row = refreshed.rows[0];
                }
                break;
              }
            }
          }
        } catch {}
      }
      let items: any[] = [];
      if (row.pos_order_id) {
        const itemsQ = await pool.query(
          `SELECT item_name_snapshot,
                  quantity,
                  unit_price,
                  (quantity * unit_price - COALESCE(discount_amount, 0)) AS subtotal,
                  notes
             FROM pos_order_items
            WHERE order_id = $1
            ORDER BY id ASC`,
          [row.pos_order_id]
        );
        items = itemsQ.rows.map((it) => ({
          name: it.item_name_snapshot,
          quantity: Number(it.quantity),
          unit_price: Math.round(Number(it.unit_price || 0)),
          subtotal: Math.round(Number(it.subtotal || 0)),
          notes: it.notes,
        }));
      }

      const dokuApiError =
        row.payment_url && String(row.payment_url).includes('doku.com')
          ? null
          : extractDokuErrorMessage(row.raw_response);

      return res.json({
        status: 'OK',
        data: {
          id: Number(row.id),
          pos_order_id: row.pos_order_id ? Number(row.pos_order_id) : null,
          pos_display_ref: row.pos_order_id ? `POS-${String(row.pos_order_id).padStart(6, '0')}` : null,
          invoice_number: row.invoice_number,
          room_number: row.room_number,
          guest_name: row.guest_name,
          guest_phone: maskPublicPhone(row.guest_phone),
          amount: Math.round(Number(row.amount || 0)),
          service_amount: Math.round(Number(row.service_amount || 0)),
          tax_amount: Math.round(Number(row.tax_amount || 0)),
          service_charge_percent: Number(row.service_charge_percent_snapshot || 0),
          tax_percent: Number(row.tax_percent_snapshot || 0),
          status: row.status,
          pos_order_status: row.pos_order_status,
          payment_channel: row.payment_channel,
          payment_url: row.payment_url,
          doku_api_error: dokuApiError,
          environment: row.environment,
          paid_at: row.paid_at,
          created_at: row.created_at,
          confirmed_at: row.confirmed_at || null,
          confirmed_by: row.confirmed_by || null,
          delivered_at: row.delivered_at || null,
          delivered_by: row.delivered_by || null,
          property_name: row.property_name,
          property_address: row.property_address,
          property_phone: row.property_phone,
          items,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal memuat status pesanan' });
    }
  });

  // ── PUBLIC 5: POST /api/public/room-order/simulate-pay/:dokuTxId ──────────
  router.post('/room-order/simulate-pay/:dokuTxId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const dokuTxId = parsePositiveInt(req.params.dokuTxId);
      if (!dokuTxId) {
        return res.status(400).json({ status: 'ERROR', message: 'ID transaksi tidak valid' });
      }
      const txRes = await pool.query(`SELECT * FROM doku_payment_transactions WHERE id = $1`, [dokuTxId]);
      if ((txRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Transaksi tidak ditemukan' });
      }
      const tx = txRes.rows[0];
      if (String(tx.environment).toUpperCase() === 'PRODUCTION') {
        return res.status(403).json({
          status: 'ERROR',
          message: 'Simulasi pembayaran hanya diizinkan pada mode SANDBOX',
        });
      }

      const channel = String(req.body?.payment_channel || tx.payment_channel || 'QRIS').trim().toUpperCase();
      const settled = await settleDokuTransactionToPos(pool, {
        dokuTxId,
        paymentChannel: channel,
        webhookPayload: {
          simulated: true,
          channel,
          simulated_at: new Date().toISOString(),
        },
        actorName: `DOKU Sandbox (${channel})`,
        broadcastEvent,
      });

      return res.json({
        status: 'OK',
        message: 'Pembayaran DOKU Sandbox berhasil! Pesanan telah diteruskan ke POS & Dapur.',
        data: settled.dokuTx,
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal memproses pembayaran' });
    }
  });

  // ── PUBLIC 5B: POST /api/public/room-order/resume-pay/:posOrderId ─────────
  router.post('/room-order/resume-pay/:posOrderId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const posOrderId = parsePositiveInt(req.params.posOrderId);
      const qrToken = String(req.body?.qr_token || '').trim();
      if (!posOrderId || !qrToken) {
        return res.status(400).json({ status: 'ERROR', message: 'ID pesanan atau token QR tidak valid' });
      }

      const tokenRes = await pool.query(
        `SELECT rqt.property_id, rqt.room_id, rqt.is_active, r.room_number
           FROM room_qr_tokens rqt
           JOIN rooms r ON r.id = rqt.room_id
          WHERE rqt.qr_token = $1
          LIMIT 1`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'QR Kamar tidak ditemukan' });
      }
      if (tokenRes.rows[0].is_active === false) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'ROOM_QR_INACTIVE',
          message: `QR Code Kamar ${tokenRes.rows[0].room_number} saat ini sedang dinonaktifkan.`,
        });
      }
      const { property_id: propertyId, room_id: roomId, room_number: roomNumber } = tokenRes.rows[0];

      const orderRes = await pool.query(
        `SELECT po.*, res.room_id AS res_room_id
           FROM pos_orders po
           LEFT JOIN reservations res ON res.id = po.reservation_id
          WHERE po.id = $1 AND po.property_id = $2
          LIMIT 1`,
        [posOrderId, propertyId]
      );
      if ((orderRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
      }
      const orderRow = orderRes.rows[0];
      const totalAmount = Math.round(Number(orderRow.total_amount || 0));

      // Cek apakah sudah ada doku_payment_transactions untuk order ini
      const existingTxQ = await pool.query(
        `SELECT * FROM doku_payment_transactions WHERE pos_order_id = $1 ORDER BY id DESC LIMIT 1`,
        [posOrderId]
      );
      let dokuTx = existingTxQ.rows[0] || null;

      // Pastikan pesanan milik kamar ini (anti-IDOR antar kamar)
      const orderMatchesRoom =
        (dokuTx && Number(dokuTx.room_id) === Number(roomId)) ||
        (orderRow.res_room_id && Number(orderRow.res_room_id) === Number(roomId)) ||
        String(orderRow.table_number || '').toLowerCase().includes(String(roomNumber || '').toLowerCase());
      if (!orderMatchesRoom) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN_ORDER_ROOM_MISMATCH',
          message: 'Akses ditolak: Pesanan ini bukan milik kamar Anda.',
        });
      }

      const dokuCfgQ = await pool.query(
        `SELECT * FROM property_doku_settings WHERE property_id = $1`,
        [propertyId]
      );
      const dokuCfg = dokuCfgQ.rows[0];
      const envMode = String(dokuCfg?.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
      const enabledChannels: string[] = Array.isArray(dokuCfg?.enabled_channels)
        ? dokuCfg.enabled_channels.map((c: any) => String(c || '').trim()).filter(Boolean)
        : [];

      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
      const host = req.get('host') || 'localhost';
      const protocol = host.includes('localhost') ? proto : 'https';
      const originUrl = `${protocol}://${host}`;

      // Jika transaksi sudah ada, cek dulu apakah salah satu invoice-nya sudah SUCCESS di DOKU,
      // atau jika link pembayaran DOKU masih aktif (< 50 menit), gunakan kembali tanpa menimpa invoice_number!
      if (dokuTx) {
        if (dokuCfg && dokuCfg.client_id && dokuCfg.secret_key) {
          const candidates = collectCandidateDokuInvoices(dokuTx);
          for (const candInv of candidates) {
            try {
              const check = await queryDokuInvoiceStatus(dokuCfg, candInv, dokuTx.payment_channel);
              if (check.ok && check.txStatus === 'SUCCESS') {
                await promoteMatchedDokuInvoice(pool, Number(dokuTx.id), dokuTx.invoice_number, candInv);
                await settleDokuTransactionToPos(pool, {
                  dokuTxId: Number(dokuTx.id),
                  paymentChannel: check.channelId,
                  webhookPayload: check.statusJson,
                  actorName: 'DOKU Resume Check Sync',
                  broadcastEvent,
                });
                return res.json({
                  status: 'OK',
                  data: {
                    doku_tx_id: Number(dokuTx.id),
                    already_paid: true,
                    payment_url: `${originUrl}/order/room/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}`,
                    doku_api_error: null,
                  },
                });
              }
            } catch {}
          }
        }

        const existingUrl = dokuTx.payment_url && String(dokuTx.payment_url).includes('doku.com') ? String(dokuTx.payment_url) : null;
        const txAgeMs = Date.now() - new Date(dokuTx.updated_at || dokuTx.created_at || Date.now()).getTime();
        if (
          existingUrl &&
          String(dokuTx.status || '').toUpperCase() === 'PENDING' &&
          txAgeMs >= 0 &&
          txAgeMs < 50 * 60 * 1000
        ) {
          return res.json({
            status: 'OK',
            data: {
              doku_tx_id: Number(dokuTx.id),
              invoice_number: dokuTx.invoice_number,
              payment_url: existingUrl,
              doku_api_error: null,
            },
          });
        }
      }

      const invoiceNumber = `INV-OAK-${todayStr}-${String(posOrderId).padStart(6, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      if (!dokuTx) {
        const ins = await pool.query(
          `INSERT INTO doku_payment_transactions (
             property_id, pos_order_id, reservation_id, room_id, room_number,
             guest_name, guest_phone, outlet_name, bid,
             invoice_number, payment_channel, pos_payment_method,
             amount, status, environment, expired_at
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, 'QRIS',
             $12, 'PENDING', $13, NOW() + INTERVAL '60 minutes'
           ) RETURNING *`,
          [
            propertyId,
            posOrderId,
            orderRow.reservation_id,
            roomId,
            String(roomNumber),
            orderRow.guest_name || `Tamu Kamar ${roomNumber}`,
            orderRow.guest_phone || null,
            `KAMAR ${roomNumber} (IN-ROOM DINING)`,
            `POS-${String(posOrderId).padStart(6, '0')}`,
            invoiceNumber,
            enabledChannels[0] || 'QRIS',
            totalAmount,
            envMode,
          ]
        );
        dokuTx = ins.rows[0];
      } else {
        const updInv = await pool.query(
          `UPDATE doku_payment_transactions
              SET previous_invoices = CASE
                    WHEN invoice_number IS NOT NULL
                     AND invoice_number <> $1
                     AND NOT (COALESCE(previous_invoices, '[]'::jsonb) ? invoice_number)
                    THEN COALESCE(previous_invoices, '[]'::jsonb) || to_jsonb(invoice_number::text)
                    ELSE COALESCE(previous_invoices, '[]'::jsonb)
                  END,
                  invoice_number = $1,
                  environment = $2,
                  payment_channel = $3,
                  updated_at = NOW()
            WHERE id = $4 RETURNING *`,
          [invoiceNumber, envMode, enabledChannels[0] || dokuTx.payment_channel || 'QRIS', dokuTx.id]
        );
        dokuTx = updInv.rows[0];
      }

      const returnUrl = `${originUrl}/order/room/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}`;
      let paymentUrl = (dokuTx?.payment_url && dokuTx.payment_url.includes('doku.com')) ? dokuTx.payment_url : null;
      let dokuApiError: string | null = null;

      if (dokuCfg && dokuCfg.client_id && dokuCfg.secret_key) {
        const baseUrl = envMode === 'PRODUCTION' ? 'https://api.doku.com' : 'https://api-sandbox.doku.com';
        const requestTarget = '/checkout/v1/payment';
        const sanitizedName = sanitizeDokuCustomerName(orderRow.guest_name, `Tamu Kamar ${roomNumber}`);
        const sanitizedPhone = sanitizeDokuCustomerPhone(orderRow.guest_phone);
        const sanitizedCustId = sanitizeDokuCustomerId(roomNumber);

        const callDokuResumeCheckout = async (channelsFilter: string[]) => {
          const requestId = crypto.randomUUID();
          const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
          const dokuPayload = {
            order: {
              amount: totalAmount,
              invoice_number: invoiceNumber,
              currency: 'IDR',
              callback_url: returnUrl,
              callback_url_cancel: returnUrl,
              auto_redirect: true,
            },
            payment: {
              payment_due_date: 60,
              ...(channelsFilter.length > 0 ? { payment_method_types: channelsFilter } : {}),
            },
            customer: {
              id: sanitizedCustId,
              name: sanitizedName,
              phone: sanitizedPhone,
              country: 'ID',
            },
          };
          const bodyString = JSON.stringify(dokuPayload);
          const { signature, digest } = computeDokuSignature({
            clientId: dokuCfg.client_id,
            requestId,
            requestTimestamp,
            requestTarget,
            bodyString,
            secretKey: dokuCfg.secret_key,
          });
          const resp = await fetch(`${baseUrl}${requestTarget}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Client-Id': dokuCfg.client_id,
              'Request-Id': requestId,
              'Request-Timestamp': requestTimestamp,
              Signature: signature,
              Digest: digest,
            },
            body: bodyString,
          });
          const respJson: any = await resp.json().catch(() => ({}));
          return { resp, respJson, bodyString };
        };

        try {
          let { resp, respJson, bodyString } = await callDokuResumeCheckout(enabledChannels);
          let checkoutUrl = respJson?.response?.payment?.url;

          if ((!resp.ok || !checkoutUrl) && enabledChannels.length > 0) {
            const fallbackResult = await callDokuResumeCheckout([]);
            if (fallbackResult.resp.ok && fallbackResult.respJson?.response?.payment?.url) {
              resp = fallbackResult.resp;
              respJson = fallbackResult.respJson;
              bodyString = fallbackResult.bodyString;
              checkoutUrl = respJson?.response?.payment?.url;
            } else if (!checkoutUrl) {
              resp = fallbackResult.resp;
              respJson = fallbackResult.respJson;
              bodyString = fallbackResult.bodyString;
            }
          }

          if (resp.ok && checkoutUrl) {
            paymentUrl = checkoutUrl;
            await pool.query(
              `UPDATE doku_payment_transactions
                  SET payment_url = $1,
                      raw_request = $2::jsonb,
                      raw_response = $3::jsonb,
                      updated_at = NOW()
                WHERE id = $4`,
              [checkoutUrl, bodyString, JSON.stringify(respJson), dokuTx.id]
            );
          } else {
            dokuApiError = extractDokuErrorMessage(respJson, resp.status);
            await pool.query(
              `UPDATE doku_payment_transactions
                  SET raw_request = $1::jsonb,
                      raw_response = $2::jsonb,
                      updated_at = NOW()
                WHERE id = $3`,
              [bodyString, JSON.stringify(respJson), dokuTx.id]
            );
          }
        } catch (err: any) {
          dokuApiError = err?.message || 'Gagal menghubungi API DOKU';
        }
      }

      if (!paymentUrl) {
        paymentUrl = `${originUrl}/order/room/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}`;
      }

      return res.json({
        status: 'OK',
        data: {
          doku_tx_id: Number(dokuTx.id),
          payment_url: paymentUrl,
          doku_api_error: dokuApiError,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal membuka halaman pembayaran' });
    }
  });

  // ── PUBLIC 5C: POST /api/public/room-order/cancel/:posOrderId ─────────────
  router.post('/room-order/cancel/:posOrderId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const posOrderId = parsePositiveInt(req.params.posOrderId);
      const qrToken = String(req.body?.qr_token || '').trim();
      if (!posOrderId || !qrToken) {
        return res.status(400).json({ status: 'ERROR', message: 'ID pesanan atau token QR tidak valid' });
      }

      const tokenRes = await pool.query(
        `SELECT rqt.property_id, rqt.room_id, rqt.is_active, r.room_number
           FROM room_qr_tokens rqt
           JOIN rooms r ON r.id = rqt.room_id
          WHERE rqt.qr_token = $1
          LIMIT 1`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'QR Kamar tidak ditemukan' });
      }
      if (tokenRes.rows[0].is_active === false) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'ROOM_QR_INACTIVE',
          message: `QR Code Kamar ${tokenRes.rows[0].room_number} saat ini sedang dinonaktifkan.`,
        });
      }
      const propertyId = Number(tokenRes.rows[0].property_id);
      const roomId = Number(tokenRes.rows[0].room_id);
      const roomNumber = String(tokenRes.rows[0].room_number || '');

      const orderRes = await pool.query(
        `SELECT po.id, po.status, po.reservation_id, po.table_number,
                res.room_id AS res_room_id,
                dt.room_id AS dt_room_id
           FROM pos_orders po
           LEFT JOIN reservations res ON res.id = po.reservation_id
           LEFT JOIN doku_payment_transactions dt ON dt.pos_order_id = po.id
          WHERE po.id = $1 AND po.property_id = $2
          ORDER BY dt.id DESC NULLS LAST
          LIMIT 1`,
        [posOrderId, propertyId]
      );
      if ((orderRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
      }
      const orderRow = orderRes.rows[0];
      const orderMatchesRoom =
        (orderRow.dt_room_id && Number(orderRow.dt_room_id) === roomId) ||
        (orderRow.res_room_id && Number(orderRow.res_room_id) === roomId) ||
        String(orderRow.table_number || '').toLowerCase().includes(roomNumber.toLowerCase());
      if (!orderMatchesRoom) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN_ORDER_ROOM_MISMATCH',
          message: 'Akses ditolak: Pesanan ini bukan milik kamar Anda.',
        });
      }
      if (String(orderRow.status).toUpperCase() === 'PAID') {
        return res.status(409).json({
          status: 'ERROR',
          message: 'Pesanan yang sudah dibayar lunas tidak dapat dibatalkan dari halaman ini.',
        });
      }

      await pool.query(
        `UPDATE pos_orders SET status = 'VOIDED', updated_at = NOW() WHERE id = $1 AND property_id = $2`,
        [posOrderId, propertyId]
      );
      await pool.query(
        `UPDATE doku_payment_transactions SET status = 'EXPIRED', updated_at = NOW() WHERE pos_order_id = $1 AND property_id = $2`,
        [posOrderId, propertyId]
      );

      try {
        broadcastEvent(
          'PosOrderCreated',
          {
            order_id: posOrderId,
            reservation_id: orderRow.reservation_id,
            source: 'IN_ROOM_DINING_CANCELLED',
            status: 'VOIDED',
          },
          propertyId
        );
      } catch {}

      return res.json({
        status: 'OK',
        message: `Pesanan POS-${String(posOrderId).padStart(6, '0')} berhasil dibatalkan.`,
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal membatalkan pesanan' });
    }
  });

  // ── PUBLIC 8: GET /api/public/table-order/context/:qrToken ─────────────────
  router.get('/table-order/context/:qrToken', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const qrToken = String(req.params.qrToken || '').trim();
      if (!qrToken) {
        return res.status(400).json({ status: 'ERROR', message: 'Token QR tidak valid' });
      }

      const tokenRes = await pool.query(
        `SELECT t.id AS table_id,
                t.property_id,
                t.table_number,
                t.area_name,
                t.capacity,
                t.qr_token,
                t.is_active,
                p.name AS property_name,
                p.address AS property_address,
                p.phone AS property_phone
           FROM table_qr_tokens t
           JOIN properties p ON p.id = t.property_id
          WHERE t.qr_token = $1
          LIMIT 1`,
        [qrToken]
      );

      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).json({
          status: 'ERROR',
          code: 'QR_NOT_FOUND',
          message: 'QR Code Meja tidak ditemukan atau sudah diganti. Silakan hubungi Kasir atau Waiter.',
        });
      }

      const tableInfo = tokenRes.rows[0];
      if (!tableInfo.is_active) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'TABLE_INACTIVE',
          message: `Meja ${tableInfo.table_number} saat ini sedang dinonaktifkan. Silakan hubungi Kasir atau Waiter.`,
        });
      }

      const propertyId = Number(tableInfo.property_id);

      // Ambil pengaturan pajak & service charge POS
      const pricingQ = await pool.query(
        `SELECT service_charge_enabled, service_charge_percent, tax_enabled, tax_percent
           FROM property_pos_pricing_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const pricingRow = pricingQ.rows[0];
      const pricingSettings = {
        service_charge_enabled: Boolean(pricingRow?.service_charge_enabled ?? false),
        service_charge_percent: Number(pricingRow?.service_charge_percent ?? 0),
        tax_enabled: Boolean(pricingRow?.tax_enabled ?? false),
        tax_percent: Number(pricingRow?.tax_percent ?? 0),
      };

      // Ambil pengaturan DOKU & Jam Operasional QR Meja
      const dokuQ = await pool.query(
        `SELECT is_enabled, environment, client_id, secret_key, enabled_channels,
                table_order_hours_enabled, table_order_open_time, table_order_close_time,
                table_order_force_closed, table_order_closed_message
           FROM property_doku_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const dokuCfg = dokuQ.rows[0];
      const tableOperatingHours = evaluateQrOperatingHours({
        channelLabel: 'QR Meja Restoran',
        isEnabled: dokuCfg?.table_order_hours_enabled ?? true,
        openTime: dokuCfg?.table_order_open_time ?? '07:00',
        closeTime: dokuCfg?.table_order_close_time ?? '22:00',
        forceClosed: dokuCfg?.table_order_force_closed ?? false,
        closedMessage: dokuCfg?.table_order_closed_message ?? '',
      });

      // Ambil kategori & item menu aktif
      const categoriesQ = await pool.query(
        `SELECT pmc.id, pmc.name, pmc.product_type, COALESCE(pmc.in_room_dining_sort_order, 100)::int AS sort_order
           FROM pos_menu_categories pmc
          WHERE pmc.property_id = $1
            AND COALESCE(pmc.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
            AND COALESCE(pmc.is_visible_in_room_dining, TRUE) = TRUE
            AND EXISTS (
              SELECT 1 FROM pos_menu_items mi
               WHERE mi.category_id = pmc.id
                 AND mi.property_id = pmc.property_id
                 AND COALESCE(mi.is_deleted, FALSE) = FALSE
                 AND mi.is_active = TRUE
                 AND COALESCE(mi.is_sellable_pos, TRUE) = TRUE
                 AND COALESCE(mi.is_visible_in_room_dining, TRUE) = TRUE
                 AND mi.price IS NOT NULL
                 AND COALESCE(mi.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
            )
          ORDER BY COALESCE(pmc.in_room_dining_sort_order, 100) ASC, pmc.id ASC`,
        [propertyId]
      );

      const itemsQ = await pool.query(
        `SELECT mi.id,
                mi.name,
                mi.item_code,
                mi.category_id,
                pmc.name AS category_name,
                mi.price,
                mi.photo_storage_key,
                mi.description
           FROM pos_menu_items mi
           LEFT JOIN pos_menu_categories pmc ON pmc.id = mi.category_id
          WHERE mi.property_id = $1
            AND COALESCE(mi.is_deleted, FALSE) = FALSE
            AND mi.is_active = TRUE
            AND COALESCE(mi.is_sellable_pos, TRUE) = TRUE
            AND COALESCE(mi.is_visible_in_room_dining, TRUE) = TRUE
            AND (mi.category_id IS NULL OR COALESCE(pmc.is_visible_in_room_dining, TRUE) = TRUE)
            AND mi.price IS NOT NULL
            AND COALESCE(mi.product_type, 'FINISHED_GOOD') = 'FINISHED_GOOD'
          ORDER BY COALESCE(pmc.in_room_dining_sort_order, 100) ASC, mi.photo_storage_key IS NULL ASC, mi.name ASC`,
        [propertyId]
      );

      let branding: any = null;
      try {
        branding = await getPropertyBranding(pool, propertyId);
      } catch {}

      // Sinkronisasi otomatis transaksi PENDING meja ini agar pembayaran QRIS langsung terdeteksi real-time
      await syncPendingDokuTransactions(pool, propertyId, broadcastEvent).catch(() => {});

      // Ambil riwayat pesanan meja ini (maksimal 5 pesanan terakhir)
      const recentOrdersQ = await pool.query(
        `SELECT po.id,
                po.order_number,
                po.status,
                po.total_amount,
                po.created_at,
                po.guest_name,
                dt.id AS doku_tx_id,
                dt.invoice_number,
                dt.status AS doku_status,
                dt.payment_url,
                dt.payment_channel,
                dt.confirmed_at,
                dt.confirmed_by,
                dt.delivered_at,
                dt.delivered_by
           FROM pos_orders po
           LEFT JOIN doku_payment_transactions dt ON dt.pos_order_id = po.id
          WHERE po.property_id = $1
            AND LOWER(BTRIM(po.table_number)) = LOWER(BTRIM($2))
            AND (po.created_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
            AND COALESCE(po.status, 'OPEN') <> 'VOIDED'
          ORDER BY po.created_at DESC
          LIMIT 5`,
        [propertyId, tableInfo.table_number]
      );

      const activeUnpaidOrder = recentOrdersQ.rows.find((r) =>
        String(r.status || 'OPEN').toUpperCase() === 'OPEN' &&
        (!r.doku_status || ['WAITING_CASHIER', 'PENDING'].includes(String(r.doku_status).toUpperCase()))
      );

      return res.json({
        status: 'OK',
        data: {
          has_unpaid_order: Boolean(activeUnpaidOrder),
          unpaid_order: activeUnpaidOrder
            ? {
                id: Number(activeUnpaidOrder.id),
                order_number: activeUnpaidOrder.order_number,
                display_ref: `POS-${String(activeUnpaidOrder.id).padStart(6, '0')}`,
                total_amount: Math.round(Number(activeUnpaidOrder.total_amount || 0)),
                doku_tx_id: activeUnpaidOrder.doku_tx_id ? Number(activeUnpaidOrder.doku_tx_id) : null,
                doku_status: activeUnpaidOrder.doku_status || 'WAITING_CASHIER',
                payment_url: activeUnpaidOrder.payment_url || null,
                created_at: activeUnpaidOrder.created_at,
              }
            : null,
          property: {
            id: propertyId,
            name: branding?.display_name || tableInfo.property_name,
            tagline: branding?.tagline || 'Restaurant & Lounge Dine-In Service',
            address: tableInfo.property_address,
            phone: tableInfo.property_phone,
          },
          table: {
            id: Number(tableInfo.table_id),
            table_number: tableInfo.table_number,
            area_name: tableInfo.area_name,
            capacity: Number(tableInfo.capacity || 4),
          },
          pricing: pricingSettings,
          operating_hours: tableOperatingHours,
          doku: {
            is_enabled: Boolean(dokuCfg?.is_enabled ?? true),
            environment: String(dokuCfg?.environment || 'SANDBOX'),
            has_credentials: Boolean(dokuCfg?.client_id && dokuCfg?.secret_key),
            enabled_channels: Array.isArray(dokuCfg?.enabled_channels) ? dokuCfg.enabled_channels : DOKU_DEFAULT_CHANNELS,
            channel_catalog: DOKU_CHANNEL_CATALOG,
          },
          doku_settings: {
            is_enabled: Boolean(dokuCfg?.is_enabled ?? true),
            environment: String(dokuCfg?.environment || 'SANDBOX'),
            has_credentials: Boolean(dokuCfg?.client_id && dokuCfg?.secret_key),
            enabled_channels: Array.isArray(dokuCfg?.enabled_channels) ? dokuCfg.enabled_channels : DOKU_DEFAULT_CHANNELS,
            channel_catalog: DOKU_CHANNEL_CATALOG,
          },
          categories: categoriesQ.rows,
          items: itemsQ.rows.map((it) => ({
            id: Number(it.id),
            name: it.name,
            item_code: it.item_code,
            category_id: it.category_id ? Number(it.category_id) : null,
            category_name: it.category_name || 'Hidangan Pilihan',
            price: Math.round(Number(it.price || 0)),
            description: it.description || null,
            photo_url: it.photo_storage_key
              ? `/api/public/table-order/menu-photo/${it.id}?token=${encodeURIComponent(qrToken)}`
              : null,
          })),
          menu_items: itemsQ.rows.map((it) => ({
            id: Number(it.id),
            name: it.name,
            item_code: it.item_code,
            category_id: it.category_id ? Number(it.category_id) : null,
            category_name: it.category_name || 'Hidangan Pilihan',
            price: Math.round(Number(it.price || 0)),
            description: it.description || null,
            photo_url: it.photo_storage_key
              ? `/api/public/table-order/menu-photo/${it.id}?token=${encodeURIComponent(qrToken)}`
              : null,
          })),
          recent_orders: recentOrdersQ.rows.map((o) => ({
            ...o,
            display_ref: `POS-${String(o.id).padStart(6, '0')}`,
            total_amount: Math.round(Number(o.total_amount || 0)),
          })),
        },
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal memuat halaman Pesanan Meja' });
    }
  });

  // ── PUBLIC 9: GET /api/public/table-order/menu-photo/:itemId ───────────────
  router.get('/table-order/menu-photo/:itemId', async (req: Request, res: Response) => {
    try {
      const itemId = parsePositiveInt(req.params.itemId);
      const qrToken = String(req.query.token || req.query.qr_token || '').trim();
      if (!itemId || !qrToken) {
        return res.status(400).end();
      }
      const tokenRes = await pool.query(
        `SELECT property_id FROM table_qr_tokens WHERE qr_token = $1 LIMIT 1`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).end();
      }
      const propertyId = Number(tokenRes.rows[0].property_id);
      const itemRes = await pool.query(
        `SELECT photo_storage_key FROM pos_menu_items WHERE id = $1 AND property_id = $2 AND is_active = TRUE`,
        [itemId, propertyId]
      );
      const storageKey = itemRes.rows[0]?.photo_storage_key;
      if (!storageKey) {
        return res.status(404).end();
      }
      const bytes = await readProductPhoto(storageKey, propertyId, itemId);
      res.setHeader('Content-Type', productPhotoMime(storageKey));
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(bytes);
    } catch {
      return res.status(404).end();
    }
  });

  // ── PUBLIC 10: POST /api/public/table-order/checkout ───────────────────────
  router.post('/table-order/checkout', async (req: Request, res: Response) => {
    await ensureDokuSchema(pool);
    const qrToken = String(req.body?.qr_token || '').trim();
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const guestNameInput = String(req.body?.guest_name || '').trim();
    const guestPhoneInput = String(req.body?.guest_phone || '').trim();
    const orderNotes = String(req.body?.notes || '').trim() || null;
    const paymentMethod = String(req.body?.payment_method || 'DOKU_ONLINE').trim().toUpperCase();
    const selectedChannel = String(req.body?.payment_channel || 'QRIS').trim().toUpperCase();

    if (!qrToken) {
      return res.status(400).json({ status: 'ERROR', message: 'Token QR meja tidak valid' });
    }
    if (rawItems.length === 0) {
      return res.status(400).json({ status: 'ERROR', message: 'Pilih minimal 1 item makanan/minuman' });
    }
    if (!guestNameInput) {
      return res.status(400).json({ status: 'ERROR', message: 'Nama pemesan wajib diisi' });
    }
    // Sesuai instruksi khusus User: Nomor WhatsApp WAJIB DIISI!
    if (!guestPhoneInput || guestPhoneInput.length < 5) {
      return res.status(400).json({ status: 'ERROR', message: 'Nomor WhatsApp wajib diisi (minimal 5 digit)' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const tokenRes = await client.query(
        `SELECT t.id AS table_id, t.property_id, t.table_number, t.area_name, t.is_active
           FROM table_qr_tokens t
          WHERE t.qr_token = $1
          FOR UPDATE`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', message: 'QR Meja tidak ditemukan' });
      }
      const tableRow = tokenRes.rows[0];
      if (!tableRow.is_active) {
        await client.query('ROLLBACK');
        return res.status(403).json({ status: 'ERROR', message: `Meja ${tableRow.table_number} saat ini sedang nonaktif` });
      }

      const propertyId = Number(tableRow.property_id);
      const tableNumber = String(tableRow.table_number);
      const tableId = Number(tableRow.table_id);
      const guestName = sanitizeDokuCustomerName(guestNameInput);
      const guestPhone = sanitizeDokuCustomerPhone(guestPhoneInput);

      // Cek jam operasional QR Meja Restoran
      const hoursCfgQ = await client.query(
        `SELECT table_order_hours_enabled, table_order_open_time, table_order_close_time,
                table_order_force_closed, table_order_closed_message
           FROM property_doku_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const hoursCfg = hoursCfgQ.rows[0];
      const tableHoursStatus = evaluateQrOperatingHours({
        channelLabel: 'QR Meja Restoran',
        isEnabled: hoursCfg?.table_order_hours_enabled ?? true,
        openTime: hoursCfg?.table_order_open_time ?? '07:00',
        closeTime: hoursCfg?.table_order_close_time ?? '22:00',
        forceClosed: hoursCfg?.table_order_force_closed ?? false,
        closedMessage: hoursCfg?.table_order_closed_message ?? '',
      });
      if (!tableHoursStatus.is_open) {
        await client.query('ROLLBACK');
        return res.status(403).json({
          status: 'ERROR',
          code: 'RESTAURANT_CLOSED',
          message: tableHoursStatus.display_message,
          data: { operating_hours: tableHoursStatus },
        });
      }

      // Cek apakah meja ini masih memiliki pesanan aktif yang belum dibayar hari ini (Aturan sama dengan QR Kamar)
      const unpaidQ = await client.query(
        `SELECT po.id, po.order_number, po.total_amount, dt.id AS doku_tx_id, dt.status AS doku_status, dt.payment_url
           FROM pos_orders po
           LEFT JOIN doku_payment_transactions dt ON dt.pos_order_id = po.id
          WHERE po.property_id = $1
            AND LOWER(BTRIM(po.table_number)) = LOWER(BTRIM($2))
            AND (po.created_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
            AND COALESCE(po.status, 'OPEN') = 'OPEN'
            AND (dt.status IS NULL OR UPPER(dt.status) IN ('WAITING_CASHIER', 'PENDING'))
          ORDER BY po.created_at DESC
          LIMIT 1`,
        [propertyId, tableNumber]
      );
      if ((unpaidQ.rowCount ?? 0) > 0) {
        const unpaid = unpaidQ.rows[0];
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          code: 'UNPAID_ORDER_EXISTS',
          message: `Meja ${tableNumber} masih memiliki pesanan aktif (POS-${String(unpaid.id).padStart(6, '0')}) yang belum dibayar. Silakan selesaikan pembayaran di kasir atau via QRIS terlebih dahulu sebelum membuat pesanan baru.`,
          data: {
            pos_order_id: Number(unpaid.id),
            doku_tx_id: unpaid.doku_tx_id ? Number(unpaid.doku_tx_id) : null,
            payment_url: unpaid.payment_url || null,
          },
        });
      }

      // Validasi menu items
      const itemIds = Array.from(new Set(rawItems.map((i: any) => Number(i.menu_item_id)).filter((n) => Number.isInteger(n) && n > 0)));
      if (itemIds.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ status: 'ERROR', message: 'Item pesanan tidak valid' });
      }

      const menuQ = await client.query(
        `SELECT id, name, item_code, price
           FROM pos_menu_items
          WHERE property_id = $1
            AND id = ANY($2::int[])
            AND is_active = TRUE
            AND COALESCE(is_deleted, FALSE) = FALSE
            AND COALESCE(is_sellable_pos, TRUE) = TRUE`,
        [propertyId, itemIds]
      );
      const menuById = new Map<number, any>(menuQ.rows.map((m) => [Number(m.id), m]));

      const normalizedLines: Array<{
        menuItemId: number;
        name: string;
        code: string;
        unitPrice: number;
        quantity: number;
        notes: string | null;
      }> = [];

      for (const line of rawItems) {
        const mId = Number(line.menu_item_id);
        const qty = Math.round(Number(line.quantity || 0));
        if (!Number.isInteger(qty) || qty <= 0) continue;
        const m = menuById.get(mId);
        if (!m) {
          await client.query('ROLLBACK');
          return res.status(409).json({ status: 'ERROR', message: `Menu dengan ID ${mId} tidak tersedia` });
        }
        normalizedLines.push({
          menuItemId: mId,
          name: String(m.name || 'Menu'),
          code: String(m.item_code || ''),
          unitPrice: Math.round(Number(m.price || 0)),
          quantity: qty,
          notes: line.notes ? String(line.notes).trim() : null,
        });
      }

      if (normalizedLines.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ status: 'ERROR', message: 'Keranjang pesanan kosong' });
      }

      // Ambil setting pajak & service charge
      const pricingQ = await client.query(
        `SELECT service_charge_enabled, service_charge_percent, tax_enabled, tax_percent
           FROM property_pos_pricing_settings
          WHERE property_id = $1`,
        [propertyId]
      );
      const pRow = pricingQ.rows[0];
      const svcEnabled = Boolean(pRow?.service_charge_enabled ?? false);
      const svcPct = Number(pRow?.service_charge_percent ?? 0);
      const taxEnabled = Boolean(pRow?.tax_enabled ?? false);
      const taxPct = Number(pRow?.tax_percent ?? 0);

      const pricing = computePosPricing({
        items: normalizedLines.map((l) => ({
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountType: null,
          discountValue: null,
        })),
        orderDiscountType: null,
        orderDiscountValue: null,
        serviceChargeEnabled: svcEnabled,
        serviceChargePercent: svcPct,
        taxEnabled: taxEnabled,
        taxPercent: taxPct,
      });

      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const orderNumber = `POS-${todayStr}-${crypto.randomUUID()}`;
      const idempotencyKey = `tbl-${crypto.randomUUID()}`;

      const fullOrderNotes = paymentMethod === 'PAY_AT_CASHIER'
        ? (orderNotes ? `[DINE-IN ${tableNumber}] [BAYAR DI KASIR] ${orderNotes}` : `[DINE-IN ${tableNumber}] [BAYAR DI KASIR]`)
        : (orderNotes ? `[DINE-IN ${tableNumber}] ${orderNotes}` : `[DINE-IN ${tableNumber}]`);

      // Buat pos_orders
      const orderIns = await client.query(
        `INSERT INTO pos_orders (
           property_id, reservation_id, order_number, table_number,
           guest_name, guest_phone, notes, status,
           total_amount, discount_type, discount_value, discount_amount, discount_reason,
           service_amount, tax_amount,
           service_charge_percent_snapshot, tax_percent_snapshot,
           service_charge_enabled_snapshot, tax_enabled_snapshot,
           idempotency_key, version
         ) VALUES (
           $1, NULL, $2, $3,
           $4, $5, $6, 'OPEN',
           $7, NULL, NULL, 0, NULL,
           $8, $9,
           $10, $11,
           $12, $13,
           $14, 1
         ) RETURNING *`,
        [
          propertyId,
          orderNumber,
          tableNumber,
          guestName,
          guestPhone,
          fullOrderNotes,
          pricing.totalAmount,
          pricing.serviceAmount,
          pricing.taxAmount,
          svcPct,
          taxPct,
          svcEnabled,
          taxEnabled,
          idempotencyKey,
        ]
      );
      const posOrder = orderIns.rows[0];
      const posOrderId = Number(posOrder.id);

      for (let i = 0; i < normalizedLines.length; i++) {
        const l = normalizedLines[i];
        await client.query(
          `INSERT INTO pos_order_items (
             order_id, menu_item_id, item_name_snapshot, item_code_snapshot,
             quantity, unit_price, notes,
             discount_type, discount_value, discount_amount
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, NULL, 0)`,
          [
            posOrderId,
            l.menuItemId,
            l.name,
            l.code,
            l.quantity,
            l.unitPrice,
            l.notes,
          ]
        );
      }

      // OPSI C: BAYAR DI KASIR RESTORAN (PAY_AT_CASHIER)
      if (paymentMethod === 'PAY_AT_CASHIER') {
        const cashierInvoiceNumber = `INV-CSH-${todayStr}-${String(posOrderId).padStart(6, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const dokuIns = await client.query(
          `INSERT INTO doku_payment_transactions (
             property_id,
             pos_order_id,
             reservation_id,
             room_id,
             table_qr_token_id,
             table_number,
             room_number,
             guest_name,
             guest_phone,
             outlet_name,
             bid,
             invoice_number,
             payment_channel,
             pos_payment_method,
             amount,
             status,
             environment,
             created_at,
             updated_at
           ) VALUES (
             $1, $2, NULL, NULL, $3, $4, NULL, $5, $6, $7, $8, $9, 'CASHIER', 'CASHIER', $10, 'WAITING_CASHIER', 'PRODUCTION', NOW(), NOW()
           ) RETURNING *`,
          [
            propertyId,
            posOrderId,
            tableId,
            tableNumber,
            guestName,
            guestPhone,
            `DINE-IN ${tableNumber}`,
            `POS-${String(posOrderId).padStart(6, '0')}`,
            cashierInvoiceNumber,
            pricing.totalAmount,
          ]
        );
        const dokuTx = dokuIns.rows[0];

        await client.query('COMMIT');

        try {
          broadcastEvent(
            'TableOrderCreated',
            {
              property_id: propertyId,
              doku_tx_id: Number(dokuTx.id),
              pos_order_id: posOrderId,
              table_number: tableNumber,
              area_name: tableRow.area_name,
              guest_name: guestName,
              guest_phone: guestPhone,
              total_amount: Math.round(pricing.totalAmount),
              payment_method: 'PAY_AT_CASHIER',
              status: 'WAITING_CASHIER',
              created_at: new Date().toISOString(),
            },
            propertyId
          );
          broadcastEvent(
            'InRoomOrderPaid',
            {
              property_id: propertyId,
              doku_tx_id: Number(dokuTx.id),
              pos_order_id: posOrderId,
              room_number: tableNumber,
              table_number: tableNumber,
              guest_name: guestName,
              amount: Math.round(pricing.totalAmount),
              payment_channel: 'CASHIER',
              payment_status: 'WAITING_CASHIER',
              paid_at: new Date().toISOString(),
            },
            propertyId
          );
        } catch {}

        return res.json({
          status: 'OK',
          data: {
            pos_order_id: posOrderId,
            doku_tx_id: Number(dokuTx.id),
            display_ref: `POS-${String(posOrderId).padStart(6, '0')}`,
            order_number: orderNumber,
            table_number: tableNumber,
            area_name: tableRow.area_name,
            guest_name: guestName,
            guest_phone: guestPhone,
            payment_method: 'PAY_AT_CASHIER',
            total_amount: Math.round(pricing.totalAmount),
            status: 'OPEN',
            message: `Pesanan Anda di ${tableNumber} berhasil dikirim ke Kasir. Silakan lakukan pembayaran di kasir.`,
          },
        });
      }

      // OPSI A: BAYAR SEKARANG VIA DOKU ONLINE (QRIS / E-WALLET)
      const invoiceNumber = `INV-TBL-${todayStr}-${String(posOrderId).padStart(6, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const dokuCfgQ = await client.query(
        `SELECT * FROM property_doku_settings WHERE property_id = $1`,
        [propertyId]
      );
      const dokuCfg = dokuCfgQ.rows[0];
      const envMode = String(dokuCfg?.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';

      const dokuIns = await client.query(
        `INSERT INTO doku_payment_transactions (
           property_id,
           pos_order_id,
           reservation_id,
           room_id,
           table_qr_token_id,
           table_number,
           room_number,
           guest_name,
           guest_phone,
           outlet_name,
           bid,
           invoice_number,
           payment_channel,
           pos_payment_method,
           amount,
           status,
           environment,
           created_at,
           updated_at
         ) VALUES (
           $1, $2, NULL, NULL, $3, $4, NULL, $5, $6, $7, $8, $9, $10, 'QRIS', $11, 'PENDING', $12, NOW(), NOW()
         ) RETURNING *`,
        [
          propertyId,
          posOrderId,
          tableId,
          tableNumber,
          guestName,
          guestPhone,
          `DINE-IN ${tableNumber}`,
          `POS-${String(posOrderId).padStart(6, '0')}`,
          invoiceNumber,
          selectedChannel || 'QRIS',
          pricing.totalAmount,
          envMode,
        ]
      );
      let dokuTx = dokuIns.rows[0];

      await client.query('COMMIT');

      // Panggil DOKU Checkout API jika kredensial ada
      let paymentUrl = '';
      let dokuApiError: string | null = null;
      if (dokuCfg?.client_id && dokuCfg?.secret_key) {
        try {
          const baseUrl =
            envMode === 'PRODUCTION'
              ? 'https://api.doku.com'
              : 'https://api-sandbox.doku.com';
          const requestTarget = '/checkout/v1/payment';

          const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
          const host = req.get('host') || 'localhost';
          const protocol = host.includes('localhost') ? proto : 'https';
          const originUrl = `${protocol}://${host}`;
          const returnUrl = `${originUrl}/order/table/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}&status=done`;

          const enabledChannels: string[] = Array.isArray(dokuCfg.enabled_channels)
            ? dokuCfg.enabled_channels.map((c: any) => String(c || '').trim()).filter(Boolean)
            : [];
          const channelsToTry = [
            ...(selectedChannel ? [selectedChannel] : []),
            ...enabledChannels.filter((c) => c !== selectedChannel),
          ];

          const sanitizedName = sanitizeDokuCustomerName(guestName);
          const sanitizedPhone = sanitizeDokuCustomerPhone(guestPhone);
          const sanitizedCustId = sanitizeDokuCustomerId(tableNumber);

          const callDokuTableCheckout = async (channelsFilter: string[]) => {
            const requestId = crypto.randomUUID();
            const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
            const dokuPayload = {
              order: {
                amount: pricing.totalAmount,
                invoice_number: invoiceNumber,
                currency: 'IDR',
                callback_url: returnUrl,
                callback_url_cancel: returnUrl,
                auto_redirect: true,
              },
              payment: {
                payment_due_date: 60,
                ...(channelsFilter.length > 0 ? { payment_method_types: channelsFilter } : {}),
              },
              customer: {
                id: sanitizedCustId,
                name: sanitizedName,
                phone: sanitizedPhone,
                country: 'ID',
              },
            };

            const bodyString = JSON.stringify(dokuPayload);
            const { signature, digest } = computeDokuSignature({
              clientId: dokuCfg.client_id,
              requestId,
              requestTimestamp,
              requestTarget,
              bodyString,
              secretKey: dokuCfg.secret_key,
            });

            const resp = await fetch(`${baseUrl}${requestTarget}`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Client-Id': dokuCfg.client_id,
                'Request-Id': requestId,
                'Request-Timestamp': requestTimestamp,
                Signature: signature,
                Digest: digest,
              },
              body: bodyString,
            });
            const respJson: any = await resp.json().catch(() => ({}));
            return { resp, respJson, bodyString };
          };

          let dokuAttempt = await callDokuTableCheckout(channelsToTry.length > 0 ? [channelsToTry[0]] : ['QRIS']);
          if (!dokuAttempt.resp.ok) {
            console.warn('[DOKU Table Checkout] First attempt status', dokuAttempt.resp.status, dokuAttempt.respJson, '- retrying without channel filter');
            dokuAttempt = await callDokuTableCheckout([]);
          }

          if (dokuAttempt.resp.ok) {
            paymentUrl = dokuAttempt.respJson?.response?.payment?.url || '';
          } else {
            dokuApiError = dokuAttempt.respJson?.error?.message || `DOKU API Error ${dokuAttempt.resp.status}`;
            console.error('[DOKU Table Checkout Error]', dokuAttempt.resp.status, dokuAttempt.respJson);
          }

          await pool.query(
            `UPDATE doku_payment_transactions
                SET payment_url = $1,
                    raw_request = $2::jsonb,
                    raw_response = $3::jsonb,
                    updated_at = NOW()
              WHERE id = $4`,
            [paymentUrl || null, dokuAttempt.bodyString, JSON.stringify(dokuAttempt.respJson), dokuTx.id]
          );
        } catch (callErr: any) {
          console.error('[DOKU Table Checkout Call Error]:', callErr?.message || callErr);
          dokuApiError = callErr?.message || 'Gagal menghubungi payment gateway DOKU';
        }
      }

      try {
        broadcastEvent(
          'TableOrderCreated',
          {
            property_id: propertyId,
            pos_order_id: posOrderId,
            doku_tx_id: Number(dokuTx.id),
            table_number: tableNumber,
            area_name: tableRow.area_name,
            guest_name: guestName,
            guest_phone: guestPhone,
            total_amount: Math.round(pricing.totalAmount),
            payment_method: 'DOKU_ONLINE',
            created_at: new Date().toISOString(),
          },
          propertyId
        );
      } catch {}

      return res.json({
        status: 'OK',
        data: {
          doku_tx_id: Number(dokuTx.id),
          invoice_number: invoiceNumber,
          pos_order_id: posOrderId,
          display_ref: `POS-${String(posOrderId).padStart(6, '0')}`,
          table_number: tableNumber,
          area_name: tableRow.area_name,
          guest_name: guestName,
          guest_phone: guestPhone,
          total_amount: Math.round(pricing.totalAmount),
          payment_method: 'DOKU_ONLINE',
          payment_channel: selectedChannel || 'QRIS',
          payment_url: paymentUrl || null,
          doku_api_error: dokuApiError,
        },
      });
    } catch (err: any) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal membuat pesanan meja' });
    } finally {
      client.release();
    }
  });

  // ── PUBLIC 11: GET /api/public/table-order/order-status/:posOrderId ────────
  router.get('/table-order/order-status/:posOrderId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const posOrderId = parsePositiveInt(req.params.posOrderId);
      if (!posOrderId) {
        return res.status(400).json({ status: 'ERROR', message: 'posOrderId tidak valid' });
      }
      const preQ = await pool.query(
        `SELECT property_id, status FROM pos_orders WHERE id = $1 LIMIT 1`,
        [posOrderId]
      );
      if ((preQ.rowCount ?? 0) > 0 && String(preQ.rows[0].status || 'OPEN').toUpperCase() === 'OPEN') {
        await syncPendingDokuTransactions(
          pool,
          Number(preQ.rows[0].property_id),
          broadcastEvent
        ).catch(() => {});
      }
      const q = await pool.query(
        `SELECT po.id,
                po.property_id,
                po.order_number,
                po.table_number,
                po.guest_name,
                po.guest_phone,
                po.notes,
                po.status,
                po.total_amount,
                po.service_amount,
                po.tax_amount,
                po.service_charge_percent_snapshot,
                po.tax_percent_snapshot,
                po.created_at,
                p.name AS property_name,
                p.address AS property_address,
                p.phone AS property_phone,
                COALESCE(
                  (
                    SELECT json_agg(
                      json_build_object(
                        'name', poi.item_name_snapshot,
                        'quantity', poi.quantity,
                        'unit_price', ROUND(COALESCE(poi.unit_price, 0)),
                        'subtotal', ROUND(COALESCE(poi.quantity * poi.unit_price - COALESCE(poi.discount_amount, 0), 0)),
                        'notes', poi.notes
                      ) ORDER BY poi.id ASC
                    )
                    FROM pos_order_items poi
                    WHERE poi.order_id = po.id
                  ),
                  '[]'::json
                ) AS items
           FROM pos_orders po
           JOIN properties p ON p.id = po.property_id
          WHERE po.id = $1
          LIMIT 1`,
        [posOrderId]
      );
      if ((q.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
      }
      const r = q.rows[0];
      return res.json({
        status: 'OK',
        data: {
          pos_order_id: Number(r.id),
          order_number: r.order_number,
          display_ref: `POS-${String(r.id).padStart(6, '0')}`,
          table_number: r.table_number,
          guest_name: r.guest_name,
          guest_phone: r.guest_phone,
          notes: r.notes,
          status: r.status,
          total_amount: Math.round(Number(r.total_amount || 0)),
          service_amount: Math.round(Number(r.service_amount || 0)),
          tax_amount: Math.round(Number(r.tax_amount || 0)),
          service_charge_percent: Number(r.service_charge_percent_snapshot || 0),
          tax_percent: Number(r.tax_percent_snapshot || 0),
          created_at: r.created_at,
          property_name: r.property_name,
          property_address: r.property_address,
          property_phone: r.property_phone,
          items: r.items,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal memuat status pesanan' });
    }
  });

  // ── PUBLIC 12: POST /api/public/table-order/cancel/:posOrderId ────────────
  router.post('/table-order/cancel/:posOrderId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const posOrderId = parsePositiveInt(req.params.posOrderId);
      const qrToken = String(req.body?.qr_token || '').trim();
      if (!posOrderId || !qrToken) {
        return res.status(400).json({ status: 'ERROR', message: 'ID pesanan atau token QR tidak valid' });
      }

      const tokenRes = await pool.query(
        `SELECT property_id, table_number, is_active FROM table_qr_tokens WHERE qr_token = $1 LIMIT 1`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'QR Meja tidak ditemukan' });
      }
      if (tokenRes.rows[0].is_active === false) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'TABLE_INACTIVE',
          message: `Meja ${tokenRes.rows[0].table_number} saat ini sedang dinonaktifkan.`,
        });
      }
      const propertyId = Number(tokenRes.rows[0].property_id);
      const tableNumber = String(tokenRes.rows[0].table_number);

      const orderRes = await pool.query(
        `SELECT id, status, table_number FROM pos_orders WHERE id = $1 AND property_id = $2 LIMIT 1`,
        [posOrderId, propertyId]
      );
      if ((orderRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
      }
      const orderRow = orderRes.rows[0];
      if (
        orderRow.table_number &&
        String(orderRow.table_number).trim().toLowerCase() !== tableNumber.trim().toLowerCase()
      ) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN_ORDER_TABLE_MISMATCH',
          message: 'Akses ditolak: Pesanan ini bukan milik meja Anda.',
        });
      }
      if (String(orderRow.status).toUpperCase() === 'PAID') {
        return res.status(409).json({
          status: 'ERROR',
          message: 'Pesanan yang sudah dibayar lunas tidak dapat dibatalkan dari halaman ini.',
        });
      }

      await pool.query(
        `UPDATE pos_orders SET status = 'VOIDED', updated_at = NOW() WHERE id = $1 AND property_id = $2`,
        [posOrderId, propertyId]
      );
      await pool.query(
        `UPDATE doku_payment_transactions SET status = 'EXPIRED', updated_at = NOW() WHERE pos_order_id = $1 AND property_id = $2`,
        [posOrderId, propertyId]
      );

      try {
        broadcastEvent(
          'PosOrderCreated',
          {
            order_id: posOrderId,
            table_number: tableNumber,
            source: 'TABLE_ORDER_CANCELLED',
            status: 'VOIDED',
          },
          propertyId
        );
      } catch {}

      return res.json({
        status: 'OK',
        message: `Pesanan POS-${String(posOrderId).padStart(6, '0')} berhasil dibatalkan.`,
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal membatalkan pesanan meja' });
    }
  });

  // ── PUBLIC 13: POST /api/public/table-order/resume-pay/:posOrderId ────────
  router.post('/table-order/resume-pay/:posOrderId', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const posOrderId = parsePositiveInt(req.params.posOrderId);
      const qrToken = String(req.body?.qr_token || '').trim();
      if (!posOrderId || !qrToken) {
        return res.status(400).json({ status: 'ERROR', message: 'ID pesanan atau token QR tidak valid' });
      }

      const tokenRes = await pool.query(
        `SELECT property_id, table_number, area_name, is_active FROM table_qr_tokens WHERE qr_token = $1 LIMIT 1`,
        [qrToken]
      );
      if ((tokenRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'QR Meja tidak ditemukan' });
      }
      if (tokenRes.rows[0].is_active === false) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'TABLE_INACTIVE',
          message: `Meja ${tokenRes.rows[0].table_number} saat ini sedang dinonaktifkan.`,
        });
      }
      const propertyId = Number(tokenRes.rows[0].property_id);
      const tableNumber = String(tokenRes.rows[0].table_number);

      const orderRes = await pool.query(
        `SELECT id, status, total_amount, guest_name, guest_phone, table_number
           FROM pos_orders
          WHERE id = $1 AND property_id = $2
          LIMIT 1`,
        [posOrderId, propertyId]
      );
      if ((orderRes.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', message: 'Pesanan tidak ditemukan' });
      }
      const orderRow = orderRes.rows[0];
      if (
        orderRow.table_number &&
        String(orderRow.table_number).trim().toLowerCase() !== tableNumber.trim().toLowerCase()
      ) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN_ORDER_TABLE_MISMATCH',
          message: 'Akses ditolak: Pesanan ini bukan milik meja Anda.',
        });
      }
      if (String(orderRow.status).toUpperCase() === 'PAID') {
        return res.status(409).json({ status: 'ERROR', message: 'Pesanan ini sudah lunas' });
      }

      const dokuCfgQ = await pool.query(
        `SELECT * FROM property_doku_settings WHERE property_id = $1`,
        [propertyId]
      );
      const dokuCfg = dokuCfgQ.rows[0];
      const envMode = String(dokuCfg?.environment || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');

      const existingTxQ = await pool.query(
        `SELECT * FROM doku_payment_transactions WHERE pos_order_id = $1 AND property_id = $2 ORDER BY id DESC LIMIT 1`,
        [posOrderId, propertyId]
      );
      let dokuTx = existingTxQ.rows[0];

      // Jika transaksi sudah ada, cek dulu apakah salah satu invoice-nya sudah SUCCESS di DOKU,
      // atau jika link pembayaran DOKU masih aktif (< 50 menit), gunakan kembali tanpa menimpa invoice_number!
      if (dokuTx) {
        if (dokuCfg && dokuCfg.client_id && dokuCfg.secret_key) {
          const candidates = collectCandidateDokuInvoices(dokuTx);
          for (const candInv of candidates) {
            try {
              const check = await queryDokuInvoiceStatus(dokuCfg, candInv, dokuTx.payment_channel);
              if (check.ok && check.txStatus === 'SUCCESS') {
                await promoteMatchedDokuInvoice(pool, Number(dokuTx.id), dokuTx.invoice_number, candInv);
                await settleDokuTransactionToPos(pool, {
                  dokuTxId: Number(dokuTx.id),
                  paymentChannel: check.channelId,
                  webhookPayload: check.statusJson,
                  actorName: 'DOKU Table Resume Sync',
                  broadcastEvent,
                });
                return res.json({
                  status: 'OK',
                  data: {
                    doku_tx_id: Number(dokuTx.id),
                    pos_order_id: posOrderId,
                    invoice_number: candInv,
                    already_paid: true,
                    payment_url: null,
                    doku_api_error: null,
                  },
                });
              }
            } catch {}
          }
        }

        const existingUrl = dokuTx.payment_url && String(dokuTx.payment_url).includes('doku.com') ? String(dokuTx.payment_url) : null;
        const txAgeMs = Date.now() - new Date(dokuTx.updated_at || dokuTx.created_at || Date.now()).getTime();
        if (
          existingUrl &&
          String(dokuTx.status || '').toUpperCase() === 'PENDING' &&
          txAgeMs >= 0 &&
          txAgeMs < 50 * 60 * 1000
        ) {
          return res.json({
            status: 'OK',
            data: {
              doku_tx_id: Number(dokuTx.id),
              pos_order_id: posOrderId,
              invoice_number: dokuTx.invoice_number,
              payment_url: existingUrl,
              doku_api_error: null,
            },
          });
        }
      }

      const invoiceNumber = `INV-TBL-${todayStr}-${String(posOrderId).padStart(6, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      if (!dokuTx) {
        const ins = await pool.query(
          `INSERT INTO doku_payment_transactions (
             property_id, pos_order_id, reservation_id, room_id, table_qr_token_id, table_number, room_number,
             guest_name, guest_phone, outlet_name, bid, invoice_number, payment_channel,
             pos_payment_method, amount, status, environment, created_at, updated_at
           ) VALUES (
             $1, $2, NULL, NULL, (SELECT id FROM table_qr_tokens WHERE qr_token = $3 LIMIT 1), $4, NULL,
             $5, $6, $7, $8, $9, 'QRIS', 'QRIS', $10, 'PENDING', $11, NOW(), NOW()
           ) RETURNING *`,
          [
            propertyId,
            posOrderId,
            qrToken,
            tableNumber,
            orderRow.guest_name,
            orderRow.guest_phone,
            `DINE-IN ${tableNumber}`,
            `POS-${String(posOrderId).padStart(6, '0')}`,
            invoiceNumber,
            orderRow.total_amount,
            envMode,
          ]
        );
        dokuTx = ins.rows[0];
      } else {
        const upd = await pool.query(
          `UPDATE doku_payment_transactions
              SET previous_invoices = CASE
                    WHEN invoice_number IS NOT NULL
                     AND invoice_number <> $1
                     AND NOT (COALESCE(previous_invoices, '[]'::jsonb) ? invoice_number)
                    THEN COALESCE(previous_invoices, '[]'::jsonb) || to_jsonb(invoice_number::text)
                    ELSE COALESCE(previous_invoices, '[]'::jsonb)
                  END,
                  invoice_number = $1,
                  environment = $2,
                  payment_channel = 'QRIS',
                  room_number = NULL,
                  status = 'PENDING',
                  updated_at = NOW()
            WHERE id = $3 RETURNING *`,
          [invoiceNumber, envMode, dokuTx.id]
        );
        dokuTx = upd.rows[0];
      }

      let paymentUrl = dokuTx?.payment_url && dokuTx.payment_url.includes('doku.com') ? dokuTx.payment_url : null;
      let dokuApiError: string | null = null;

      if (dokuCfg?.client_id && dokuCfg?.secret_key) {
        try {
          const baseUrl = envMode === 'PRODUCTION' ? 'https://api.doku.com' : 'https://api-sandbox.doku.com';
          const requestTarget = '/checkout/v1/payment';
          const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
          const host = req.get('host') || 'localhost';
          const protocol = host.includes('localhost') ? proto : 'https';
          const originUrl = `${protocol}://${host}`;
          const returnUrl = `${originUrl}/order/table/${encodeURIComponent(qrToken)}?doku_tx_id=${dokuTx.id}&status=done`;

          const sanitizedName = sanitizeDokuCustomerName(orderRow.guest_name, `Tamu Meja ${tableNumber}`);
          const sanitizedPhone = sanitizeDokuCustomerPhone(orderRow.guest_phone);
          const sanitizedCustId = sanitizeDokuCustomerId(tableNumber);

          const callDokuResume = async (channelsFilter: string[]) => {
            const requestId = crypto.randomUUID();
            const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
            const dokuPayload = {
              order: {
                amount: orderRow.total_amount,
                invoice_number: invoiceNumber,
                currency: 'IDR',
                callback_url: returnUrl,
                callback_url_cancel: returnUrl,
                auto_redirect: true,
              },
              payment: {
                payment_due_date: 60,
                ...(channelsFilter.length > 0 ? { payment_method_types: channelsFilter } : {}),
              },
              customer: {
                id: sanitizedCustId,
                name: sanitizedName,
                phone: sanitizedPhone,
                country: 'ID',
              },
            };
            const bodyString = JSON.stringify(dokuPayload);
            const { signature, digest } = computeDokuSignature({
              clientId: dokuCfg.client_id,
              requestId,
              requestTimestamp,
              requestTarget,
              bodyString,
              secretKey: dokuCfg.secret_key,
            });
            const resp = await fetch(`${baseUrl}${requestTarget}`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Client-Id': dokuCfg.client_id,
                'Request-Id': requestId,
                'Request-Timestamp': requestTimestamp,
                Signature: signature,
                Digest: digest,
              },
              body: bodyString,
            });
            const respJson: any = await resp.json().catch(() => ({}));
            return { resp, respJson, bodyString };
          };

          let dokuAttempt = await callDokuResume(['QRIS']);
          if (!dokuAttempt.resp.ok) {
            dokuAttempt = await callDokuResume([]);
          }
          if (dokuAttempt.resp.ok) {
            paymentUrl = dokuAttempt.respJson?.response?.payment?.url || '';
          } else {
            dokuApiError = dokuAttempt.respJson?.error?.message || `DOKU API Error ${dokuAttempt.resp.status}`;
          }

          await pool.query(
            `UPDATE doku_payment_transactions
                SET payment_url = $1, raw_request = $2::jsonb, raw_response = $3::jsonb, updated_at = NOW()
              WHERE id = $4`,
            [paymentUrl || null, dokuAttempt.bodyString, JSON.stringify(dokuAttempt.respJson), dokuTx.id]
          );
        } catch (callErr: any) {
          dokuApiError = callErr?.message || 'Gagal memproses pembayaran DOKU';
        }
      }

      return res.json({
        status: 'OK',
        data: {
          doku_tx_id: Number(dokuTx.id),
          pos_order_id: posOrderId,
          invoice_number: invoiceNumber,
          payment_url: paymentUrl || null,
          doku_api_error: dokuApiError,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal memproses pembayaran pesanan' });
    }
  });

  // ── WEBHOOK DOKU: GET & POST /api/webhooks/doku/pos ───────────────────────
  router.get('/doku/pos', (_req: Request, res: Response) => {
    return res.status(200).json({ status: 'OK', result: 'SUCCESS', message: 'DOKU Webhook Endpoint Ready' });
  });

  router.post('/doku/pos', async (req: Request, res: Response) => {
    try {
      await ensureDokuSchema(pool);
      const payload = req.body || {};
      const invoiceNumber = String(
        payload?.order?.invoice_number ||
        payload?.invoice_number ||
        payload?.TRANSIDMERCHANT ||
        ''
      ).trim();

      // Jika DOKU Backoffice melakukan Test Ping saat menyimpan Notify URL (tanpa invoice_number),
      // wajib merespons HTTP 200 OK agar verifikasi URL di dashboard DOKU berhasil.
      if (!invoiceNumber) {
        return res.status(200).json({ status: 'OK', result: 'SUCCESS', message: 'Webhook verification ping OK' });
      }

      let txQ = await pool.query(
        `SELECT * FROM doku_payment_transactions
          WHERE invoice_number = $1
             OR COALESCE(previous_invoices, '[]'::jsonb) ? $1
          LIMIT 1`,
        [invoiceNumber]
      );
      if ((txQ.rowCount ?? 0) === 0) {
        const matchOrder = /^INV-(?:OAK|TBL|CSH)-\d{8}-0*(\d+)-[A-Z0-9]+$/i.exec(invoiceNumber);
        const extractedPosOrderId = matchOrder ? parsePositiveInt(matchOrder[1]) : null;
        if (extractedPosOrderId) {
          txQ = await pool.query(
            `SELECT * FROM doku_payment_transactions WHERE pos_order_id = $1 ORDER BY id DESC LIMIT 1`,
            [extractedPosOrderId]
          );
        }
      }
      if ((txQ.rowCount ?? 0) === 0) {
        return res.status(200).json({ status: 'OK', result: 'SUCCESS', message: 'Invoice verification ping OK' });
      }
      const dokuTx = txQ.rows[0];
      if (String(dokuTx.status).toUpperCase() === 'SUCCESS') {
        return res.status(200).json({ status: 'OK', result: 'SUCCESS', message: 'Already settled' });
      }

      // Verifikasi signature HMAC-SHA256 DOKU atau konfirmasi langsung ke DOKU Order Status API
      const verification = await verifyDokuWebhookOrRemoteStatus(pool, dokuTx, req);
      if (!verification.verified) {
        return res.status(401).json({
          status: 'ERROR',
          code: 'UNAUTHORIZED_WEBHOOK',
          message: 'Signature notifikasi atau status transaksi DOKU tidak terverifikasi.',
        });
      }

      const verifiedStatus = verification.status;
      const channel = verification.channel || dokuTx.payment_channel || 'QRIS';

      // Hanya lunasi jika status terverifikasi eksplisit SUCCESS
      if (verifiedStatus === 'SUCCESS') {
        await promoteMatchedDokuInvoice(
          pool,
          Number(dokuTx.id),
          dokuTx.invoice_number,
          verification.matchedInvoice || invoiceNumber
        );
        await settleDokuTransactionToPos(pool, {
          dokuTxId: Number(dokuTx.id),
          paymentChannel: channel,
          webhookPayload: verification.payload || payload,
          actorName: 'DOKU Webhook',
          broadcastEvent,
        });
      } else if (verifiedStatus === 'FAILED' || verifiedStatus === 'EXPIRED') {
        await pool.query(
          `UPDATE doku_payment_transactions
              SET status = $1,
                  webhook_payload = $2::jsonb,
                  updated_at = NOW()
            WHERE id = $3`,
          [verifiedStatus, JSON.stringify(verification.payload || payload), dokuTx.id]
        );
      }

      return res.status(200).json({ status: 'OK', result: 'SUCCESS', message: 'Notification received' });
    } catch (err: any) {
      console.error('[DOKU Webhook Error]:', err?.message || err);
      return res.status(200).json({ status: 'OK', result: 'SUCCESS' });
    }
  });

  return router;
}
