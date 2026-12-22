import type { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { verifyToken } from '../auth/authService';
import { hasAnyEffectivePermission, type AccessAction } from './accessControlService';
import {
  canReachAssignedCrewChecklistMutation,
  isAssignedCrewChecklistMutationPath
} from '../housekeeping/assignedCrewChecklistAccess';

export interface OperationalAccessRule {
  pattern: RegExp;
  resources: string[];
  /** When set, overrides HTTP-method inference for this path. */
  action?: AccessAction;
  methods?: string[];
}

const VIEW_LIKE_POST = [
  /\/duplicate-check$/,
  /\/match$/,
  /\/edit-preview$/,
  /\/reprice-preview$/,
  /\/edit-availability$/,
  /\/room-move-preview$/,
  /\/room-move-availability$/,
  /\/non-op-bulk\/preview$/,
  /\/api\/pricing\/quote$/,
  /\/api\/pricing\/bulk-overrides\/preview$/,
  /\/api\/attendance\/check-in$/,
  /\/api\/attendance\/check-out$/,
];

const DELETE_LIKE = [
  /\/cancel$/,
  /\/void$/,
  /\/archive$/,
  /\/soft-delete$/,
  /\/deactivate$/,
  /\/hard-delete$/,
  /\/purge$/,
];

/**
 * Path → Hak Akses resource mapping traced from routers mounted in index.ts.
 * First match wins. Unlisted /api routes stay on their existing auth helpers.
 */
export const OPERATIONAL_ACCESS_RULES: OperationalAccessRule[] = [
  { pattern: /^\/api\/reservations\/[^/]+\/cancel$/, resources: ['Kalender'], action: 'edit', methods: ['POST'] },
  { pattern: /^\/api\/reservations\/[^/]+\/no-show$/, resources: ['Kalender'], action: 'edit', methods: ['POST'] },
  { pattern: /^\/api\/reservations\/[^/]+\/(folio|payments)/, resources: ['Transaksi'] },
  { pattern: /^\/api\/deposits/, resources: ['Transaksi'] },
  { pattern: /^\/api\/transactions\/(expenses|purchases|categories)(\/|$)/, resources: ['Daftar Purchase Order', 'Transaksi'] },
  { pattern: /^\/api\/transactions\/[^/]+\/attachments(\/|$)/, resources: ['Daftar Purchase Order', 'Transaksi', 'Voucher Pembayaran', 'Akuntansi'] },
  { pattern: /^\/api\/transactions\/[^/]+\/(lifecycle|expense-lifecycle|receiving|soft-delete|void|hard-delete)(\/|$)/, resources: ['Daftar Purchase Order', 'Transaksi'] },
  { pattern: /^\/api\/transactions(\/\d+)?$/, resources: ['Transaksi', 'Daftar Purchase Order'], methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/transactions/, resources: ['Transaksi'] },
  { pattern: /^\/api\/suppliers(\/|$)/, resources: ['Supplier', 'Daftar Purchase Order', 'Transaksi', 'Master Produk', 'POS'] },

  { pattern: /^\/api\/guests\/loyalty-settings$/, resources: ['Pelanggan', 'Pengaturan', 'Kalender', 'Front Office'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/guests\/loyalty-settings$/, resources: ['Pelanggan', 'Pengaturan', 'Kalender', 'Front Office'], action: 'edit', methods: ['PUT', 'PATCH'] },
  { pattern: /^\/api\/guests\/communications\/(test-wa-gateway|catchup-checkin-welcome)$/, resources: ['Pelanggan', 'Pengaturan', 'Kalender', 'Front Office'], action: 'view', methods: ['POST'] },

  { pattern: /^\/api\/guest-profiles/, resources: ['Pelanggan'] },
  { pattern: /^\/api\/guests/, resources: ['Pelanggan'] },

  {
    pattern: /^\/api\/housekeeping\/checkout-room-check$/,
    resources: ['Pemeriksaan Kamar Pre-Checkout', 'Kalender', 'Housekeeping'],
    action: 'view',
  },
  {
    pattern: /^\/api\/housekeeping\/urgent-room-readiness-request$/,
    resources: ['Pemeriksaan Kamar Pre-Checkout', 'Kalender', 'Housekeeping'],
    action: 'view',
  },
  {
    pattern: /^\/api\/housekeeping\/tasks\/[^/]+\/confirm-minibar-billing$/,
    resources: ['Pemeriksaan Kamar Pre-Checkout', 'Kalender', 'Transaksi', 'Housekeeping'],
    action: 'view',
  },
  {
    pattern: /^\/api\/housekeeping\/findings$/,
    resources: ['Pemeriksaan Kamar Pre-Checkout', 'Kalender', 'Housekeeping'],
    action: 'view',
    methods: ['GET', 'HEAD'],
  },
  { pattern: /^\/api\/housekeeping/, resources: ['Housekeeping'] },

  { pattern: /^\/api\/hr(\/|$)/, resources: ['HRD'] },
  { pattern: /^\/api\/hrd/, resources: ['HRD'] },
  { pattern: /^\/api\/schedule/, resources: ['HRD'] },
  { pattern: /^\/api\/users/, resources: ['HRD'] },

  { pattern: /^\/api\/attendance\/settings$/, resources: ['HRD', 'Employee Mobile'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/attendance\/settings$/, resources: ['HRD'], action: 'edit', methods: ['PATCH', 'PUT'] },
  { pattern: /^\/api\/attendance\/(check-in|check-out)$/, resources: ['Employee Mobile'], action: 'view' },
  { pattern: /^\/api\/attendance/, resources: ['Employee Mobile'] },

  { pattern: /^\/api\/pos\/menu\/categories(\/|$)/, resources: ['Master Produk'] },
  { pattern: /^\/api\/pos\/menu\/items\/[^/]+\/photo$/, resources: ['POS', 'Master Produk'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/menu\/items\/[^/]+\/photo$/, resources: ['Master Produk'], action: 'edit', methods: ['POST', 'DELETE'] },
  { pattern: /^\/api\/pos\/menu\/items\/[^/]+\/packagings(\/|$)/, resources: ['Master Produk', 'Daftar Purchase Order', 'Penerimaan Barang', 'Transaksi', 'POS'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/products\/[^/]+\/packagings(\/|$)/, resources: ['Master Produk', 'Daftar Purchase Order', 'Penerimaan Barang', 'Transaksi', 'POS'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/menu\/items/, resources: ['Master Produk'] },
  { pattern: /^\/api\/pos\/stock-locations(\/|$)/, resources: ['Master Produk', 'Daftar Purchase Order', 'Penerimaan Barang', 'Transaksi', 'POS'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/stock-locations(\/|$)/, resources: ['Master Produk'] },
  { pattern: /^\/api\/complimentary-requests\/[^/]+\/approve$/, resources: ['Persetujuan Komplimentari', 'Kalender'], action: 'approve' },
  { pattern: /^\/api\/reservations\/[^/]+\/complimentary\/approve$/, resources: ['Persetujuan Komplimentari', 'Kalender'], action: 'approve' },
  { pattern: /^\/api\/pos\/purchase-orders\/[^/]+\/status$/, resources: ['Persetujuan PO', 'Daftar Purchase Order', 'Transaksi'], action: 'approve' },
  { pattern: /^\/api\/pos\/purchase-orders(\/|$)/, resources: ['Daftar Purchase Order', 'Transaksi', 'Master Produk', 'POS'] },
  { pattern: /^\/api\/pos\/requisitions(\/|$)/, resources: ['Daftar Purchase Order', 'Penerimaan Barang', 'Produk & Inventori', 'Housekeeping', 'Transaksi', 'Master Produk', 'POS'] },
  { pattern: /^\/api\/pos\/assets(\/|$)/, resources: ['Daftar Purchase Order', 'Penerimaan Barang', 'Produk & Inventori', 'Master Produk', 'Transaksi'] },
  { pattern: /^\/api\/pos\/goods-receipts(\/|$)/, resources: ['Penerimaan Barang', 'Daftar Purchase Order', 'Transaksi', 'Master Produk'] },
  { pattern: /^\/api\/pos\/suppliers(\/|$)/, resources: ['Supplier', 'Daftar Purchase Order', 'Transaksi', 'Master Produk', 'POS'] },
  { pattern: /^\/api\/pos\/food-cost(\/|$)/, resources: ['Analisis Food Cost', 'Master Produk', 'Laporan'] },
  { pattern: /^\/api\/pos\/hpp-calculator(\/|$)/, resources: ['Analisis Food Cost', 'Master Produk', 'Produk & Inventori', 'Laporan'] },
  { pattern: /^\/api\/pos\/(uoms|products|units|custom-units|raw-materials)(\/|$)/, resources: ['Produk & Inventori', 'Master Produk', 'Daftar Purchase Order', 'Penerimaan Barang', 'POS', 'Transaksi', 'Laporan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/(inventory|stock|reports|uoms|raw-materials|recipes|stock-movements|stock-balances|stock-adjustments|stock-opname|stock-transfers|stock-opening-balance|products|units|custom-units)(\/|$)/, resources: ['Produk & Inventori', 'Master Produk', 'POS', 'Transaksi', 'Laporan'] },
  { pattern: /^\/api\/pos\/menu(\/|$)/, resources: ['POS', 'Master Produk', 'Transaksi'] },
  { pattern: /^\/api\/pos\/communication-settings$/, resources: ['POS', 'Dokumen & Print', 'Pengaturan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/communication-settings$/, resources: ['Pengaturan'], action: 'edit', methods: ['PUT', 'PATCH'] },
  { pattern: /^\/api\/pos\/pricing-settings$/, resources: ['POS', 'Dokumen & Print', 'Pengaturan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pos\/pricing-settings$/, resources: ['Pengaturan'], action: 'edit', methods: ['PUT', 'PATCH'] },
  { pattern: /^\/api\/pos\/orders\/\d+$/, resources: ['POS'], action: 'edit', methods: ['DELETE'] },
  { pattern: /^\/api\/pos/, resources: ['POS'] },
  { pattern: /^\/api\/doku(\/|$)/, resources: ['DOKU', 'POS', 'Transaksi', 'Akuntansi', 'Pengaturan'] },

  { pattern: /^\/api\/rooms\/[^/]+\/status$/, resources: ['Kalender', 'Housekeeping', 'Master Kamar'] },
  { pattern: /^\/api\/room-categories/, resources: ['Kalender', 'Master Kamar'], methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/room-types/, resources: ['Kalender', 'Master Kamar'], methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/rooms/, resources: ['Kalender', 'Master Kamar'], methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/room-categories/, resources: ['Master Kamar'] },
  { pattern: /^\/api\/room-types/, resources: ['Master Kamar'] },
  { pattern: /^\/api\/rooms/, resources: ['Master Kamar'] },

  { pattern: /^\/api\/stay-charges\/rules/, resources: ['Master Kamar', 'Kalender', 'Transaksi'], methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/stay-charges\/rules/, resources: ['Master Kamar'] },
  { pattern: /^\/api\/stay-charges\/(post-charge|void-entry|correct-entry|delete-entry|folio-entry)/, resources: ['Transaksi', 'Kalender'] },

  { pattern: /^\/api\/pricing\/quote$/, resources: ['Master Kamar', 'Kalender', 'Dokumen & Print', 'Pengaturan', 'Transaksi'], action: 'view', methods: ['GET', 'HEAD', 'POST'] },
  { pattern: /^\/api\/pricing(\/|$)/, resources: ['Master Kamar', 'Kalender', 'Dokumen & Print', 'Pengaturan', 'Transaksi'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/pricing(\/|$)/, resources: ['Master Kamar', 'Pengaturan'] },

  { pattern: /^\/api\/ota-sources(\/|$)/, resources: ['Kalender', 'Pengaturan', 'Transaksi', 'Laporan', 'Akuntansi'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/ota-sources(\/|$)/, resources: ['Kalender', 'Pengaturan'] },

  { pattern: /^\/api\/reports\/daily-kpis(\/(drilldown|history))?$/, resources: ['Kalender', 'Laporan'], methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/reports\/accounting\/payables(\/|$)/, resources: ['Voucher Pembayaran', 'Akuntansi', 'Daftar Purchase Order', 'Transaksi', 'Laporan'] },
  { pattern: /^\/api\/reports\/accounting(\/|$)/, resources: ['Akuntansi', 'Laporan'] },
  { pattern: /^\/api\/reports\/(analytics-hub|financials)(\/|$)/, resources: ['Laporan', 'Akuntansi'] },
  { pattern: /^\/api\/reports/, resources: ['Laporan'] },
  { pattern: /^\/api\/accounting/, resources: ['Laporan'] },
  { pattern: /^\/api\/activity-logs/, resources: ['Log Aktivitas', 'Laporan', 'Pengaturan'], action: 'view' },

  { pattern: /^\/api\/access-control/, resources: ['Pengaturan'] },
  { pattern: /^\/api\/settings\/purchases\/categories\/[^/]+\/(activate|deactivate)$/, resources: ['Pengaturan'], action: 'edit' },
  { pattern: /^\/api\/settings\/property\/payment-instructions\/qris-image$/, resources: ['Pengaturan'], action: 'edit', methods: ['POST', 'DELETE'] },
  { pattern: /^\/api\/settings\/property\/payment-instructions/, resources: ['Dokumen & Print', 'Pengaturan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/settings\/property\/payment-instructions/, resources: ['Pengaturan'], action: 'edit', methods: ['PUT', 'PATCH'] },
  { pattern: /^\/api\/settings\/property\/registration-form\/terms/, resources: ['Dokumen & Print', 'Pengaturan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/settings\/property\/registration-form\/terms/, resources: ['Pengaturan'], action: 'edit', methods: ['PUT', 'PATCH'] },
  { pattern: /^\/api\/settings/, resources: ['Pengaturan'] },
  { pattern: /^\/api\/front-office/, resources: ['Pengaturan'] },
  { pattern: /^\/api\/properties\/[^/]+\/payment-instructions/, resources: ['Dokumen & Print', 'Pengaturan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/properties\/[^/]+\/payment-instructions/, resources: ['Pengaturan'], action: 'edit', methods: ['POST', 'PUT', 'PATCH', 'DELETE'] },
  { pattern: /^\/api\/properties\/[^/]+\/registration-form\/terms/, resources: ['Dokumen & Print', 'Pengaturan'], action: 'view', methods: ['GET', 'HEAD'] },
  { pattern: /^\/api\/properties\/[^/]+\/registration-form\/terms/, resources: ['Pengaturan'], action: 'edit', methods: ['PUT', 'PATCH'] },
  { pattern: /^\/api\/properties\/[^/]+\/(branding|features|quick-booking-rules|day-use)/, resources: ['Pengaturan'], methods: ['POST', 'PUT', 'PATCH', 'DELETE'] },
  { pattern: /^\/api\/properties(\/\d+)?$/, resources: ['Pengaturan'], methods: ['POST', 'PUT', 'PATCH', 'DELETE'] },

  { pattern: /^\/api\/reservations/, resources: ['Kalender'] },
  { pattern: /^\/api\/bookings/, resources: ['Kalender'] },
  { pattern: /^\/api\/availability/, resources: ['Kalender'] },
  { pattern: /^\/api\/tapechart/, resources: ['Kalender'] },
  { pattern: /^\/api\/room-operational-blocks/, resources: ['Kalender'] },
  { pattern: /^\/api\/identity/, resources: ['Kalender'] },
  { pattern: /^\/api\/ocr/, resources: ['Kalender'] },
  { pattern: /^\/api\/maintenance/, resources: ['Kalender'] },

  { pattern: /^\/api\/documents(\/|$)/, resources: ['Dokumen & Print'] },
];

const SKIP_PATTERNS = [
  /^\/api\/auth(\/|$)/,
  /^\/api\/access-control\/me$/,
  /^\/api\/access-control\/resources$/,
  /^\/api\/events$/,
  /^\/api\/help-docs(\/|$)/,
  /^\/api\/public\/(room-order|table-order)(\/|$)/,
  /^\/api\/webhooks\/doku(\/|$)/,
];

const READ_ONLY_SKIP_PATTERNS = [
  /^\/api\/properties(\/\d+)?$/,
];

function cleanPath(url: string): string {
  const raw = (url || '').split('?')[0] || '';
  const collapsed = raw.replace(/\/+/g, '/').toLowerCase();
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

export function inferAccessAction(method: string, path: string): AccessAction {
  const verb = (method || 'GET').toUpperCase();
  const normPath = cleanPath(path);
  if (verb === 'GET' || verb === 'HEAD') return 'view';
  if (verb === 'DELETE') return 'delete';
  if (verb === 'POST' && VIEW_LIKE_POST.some(pattern => pattern.test(normPath))) return 'view';
  if (DELETE_LIKE.some(pattern => pattern.test(normPath))) return 'delete';
  return 'edit';
}

export function matchOperationalAccessRule(
  path: string,
  method: string
): { resources: string[]; action: AccessAction } | null {
  const verb = (method || 'GET').toUpperCase();
  const normPath = cleanPath(path);
  for (const rule of OPERATIONAL_ACCESS_RULES) {
    if (!rule.pattern.test(normPath)) continue;
    if (rule.methods && !rule.methods.includes(verb)) continue;
    return {
      resources: rule.resources,
      action: rule.action || inferAccessAction(verb, normPath),
    };
  }
  return null;
}

export function shouldSkipOperationalAccessGuard(path: string, method = 'GET'): boolean {
  const normPath = cleanPath(path);
  const verb = (method || 'GET').toUpperCase();
  if (SKIP_PATTERNS.some(pattern => pattern.test(normPath))) {
    return true;
  }
  if ((verb === 'GET' || verb === 'HEAD') && READ_ONLY_SKIP_PATTERNS.some(pattern => pattern.test(normPath))) {
    return true;
  }
  return false;
}

/**
 * Fail-closed guard for Hak Akses navigation resources.
 * Unmapped routes are left untouched for their existing helpers.
 */
export function createOperationalAccessGuard(pool: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const path = cleanPath(req.originalUrl || req.url || '');
    if (!path.startsWith('/api/')) {
      next();
      return;
    }
    if (shouldSkipOperationalAccessGuard(path, req.method)) {
      next();
      return;
    }

    const matched = matchOperationalAccessRule(path, req.method);
    if (!matched) {
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        status: 'ERROR',
        code: 'UNAUTHORIZED',
        message: 'Akses ditolak. Silakan login terlebih dahulu.',
      });
      return;
    }

    try {
      const user = verifyToken(authHeader.split(' ')[1]);
      (req as any).user = user;

      const propertyId = Number(user.property_id);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        res.status(403).json({
          status: 'ERROR',
          code: 'PROPERTY_SCOPE_REQUIRED',
          message: 'Akses ditolak: akun tidak terkait properti yang valid.',
        });
        return;
      }

      let allowed = await hasAnyEffectivePermission(
        pool,
        propertyId,
        Number(user.id),
        matched.resources,
        matched.action
      );
      if (!allowed && req.method.toUpperCase() === 'POST' && matched.action === 'edit') {
        allowed = await hasAnyEffectivePermission(
          pool,
          propertyId,
          Number(user.id),
          matched.resources,
          'create'
        );
      }
      if (!allowed) {
        // Narrow exception: assigned-crew checklist PATCH/POST may proceed when the
        // user can view Employee Mobile or Housekeeping. Assignment is still enforced
        // in the housekeeping router. This does not grant Housekeeping edit/admin.
        if (isAssignedCrewChecklistMutationPath(path, req.method)) {
          const crewViewAllowed = await canReachAssignedCrewChecklistMutation(
            pool,
            propertyId,
            Number(user.id)
          );
          if (crewViewAllowed) {
            next();
            return;
          }
        }
        const denyMsg = `Akses ditolak. Akun Anda tidak memiliki hak akses ${matched.action.toUpperCase()} pada '${matched.resources.join(', ')}'.`;
        res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN',
          message: denyMsg,
          error: denyMsg,
        });
        return;
      }
      next();
    } catch (err: any) {
      if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') {
        res.status(401).json({
          status: 'ERROR',
          code: 'INVALID_TOKEN',
          message: 'Sesi login telah kedaluwarsa atau token tidak valid. Silakan login kembali.',
        });
        return;
      }
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'ACCESS_CONTROL_ERROR',
        message: err.message || 'Gagal memverifikasi hak akses.',
      });
    }
  };
}
