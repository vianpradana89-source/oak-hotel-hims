import { Router, Request, Response } from 'express';
import multer from 'multer';
import type { Pool } from 'pg';
import { requireAuth } from '../auth/authMiddleware';
import { enrollFace, type FaceEnrollmentResult } from '../auth/faceEnrollmentService';
import { getActiveFaceEnrollment } from '../auth/faceEnrollmentService';
import {
  getCanonicalEmployeeIdentity,
  presentCanonicalEmployeeIdentity
} from './employeeMobileIdentity';
import { listOwnPublishedSchedules } from '../schedule/scheduleService';
import { addHotelDays, hotelDateFromInstant, normalizeHotelDate } from '../../utils/hotelDate';

export function createEmployeeMobileRouter(pool: Pool): Router {
  const router = Router();

  // SECURITY: Use canonical requireAuth middleware instead of custom token parser.
  // requireAuth rejects unauthenticated requests with 401, never silently ignores failures.
  router.use(requireAuth);

  const faceUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
  });

  // GET /api/employee-mobile/me
  // Canonical authenticated employee identity for Employee Mobile / attendance UI.
  // Identity is derived exclusively from JWT users.id → users.employee_id.
  router.get('/me', async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      // Identity is JWT-authoritative. Query/body employee_id is never used as authority.
      const identity = await getCanonicalEmployeeIdentity(pool, Number(user.id));
      res.json({
        status: 'OK',
        data: presentCanonicalEmployeeIdentity(identity)
      });
    } catch (err: any) {
      const sc = err.statusCode || 500;
      res.status(sc).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: err.message || 'Gagal memuat identitas karyawan.'
      });
    }
  });

  // GET /api/employee-mobile/me/schedule
  // Own published/changed schedule only. Identity is JWT-authoritative.
  router.get('/me/schedule', async (req: Request, res: Response) => {
    try {
      const user = (req as any).user;
      const identity = await getCanonicalEmployeeIdentity(pool, Number(user.id));
      const hotelDate = hotelDateFromInstant(new Date());
      const fromRaw = normalizeHotelDate(req.query.from);
      const toRaw = normalizeHotelDate(req.query.to);
      const from = fromRaw || addHotelDays(hotelDate, -7);
      const to = toRaw || addHotelDays(hotelDate, 7);
      if (!from || !to || from > to) {
        res.status(400).json({
          status: 'ERROR',
          code: 'INVALID_DATE_RANGE',
          message: 'Rentang tanggal jadwal tidak valid.'
        });
        return;
      }
      const start = Date.parse(`${from}T00:00:00Z`);
      const end = Date.parse(`${to}T00:00:00Z`);
      const inclusiveDays = Math.round((end - start) / 86400000) + 1;
      if (inclusiveDays > 31) {
        res.status(400).json({
          status: 'ERROR',
          code: 'DATE_RANGE_TOO_LARGE',
          message: 'Rentang jadwal maksimal 31 hari.'
        });
        return;
      }

      const rows = await listOwnPublishedSchedules(pool, {
        propertyId: identity.propertyId,
        employeeId: identity.employeeId,
        from,
        to
      });
      res.json({
        status: 'OK',
        data: {
          employee_id: identity.employeeId,
          property_id: identity.propertyId,
          from,
          to,
          schedules: rows
        }
      });
    } catch (err: any) {
      const sc = err.statusCode || 500;
      res.status(sc).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: err.message || 'Gagal memuat jadwal kerja.'
      });
    }
  });

  // GET /api/employee-mobile/me/face-enrollment
  // Returns the authenticated employee's own face enrollment status
  // Dual-route intent: self-enrollment uses canonical enrollFace() from faceEnrollmentService,
  // the same service used by the auth/face-enrollment onboarding route.
  router.get('/me/face-enrollment', async (req: Request, res: Response) => {
    const client = await pool.connect();
    try {
      const user = (req as any).user;

      // Resolve the employee linked to this user
      const userRes = await client.query(
        `SELECT u.id, u.employee_id, u.property_id, u.account_status, u.is_active,
                e.id AS emp_id, e.full_name, e.is_active AS emp_is_active
         FROM users u
         LEFT JOIN hr_employees e ON e.id = u.employee_id
         WHERE u.id = $1`,
        [user.id]
      );

      if (userRes.rows.length === 0 || userRes.rows[0].is_active === false) {
        res.status(401).json({ status: 'ERROR', code: 'USER_INACTIVE', message: 'Akun tidak aktif.' });
        return;
      }

      const userData = userRes.rows[0];

      if (!userData.employee_id || !userData.emp_id) {
        res.status(400).json({
          status: 'ERROR',
          code: 'NO_EMPLOYEE_LINK',
          message: 'Akun tidak terhubung dengan data karyawan.',
          data: {
            has_login_account: true,
            has_employee_link: false,
            face_enrollment_status: 'NO_ACCOUNT',
            face_enrollment_required: false
          }
        });
        return;
      }

      if (userData.emp_is_active === false) {
        res.status(400).json({
          status: 'ERROR',
          code: 'EMPLOYEE_DEACTIVATED',
          message: 'Data karyawan tidak aktif.',
          data: {
            has_login_account: true,
            has_employee_link: true,
            face_enrollment_status: 'NO_ACCOUNT',
            face_enrollment_required: false
          }
        });
        return;
      }

      // Check active face enrollment
      const activeEnrollment = await getActiveFaceEnrollment(
        client,
        userData.property_id,
        userData.employee_id
      );

      const enrollmentRequired = userData.account_status === 'FACE_ENROLLMENT_REQUIRED';

      res.json({
        status: 'OK',
        data: {
          employee_id: userData.employee_id,
          employee_name: userData.full_name,
          property_id: userData.property_id,
          account_status: userData.account_status,
          has_login_account: true,
          has_employee_link: true,
          face_enrollment_status: activeEnrollment ? 'ENROLLED' : (enrollmentRequired ? 'NOT_ENROLLED' : 'UNKNOWN'),
          face_enrollment_required: enrollmentRequired,
          enrolled_at: activeEnrollment?.enrolled_at || null,
          enrollment_id: activeEnrollment?.id || null
        }
      });
    } catch (err: any) {
      const sc = err.statusCode || 500;
      res.status(sc).json({ status: 'ERROR', code: err.code || 'INTERNAL_ERROR', message: err.message });
    } finally {
      client.release();
    }
  });

  // POST /api/employee-mobile/me/face-enrollment
  // Self-enroll face - derives identity exclusively from authenticated session.
  // Dual-route intent: uses canonical enrollFace() from faceEnrollmentService,
  // the same service used by the auth/face-enrollment onboarding route.
  router.post('/me/face-enrollment', async (req: Request, res: Response) => {
    const user = (req as any).user;

    // Handle multipart upload inline
    faceUpload.single('photo')(req, res, async (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ status: 'ERROR', code: 'FILE_TOO_LARGE', message: 'Ukuran file melebihi batas maksimal 5 MB.' });
        } else {
          res.status(400).json({ status: 'ERROR', code: 'UPLOAD_ERROR', message: uploadErr.message || 'Gagal mengunggah file.' });
        }
        return;
      }

      if (!req.file) {
        res.status(400).json({ status: 'ERROR', code: 'FILE_REQUIRED', message: 'Foto wajah wajib diunggah.' });
        return;
      }

      try {
        // Self-enrollment: always uses the authenticated user's identity
        // Never trusts employee_id from body
        const result: FaceEnrollmentResult = await enrollFace(pool, user.id, req.file);
        res.json({ status: 'OK', data: result });
      } catch (err: any) {
        const sc = err.statusCode || 500;
        res.status(sc).json({ status: 'ERROR', code: err.code || 'INTERNAL_ERROR', message: err.message });
      }
    });
  });

  // GET /api/employee-mobile/today-movements
  // Returns operational guest check-in (pending & arrived) and check-out (due out & departed)
  // for today's hotel business date without exposing sensitive financial/folio amounts.
  router.get('/today-movements', async (req: Request, res: Response) => {
    const client = await pool.connect();
    try {
      const user = (req as any).user;
      let propertyId = Number(req.query.property_id) || Number(user?.property_id) || 1;
      try {
        const identity = await getCanonicalEmployeeIdentity(pool, Number(user.id));
        if (identity && identity.propertyId) {
          propertyId = identity.propertyId;
        }
      } catch {
        // Fallback to query/user property_id (e.g. management preview mode)
      }

      const propRes = await client.query(
        'SELECT timezone FROM properties WHERE id = $1',
        [propertyId]
      );
      const timezone = (propRes.rows[0]?.timezone || 'Asia/Jakarta').trim() || 'Asia/Jakarta';
      const businessDate = hotelDateFromInstant(new Date(), timezone) || new Date().toISOString().slice(0, 10);

      const checkedInDateExpr = `(
        CASE
          WHEN pg_typeof(r.checked_in_at)::text = 'timestamp with time zone'
            THEN (r.checked_in_at AT TIME ZONE $3)
          ELSE ((r.checked_in_at AT TIME ZONE 'UTC') AT TIME ZONE $3)
        END
      )::date`;

      const checkedOutDateExpr = `(
        CASE
          WHEN pg_typeof(r.checked_out_at)::text = 'timestamp with time zone'
            THEN (r.checked_out_at AT TIME ZONE $3)
          ELSE ((r.checked_out_at AT TIME ZONE 'UTC') AT TIME ZONE $3)
        END
      )::date`;

      const baseSelect = `
        r.id AS reservation_id,
        b.id AS booking_id,
        COALESCE(b.bid, r.booking_number) AS bid,
        COALESCE(NULLIF(TRIM(r.guest_name), ''), NULLIF(TRIM(b.guest_name_snapshot), ''), 'Tamu Hotel') AS guest_name,
        r.room_id,
        rm.room_number,
        COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot) AS room_type_id,
        COALESCE(rt.name, r.booked_room_type_name_snapshot, 'Kamar Standard') AS room_type_name,
        rm.status AS room_status,
        r.status AS reservation_status,
        COALESCE(r.stay_type, 'OVERNIGHT') AS stay_type,
        to_char(r.check_in::date, 'YYYY-MM-DD') AS check_in,
        to_char(r.check_out::date, 'YYYY-MM-DD') AS check_out,
        GREATEST(1, (r.check_out::date - r.check_in::date))::int AS nights,
        r.checked_in_at,
        r.checked_out_at
      `;

      const baseJoins = `
        FROM reservations r
        JOIN bookings b ON b.id = r.booking_id
        LEFT JOIN rooms rm ON rm.id = r.room_id
        LEFT JOIN room_types rt ON rt.id = COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot)
      `;

      const params = [propertyId, businessDate, timezone];

      const [pendingRes, checkedInRes, checkoutRes, readyRoomsRes] = await Promise.all([
        // 1. Belum Check-in (Scheduled arrival today, still BOOKED)
        client.query(
          `
          SELECT
            ${baseSelect},
            EXISTS (
              SELECT 1 FROM housekeeping_tasks t
              WHERE t.property_id = $1
                AND COALESCE(t.is_archived, FALSE) = FALSE
                AND t.room_id = r.room_id
                AND t.room_id IS NOT NULL
                AND UPPER(t.status) NOT IN ('DONE', 'VERIFIED', 'CANCELLED')
                AND (t.title ILIKE '%[FO MENUNGGU CHECK-IN]%' OR t.priority IN ('CRITICAL', 'URGENT'))
            ) AS urgent_fo_ping
          ${baseJoins}
          WHERE b.property_id = $1
            AND COALESCE(b.booking_status, 'ACTIVE') <> 'CANCELLED'
            AND UPPER(r.status) = 'BOOKED'
            AND r.check_in::date = $2::date
          ORDER BY
            CASE WHEN UPPER(rm.status) IN ('VACANT_DIRTY', 'OCCUPIED_DIRTY') THEN 0 ELSE 1 END ASC,
            rm.room_number ASC NULLS LAST,
            r.id ASC
          `,
          [propertyId, businessDate]
        ),

        // 2. Sudah Check-in Hari Ini
        client.query(
          `
          SELECT ${baseSelect}
          ${baseJoins}
          WHERE b.property_id = $1
            AND COALESCE(b.booking_status, 'ACTIVE') <> 'CANCELLED'
            AND UPPER(r.status) IN ('CHECKED_IN', 'CHECKED_OUT')
            AND UPPER(r.status) NOT IN ('CANCELLED', 'NO_SHOW')
            AND (
              (r.checked_in_at IS NOT NULL AND ${checkedInDateExpr} = $2::date)
              OR (r.check_in::date = $2::date AND UPPER(r.status) = 'CHECKED_IN')
            )
          ORDER BY r.checked_in_at DESC NULLS LAST, rm.room_number ASC NULLS LAST, r.id DESC
          `,
          params
        ),

        // 3. Tamu Checkout Hari Ini (Due Out / Pre-Checkout Check & Sudah Checkout)
        client.query(
          `
          SELECT
            ${baseSelect},
            EXISTS (
              SELECT 1 FROM housekeeping_tasks t
              WHERE t.property_id = $1
                AND COALESCE(t.is_archived, FALSE) = FALSE
                AND t.task_type = 'CHECKOUT_ROOM_CHECK'
                AND UPPER(t.status) IN ('REQUESTED', 'PENDING', 'ASSIGNED', 'ACKNOWLEDGED', 'IN_PROGRESS')
                AND (t.reservation_id = r.id OR (t.reservation_id IS NULL AND t.room_id = r.room_id AND r.room_id IS NOT NULL))
            ) AS has_active_checkout_check
          ${baseJoins}
          WHERE b.property_id = $1
            AND COALESCE(b.booking_status, 'ACTIVE') <> 'CANCELLED'
            AND UPPER(r.status) NOT IN ('CANCELLED', 'NO_SHOW')
            AND (
              (UPPER(r.status) = 'CHECKED_IN' AND r.check_out::date = $2::date)
              OR (
                UPPER(r.status) = 'CHECKED_OUT'
                AND (
                  (r.checked_out_at IS NOT NULL AND ${checkedOutDateExpr} = $2::date)
                  OR r.check_out::date = $2::date
                )
              )
            )
          ORDER BY
            CASE WHEN UPPER(r.status) = 'CHECKED_IN' THEN 0 ELSE 1 END ASC,
            rm.room_number ASC NULLS LAST,
            r.checked_out_at DESC NULLS LAST,
            r.id DESC
          `,
          params
        ),

        // 4. Kamar Siap Jual / Ready Hari Ini (VACANT_CLEAN / INSPECTED, tidak kotor, tidak OOO/OOS, tidak terisi/terikat reservasi hari ini)
        client.query(
          `
          WITH active_rooms AS (
            SELECT r.id, r.room_number, r.room_type_id, r.status
            FROM rooms r
            WHERE r.property_id = $1
              AND COALESCE(r.is_active, TRUE) = TRUE
          ),
          blocked_rooms AS (
            SELECT DISTINCT ar.id
            FROM active_rooms ar
            WHERE UPPER(ar.status) IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')
              AND NOT EXISTS (
                SELECT 1 FROM room_operational_blocks b_any
                WHERE b_any.property_id = $1
                  AND b_any.room_id = ar.id
                  AND b_any.status = 'ACTIVE'
              )
            UNION
            SELECT DISTINCT b.room_id
            FROM room_operational_blocks b
            JOIN active_rooms ar ON ar.id = b.room_id
            WHERE b.property_id = $1
              AND b.status = 'ACTIVE'
              AND b.block_type IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')
              AND b.start_date <= $2::date
              AND b.end_date > $2::date
              AND b.room_id IS NOT NULL
          ),
          occupied_room_ids AS (
            SELECT DISTINCT r.room_id AS id
            FROM reservations r
            JOIN bookings b ON b.id = r.booking_id
            WHERE b.property_id = $1
              AND COALESCE(b.booking_status, 'ACTIVE') <> 'CANCELLED'
              AND UPPER(r.status) IN ('BOOKED', 'CHECKED_IN')
              AND (
                CASE
                  WHEN UPPER(COALESCE(r.stay_type, 'OVERNIGHT')) = 'DAY_USE'
                    THEN r.check_in::date = $2::date
                  ELSE r.check_in::date <= $2::date AND r.check_out::date > $2::date
                END
              )
              AND r.room_id IS NOT NULL
            UNION
            SELECT ar.id
            FROM active_rooms ar
            WHERE UPPER(ar.status) IN ('OCCUPIED_CLEAN', 'OCCUPIED_DIRTY')
          )
          SELECT
            ar.id AS room_id,
            ar.room_number,
            ar.room_type_id,
            COALESCE(rt.name, 'Kamar Standard') AS room_type_name,
            COALESCE(rt.display_order, 9999) AS display_order,
            ar.status AS room_status
          FROM active_rooms ar
          LEFT JOIN room_types rt ON rt.id = ar.room_type_id
          WHERE ar.id NOT IN (SELECT id FROM blocked_rooms WHERE id IS NOT NULL)
            AND ar.id NOT IN (SELECT id FROM occupied_room_ids WHERE id IS NOT NULL)
            AND UPPER(ar.status) IN ('VACANT_CLEAN', 'INSPECTED')
          ORDER BY COALESCE(rt.display_order, 9999) ASC, COALESCE(rt.name, 'Kamar Standard') ASC, ar.room_number ASC, ar.id ASC
          `,
          [propertyId, businessDate]
        ),
      ]);

      const mapItem = (row: any) => ({
        reservation_id: Number(row.reservation_id),
        booking_id: Number(row.booking_id),
        bid: row.bid ? String(row.bid) : null,
        guest_name: String(row.guest_name || 'Tamu Hotel'),
        room_id: row.room_id != null ? Number(row.room_id) : null,
        room_number: row.room_number ? String(row.room_number) : null,
        room_type_id: row.room_type_id != null ? Number(row.room_type_id) : null,
        room_type_name: String(row.room_type_name || 'Kamar Standard'),
        room_status: row.room_status ? String(row.room_status) : null,
        reservation_status: String(row.reservation_status || ''),
        stay_type: String(row.stay_type || 'OVERNIGHT'),
        check_in: row.check_in ? String(row.check_in) : null,
        check_out: row.check_out ? String(row.check_out) : null,
        nights: Number(row.nights) || 1,
        checked_in_at: row.checked_in_at instanceof Date ? row.checked_in_at.toISOString() : (row.checked_in_at ? String(row.checked_in_at) : null),
        checked_out_at: row.checked_out_at instanceof Date ? row.checked_out_at.toISOString() : (row.checked_out_at ? String(row.checked_out_at) : null),
        urgent_fo_ping: Boolean(row.urgent_fo_ping),
        checkout_state:
          String(row.reservation_status || '').toUpperCase() === 'CHECKED_OUT'
            ? 'CHECKED_OUT'
            : row.has_active_checkout_check
            ? 'PRE_CHECKOUT_CHECK'
            : 'DUE_OUT',
      });

      const pendingCheckin = pendingRes.rows.map(mapItem);
      const checkedInToday = checkedInRes.rows.map(mapItem);
      const checkoutToday = checkoutRes.rows.map(mapItem);

      const readyByTypeMap = new Map<string, {
        room_type_id: number | null;
        room_type_name: string;
        ready_count: number;
        rooms: Array<{ room_id: number; room_number: string; room_status: string }>;
      }>();

      for (const r of readyRoomsRes.rows) {
        const rtId = r.room_type_id != null ? Number(r.room_type_id) : null;
        const rtName = String(r.room_type_name || 'Kamar Standard');
        const key = `${rtId ?? 'null'}:${rtName}`;
        if (!readyByTypeMap.has(key)) {
          readyByTypeMap.set(key, {
            room_type_id: rtId,
            room_type_name: rtName,
            ready_count: 0,
            rooms: [],
          });
        }
        const grp = readyByTypeMap.get(key)!;
        grp.ready_count += 1;
        grp.rooms.push({
          room_id: Number(r.room_id),
          room_number: String(r.room_number || r.room_id),
          room_status: String(r.room_status || 'VACANT_CLEAN'),
        });
      }

      const readyRoomsByType = Array.from(readyByTypeMap.values());
      const totalReadyRooms = readyRoomsRes.rows.length;

      res.json({
        status: 'OK',
        data: {
          property_id: propertyId,
          business_date: businessDate,
          timezone,
          counts: {
            pending_checkin: pendingCheckin.length,
            checked_in_today: checkedInToday.length,
            checkout_today: checkoutToday.length,
            checkout_due_out: checkoutToday.filter(i => i.checkout_state !== 'CHECKED_OUT').length,
            checkout_completed: checkoutToday.filter(i => i.checkout_state === 'CHECKED_OUT').length,
            total_ready_rooms: totalReadyRooms,
          },
          pending_checkin: pendingCheckin,
          checked_in_today: checkedInToday,
          checkout_today: checkoutToday,
          ready_rooms_by_type: readyRoomsByType,
        },
      });
    } catch (err: any) {
      console.error('[employeeMobileRouter] today-movements error:', err);
      const sc = err.statusCode || 500;
      res.status(sc).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: err.message || 'Gagal memuat pergerakan tamu hari ini.',
      });
    } finally {
      client.release();
    }
  });

  return router;
}
