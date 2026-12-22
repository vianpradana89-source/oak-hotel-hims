import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { listActivityLogs } from './activityLogService';

export function createActivityLogRouter(pool: Pool): Router {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.query.property_id || (req as any).user?.property_id) || 1;
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
      const actionType =
        typeof req.query.action_type === 'string' ? req.query.action_type.trim() : undefined;
      const entityType =
        typeof req.query.entity_type === 'string' ? req.query.entity_type.trim() : undefined;
      const startDate =
        typeof req.query.start_date === 'string' ? req.query.start_date.trim() : undefined;
      const endDate =
        typeof req.query.end_date === 'string' ? req.query.end_date.trim() : undefined;
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(2000, Math.max(10, Number(req.query.limit) || 100));

      const result = await listActivityLogs(pool, {
        propertyId,
        search,
        actionType,
        entityType,
        startDate,
        endDate,
        page,
        limit,
      });

      return res.json({
        status: 'SUCCESS',
        ...result,
      });
    } catch (err: any) {
      console.error('[activityLogRouter] GET / error:', err);
      return res.status(500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memuat Log Aktivitas',
      });
    }
  });

  return router;
}
