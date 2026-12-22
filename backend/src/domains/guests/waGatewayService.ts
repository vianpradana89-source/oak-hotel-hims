import crypto from 'crypto';
import type { Pool } from 'pg';
import { getPropertyLoyaltySettings, DEFAULT_WA_CHECKIN_WELCOME_MESSAGE } from './guestService';

export interface WaGatewaySendResult {
  success: boolean;
  statusText?: string;
  response?: unknown;
}

/**
 * Sends a WhatsApp message via WhatsApp Gateway (e.g. Fonnte API or Meta Cloud API).
 */
export async function sendWhatsAppMessageViaGateway(
  provider: 'FONNTE' | 'META_API',
  token: string,
  targetPhone: string,
  message: string
): Promise<WaGatewaySendResult> {
  let cleanPhone = targetPhone.replace(/\D/g, '');
  if (cleanPhone.startsWith('0')) {
    cleanPhone = '62' + cleanPhone.slice(1);
  }
  if (!cleanPhone) {
    return { success: false, statusText: 'Nomor telepon tujuan tidak valid.' };
  }
  if (!token || !token.trim()) {
    return { success: false, statusText: 'Token WhatsApp Gateway belum diatur.' };
  }

  if (provider === 'FONNTE') {
    try {
      const resp = await fetch('https://api.fonnte.com/send', {
        method: 'POST',
        headers: {
          Authorization: token.trim(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target: cleanPhone,
          message: message,
          countryCode: '62',
        }),
      });

      const data = await resp.json().catch(() => null);
      if (!resp.ok || (data && data.status === false)) {
        return {
          success: false,
          statusText: (data && data.reason) || resp.statusText || 'Gagal mengirim melalui Fonnte Gateway.',
          response: data,
        };
      }
      return { success: true, statusText: 'Pesan berhasil dikirim via Fonnte.', response: data };
    } catch (err: any) {
      return { success: false, statusText: err.message || 'Kesalahan jaringan gateway.' };
    }
  }

  return { success: false, statusText: `Provider ${provider} belum didukung.` };
}

const inFlightWaLocks = new Set<string>();

function normalizeWaPhoneDigits(raw: string | null | undefined): string {
  let clean = String(raw || '').replace(/\D/g, '');
  if (clean.startsWith('0')) {
    clean = '62' + clean.slice(1);
  }
  return clean;
}

/**
 * Triggers automated review request via WhatsApp Gateway when a guest checks out.
 * Runs asynchronously and safely catches all errors so checkout transaction is never affected.
 */
export async function triggerAutoCheckoutReviewIfEnabled(
  pool: Pool,
  propertyId: number,
  reservationId: number
): Promise<void> {
  const resLockKey = `POST_STAY_RES:${reservationId}`;
  if (inFlightWaLocks.has(resLockKey)) return;
  inFlightWaLocks.add(resLockKey);

  try {
    const settings = await getPropertyLoyaltySettings(pool, propertyId);
    if (!settings.wa_auto_checkout_review_enabled || !settings.wa_gateway_token) {
      return;
    }

    const res = await pool.query(
      `SELECT
         r.id AS reservation_id,
         b.id AS booking_id,
         COALESCE(b.bid, '') AS booking_code,
         g.id AS guest_id,
         g.full_name AS guest_name,
         g.phone AS guest_phone,
         rm.room_number,
         COALESCE(os.name, CASE
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TRIP%' THEN 'Trip.com'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%AGODA%' THEN 'Agoda'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%BOOKING%' THEN 'Booking.com'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TIKET%' THEN 'Tiket.com'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TRAVELOKA%' THEN 'Traveloka'
           ELSE b.booking_source
         END) AS ota_name,
         CASE
           WHEN os.id IS NOT NULL 
             OR UPPER(COALESCE(b.booking_channel, '')) = 'OTA' 
             OR UPPER(COALESCE(r.booking_type, '')) = 'OTA' 
             OR UPPER(COALESCE(b.booking_source, '')) IN ('TRIP.COM', 'AGODA', 'BOOKING.COM', 'TIKET.COM', 'TRAVELOKA')
           THEN 'OTA'
           ELSE 'DIRECT'
         END AS channel_type
       FROM reservations r
       JOIN bookings b ON r.booking_id = b.id
       JOIN rooms rm ON r.room_id = rm.id
       LEFT JOIN ota_sources os ON os.id = COALESCE(r.ota_source_id, b.ota_source_id)
       JOIN LATERAL (
         SELECT g_sub.id, g_sub.full_name, g_sub.phone
         FROM reservation_guests rg
         JOIN guests g_sub ON rg.guest_id = g_sub.id
         WHERE rg.reservation_id = r.id
         ORDER BY CASE WHEN rg.role = 'PRIMARY_GUEST' THEN 1 WHEN rg.role = 'BOOKER' THEN 2 ELSE 3 END, rg.id ASC
         LIMIT 1
       ) g ON true
       WHERE r.id = $1 AND b.property_id = $2`,
      [reservationId, propertyId]
    );

    if (res.rows.length === 0) return;
    const row = res.rows[0];
    const cleanPhone = normalizeWaPhoneDigits(row.guest_phone);
    if (!cleanPhone) return;

    const bookingPhoneKey = `POST_STAY_BP:${row.booking_id}:${cleanPhone}`;
    if (inFlightWaLocks.has(bookingPhoneKey)) return;
    inFlightWaLocks.add(bookingPhoneKey);

    try {
      let message = '';
      if (row.channel_type === 'OTA') {
        const otaName = row.ota_name || 'OTA';
        message = (settings.wa_ota_review_message || '')
          .replace(/\{nama\}/gi, row.guest_name || 'Kakak')
          .replace(/\{nama_ota\}/gi, otaName)
          .replace(/\{toko\}/gi, 'OAK Lawang')
          .replace(/\{hotel\}/gi, 'OAK Lawang');
      } else {
        message = (settings.wa_direct_review_message || '')
          .replace(/\{nama\}/gi, row.guest_name || 'Kakak')
          .replace(/\{google_review_link\}/gi, settings.google_review_link || 'https://maps.app.goo.gl/oaklawang')
          .replace(/\{toko\}/gi, 'OAK Lawang')
          .replace(/\{hotel\}/gi, 'OAK Lawang');
      }

      // Atomic DB claim BEFORE calling external WhatsApp Gateway
      const client = await pool.connect();
      let claimedLogId: number | null = null;
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(918274, $1)', [Number(row.booking_id || reservationId)]);

        const alreadySent = await client.query(
          `SELECT 1
             FROM guest_communication_logs gcl
             LEFT JOIN reservations r_log ON r_log.id = gcl.reservation_id
            WHERE gcl.scope = 'POST_STAY'
              AND (
                gcl.reservation_id = $1
                OR (
                  r_log.booking_id = $2
                  AND REGEXP_REPLACE(COALESCE(gcl.destination_snapshot, ''), '^0', '62') = $3
                )
              )
            LIMIT 1`,
          [reservationId, row.booking_id, cleanPhone]
        );
        if ((alreadySent.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return;
        }

        const claimIns = await client.query(
          `INSERT INTO guest_communication_logs (
             property_id, guest_id, guest_name_snapshot, destination_snapshot,
             reservation_id, channel, scope, category, message_snapshot,
             status, initiated_by_name_snapshot, initiated_by_role_snapshot,
             metadata, initiated_at
           ) VALUES (
             $1, $2, $3, $4,
             $5, 'WHATSAPP', 'POST_STAY', 'POST_STAY', $6,
             'OPENED_WHATSAPP', 'Sistem Otomatis (Gateway WA)', 'SYSTEM',
             $7::jsonb, CURRENT_TIMESTAMP
           ) RETURNING id`,
          [
            propertyId,
            row.guest_id,
            row.guest_name,
            row.guest_phone,
            reservationId,
            message,
            JSON.stringify({
              auto_sent: true,
              gateway_provider: settings.wa_gateway_provider,
              gateway_status: 'SENDING',
              channel_type: row.channel_type,
              platform_name: row.channel_type === 'OTA' ? row.ota_name : 'Google Maps',
            }),
          ]
        );
        claimedLogId = Number(claimIns.rows[0]?.id || 0);
        await client.query('COMMIT');
      } catch (claimErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw claimErr;
      } finally {
        client.release();
      }

      if (!claimedLogId) return;

      const gatewayResult = await sendWhatsAppMessageViaGateway(
        settings.wa_gateway_provider || 'FONNTE',
        settings.wa_gateway_token,
        row.guest_phone,
        message
      );

      await pool.query(
        `UPDATE guest_communication_logs
            SET metadata = $1::jsonb
          WHERE id = $2`,
        [
          JSON.stringify({
            auto_sent: true,
            gateway_provider: settings.wa_gateway_provider,
            gateway_success: gatewayResult.success,
            gateway_status: gatewayResult.statusText,
            channel_type: row.channel_type,
            platform_name: row.channel_type === 'OTA' ? row.ota_name : 'Google Maps',
          }),
          claimedLogId,
        ]
      );
    } finally {
      inFlightWaLocks.delete(bookingPhoneKey);
    }
  } catch (err) {
    console.error('[triggerAutoCheckoutReviewIfEnabled] error:', err);
  } finally {
    inFlightWaLocks.delete(resLockKey);
  }
}

async function getOrCreateRoomQrToken(pool: Pool, propertyId: number, roomId: number): Promise<string> {
  const existing = await pool.query(
    `SELECT qr_token FROM room_qr_tokens WHERE property_id = $1 AND room_id = $2 AND is_active = TRUE LIMIT 1`,
    [propertyId, roomId]
  );
  if (existing.rows.length > 0 && existing.rows[0].qr_token) {
    return existing.rows[0].qr_token;
  }
  const token = `OAK-RM${roomId}-${crypto.randomBytes(8).toString('hex')}`;
  const ins = await pool.query(
    `INSERT INTO room_qr_tokens (property_id, room_id, qr_token, is_active)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (property_id, room_id) DO UPDATE SET is_active = TRUE, updated_at = NOW()
     RETURNING qr_token`,
    [propertyId, roomId, token]
  );
  return ins.rows[0]?.qr_token || token;
}

/**
 * Triggers automated welcome message + In-Room Dining menu link via WhatsApp Gateway when a guest checks in.
 * Runs asynchronously and safely catches all errors so checkin transaction is never affected.
 * Includes atomic DB advisory lock + pre-send log claim (prevents duplicate 8x spam)
 * and smart group consolidation (prevents spamming group coordinator when multiple rooms share the same phone).
 */
export async function triggerAutoCheckinWelcomeIfEnabled(
  pool: Pool,
  propertyId: number,
  reservationId: number
): Promise<void> {
  const resLockKey = `CHECKIN_WELCOME_RES:${reservationId}`;
  if (inFlightWaLocks.has(resLockKey)) return;
  inFlightWaLocks.add(resLockKey);

  try {
    const settings = await getPropertyLoyaltySettings(pool, propertyId);
    if (!settings.wa_auto_checkin_welcome_enabled || !settings.wa_gateway_token) {
      return;
    }

    const res = await pool.query(
      `SELECT
         r.id AS reservation_id,
         r.room_id,
         b.id AS booking_id,
         COALESCE(b.bid, '') AS booking_code,
         g.id AS guest_id,
         COALESCE(NULLIF(BTRIM(g.full_name), ''), NULLIF(BTRIM(r.guest_name), ''), NULLIF(BTRIM(b.guest_name_snapshot), ''), 'Kakak') AS guest_name,
         COALESCE(
           NULLIF(BTRIM(g.phone), ''),
           NULLIF(BTRIM(r.guest_phone), ''),
           NULLIF(BTRIM(r.booker_phone), ''),
           NULLIF(BTRIM(b.booker_phone), '')
         ) AS guest_phone,
         rm.room_number,
         p.name AS property_name
       FROM reservations r
       JOIN bookings b ON r.booking_id = b.id
       JOIN rooms rm ON r.room_id = rm.id
       JOIN properties p ON b.property_id = p.id
       LEFT JOIN LATERAL (
         SELECT g_sub.id, g_sub.full_name, g_sub.phone
         FROM reservation_guests rg
         JOIN guests g_sub ON rg.guest_id = g_sub.id
         WHERE rg.reservation_id = r.id
         ORDER BY CASE WHEN rg.role = 'PRIMARY_GUEST' THEN 1 WHEN rg.role = 'BOOKER' THEN 2 ELSE 3 END, rg.id ASC
         LIMIT 1
       ) g ON true
       WHERE r.id = $1 AND b.property_id = $2`,
      [reservationId, propertyId]
    );

    if (res.rows.length === 0) return;
    const row = res.rows[0];
    const cleanPhone = normalizeWaPhoneDigits(row.guest_phone);
    if (!cleanPhone) return;

    const bookingPhoneKey = `CHECKIN_WELCOME_BP:${row.booking_id}:${cleanPhone}`;
    if (inFlightWaLocks.has(bookingPhoneKey)) return;
    inFlightWaLocks.add(bookingPhoneKey);

    try {
      const qrToken = await getOrCreateRoomQrToken(pool, propertyId, row.room_id);
      const baseUrl = (process.env.FRONTEND_BASE_URL || 'https://hims.oaklawang.com').replace(/\/+$/, '');
      const roomMenuLink = `${baseUrl}/order/room/${qrToken}`;

      // Check group siblings sharing the same phone number so group check-ins send 1 consolidated message
      const sibRes = await pool.query(
        `SELECT
           r_sib.id AS reservation_id,
           rm_sib.room_number,
           COALESCE(
             NULLIF(BTRIM(g_sib.phone), ''),
             NULLIF(BTRIM(r_sib.guest_phone), ''),
             NULLIF(BTRIM(r_sib.booker_phone), ''),
             NULLIF(BTRIM(b_sib.booker_phone), '')
           ) AS sib_phone
         FROM reservations r_sib
         JOIN bookings b_sib ON b_sib.id = r_sib.booking_id
         LEFT JOIN rooms rm_sib ON rm_sib.id = r_sib.room_id
         LEFT JOIN LATERAL (
           SELECT g_sub.phone
           FROM reservation_guests rg
           JOIN guests g_sub ON rg.guest_id = g_sub.id
           WHERE rg.reservation_id = r_sib.id
           ORDER BY CASE WHEN rg.role = 'PRIMARY_GUEST' THEN 1 WHEN rg.role = 'BOOKER' THEN 2 ELSE 3 END, rg.id ASC
           LIMIT 1
         ) g_sib ON true
         WHERE r_sib.booking_id = $1
           AND r_sib.status IN ('BOOKED', 'CHECKED_IN')
         ORDER BY rm_sib.room_number ASC, r_sib.stay_sequence ASC`,
        [row.booking_id]
      );

      const samePhoneRooms: string[] = [];
      for (const sib of sibRes.rows) {
        if (normalizeWaPhoneDigits(sib.sib_phone) === cleanPhone && sib.room_number) {
          const rn = String(sib.room_number).trim();
          if (rn && !samePhoneRooms.includes(rn)) {
            samePhoneRooms.push(rn);
          }
        }
      }

      const roomLabel =
        samePhoneRooms.length > 1
          ? `${samePhoneRooms.join(', ')} (${samePhoneRooms.length} Kamar)`
          : String(row.room_number || '-');

      const hotelName = row.property_name || 'OAK Lawang';
      const messageTemplate = settings.wa_checkin_welcome_message || DEFAULT_WA_CHECKIN_WELCOME_MESSAGE;

      const message = messageTemplate
        .replace(/\{nama\}/gi, row.guest_name || 'Kakak')
        .replace(/\{kamar\}/gi, roomLabel)
        .replace(/\{link_menu_kamar\}/gi, roomMenuLink)
        .replace(/\{hotel\}/gi, hotelName)
        .replace(/\{toko\}/gi, hotelName);

      // Atomic DB claim BEFORE calling external WhatsApp Gateway
      const client = await pool.connect();
      let claimedLogId: number | null = null;
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(918273, $1)', [Number(row.booking_id || reservationId)]);

        // Guard: Prevent duplicate sending for this reservation OR any sibling room in the same booking sharing the same phone
        const alreadySent = await client.query(
          `SELECT 1
             FROM guest_communication_logs gcl
             LEFT JOIN reservations r_log ON r_log.id = gcl.reservation_id
            WHERE (gcl.scope = 'CHECKIN_WELCOME' OR gcl.category = 'CHECKIN_WELCOME')
              AND (
                gcl.reservation_id = $1
                OR (
                  (r_log.booking_id = $2 OR (gcl.metadata->>'booking_id')::text = $2::text)
                  AND REGEXP_REPLACE(REGEXP_REPLACE(COALESCE(gcl.destination_snapshot, ''), '\\D', '', 'g'), '^0', '62') = $3
                )
              )
            LIMIT 1`,
          [reservationId, row.booking_id, cleanPhone]
        );
        if ((alreadySent.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return;
        }

        const claimIns = await client.query(
          `INSERT INTO guest_communication_logs (
             property_id, guest_id, guest_name_snapshot, destination_snapshot,
             reservation_id, channel, scope, category, message_snapshot,
             status, initiated_by_name_snapshot, initiated_by_role_snapshot,
             metadata, initiated_at
           ) VALUES (
             $1, $2, $3, $4,
             $5, 'WHATSAPP', 'CHECKIN_WELCOME', 'CHECKIN_WELCOME', $6,
             'OPENED_WHATSAPP', 'Sistem Otomatis (Gateway WA)', 'SYSTEM',
             $7::jsonb, CURRENT_TIMESTAMP
           ) RETURNING id`,
          [
            propertyId,
            row.guest_id || null,
            row.guest_name,
            row.guest_phone,
            reservationId,
            message,
            JSON.stringify({
              auto_sent: true,
              booking_id: row.booking_id,
              gateway_provider: settings.wa_gateway_provider,
              gateway_status: 'SENDING',
              room_number: roomLabel,
              group_rooms_count: samePhoneRooms.length,
              qr_token: qrToken,
              room_menu_link: roomMenuLink,
            }),
          ]
        );
        claimedLogId = Number(claimIns.rows[0]?.id || 0);
        await client.query('COMMIT');
      } catch (claimErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw claimErr;
      } finally {
        client.release();
      }

      if (!claimedLogId) return;

      const gatewayResult = await sendWhatsAppMessageViaGateway(
        settings.wa_gateway_provider || 'FONNTE',
        settings.wa_gateway_token,
        row.guest_phone,
        message
      );

      await pool.query(
        `UPDATE guest_communication_logs
            SET metadata = $1::jsonb
          WHERE id = $2`,
        [
          JSON.stringify({
            auto_sent: true,
            booking_id: row.booking_id,
            gateway_provider: settings.wa_gateway_provider,
            gateway_success: gatewayResult.success,
            gateway_status: gatewayResult.statusText,
            room_number: roomLabel,
            group_rooms_count: samePhoneRooms.length,
            qr_token: qrToken,
            room_menu_link: roomMenuLink,
          }),
          claimedLogId,
        ]
      );
    } finally {
      inFlightWaLocks.delete(bookingPhoneKey);
    }
  } catch (err) {
    console.error('[triggerAutoCheckinWelcomeIfEnabled] error:', err);
  } finally {
    inFlightWaLocks.delete(resLockKey);
  }
}
