import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  getTransactions,
  getTransactionById,
  createManualTransaction,
  createPurchaseTransaction,
  updatePurchaseTransaction,
  createExpenseTransaction,
  updateExpenseTransaction,
  createIncomeTransaction,
  verifyTransaction,
  updatePurchaseReceivingStatus,
  executePurchaseLifecycle,
  settleTransactionPayment,
  getCustomCategories,
  createCustomCategory,
  toggleCustomCategory,
  voidTransaction,
  softDeleteTransaction,
  hardDeleteTransaction,
  reconcileHistoricalTransactions,
  addTransactionAttachment,
  deleteTransactionAttachment,
  TRANSACTION_CATEGORIES,
  DEPARTMENTS,
  executeExpenseLifecycle,
} from './transactionService';
import { getBookingSalesDetail } from './bookingSalesDetailService';
import { resolveAuthenticatedTransactionRead, resolveAuthenticatedTransactionWrite } from './transactionReadAuth';
import { getPurchaseFormOptions } from './purchaseSettingsService';
import {
  TransactionFilterParams,
  TransactionType,
  TransactionStatus,
  VerificationStatus,
  ReceivingStatus,
  AttachmentPurpose
} from './transactionTypes';
import { isPlatformSuperAdmin, verifyToken, getUserEffectivePermissions } from '../auth/authService';
import {
  getScopedTransactionAttachment,
  resolveSafeTransactionAttachmentPath,
  TRANSACTION_ATTACHMENT_UPLOAD_DIR
} from './transactionAttachmentAccess';

const txUploadDir = path.join(__dirname, '..', '..', '..', 'uploads', 'transactions');
fs.mkdirSync(txUploadDir, { recursive: true });

const txStorage = multer.diskStorage({
  destination: (_req: any, _file: any, cb: (error: Error | null, destination: string) => void) => {
    cb(null, txUploadDir);
  },
  filename: (_req: any, file: any, cb: (error: Error | null, filename: string) => void) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ['.jpg', '.jpeg', '.png', '.pdf'].includes(ext) ? ext : '.jpg';
    const safeName = `tx-att-${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`;
    cb(null, safeName);
  }
});

const uploadAttachment = multer({
  storage: txStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (_req: any, file: any, cb: any) => {
    const allowed = ['image/jpeg', 'image/png', 'application/pdf'];
    if (allowed.includes(file.mimetype)) {
      return cb(null, true);
    }
    cb(new Error('Tipe file tidak didukung. Harap unggah file JPG, PNG, atau PDF.'));
  }
});

export function createTransactionsRouter(pool: Pool): Router {
  const router = Router();

  /**
   * GET /api/transactions/categories
   * Returns list of transaction categories (system + active custom) and HRD departments for UI dropdowns.
   */
  router.get('/categories', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.query.property_id || (req as any).propertyId || 1);

      let activeDepartments: Array<{ id?: number; code: string; name: string }> = DEPARTMENTS;
      try {
        const hrDeptRes = await pool.query(
          `SELECT id, code, name
             FROM hr_departments
            WHERE property_id = $1
              AND is_active = TRUE
              AND COALESCE(is_test_data, FALSE) = FALSE
            ORDER BY sort_order ASC, name ASC, id ASC`,
          [propertyId]
        );
        if ((hrDeptRes.rowCount ?? 0) > 0) {
          activeDepartments = hrDeptRes.rows.map((r: any) => ({
            id: Number(r.id),
            code: String(r.code),
            name: String(r.name),
          }));
        }
      } catch (_deptErr) {
        // Fallback to static DEPARTMENTS if hr_departments table is unavailable
      }

      const legacyToHrMap: Record<string, string> = {
        FRONT_OFFICE: 'FO',
        HOUSEKEEPING: 'HK',
        FNB: 'FB',
        MAINTENANCE: 'EN',
        ADMIN: 'FA',
        HRD: 'HR',
        GENERAL: 'GA',
      };

      const resolveDeptCode = (rawCode?: string | null): string => {
        const code = String(rawCode || 'GENERAL').trim().toUpperCase();
        if (activeDepartments.some((d) => d.code.toUpperCase() === code)) {
          return activeDepartments.find((d) => d.code.toUpperCase() === code)!.code;
        }
        const mapped = legacyToHrMap[code];
        if (mapped && activeDepartments.some((d) => d.code.toUpperCase() === mapped)) {
          return activeDepartments.find((d) => d.code.toUpperCase() === mapped)!.code;
        }
        return rawCode || activeDepartments[0]?.code || 'GENERAL';
      };

      const systemCategories = Object.entries(TRANSACTION_CATEGORIES).map(([code, meta]) => ({
        code,
        name: meta.name,
        type: meta.type,
        default_department: resolveDeptCode(meta.defaultDept),
        allow_manual: meta.allowManual,
        is_custom: false,
        is_active: true
      }));

      const customRows = await getCustomCategories(pool, propertyId);
      const customCategories = customRows
        .filter(c => c.is_active)
        .map(c => ({
          code: c.code,
          name: c.name,
          type: c.transaction_type as TransactionType,
          default_department: resolveDeptCode(c.department_code),
          allow_manual: true,
          is_custom: true,
          is_active: true
        }));

      return res.json({
        success: true,
        data: {
          categories: [...systemCategories, ...customCategories],
          departments: activeDepartments
        }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/transactions/categories/custom
   * List custom categories.
   */
  router.get('/categories/custom', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.query.property_id || (req as any).propertyId || 1);
      const type = req.query.type ? (String(req.query.type).toUpperCase() as TransactionType) : undefined;
      const categories = await getCustomCategories(pool, propertyId, type);
      return res.json({ success: true, data: categories });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * POST /api/transactions/categories/custom
   * Create a new custom category.
   */
  router.post('/categories/custom', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || (req as any).propertyId || 1);
      const { code, name, transaction_type, department_code } = req.body;

      const created = await createCustomCategory(pool, {
        property_id: propertyId,
        code,
        name,
        transaction_type: (transaction_type || 'EXPENSE').toUpperCase(),
        department_code: department_code || 'GENERAL'
      });

      return res.status(201).json({ success: true, data: created });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  /**
   * PATCH /api/transactions/categories/custom/:code/toggle
   * Toggle active state of a custom category.
   */
  router.patch('/categories/custom/:code/toggle', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || (req as any).propertyId || 1);
      const updated = await toggleCustomCategory(pool, propertyId, req.params.code, req.body.actor_name);
      return res.json({ success: true, data: updated });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/transactions
   * Query transactions with filter params.
   */
  router.get('/', async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionRead({ req, res, pool });
      if (!scoped) return;

      const params: TransactionFilterParams = {
        property_id: scoped.propertyId,
        transaction_type: req.query.transaction_type ? (String(req.query.transaction_type).toUpperCase() as TransactionType) : undefined,
        source_type: req.query.source_type ? String(req.query.source_type) : undefined,
        category_code: req.query.category_code ? String(req.query.category_code) : undefined,
        department_code: req.query.department_code ? String(req.query.department_code) : undefined,
        payment_status: req.query.payment_status ? String(req.query.payment_status) : undefined,
        payment_method: req.query.payment_method ? String(req.query.payment_method) : undefined,
        transaction_status: req.query.transaction_status ? (String(req.query.transaction_status).toUpperCase() as TransactionStatus) : undefined,
        verification_status: req.query.verification_status ? (String(req.query.verification_status).toUpperCase() as VerificationStatus) : undefined,
        receiving_status: req.query.receiving_status ? (String(req.query.receiving_status).toUpperCase() as ReceivingStatus) : undefined,
        operational_status: req.query.operational_status ? String(req.query.operational_status).toUpperCase() : undefined,
        operational_sheet: req.query.operational_sheet ? String(req.query.operational_sheet).toUpperCase() : undefined,
        start_date: req.query.start_date ? String(req.query.start_date) : undefined,
        end_date: req.query.end_date ? String(req.query.end_date) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        party_name: req.query.party_name ? String(req.query.party_name) : undefined,
        reservation_id: req.query.reservation_id ? Number(req.query.reservation_id) : undefined,
        booking_id: req.query.booking_id ? String(req.query.booking_id) : undefined,
        supplier_id: req.query.supplier_id ? Number(req.query.supplier_id) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 50,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      };

      // Statistik POS (pos_order_count / pos_open_count) hanya dikirim bila
      // pengguna memiliki permission pos.view. Ditetapkan di router, bukan
      // dari req.query / req.body, agar tidak dapat di-inject oleh client.
      let includePosStats = false;
      try {
        const permKeys = await getUserEffectivePermissions(pool, scoped.user.id);
        includePosStats = permKeys.includes('pos.view');
      } catch {
        // getUserEffectivePermissions gagal (mis. akun dihapus di tengah request)
        // → default false; tidak bocorkan statistik POS.
        includePosStats = false;
      }
      params.includePosStats = includePosStats;
      params.includePiutangCount = true;

      const result = await getTransactions(pool, params);
      return res.json({
        success: true,
        data: result
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  });

  /**
   * GET /api/transactions/sales/bookings/:bookingId
   * Read-only lifetime booking-level Penjualan detail.
   */
  router.get('/sales/bookings/:bookingId', async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionRead({ req, res, pool });
      if (!scoped) return;

      const detail = await getBookingSalesDetail(pool, scoped.propertyId, String(req.params.bookingId || ''));
      return res.json({
        success: true,
        data: detail
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        code: err.code || 'BOOKING_SALES_DETAIL_ERROR',
        error: err.message
      });
    }
  });

  /**
   * GET /api/transactions/:id
   * Get detail of a transaction.
   */
  router.get('/:id', async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionRead({ req, res, pool });
      if (!scoped) return;

      const tx = await getTransactionById(pool, scoped.propertyId, req.params.id);
      return res.json({
        success: true,
        data: tx
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        code: err.code || 'TRANSACTION_NOT_FOUND',
        error: err.message
      });
    }
  });

  /**
   * GET /api/transactions/purchases/form-options
   * Active purchase categories + allowed HR departments for the create form.
   */
  router.get('/purchases/form-options', async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionRead({ req, res, pool });
      if (!scoped) return;
      const data = await getPurchaseFormOptions(pool, scoped.propertyId);
      return res.json({ success: true, data });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({ success: false, error: err.message });
    }
  });

  /**
   * POST /api/transactions/purchases
   * Dedicated Pembelian (Purchase) creation with multi-line items.
   */
  router.post('/purchases', async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionWrite({ req, res, pool });
      if (!scoped) return;

      const created = await createPurchaseTransaction(pool, {
        property_id: scoped.propertyId,
        transaction_date: req.body.transaction_date,
        category_code: req.body.category_code,
        category_name: req.body.category_name,
        po_id: req.body.po_id,
        purchase_category_id: req.body.purchase_category_id,
        supplier_id: req.body.supplier_id,
        supplier_name: req.body.supplier_name,
        supplier_phone: req.body.supplier_phone,
        supplier_bank_name: req.body.supplier_bank_name,
        supplier_bank_account: req.body.supplier_bank_account,
        supplier_address: req.body.supplier_address,
        source_reference: req.body.source_reference,
        receiving_status: req.body.receiving_status,
        received_at: req.body.received_at,
        department_code: req.body.department_code,
        department_id: req.body.department_id,
        description: req.body.description,
        lines: req.body.lines || [],
        discount_amount: req.body.discount_amount,
        transaction_discount: req.body.transaction_discount,
        rounding_amount: req.body.rounding_amount,
        payment_method: req.body.payment_method,
        paid_amount: req.body.paid_amount,
        is_immediately_paid: req.body.is_immediately_paid,
        notes: req.body.notes,
        actor_name: req.body.actor_name || scoped.user.full_name || scoped.user.username || 'Staff',
        actor_user_id: req.body.actor_user_id || String(scoped.user.id)
      });

      return res.status(201).json({
        success: true,
        message: 'Transaksi pembelian berhasil dibuat',
        data: created
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * POST /api/transactions/expenses
   * Dedicated Pengeluaran (Expense) creation.
   */
  router.post('/expenses', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
      const created = await createExpenseTransaction(pool, {
        property_id: propertyId,
        transaction_date: req.body.transaction_date,
        category_code: req.body.category_code,
        category_name: req.body.category_name,
        department_code: req.body.department_code,
        supplier_id: req.body.supplier_id,
        party_name: req.body.party_name,
        description: req.body.description,
        amount: Number(req.body.amount),
        payment_method: req.body.payment_method,
        source_reference: req.body.source_reference,
        is_paid: req.body.is_paid !== false,
        notes: req.body.notes,
        recipient_bank_name: req.body.recipient_bank_name || null,
        recipient_bank_account: req.body.recipient_bank_account || null,
        recipient_bank_holder: req.body.recipient_bank_holder || null,
        recipient_email: req.body.recipient_email || null,
        actor_name: req.body.actor_name || (req as any).user?.name || 'Staff',
        actor_user_id: req.body.actor_user_id || (req as any).user?.id || null
      });

      return res.status(201).json({
        success: true,
        message: 'Transaksi pengeluaran berhasil dibuat',
        data: created
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * POST /api/transactions/incomes
   * Dedicated Pemasukan Manual (Income) creation.
   */
  router.post('/incomes', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
      const created = await createIncomeTransaction(pool, {
        property_id: propertyId,
        transaction_date: req.body.transaction_date,
        category_code: req.body.category_code,
        category_name: req.body.category_name,
        department_code: req.body.department_code,
        customer_name: req.body.customer_name || req.body.party_name,
        phone: req.body.phone,
        description: req.body.description,
        amount: Number(req.body.amount),
        payment_method: req.body.payment_method || 'CASH',
        source_reference: req.body.source_reference,
        lines: req.body.lines,
        notes: req.body.notes,
        actor_name: req.body.actor_name || (req as any).user?.name || 'Staff',
        actor_user_id: req.body.actor_user_id || (req as any).user?.id || null
      });

      return res.status(201).json({
        success: true,
        message: 'Transaksi pemasukan berhasil dibuat',
        data: created
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * POST /api/transactions/:id/verify
   * Verify or reject a transaction.
   */
  router.post('/:id/verify', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId);
      if (!propertyId || Number.isNaN(propertyId) || propertyId <= 0) {
        return res.status(400).json({ success: false, error: 'property_id wajib diisi dan harus valid' });
      }
      const id = req.params.id;
      const { verification_status, verification_note, actor_name, actor_user_id } = req.body;

      // For PURCHASE, route through unified lifecycle to enforce auto-rules (VERIFIED => SELESAI).
      // For non-PURCHASE, retain legacy verify path without workflow side-effects.
      const txCheck = await getTransactionById(pool, propertyId, id).catch(() => null);
      const isPurchase = txCheck?.transaction_type === 'PURCHASE';
      const isExpense = txCheck?.transaction_type === 'EXPENSE';

      let updated: any;
      if (isPurchase) {
        updated = await executePurchaseLifecycle(pool, id, {
          property_id: propertyId,
          action: 'SET_VERIFICATION',
          verification_status,
          reason: verification_note ? String(verification_note).trim() : null,
          actor_name: actor_name || (req as any).user?.name || 'Supervisor',
          actor_user_id: actor_user_id || (req as any).user?.id || null,
        });
      } else if (isExpense) {
        updated = await executeExpenseLifecycle(pool, id, {
          property_id: propertyId,
          action: 'SET_VERIFICATION',
          verification_status,
          reason: verification_note ? String(verification_note).trim() : null,
          actor_name: actor_name || (req as any).user?.name || 'Supervisor',
          actor_user_id: actor_user_id || (req as any).user?.id || null,
        });
      } else {
        updated = await verifyTransaction(pool, id, {
          property_id: propertyId,
          verification_status,
          verification_note,
          actor_name: actor_name || (req as any).user?.name || 'Supervisor',
          actor_user_id: actor_user_id || (req as any).user?.id || null
        });
      }

      return res.json({
        success: true,
        message: `Status verifikasi transaksi berhasil diubah menjadi ${verification_status}`,
        data: updated
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * PATCH /api/transactions/:id/receiving
   * Update purchase physical receiving status.
   */
  router.patch('/:id/receiving', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId);
      if (!propertyId || Number.isNaN(propertyId) || propertyId <= 0) {
        return res.status(400).json({ success: false, error: 'property_id wajib diisi dan harus valid' });
      }
      const id = req.params.id;
      const { receiving_status, received_at, actor_name, actor_user_id } = req.body;

      // For PURCHASE, route through unified lifecycle so workflow/receiving remain decoupled.
      // For non-PURCHASE, reject since receiving_status is purchase-specific.
      const txCheck = await getTransactionById(pool, propertyId, id).catch(() => null);
      const isPurchase = txCheck?.transaction_type === 'PURCHASE';

      let updated: any;
      if (!isPurchase) {
        const err: any = new Error(`Status penerimaan barang hanya berlaku untuk transaksi Pembelian (PURCHASE)`);
        err.statusCode = 400;
        throw err;
      }

      updated = await executePurchaseLifecycle(pool, id, {
        property_id: propertyId,
        action: 'SET_RECEIVING',
        receiving_status,
        received_at,
        actor_name: actor_name || (req as any).user?.name || 'Staff',
        actor_user_id: actor_user_id || (req as any).user?.id || null,
      });

      return res.json({
        success: true,
        message: `Status penerimaan berhasil diubah menjadi ${receiving_status}`,
        data: updated
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * PATCH /api/transactions/purchases/:id/lifecycle
   * Canonical purchase lifecycle endpoint (PURCHASE-2A2).
   * Atomic, row-locked mutation with server-driven auto-rules.
   */
  router.patch('/purchases/:id/lifecycle', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId);
      if (!propertyId || Number.isNaN(propertyId) || propertyId <= 0) {
        return res.status(400).json({ success: false, error: 'property_id wajib diisi dan harus valid' });
      }
      const id = req.params.id;
      const action = req.body?.action;
      const approvalStatus = req.body?.approval_status;
      const receivingStatus = req.body?.receiving_status;
      const verificationStatus = req.body?.verification_status;
      const workflowStatus = req.body?.workflow_status;
      const reason = req.body?.reason ? String(req.body.reason).trim() : null;
      const actorName = req.body?.actor_name || (req as any).user?.name || null;
      const actorUserId = req.body?.actor_user_id || (req as any).user?.id || null;

      if (!action) {
        return res.status(400).json({ success: false, error: 'action wajib diisi' });
      }

      // Hardened property scoping: ordinary user must own property; super-admin can cross-scope.
      let scopedPropertyId = propertyId;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        let user: { id: number; property_id: number };
        try {
          user = verifyToken(authHeader.split(' ')[1]);
          const isSuperAdmin = await isPlatformSuperAdmin(pool, user.id);
          if (!isSuperAdmin && Number(user.property_id) !== scopedPropertyId) {
            return res.status(403).json({
              success: false,
              error: `Akses ditolak. Anda tidak memiliki izin untuk mengubah lifecycle transaksi property ${scopedPropertyId}.`
            });
          }
        } catch {
          // No token or invalid token: fall through to property_id validation below.
        }
      }

      const updated = await executePurchaseLifecycle(pool, id, {
        property_id: scopedPropertyId,
        action,
        approval_status: approvalStatus,
        receiving_status: receivingStatus,
        received_at: req.body?.received_at || null,
        verification_status: verificationStatus,
        workflow_status: workflowStatus,
        reason,
        actor_name: actorName,
        actor_user_id: actorUserId,
      });

      return res.json({
        success: true,
        message: `Lifecycle transaksi berhasil diperbarui: ${action}`,
        data: updated
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
    * PATCH /api/transactions/expenses/:id/lifecycle
    * Canonical expense lifecycle endpoint (EXPENSE-1C).
    * Atomic, row-locked mutation with server-driven auto-rules.
    */
   router.patch('/expenses/:id/lifecycle', async (req: Request, res: Response) => {
     try {
       const scoped = await resolveAuthenticatedTransactionWrite({ req, res, pool });
       if (!scoped) return;

       const id = req.params.id;
       const action = req.body?.action;
       const approvalStatus = req.body?.approval_status;
       const verificationStatus = req.body?.verification_status;
       const workflowStatus = req.body?.workflow_status;
       const reason = req.body?.reason ? String(req.body.reason).trim() : null;
       const actorName = req.body?.actor_name || scoped.user?.full_name || scoped.user?.username || null;
       const actorUserId = req.body?.actor_user_id || String(scoped.user?.id) || null;

       if (!action) {
         return res.status(400).json({ success: false, error: 'action wajib diisi' });
       }

       const updated = await executeExpenseLifecycle(pool, id, {
         property_id: scoped.propertyId,
         action,
         approval_status: approvalStatus,
         verification_status: verificationStatus,
         workflow_status: workflowStatus,
         reason,
         actor_name: actorName,
         actor_user_id: actorUserId,
       });

       return res.json({
         success: true,
         message: `Lifecycle transaksi berhasil diperbarui: ${action}`,
         data: updated
       });
     } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
   });

  /**
   * POST /api/transactions/:id/settle
   * Record a settlement payment against transaction.
   */
  router.post('/:id/settle', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
      const id = req.params.id;
      const { amount, payment_method, notes, actor_name, actor_user_id } = req.body;

      const updated = await settleTransactionPayment(pool, id, {
        property_id: propertyId,
        amount: Number(amount),
        payment_method: payment_method || 'TRANSFER',
        notes,
        actor_name: actor_name || (req as any).user?.name || 'Staff',
        actor_user_id: actor_user_id || (req as any).user?.id || null
      });

       return res.json({
        success: true,
        message: 'Pelunasan transaksi berhasil dicatat',
        data: updated
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * POST /api/transactions/manual
   * Create a manual transaction (Generic).
   */
  router.post('/manual', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
      const {
        transaction_type,
        category_code,
        category_name,
        department_code,
        description,
        amount,
        party_name,
        source_reference,
        payment_method,
        notes,
        actor_name,
        actor_user_id
      } = req.body;

      const created = await createManualTransaction(pool, {
        property_id: propertyId,
        transaction_type,
        category_code,
        category_name,
        department_code,
        description,
        amount: Number(amount),
        party_name,
        source_reference,
        payment_method,
        notes,
        actor_name: actor_name || (req as any).user?.name || 'Staff',
        actor_user_id: actor_user_id || (req as any).user?.id || null
      });

      return res.status(201).json({
        success: true,
        message: 'Transaksi berhasil dicatat',
        data: created
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  });

  /**
   * GET /api/transactions/:id/attachments/:attachmentId/file
   * Authenticated private stream. Property isolation is fail-closed.
   */
  router.get('/:id/attachments/:attachmentId/file', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        status: 'ERROR',
        code: 'UNAUTHORIZED',
        message: 'Akses ditolak. Silakan login terlebih dahulu untuk mengakses lampiran transaksi.'
      });
    }

    let user: { id: number; property_id: number };
    try {
      user = verifyToken(authHeader.split(' ')[1]);
    } catch {
      return res.status(401).json({
        status: 'ERROR',
        code: 'INVALID_TOKEN',
        message: 'Sesi login telah kedaluwarsa atau token tidak valid. Silakan login kembali.'
      });
    }

    const transactionId = Number(req.params.id);
    const attachmentId = Number(req.params.attachmentId);
    if (!Number.isInteger(transactionId) || transactionId <= 0 || !Number.isInteger(attachmentId) || attachmentId <= 0) {
      return res.status(400).json({
        status: 'ERROR',
        code: 'VALIDATION_ERROR',
        message: 'ID transaksi atau lampiran tidak valid.'
      });
    }

    const requestedPropertyId = Number(req.query.property_id || user.property_id);
    if (!Number.isInteger(requestedPropertyId) || requestedPropertyId <= 0) {
      return res.status(400).json({
        status: 'ERROR',
        code: 'INVALID_PROPERTY_ID',
        message: 'property_id tidak valid.'
      });
    }

    try {
      const isSuperAdmin = await isPlatformSuperAdmin(pool, user.id);
      if (!isSuperAdmin && Number(user.property_id) !== requestedPropertyId) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN',
          message: 'Akses ditolak. Anda tidak memiliki izin untuk melihat lampiran dari properti lain.'
        });
      }

      const scoped = await getScopedTransactionAttachment(
        pool,
        requestedPropertyId,
        transactionId,
        attachmentId
      );
      if (!scoped.transactionFound || !scoped.attachment) {
        return res.status(404).json({
          status: 'ERROR',
          code: 'ATTACHMENT_NOT_FOUND',
          message: 'Lampiran transaksi tidak ditemukan.'
        });
      }

      const safePath = resolveSafeTransactionAttachmentPath(
        scoped.attachment.storage_path,
        TRANSACTION_ATTACHMENT_UPLOAD_DIR
      );

      const mimeType = scoped.attachment.mime_type || 'application/octet-stream';
      const downloadName = scoped.attachment.original_name || scoped.attachment.file_name || 'attachment';

      if (safePath && fs.existsSync(safePath)) {
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(downloadName)}"`);
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        return res.sendFile(safePath);
      }

      if (scoped.attachment.file_data && Buffer.isBuffer(scoped.attachment.file_data)) {
        if (safePath) {
          try {
            fs.mkdirSync(TRANSACTION_ATTACHMENT_UPLOAD_DIR, { recursive: true });
            fs.writeFileSync(safePath, scoped.attachment.file_data);
          } catch {
            // non-fatal cache write
          }
        }
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(downloadName)}"`);
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        return res.send(scoped.attachment.file_data);
      }

      return res.status(404).json({
        status: 'ERROR',
        code: 'FILE_NOT_FOUND',
        message: 'File lampiran tidak ditemukan. Silakan unggah ulang bukti bayar.'
      });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: err.message || 'Gagal memuat lampiran transaksi'
      });
    }
  });

  /**
   * POST /api/transactions/:id/attachments
   * Upload purpose-aware attachment for a transaction.
   */
  router.post('/:id/attachments', (req: Request, res: Response) => {
    uploadAttachment.single('file')(req as any, res as any, async (err: any) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ success: false, error: 'Ukuran file melebihi batas maksimum 10MB' });
        }
        return res.status(400).json({ success: false, error: err.message || 'Gagal mengunggah file' });
      }

      if (!req.file) {
        return res.status(400).json({ success: false, error: 'File bukti transaksi wajib disertakan' });
      }

      try {
        const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
        const transactionId = req.params.id;
        const actorName = req.body.actor_name || (req as any).user?.name || 'Staff';
        const purpose: AttachmentPurpose = req.body.attachment_purpose || 'RECEIPT';

        const storagePath = `/uploads/transactions/${req.file.filename}`;
        let fileData: Buffer | null = null;
        try {
          if (req.file.path && fs.existsSync(req.file.path)) {
            fileData = fs.readFileSync(req.file.path);
          }
        } catch {
          // ignore cache read failure
        }

        const createdAttachment = await addTransactionAttachment(pool, propertyId, transactionId, {
          fileName: req.file.filename,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          fileSize: req.file.size,
          storagePath,
          uploadedBy: actorName,
          attachmentPurpose: purpose,
          fileData,
        });

        return res.status(201).json({
          success: true,
          message: 'Bukti transaksi berhasil diunggah',
          data: createdAttachment
        });
      } catch (uploadErr: any) {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(uploadErr.statusCode || 500).json({
          success: false,
          error: uploadErr.message
        });
      }
    });
  });

  /**
   * DELETE /api/transactions/:id/attachments/:attachmentId
   * Delete an attachment from a transaction with verification safety.
   */
  router.delete('/:id/attachments/:attachmentId', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
      const transactionId = req.params.id;
      const attachmentId = req.params.attachmentId;
      const actorName = req.body.actor_name || (req as any).user?.name || 'Staff';

      await deleteTransactionAttachment(pool, propertyId, transactionId, attachmentId, actorName);

      return res.json({
        success: true,
        message: 'Bukti transaksi berhasil dihapus'
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  });

  /**
   * POST /api/transactions/:id/void
   * Void a transaction with compensating reversal.
   */
  router.post('/:id/void', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId);
      if (!propertyId || Number.isNaN(propertyId) || propertyId <= 0) {
        return res.status(400).json({ success: false, error: 'property_id wajib diisi dan harus valid' });
      }
      const id = req.params.id;
      const { reason, actor_name, actor_user_id } = req.body;

      const result = await voidTransaction(pool, propertyId, id, {
        reason: reason || 'Pembatalan manual oleh pengguna',
        actorName: actor_name || (req as any).user?.name || 'Staff',
        actorUserId: actor_user_id || (req as any).user?.id || null
      });

      return res.json({
        success: true,
        message: 'Transaksi berhasil dibatalkan',
        data: result
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  });

  /**
   * POST /api/transactions/:id/soft-delete
   * Soft-delete an eligible draft transaction to move it to the HAPUS sheet.
   */
  router.post('/:id/soft-delete', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId);
      if (!propertyId || Number.isNaN(propertyId) || propertyId <= 0) {
        return res.status(400).json({ success: false, error: 'property_id wajib diisi dan harus valid' });
      }
      const id = req.params.id;
      const { delete_reason, actor_name, actor_user_id } = req.body;

      if (!delete_reason || !delete_reason.trim()) {
        return res.status(400).json({ success: false, error: 'Alasan hapus wajib diisi' });
      }

      const result = await softDeleteTransaction(pool, propertyId, id, {
        property_id: propertyId,
        delete_reason: delete_reason.trim(),
        actor_name: actor_name || (req as any).user?.name || 'Staff',
        actor_user_id: actor_user_id || (req as any).user?.id || null
      });

      return res.json({
        success: true,
        message: 'Draft transaksi berhasil dipindahkan ke sheet Hapus',
        data: result
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  /**
   * POST / DELETE /api/transactions/:id/hard-delete
   * Permanently deletes a transaction (and its underlying booking/reservation/POS/folio records)
   * so it disappears completely from Pusat Transaksi, Kalender, and Laporan.
   */
  const handleHardDelete = async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body?.property_id || req.query?.property_id || (req as any).propertyId);
      if (!propertyId || Number.isNaN(propertyId) || propertyId <= 0) {
        return res.status(400).json({ success: false, error: 'property_id wajib diisi dan harus valid' });
      }
      const id = req.params.id;
      const actorName = req.body?.actor_name || req.query?.actor_name || (req as any).user?.full_name || (req as any).user?.name || 'Staff';
      const actorUserId = req.body?.actor_user_id || req.query?.actor_user_id || (req as any).user?.id || null;

      const result = await hardDeleteTransaction(pool, propertyId, id, {
        actorName: String(actorName),
        actorUserId,
      });

      return res.json({
        success: true,
        message: 'Transaksi berhasil dihapus permanen',
        data: result,
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        code: err.code || undefined,
        error: err.message || 'Gagal menghapus transaksi secara permanen',
      });
    }
  };
  router.post('/:id/hard-delete', handleHardDelete);
  router.delete('/:id/hard-delete', handleHardDelete);

  /**
   * POST /api/transactions/reconcile
   * Dry-run or active historical projection reconciliation.
   */
  router.post('/reconcile', async (req: Request, res: Response) => {
    try {
      const propertyId = Number(req.body.property_id || req.query.property_id || (req as any).propertyId || 1);
      const dryRun = req.body.dry_run !== false;

      const result = await reconcileHistoricalTransactions(pool, propertyId, dryRun);
      return res.json({
        success: true,
        data: result
      });
    } catch (err: any) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  });

  /**
   * PATCH / PUT /api/transactions/purchases/:id
   * Update existing Purchase transaction (PROSES only).
   * Maintains line identities, verifies non-terminal and ceiling checks.
   */
  const handleUpdatePurchase = async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionWrite({ req, res, pool });
      if (!scoped) return;

      const id = req.params.id;
      const body = req.body;

      const actorName = body.actor_name || scoped.user?.full_name || scoped.user?.username || null;
      const actorUserId = body.actor_user_id || String(scoped.user?.id) || null;

      const updated = await updatePurchaseTransaction(pool, id, {
        property_id: scoped.propertyId,
        transaction_date: body.transaction_date,
        category_code: body.category_code,
        category_name: body.category_name,
        purchase_category_id: body.purchase_category_id,
        department_code: body.department_code,
        department_id: body.department_id,
        supplier_id: body.supplier_id,
        supplier_name: body.supplier_name,
        supplier_phone: body.supplier_phone,
        supplier_bank_name: body.supplier_bank_name,
        supplier_bank_account: body.supplier_bank_account,
        supplier_address: body.supplier_address,
        source_reference: body.source_reference,
        description: body.description,
        lines: body.lines,
        discount_amount: body.discount_amount,
        transaction_discount: body.transaction_discount,
        rounding_amount: body.rounding_amount,
        payment_method: body.payment_method,
        receiving_status: body.receiving_status,
        received_at: body.received_at,
        notes: body.notes,
        actor_name: actorName,
        actor_user_id: actorUserId,
      });

      return res.json({
        success: true,
        message: 'Transaksi pembelian berhasil diperbarui',
        data: updated
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  };
  router.patch('/purchases/:id', handleUpdatePurchase);
  router.put('/purchases/:id', handleUpdatePurchase);

  /**
   * PATCH /api/transactions/expenses/:id
   * EDIT-1B: Update existing Expense transaction (PROSES only).
   * Atomic payment synchronization, verification reset, audit log.
   */
  router.patch('/expenses/:id', async (req: Request, res: Response) => {
    try {
      const scoped = await resolveAuthenticatedTransactionWrite({ req, res, pool });
      if (!scoped) return;

      const id = req.params.id;
      const body = req.body;

      // actor metadata
      const actorName = body.actor_name || scoped.user?.full_name || scoped.user?.username || null;
      const actorUserId = body.actor_user_id || String(scoped.user?.id) || null;

      const updated = await updateExpenseTransaction(pool, id, {
        property_id: scoped.propertyId,
        transaction_date: body.transaction_date,
        category_code: body.category_code,
        category_name: body.category_name,
        department_code: body.department_code,
        supplier_id: body.supplier_id ?? null,
        party_name: body.party_name ?? null,
        description: body.description,
        amount: Number(body.amount),
        payment_method: body.payment_method || null,
        source_reference: body.source_reference || null,
        notes: body.notes || null,
        recipient_bank_name: body.recipient_bank_name || null,
        recipient_bank_account: body.recipient_bank_account || null,
        recipient_bank_holder: body.recipient_bank_holder || null,
        recipient_email: body.recipient_email || null,
        actor_name: actorName,
        actor_user_id: actorUserId,
      });

      return res.json({
        success: true,
        message: 'Transaksi pengeluaran berhasil diperbarui',
        data: updated
      });
    } catch (err: any) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || undefined,
        error: err.message
      });
    }
  });

  return router;
}