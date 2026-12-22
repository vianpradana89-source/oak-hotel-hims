import { Router, type Response } from 'express';
import multer from 'multer';
import type { Pool } from 'pg';
import { requireAuth, normalizeRoleName, type AuthenticatedRequest } from '../auth/authMiddleware';
import { isPlatformSuperAdmin } from '../auth/authService';
import { applyDeposit, applyGroupDeposit, getDepositsByReservation, receiveDeposit, refundDeposit, reverseDeposit, unapplyDeposit } from './depositService';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function positiveInt(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    // DEPOSIT-PURPOSE-PHASE-B: a missing/undefined value reports the field name
    // explicitly so callers (e.g. apply_event_id) get an actionable 400.
    const label = value === undefined || value === null ? `${field} is required` : `${field} must be a positive integer`;
    throw Object.assign(new Error(label), { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  return parsed;
}

async function propertyIdFor(req: AuthenticatedRequest, pool: Pool): Promise<number> {
  const requested = positiveInt(req.body?.property_id ?? req.query?.property_id, 'property_id');
  if (requested !== Number(req.user?.property_id) && !(await isPlatformSuperAdmin(pool, req.user?.id))) {
    throw Object.assign(new Error('Cross-property access is not allowed'), { statusCode: 403, code: 'CROSS_PROPERTY_ACCESS' });
  }
  return requested;
}

function actorFor(req: AuthenticatedRequest) {
  return {
    userId: String(req.user!.id),
    name: req.user!.full_name,
    role: normalizeRoleName(req.user!.role)
  };
}

function idempotencyKey(req: AuthenticatedRequest): string {
  return String(req.headers['idempotency-key'] || req.body?.idempotency_key || '').trim();
}

function sendError(res: Response, error: any): Response {
  const statusCode = Number(error?.statusCode || error?.status || 500);
  return res.status(statusCode).json({
    status: 'ERROR',
    code: error?.code || 'INTERNAL_ERROR',
    message: error?.message || 'Deposit operation failed',
    details: error?.details
  });
}

export function createDepositRouter(pool: Pool): Router {
  const router = Router();
  const allowed = [requireAuth];

  router.post('/deposits', ...allowed, upload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const propertyId = await propertyIdFor(req, pool);
      const reservationId = positiveInt(req.body?.reservation_id, 'reservation_id');
      const result = await receiveDeposit(pool, {
        propertyId,
        reservationId,
        amount: Number(req.body?.amount),
        paymentMethod: req.body?.payment_method,
        // DEPOSIT-PURPOSE-PHASE-A: purpose wajib eksplisit untuk create baru.
        // Missing/invalid ditolak di service layer dengan 400 VALIDATION_ERROR.
        purpose: req.body?.purpose,
        idempotencyKey: idempotencyKey(req),
        actor: actorFor(req),
        notes: req.body?.notes || null,
        evidence: req.file || null,
        evidenceNote: req.body?.evidence_note || null,
        scope: 'scope' in (req.body || {}) ? req.body.scope : undefined
      });
      return res.status(result.idempotent_replay ? 200 : 201).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/deposits/:id/apply', ...allowed, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await applyDeposit(pool, {
        depositId: positiveInt(req.params.id, 'deposit_id'),
        propertyId: await propertyIdFor(req, pool),
        reservationId: positiveInt(req.body?.reservation_id, 'reservation_id'),
        amount: Number(req.body?.amount),
        idempotencyKey: idempotencyKey(req),
        actor: actorFor(req),
        notes: req.body?.notes || null
      });
      return res.status(200).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/deposits/:id/apply-group', ...allowed, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await applyGroupDeposit(pool, {
        depositId: positiveInt(req.params.id, 'deposit_id'),
        propertyId: await propertyIdFor(req, pool),
        reservationId: positiveInt(req.body?.reservation_id, 'reservation_id'),
        amount: req.body?.amount !== undefined ? Number(req.body.amount) : undefined,
        mode: req.body?.mode === 'SINGLE' ? 'SINGLE' : 'AUTO_GROUP',
        allocations: Array.isArray(req.body?.allocations) ? req.body.allocations : undefined,
        idempotencyKey: idempotencyKey(req),
        actor: actorFor(req),
        notes: req.body?.notes || null
      });
      return res.status(200).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/deposits/:id/refund', ...allowed, upload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await refundDeposit(pool, {
        depositId: positiveInt(req.params.id, 'deposit_id'),
        propertyId: await propertyIdFor(req, pool),
        reservationId: positiveInt(req.body?.reservation_id, 'reservation_id'),
        amount: Number(req.body?.amount),
        paymentMethod: req.body?.payment_method,
        idempotencyKey: idempotencyKey(req),
        actor: actorFor(req),
        notes: req.body?.notes || null,
        evidence: req.file || null,
        evidenceNote: req.body?.evidence_note || null
      });
      return res.status(200).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/deposits/:id/reverse', ...allowed, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await reverseDeposit(pool, {
        depositId: positiveInt(req.params.id, 'deposit_id'),
        propertyId: await propertyIdFor(req, pool),
        reservationId: positiveInt(req.body?.reservation_id, 'reservation_id'),
        idempotencyKey: idempotencyKey(req),
        actor: actorFor(req),
        reason: req.body?.reason
      });
      return res.status(200).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/deposits/:id/unapply', ...allowed, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await unapplyDeposit(pool, {
        depositId: positiveInt(req.params.id, 'deposit_id'),
        propertyId: await propertyIdFor(req, pool),
        reservationId: positiveInt(req.body?.reservation_id, 'reservation_id'),
        // DEPOSIT-PURPOSE-PHASE-B: apply_event_id is MANDATORY — no fallback.
        applyEventId: positiveInt(req.body?.apply_event_id, 'apply_event_id'),
        amount: Number(req.body?.amount),
        idempotencyKey: idempotencyKey(req),
        actor: actorFor(req),
        notes: req.body?.notes || null
      });
      return res.status(200).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.get('/reservations/:id/deposits', ...allowed, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const propertyId = await propertyIdFor(req, pool);
      const reservationId = positiveInt(req.params.id, 'reservation_id');
      const deposits = await getDepositsByReservation(pool, propertyId, reservationId);
      return res.json({ status: 'SUCCESS', data: deposits });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/reservations/:id/deposits/receive', ...allowed, upload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const propertyId = await propertyIdFor(req, pool);
      const reservationId = positiveInt(req.params.id, 'reservation_id');
      const rawKey = idempotencyKey(req) || `edit-dep-${reservationId}-${Date.now()}`;
      const result = await receiveDeposit(pool, {
        propertyId,
        reservationId,
        amount: Number(req.body?.amount),
        paymentMethod: req.body?.payment_method || 'CASH',
        purpose: req.body?.purpose || 'ADVANCE_PAYMENT',
        idempotencyKey: rawKey,
        actor: actorFor(req),
        notes: req.body?.notes || 'Uang muka (DP) dari Edit Reservasi',
        evidence: req.file || null,
        evidenceNote: req.body?.evidence_note || null,
        scope: req.body?.scope || undefined
      });
      return res.status(result.idempotent_replay ? 200 : 201).json({ status: 'SUCCESS', data: result });
    } catch (error) {
      return sendError(res, error);
    }
  });

  return router;
}
