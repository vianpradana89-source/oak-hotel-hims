import { Router } from 'express';
import type { Pool } from 'pg';
import {
  addLoyaltyLedgerEntry,
  addReservationGuest,
  archiveGuest,
  bulkImportGuests,
  checkGuestDuplicates,
  createGuest,
  deleteGuest,
  deleteReservationGuest,
  getCrmSummary,
  getDuplicateCandidates,
  getGuestById,
  getPropertyLoyaltySettings,
  httpError,
  listLoyaltyLedger,
  listReservationGuests,
  matchGuest,
  mergeGuests,
  parsePropertyId,
  redeemPointsForReservation,
  restoreGuest,
  searchGuests,
  syncGuestLoyaltyVipTiers,
  updateGuest,
  updatePropertyLoyaltySettings,
  updateReservationGuest
} from './guestService';
import { omitIdentityStorageKey } from '../identity/identityDocumentStorageService';
import { sendWhatsAppMessageViaGateway, triggerAutoCheckinWelcomeIfEnabled } from './waGatewayService';

function getCorrelationId(req: any): string {
  return String(
    (req.headers && req.headers['x-correlation-id']) ||
    req.headers?.['X-Correlation-Id'] ||
    `CORR-${Date.now()}`
  );
}

function handleRouterError(err: any, res: any) {
  const statusCode = Number(err?.statusCode || (err?.status && typeof err.status === 'number' ? err.status : 500));
  const code = err?.code || 'INTERNAL_ERROR';
  const message = String(err?.message || err || 'unknown error');
  return res.status(statusCode).json({
    status: statusCode >= 500 ? 'ERROR' : (statusCode >= 400 && statusCode < 500 ? 'FAIL' : 'ERROR'),
    code,
    message
  });
}

export function createGuestsRouter(pool: Pool) {
  const router = Router();

  // GET /api/guests/crm-summary?property_id=X&hotel_date=YYYY-MM-DD&demographics_month=YYYY-MM
  router.get('/crm-summary', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const hotelDate = typeof req.query.hotel_date === 'string' ? req.query.hotel_date : undefined;
      const demographicsMonth = typeof req.query.demographics_month === 'string' ? req.query.demographics_month : undefined;
      const summary = await getCrmSummary(pool, propertyId, hotelDate, demographicsMonth);
      return res.json({
        status: 'SUCCESS',
        data: summary
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/bulk-import
  router.post('/bulk-import', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);
      const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
        ? Number(req.user.id)
        : null;
      const result = await bulkImportGuests(
        pool,
        {
          property_id: propertyId,
          mode: req.body?.mode === 'commit' ? 'commit' : 'preview',
          rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
          created_by: req.user?.full_name || req.user?.username || 'Import CRM',
        },
        correlationId,
        actorUserId
      );
      return res.json({
        status: 'SUCCESS',
        data: result,
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // GET /api/guests/duplicate-candidates?property_id=X
  router.get('/duplicate-candidates', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const clusters = await getDuplicateCandidates(pool, propertyId);
      return res.json({
        status: 'SUCCESS',
        data: clusters
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/duplicate-check
  router.post('/duplicate-check', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const result = await checkGuestDuplicates(pool, {
        property_id: propertyId,
        phone: req.body?.phone,
        nik: req.body?.nik || req.body?.identity_number,
        email: req.body?.email,
        name: req.body?.name || req.body?.full_name,
        birth_date: req.body?.birth_date,
        exclude_guest_id: req.body?.exclude_guest_id ? Number(req.body.exclude_guest_id) : null
      });
      return res.json({
        status: 'SUCCESS',
        data: result
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // GET /api/guests/search?property_id=X&q=... (convenience alias for quick booking autocomplete)
  router.get('/search', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const search = typeof req.query.q === 'string' ? req.query.q : (typeof req.query.search === 'string' ? req.query.search : undefined);
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 20;
      const offset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
      const includeArchived = req.query.include_archived === 'true';

      const result = await searchGuests(pool, propertyId, search, limit, offset, undefined, includeArchived);
      return res.json({
        status: 'OK',
        success: true,
        data: result.guests,
        meta: {
          total: result.total,
          limit: Math.max(1, Math.min(limit, 100)),
          offset: Math.max(0, offset)
        }
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/merge
  router.post('/merge', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);
      const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
        ? Number(req.user.id)
        : null;
      const result = await mergeGuests(
        pool,
        {
          property_id: propertyId,
          primary_guest_id: Number(req.body?.primary_guest_id),
          duplicate_guest_ids: Array.isArray(req.body?.duplicate_guest_ids) ? req.body.duplicate_guest_ids : [],
          actor_name: req.user?.full_name || req.user?.username || null
        },
        correlationId,
        actorUserId
      );
      return res.json({
        status: 'SUCCESS',
        data: result
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // GET /api/guests/loyalty-ledger?property_id=X&guest_id=Y
  router.get('/loyalty-ledger', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const guestId = req.query.guest_id ? Number(req.query.guest_id) : undefined;
      const entries = await listLoyaltyLedger(pool, propertyId, guestId);
      return res.json({
        status: 'SUCCESS',
        data: entries
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/loyalty-ledger
  router.post('/loyalty-ledger', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);
      const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
        ? Number(req.user.id)
        : null;
      const entry = await addLoyaltyLedgerEntry(
        pool,
        {
          property_id: propertyId,
          guest_id: Number(req.body?.guest_id),
          entry_type: req.body?.entry_type,
          points: Number(req.body?.points),
          description: String(req.body?.description || ''),
          reference_no: req.body?.reference_no || null,
          created_by: req.user?.full_name || req.user?.username || req.body?.created_by || 'Front Office'
        },
        correlationId,
        actorUserId
      );
      return res.status(201).json({
        status: 'SUCCESS',
        data: entry
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // GET /api/guests/loyalty-settings?property_id=X
  router.get('/loyalty-settings', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const settings = await getPropertyLoyaltySettings(pool, propertyId);
      return res.json({
        status: 'SUCCESS',
        data: settings
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // PUT /api/guests/loyalty-settings
  router.put('/loyalty-settings', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id ?? req.query?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);
      const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
        ? Number(req.user.id)
        : null;
      const settings = await updatePropertyLoyaltySettings(pool, propertyId, req.body || {}, correlationId, actorUserId);
      return res.json({
        status: 'SUCCESS',
        data: settings
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/communications/log-review-chat
  router.post('/communications/log-review-chat', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id || req.query?.property_id || 1, 'property_id');
      const reservationId = req.body?.reservation_id ? Number(req.body.reservation_id) : null;
      const guestId = req.body?.guest_id ? Number(req.body.guest_id) : null;
      const guestName = String(req.body?.guest_name || 'Tamu');
      const destination = String(req.body?.destination || '');
      const channelType = req.body?.channel_type === 'OTA' ? 'OTA' : 'DIRECT';
      const platformName = String(req.body?.platform_name || (channelType === 'OTA' ? 'OTA' : 'Google Maps'));
      const message = String(req.body?.message || '');
      const actorName = req.user?.full_name || req.user?.username || req.body?.actor_name || 'Front Office';
      const actorRole = req.user?.role || 'STAFF';

      const insertRes = await pool.query(
        `INSERT INTO guest_communication_logs (
           property_id, guest_id, guest_name_snapshot, destination_snapshot,
           reservation_id, channel, scope, category, message_snapshot,
           status, initiated_by_name_snapshot, initiated_by_role_snapshot,
           metadata, initiated_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, 'WHATSAPP', 'POST_STAY', 'POST_STAY', $6,
           'OPENED_WHATSAPP', $7, $8,
           $9::jsonb, CURRENT_TIMESTAMP
         ) RETURNING *`,
        [
          propertyId,
          guestId,
          guestName,
          destination,
          reservationId,
          message,
          actorName,
          actorRole,
          JSON.stringify({
            review_channel: channelType,
            platform_name: platformName,
            manual_chat: true,
          }),
        ]
      );

      return res.json({
        status: 'SUCCESS',
        data: insertRes.rows[0],
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/communications/test-wa-gateway
  router.post('/communications/test-wa-gateway', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id || req.query?.property_id || 1, 'property_id');
      const targetPhone = String(req.body?.phone || '');
      const customMessage = String(req.body?.message || 'Tes pesan gateway WhatsApp dari OAK Lawang HIMS.');
      const provider = req.body?.provider === 'META_API' ? 'META_API' : 'FONNTE';
      const token = String(req.body?.token || '');

      const result = await sendWhatsAppMessageViaGateway(provider, token, targetPhone, customMessage);
      if (!result.success) {
        return res.status(400).json({
          status: 'ERROR',
          message: result.statusText || 'Gagal mengirim pesan uji coba WhatsApp Gateway.',
          data: result,
        });
      }
      return res.json({
        status: 'SUCCESS',
        data: result,
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/communications/catchup-checkin-welcome
  router.post('/communications/catchup-checkin-welcome', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id || req.query?.property_id || 1, 'property_id');
      
      const candidateRes = await pool.query(
        `SELECT
           r.id AS reservation_id,
           r.booking_id,
           rm.room_number,
           COALESCE(NULLIF(BTRIM(g.full_name), ''), NULLIF(BTRIM(r.guest_name), ''), 'Tamu') AS guest_name,
           COALESCE(
             NULLIF(BTRIM(g.phone), ''),
             NULLIF(BTRIM(r.guest_phone), ''),
             NULLIF(BTRIM(r.booker_phone), ''),
             NULLIF(BTRIM(b.booker_phone), '')
           ) AS phone
         FROM reservations r
         JOIN bookings b ON r.booking_id = b.id
         JOIN rooms rm ON r.room_id = rm.id
         LEFT JOIN LATERAL (
           SELECT g_sub.full_name, g_sub.phone
           FROM reservation_guests rg
           JOIN guests g_sub ON rg.guest_id = g_sub.id
           WHERE rg.reservation_id = r.id
           ORDER BY CASE WHEN rg.role = 'PRIMARY_GUEST' THEN 1 WHEN rg.role = 'BOOKER' THEN 2 ELSE 3 END, rg.id ASC
           LIMIT 1
         ) g ON true
         WHERE b.property_id = $1
           AND r.status = 'CHECKED_IN'
           AND r.check_in::date = CURRENT_DATE
           AND NOT EXISTS (
             SELECT 1 FROM guest_communication_logs gcl
             WHERE (gcl.scope = 'CHECKIN_WELCOME' OR gcl.category = 'CHECKIN_WELCOME')
               AND (
                 gcl.reservation_id = r.id
                 OR (
                   (gcl.metadata->>'booking_id')::text = r.booking_id::text
                   AND REGEXP_REPLACE(REGEXP_REPLACE(COALESCE(gcl.destination_snapshot, ''), '\\D', '', 'g'), '^0', '62') =
                       REGEXP_REPLACE(REGEXP_REPLACE(COALESCE(g.phone, r.guest_phone, r.booker_phone, b.booker_phone, ''), '\\D', '', 'g'), '^0', '62')
                 )
               )
           )
         ORDER BY r.id ASC`,
        [propertyId]
      );

      const triggered: any[] = [];
      const skipped: any[] = [];

      for (const row of candidateRes.rows) {
        if (!row.phone) {
          skipped.push({ ...row, reason: 'NO_PHONE' });
          continue;
        }
        await triggerAutoCheckinWelcomeIfEnabled(pool, propertyId, row.reservation_id);
        triggered.push(row);
      }

      return res.json({
        status: 'SUCCESS',
        data: {
          total_candidates: candidateRes.rows.length,
          triggered_count: triggered.length,
          triggered,
          skipped,
        }
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/redeem-reservation-points
  router.post('/redeem-reservation-points', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);
      const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
        ? Number(req.user.id)
        : null;
      const result = await redeemPointsForReservation(
        pool,
        {
          property_id: propertyId,
          reservation_id: Number(req.body?.reservation_id),
          guest_id: Number(req.body?.guest_id),
          points_to_redeem: Number(req.body?.points_to_redeem),
          created_by: req.user?.full_name || req.user?.username || req.body?.created_by || 'Front Office'
        },
        correlationId,
        actorUserId
      );
      return res.json({
        status: 'SUCCESS',
        data: result
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/loyalty-sync-vip
  router.post('/loyalty-sync-vip', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);
      const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
        ? Number(req.user.id)
        : null;
      const result = await syncGuestLoyaltyVipTiers(pool, propertyId, correlationId, actorUserId);
      return res.json({
        status: 'SUCCESS',
        data: result
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // GET /api/guests?property_id=X&search=...&limit=...&offset=...&vip_status=...&segment=...&sort_by=...
  router.get('/', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const search = typeof req.query.search === 'string' ? req.query.search : (typeof req.query.q === 'string' ? req.query.q : undefined);
      const vipStatus = typeof req.query.vip_status === 'string' ? req.query.vip_status : undefined;
      const segment = typeof req.query.segment === 'string' ? req.query.segment : undefined;
      const sortBy = typeof req.query.sort_by === 'string' ? req.query.sort_by : (typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined);
      const religion = typeof req.query.religion === 'string' ? req.query.religion : undefined;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 30;
      const offset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
      const includeArchived = req.query.include_archived === 'true';

      const result = await searchGuests(pool, propertyId, search, limit, offset, vipStatus, includeArchived, segment, sortBy, religion);
      const safeLimit = Math.max(1, Math.min(limit, 2000));
      const safeOffset = Math.max(0, offset);
      return res.json({
        status: 'SUCCESS',
        data: result.guests,
        meta: {
          total: result.total,
          limit: safeLimit,
          offset: safeOffset,
          page: Math.floor(safeOffset / safeLimit) + 1,
          total_pages: Math.max(1, Math.ceil(result.total / safeLimit))
        }
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/match
  router.post('/match', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const result = await matchGuest(pool, propertyId, {
        name: req.body?.name,
        phone: req.body?.phone,
        email: req.body?.email
      });
      return res.json({
        status: 'SUCCESS',
        data: result
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests
  router.post('/', async (req: any, res: any) => {
    try {
      const correlationId = getCorrelationId(req);
      const guest = await createGuest(pool, req.body || {}, correlationId);
      return res.status(201).json({
        status: 'SUCCESS',
        data: omitIdentityStorageKey(guest)
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // GET /api/guests/:id?property_id=X
  router.get('/:id', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const guestId = Number(req.params.id);
      if (!Number.isInteger(guestId) || guestId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid guest id');
      }

      const guest = await getGuestById(pool, guestId, propertyId);
      return res.json({
        status: 'SUCCESS',
        data: omitIdentityStorageKey(guest)
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // PATCH /api/guests/:id
  router.patch('/:id', async (req: any, res: any) => {
    try {
      const guestId = Number(req.params.id);
      if (!Number.isInteger(guestId) || guestId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid guest id');
      }
      const correlationId = getCorrelationId(req);
      const guest = await updateGuest(pool, guestId, req.body || {}, correlationId);
      return res.json({
        status: 'SUCCESS',
        data: omitIdentityStorageKey(guest)
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/:id/archive
  router.post('/:id/archive', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id || req.query.property_id, 'property_id');
      const guestId = Number(req.params.id);
      if (!Number.isInteger(guestId) || guestId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid guest id');
      }
      const correlationId = getCorrelationId(req);
      const guest = await archiveGuest(pool, guestId, propertyId, correlationId);
      return res.json({
        status: 'SUCCESS',
        data: guest
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // POST /api/guests/:id/restore
  router.post('/:id/restore', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.body?.property_id || req.query.property_id, 'property_id');
      const guestId = Number(req.params.id);
      if (!Number.isInteger(guestId) || guestId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid guest id');
      }
      const correlationId = getCorrelationId(req);
      const guest = await restoreGuest(pool, guestId, propertyId, correlationId);
      return res.json({
        status: 'SUCCESS',
        data: guest
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // DELETE /api/guests/:id
  router.delete('/:id', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id || req.body?.property_id, 'property_id');
      const guestId = Number(req.params.id);
      if (!Number.isInteger(guestId) || guestId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid guest id');
      }
      const correlationId = getCorrelationId(req);
      const result = await deleteGuest(pool, guestId, propertyId, correlationId);
      return res.json({
        status: 'SUCCESS',
        data: result
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  return router;
}

export function createReservationGuestsRouter(pool: Pool) {
  const router = Router({ mergeParams: true });

  // GET /api/reservations/:id/guests?property_id=X
  router.get('/:id/guests', async (req: any, res: any) => {
    try {
      const propertyId = parsePropertyId(req.query.property_id, 'property_id');
      const reservationId = Number(req.params.id);
      if (!Number.isInteger(reservationId) || reservationId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid reservation id');
      }

      const guests = await listReservationGuests(pool, reservationId, propertyId);
      return res.json({
        status: 'SUCCESS',
        data: guests
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

   // POST /api/reservations/:id/guests
   router.post('/:id/guests', async (req: any, res: any) => {
     try {
       const reservationId = Number(req.params.id);
       if (!Number.isInteger(reservationId) || reservationId <= 0) {
         throw httpError(400, 'VALIDATION_ERROR', 'invalid reservation id');
       }
       const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
       const correlationId = getCorrelationId(req);
       const actorUserId = (req.user?.id && Number.isFinite(Number(req.user.id)) && Number(req.user.id) > 0)
         ? Number(req.user.id)
         : null;

       const relation = await addReservationGuest(pool, reservationId, propertyId, req.body || {}, correlationId, actorUserId);
      return res.status(201).json({
        status: 'SUCCESS',
        data: relation
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // PATCH /api/reservations/:id/guests/:relationId
  router.patch('/:id/guests/:relationId', async (req: any, res: any) => {
    try {
      const reservationId = Number(req.params.id);
      const relationId = Number(req.params.relationId);
      if (!Number.isInteger(reservationId) || reservationId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid reservation id');
      }
      if (!Number.isInteger(relationId) || relationId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid relation id');
      }
      const propertyId = parsePropertyId(req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);

      const updated = await updateReservationGuest(pool, reservationId, relationId, propertyId, req.body || {}, correlationId);
      return res.json({
        status: 'SUCCESS',
        data: updated
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  // DELETE /api/reservations/:id/guests/:relationId
  router.delete('/:id/guests/:relationId', async (req: any, res: any) => {
    try {
      const reservationId = Number(req.params.id);
      const relationId = Number(req.params.relationId);
      if (!Number.isInteger(reservationId) || reservationId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid reservation id');
      }
      if (!Number.isInteger(relationId) || relationId <= 0) {
        throw httpError(400, 'VALIDATION_ERROR', 'invalid relation id');
      }
      const propertyId = parsePropertyId(req.query.property_id || req.body?.property_id, 'property_id');
      const correlationId = getCorrelationId(req);

      await deleteReservationGuest(pool, reservationId, relationId, propertyId, correlationId);
      return res.json({
        status: 'SUCCESS',
        message: 'relation removed'
      });
    } catch (err: any) {
      return handleRouterError(err, res);
    }
  });

  return router;
}
