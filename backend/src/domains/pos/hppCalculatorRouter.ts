import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import {
  analyzeHppWithAi,
  getMarketPricesData,
  syncLiveMarketPrices,
  saveHppCalculationToCatalog,
  listHppWorksheets,
  ensureHppCalculatorSchema,
} from './hppCalculatorService';

export function createHppCalculatorRouter(pool: Pool): Router {
  const router = Router();

  router.post('/ai-analyze', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body?.property_id || req.query?.property_id || (req as any).user?.property_id) || 1;
      const result = await analyzeHppWithAi(pool, propertyId, {
        product_name: req.body?.product_name,
        category_name: req.body?.category_name,
        output_type: req.body?.output_type,
        image_base64: req.body?.image_base64,
      });
      return res.json({
        status: 'SUCCESS',
        ...result,
      });
    } catch (err: any) {
      console.error('[hppCalculatorRouter] POST /ai-analyze error:', err);
      return res.status(500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal menganalisis resep HPP dengan AI',
      });
    }
  });

  router.get('/market-prices', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.query?.property_id || (req as any).user?.property_id) || 1;
      const region = typeof req.query?.region === 'string' ? req.query.region : 'JAWA';
      const category = typeof req.query?.category === 'string' ? req.query.category : 'ALL';
      const search = typeof req.query?.search === 'string' ? req.query.search : '';

      const data = await getMarketPricesData(pool, propertyId, { region, category, search });
      return res.json({
        status: 'SUCCESS',
        ...data,
      });
    } catch (err: any) {
      console.error('[hppCalculatorRouter] GET /market-prices error:', err);
      return res.status(500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memuat data Harga Pasar',
      });
    }
  });

  router.post('/market-prices/sync', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body?.property_id || req.query?.property_id || (req as any).user?.property_id) || 1;
      const region = typeof req.body?.region === 'string' ? req.body.region : 'JAWA';
      const category = typeof req.body?.category === 'string' ? req.body.category : 'ALL';
      const search = typeof req.body?.search === 'string' ? req.body.search : '';
      const commodityId = typeof req.body?.commodity_id === 'string' ? req.body.commodity_id : undefined;

      const syncInfo = await syncLiveMarketPrices(pool, propertyId, commodityId);
      const data = await getMarketPricesData(pool, propertyId, { region, category, search });
      return res.json({
        status: 'SUCCESS',
        ...syncInfo,
        ...data,
      });
    } catch (err: any) {
      console.error('[hppCalculatorRouter] POST /market-prices/sync error:', err);
      return res.status(500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal menyinkronkan Harga Pasar Live',
      });
    }
  });

  router.get('/worksheets', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.query?.property_id || (req as any).user?.property_id) || 1;
      const rows = await listHppWorksheets(pool, propertyId);
      return res.json({
        status: 'SUCCESS',
        items: rows,
      });
    } catch (err: any) {
      return res.status(500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal memuat riwayat perhitungan HPP',
      });
    }
  });

  router.post('/save-to-catalog', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body?.property_id || req.query?.property_id || (req as any).user?.property_id) || 1;
      const actor = {
        userId: (req as any).user?.id ? Number((req as any).user.id) : null,
        userName: String((req as any).user?.full_name || req.body?.actor_name || 'Staff'),
        userRole: String((req as any).user?.role || 'Staff'),
      };
      const saved = await saveHppCalculationToCatalog(pool, propertyId, actor, req.body || {});
      return res.json({
        status: 'SUCCESS',
        ...saved,
      });
    } catch (err: any) {
      const status = err?.statusCode || 500;
      return res.status(status).json({
        status: 'ERROR',
        message: err?.message || 'Gagal menyimpan HPP ke Katalog Produk',
      });
    }
  });

  router.delete('/worksheets/:id', async (req: Request, res: Response) => {
    try {
      await ensureHppCalculatorSchema(pool);
      const id = Number(req.params.id);
      const propertyId = Number(req.query?.property_id || (req as any).user?.property_id) || 1;
      await pool.query(`DELETE FROM pos_hpp_worksheets WHERE id = $1 AND property_id = $2`, [
        id,
        propertyId,
      ]);
      return res.json({ status: 'SUCCESS' });
    } catch (err: any) {
      return res.status(500).json({
        status: 'ERROR',
        message: err?.message || 'Gagal menghapus riwayat HPP',
      });
    }
  });

  return router;
}
