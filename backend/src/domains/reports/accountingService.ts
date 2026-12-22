import { Pool } from 'pg';
import { syncPurchaseTransactionForPo } from '../pos/posPurchaseOrderService';

let schemaInitialized = false;
const initializedProperties = new Set<number>();

const DEFAULT_SYSTEM_ACCOUNTS: Array<{
  account_number: string;
  account_name: string;
  classification: string;
}> = [
  { account_number: '11101', account_name: 'Kas', classification: 'Kas & Bank' },
  { account_number: '11102', account_name: 'Bank', classification: 'Kas & Bank' },
  { account_number: '11105', account_name: 'Transfer BCA', classification: 'Kas & Bank' },
  { account_number: '11106', account_name: 'Qris', classification: 'Kas & Bank' },
  {
    account_number: '11200',
    account_name: 'Investasi jangka pendek dan surat berharga',
    classification: 'Investasi jangka pendek',
  },
  { account_number: '11300', account_name: 'Piutang', classification: 'Piutang' },
  { account_number: '11400', account_name: 'Persediaan Barang Dagang', classification: 'Persediaan' },
  { account_number: '12000', account_name: 'Aset Tetap', classification: 'Peralatan' },
  { account_number: '21000', account_name: 'Hutang Usaha', classification: 'Kewajiban Lancar' },
];

export async function ensureAccountingSchema(pool: Pool, propertyId = 1): Promise<void> {
  if (!schemaInitialized) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS accounting_coa_accounts (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        account_number VARCHAR(32) NOT NULL,
        account_name VARCHAR(160) NOT NULL,
        classification VARCHAR(80) NOT NULL DEFAULT 'Kas & Bank',
        opening_balance NUMERIC(16, 2) NOT NULL DEFAULT 0,
        opening_date DATE NULL,
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (property_id, account_number)
      );

      CREATE TABLE IF NOT EXISTS accounting_bank_accounts (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        bank_name VARCHAR(120) NOT NULL,
        account_number VARCHAR(80) NOT NULL DEFAULT '-',
        account_holder VARCHAR(160) NOT NULL DEFAULT '-',
        balance NUMERIC(16, 2) NOT NULL DEFAULT 0,
        notes TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS accounting_investor_transfers (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        source_account VARCHAR(80) NOT NULL,
        investor_name VARCHAR(160) NOT NULL,
        amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
        transfer_date DATE NOT NULL DEFAULT CURRENT_DATE,
        notes TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS accounting_fixed_assets (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        asset_code VARCHAR(80) NULL,
        asset_name VARCHAR(180) NOT NULL,
        category VARCHAR(100) NOT NULL DEFAULT 'Peralatan',
        storage_location VARCHAR(160) NULL DEFAULT '-',
        purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
        purchase_price NUMERIC(16, 2) NOT NULL DEFAULT 0,
        current_value NUMERIC(16, 2) NOT NULL DEFAULT 0,
        depreciation_rate NUMERIC(6, 2) NOT NULL DEFAULT 0,
        status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
        notes TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS storage_location VARCHAR(160) NULL DEFAULT '-';
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS asset_code VARCHAR(80) NULL;
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS brand VARCHAR(160) NULL DEFAULT '-';
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS serial_number VARCHAR(160) NULL DEFAULT '-';
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS photo_data_url TEXT NULL;
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS disposal_date DATE NULL;
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS disposal_price NUMERIC(16, 2) NULL DEFAULT 0;
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS disposal_payment_method VARCHAR(60) NULL;
      ALTER TABLE accounting_fixed_assets
        ADD COLUMN IF NOT EXISTS disposal_reason TEXT NULL;

      UPDATE accounting_fixed_assets
      SET
        asset_code = CASE WHEN asset_code IS NOT NULL THEN UPPER(asset_code) ELSE NULL END,
        asset_name = UPPER(asset_name),
        category = UPPER(category),
        brand = CASE WHEN brand IS NOT NULL THEN UPPER(brand) ELSE '-' END,
        serial_number = CASE WHEN serial_number IS NOT NULL THEN UPPER(serial_number) ELSE '-' END,
        storage_location = CASE WHEN storage_location IS NOT NULL THEN UPPER(storage_location) ELSE '-' END,
        notes = CASE WHEN notes IS NOT NULL THEN UPPER(notes) ELSE NULL END
      WHERE
        asset_name IS DISTINCT FROM UPPER(asset_name)
        OR category IS DISTINCT FROM UPPER(category)
        OR (storage_location IS NOT NULL AND storage_location IS DISTINCT FROM UPPER(storage_location));

      WITH ranked_asset_photos AS (
        SELECT id,
               ROW_NUMBER() OVER (
                 PARTITION BY property_id,
                              UPPER(BTRIM(asset_name)),
                              UPPER(BTRIM(category)),
                              UPPER(BTRIM(COALESCE(NULLIF(BTRIM(brand), ''), '-'))),
                              UPPER(BTRIM(COALESCE(NULLIF(BTRIM(storage_location), ''), '-'))),
                              UPPER(BTRIM(COALESCE(status, 'ACTIVE')))
                 ORDER BY (photo_data_url IS NOT NULL) DESC, id ASC
               ) AS rn
        FROM accounting_fixed_assets
        WHERE photo_data_url IS NOT NULL
      )
      UPDATE accounting_fixed_assets a
         SET photo_data_url = NULL
        FROM ranked_asset_photos rap
       WHERE a.id = rap.id
         AND rap.rn > 1;

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'cleanup_baterai_aa_duplicate_codes_v1') THEN
          DELETE FROM accounting_fixed_assets
           WHERE property_id = 1
             AND UPPER(BTRIM(asset_name)) = 'BATERAI AA'
             AND id BETWEEN 591 AND 674;

          INSERT INTO schema_migrations (version)
          VALUES ('cleanup_baterai_aa_duplicate_codes_v1')
          ON CONFLICT (version) DO NOTHING;
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS accounting_asset_categories (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        category_name VARCHAR(100) NOT NULL,
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (property_id, category_name)
      );

      CREATE TABLE IF NOT EXISTS accounting_manual_payables (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        supplier_name VARCHAR(160) NOT NULL,
        transaction_no VARCHAR(80) NOT NULL,
        total_amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
        paid_amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
        due_date DATE NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'UNPAID',
        notes TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS proof_url TEXT NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS proof_filename TEXT NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS proof_data BYTEA NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS proof_mime_type VARCHAR(100) NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100) NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS bank_account VARCHAR(100) NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS bank_holder VARCHAR(100) NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS supplier_email VARCHAR(160) NULL;
      ALTER TABLE accounting_manual_payables ADD COLUMN IF NOT EXISTS warehouse_code VARCHAR(40) NULL;
      ALTER TABLE transactions ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(160) DEFAULT NULL;

      UPDATE transactions
      SET approval_status = 'APPROVED'
      WHERE transaction_type IN ('EXPENSE', 'PURCHASE')
        AND UPPER(COALESCE(payment_status, '')) = 'PAID'
        AND COALESCE(UPPER(approval_status), 'PENDING_APPROVAL') = 'PENDING_APPROVAL';

      UPDATE transaction_attachments ta
      SET attachment_purpose = 'INVOICE'
      FROM transactions t
      WHERE ta.transaction_id = t.id
        AND t.transaction_type IN ('EXPENSE', 'PURCHASE')
        AND COALESCE(ta.uploaded_by, '') != 'Akuntansi'
        AND ta.attachment_purpose = 'RECEIPT';

      UPDATE pos_purchase_orders
      SET status = 'PENDING_APPROVAL',
          approval_status = 'PENDING_APPROVAL',
          approved_by_name_snapshot = NULL,
          approved_at = NULL
      WHERE po_number = 'PO-20261122-0001'
        AND COALESCE(receiving_status, 'BELUM_DITERIMA') = 'BELUM_DITERIMA'
        AND status = 'APPROVED';

      UPDATE transactions
      SET approval_status = 'PENDING_APPROVAL',
          approved_by_name_snapshot = NULL,
          approved_at = NULL
      WHERE po_id IN (
        SELECT id FROM pos_purchase_orders
        WHERE po_number = 'PO-20261122-0001'
          AND COALESCE(receiving_status, 'BELUM_DITERIMA') = 'BELUM_DITERIMA'
      )
        AND UPPER(COALESCE(payment_status, 'UNPAID')) = 'UNPAID';

      CREATE TABLE IF NOT EXISTS accounting_manual_receivables (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        customer_name VARCHAR(160) NOT NULL,
        transaction_no VARCHAR(80) NOT NULL,
        total_amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
        paid_amount NUMERIC(16, 2) NOT NULL DEFAULT 0,
        due_date DATE NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'UNPAID',
        notes TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE accounting_manual_receivables ADD COLUMN IF NOT EXISTS proof_url TEXT NULL;
      ALTER TABLE accounting_manual_receivables ADD COLUMN IF NOT EXISTS proof_filename TEXT NULL;
      ALTER TABLE accounting_manual_receivables ADD COLUMN IF NOT EXISTS proof_data BYTEA NULL;
      ALTER TABLE accounting_manual_receivables ADD COLUMN IF NOT EXISTS proof_mime_type VARCHAR(100) NULL;

      CREATE TABLE IF NOT EXISTS accounting_receivable_proofs (
        id SERIAL PRIMARY KEY,
        property_id INT NOT NULL DEFAULT 1,
        receivable_id VARCHAR(120) NOT NULL,
        proof_url TEXT NULL,
        proof_filename TEXT NULL,
        proof_mime_type VARCHAR(100) NULL,
        proof_data BYTEA NULL,
        uploaded_by VARCHAR(100) NULL DEFAULT 'Akuntansi',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (property_id, receivable_id)
      );

      CREATE INDEX IF NOT EXISTS idx_tx_prop_type_date_active
        ON transactions(property_id, transaction_type, transaction_date)
        WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_tx_prop_res_active
        ON transactions(property_id, reservation_id)
        WHERE deleted_at IS NULL AND reservation_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_tx_prop_booking_active
        ON transactions(property_id, booking_id)
        WHERE deleted_at IS NULL AND booking_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_hk_tasks_prop_active_room
        ON housekeeping_tasks(property_id, is_archived, status, room_id);
    `);
    schemaInitialized = true;
  }

  if (initializedProperties.has(propertyId)) {
    return;
  }

  for (const acc of DEFAULT_SYSTEM_ACCOUNTS) {
    await pool.query(
      `INSERT INTO accounting_coa_accounts
         (property_id, account_number, account_name, classification, opening_balance, is_system)
       VALUES ($1, $2, $3, $4, 0, TRUE)
       ON CONFLICT (property_id, account_number) DO NOTHING`,
      [propertyId, acc.account_number, acc.account_name, acc.classification]
    );
  }

  const catCountRes = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM accounting_asset_categories WHERE property_id = $1`,
    [propertyId]
  );
  if (Number(catCountRes.rows[0]?.cnt || 0) === 0) {
    const defaultAssetCategories = [
      'Peralatan',
      'Elektronik',
      'Furniture & Interior',
      'Kendaraan',
      'Bangunan & Renovasi',
    ];
    for (const cat of defaultAssetCategories) {
      await pool.query(
        `INSERT INTO accounting_asset_categories (property_id, category_name, is_system)
         VALUES ($1, $2, FALSE)
         ON CONFLICT (property_id, category_name) DO NOTHING`,
        [propertyId, cat]
      );
    }
  }
  await pool
    .query(
      `DELETE FROM payment_transactions WHERE transaction_id IN (SELECT id FROM transactions WHERE transaction_no = 'TRX-260908-00008');
       DELETE FROM transaction_attachments WHERE transaction_id IN (SELECT id FROM transactions WHERE transaction_no = 'TRX-260908-00008');
       DELETE FROM transaction_lines WHERE transaction_id IN (SELECT id FROM transactions WHERE transaction_no = 'TRX-260908-00008');
       DELETE FROM transactions WHERE transaction_no = 'TRX-260908-00008';`
    )
    .catch(() => {});
  await pool
    .query(
      `DELETE FROM payment_transactions WHERE transaction_id IN (
         SELECT t.id FROM transactions t
         LEFT JOIN pos_purchase_orders po ON po.id = t.po_id
         WHERE t.source_reference = 'PO-20261122-0002' OR po.po_number = 'PO-20261122-0002'
       );
       DELETE FROM transaction_attachments WHERE transaction_id IN (
         SELECT t.id FROM transactions t
         LEFT JOIN pos_purchase_orders po ON po.id = t.po_id
         WHERE t.source_reference = 'PO-20261122-0002' OR po.po_number = 'PO-20261122-0002'
       );
       DELETE FROM transaction_lines WHERE transaction_id IN (
         SELECT t.id FROM transactions t
         LEFT JOIN pos_purchase_orders po ON po.id = t.po_id
         WHERE t.source_reference = 'PO-20261122-0002' OR po.po_number = 'PO-20261122-0002'
       );
       DELETE FROM transactions WHERE source_reference = 'PO-20261122-0002' OR po_id IN (SELECT id FROM pos_purchase_orders WHERE po_number = 'PO-20261122-0002');
       DELETE FROM pos_purchase_order_items WHERE po_id IN (SELECT id FROM pos_purchase_orders WHERE po_number = 'PO-20261122-0002');
       DELETE FROM pos_purchase_orders WHERE po_number = 'PO-20261122-0002';`
    )
    .catch(() => {});
  initializedProperties.add(propertyId);
}

export function computeDepreciatedValue(
  purchasePrice: number,
  currentValueOverride: number | null | undefined,
  depreciationRatePct: number,
  purchaseDateStr: string,
  asOfDateStr: string
): number {
  const price = Math.max(0, Number(purchasePrice) || 0);
  const baseVal =
    currentValueOverride !== null &&
    currentValueOverride !== undefined &&
    Number(currentValueOverride) > 0
      ? Number(currentValueOverride)
      : price;
  const rate = Math.max(0, Math.min(100, Number(depreciationRatePct) || 0));
  if (rate <= 0) return Math.round(baseVal);

  const pDate = new Date(`${String(purchaseDateStr).slice(0, 10)}T00:00:00Z`);
  const refDate = new Date(`${String(asOfDateStr).slice(0, 10)}T00:00:00Z`);
  if (isNaN(pDate.getTime()) || isNaN(refDate.getTime()) || refDate <= pDate) {
    return Math.round(baseVal);
  }
  const elapsedYears = (refDate.getTime() - pDate.getTime()) / (365.25 * 24 * 3600 * 1000);
  const depreciation = baseVal * (rate / 100) * elapsedYears;
  return Math.max(0, Math.round(baseVal - depreciation));
}

export interface AccountingHubContext {
  propertyId: number;
  startDate: string;
  endDate: string;
  cashOnHand: number;
  bankAccount: number;
  transferBank: number;
  qrisBalance: number;
  cardEdc: number;
  inventoryValue: number;
  allTimePiutangTotal: number;
  allTimePiutangItems: any[];
  periodPiutangItems: any[];
  roomSales: any[];
  posItemSales: any[];
  financialsData: any;
  pricingSettings?: any;
}

export async function fetchAccountingPayablesOnly(pool: Pool, propertyId: number) {
  await ensureAccountingSchema(pool, propertyId);

  try {
    await pool.query(
      `UPDATE pos_purchase_orders po
          SET status = 'CANCELLED',
              archived_at = COALESCE(po.archived_at, NOW()),
              archive_reason = COALESCE(po.archive_reason, 'Dihapus melalui Transaksi Pembelian'),
              updated_at = NOW()
        WHERE po.property_id = $1
          AND (po.archived_at IS NULL OR po.status <> 'CANCELLED')
          AND EXISTS (
            SELECT 1 FROM transactions t_del
             WHERE t_del.property_id = po.property_id
               AND (t_del.po_id = po.id OR t_del.source_reference = po.po_number)
               AND t_del.transaction_type = 'PURCHASE'
               AND t_del.deleted_at IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM transactions t_act
             WHERE t_act.property_id = po.property_id
               AND (t_act.po_id = po.id OR t_act.source_reference = po.po_number)
               AND t_act.transaction_type = 'PURCHASE'
               AND t_act.deleted_at IS NULL
          )`,
      [propertyId]
    );

    const missingPoRes = await pool.query(
      `SELECT po.id
         FROM pos_purchase_orders po
        WHERE po.property_id = $1
          AND po.archived_at IS NULL
          AND po.status <> 'CANCELLED'
          AND NOT EXISTS (
            SELECT 1 FROM transactions t
             WHERE t.property_id = po.property_id
               AND (t.po_id = po.id OR t.source_reference = po.po_number)
               AND t.transaction_type = 'PURCHASE'
          )
        ORDER BY po.id ASC
        LIMIT 25`,
      [propertyId]
    );
    if ((missingPoRes.rowCount ?? 0) > 0) {
      const client = await pool.connect();
      try {
        for (const r of missingPoRes.rows) {
          await client.query('BEGIN');
          await syncPurchaseTransactionForPo(client, propertyId, Number(r.id));
          await client.query('COMMIT');
        }
      } catch {
        await client.query('ROLLBACK').catch(() => {});
      } finally {
        client.release();
      }
    }
  } catch {
    // non-fatal
  }

  const [manualPayablesRes, himsPurchasesRes] = await Promise.all([
    pool.query(
      `SELECT id, property_id, supplier_name, transaction_no,
              total_amount::numeric(16,2) AS total_amount,
              paid_amount::numeric(16,2) AS paid_amount,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              status, notes,
              to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS tx_date,
              bank_name, bank_account, bank_holder, supplier_email,
              COALESCE(warehouse_code, '—') AS warehouse_code,
              proof_url, proof_filename, proof_mime_type
       FROM accounting_manual_payables
       WHERE property_id = $1
       ORDER BY created_at DESC, id DESC`,
      [propertyId]
    ),
    pool.query(
      `SELECT * FROM (
         SELECT
           t.id,
           t.transaction_type,
           COALESCE(ppo.po_number, t.transaction_no) AS transaction_no,
           to_char(t.transaction_date, 'YYYY-MM-DD') AS tx_date,
           COALESCE(s.name, NULLIF(BTRIM(t.party_name), ''), 'Supplier / Vendor') AS supplier_name,
           COALESCE(
             NULLIF(BTRIM(t.description), ''),
             CASE WHEN t.transaction_type = 'EXPENSE' THEN COALESCE(t.category_name, 'Pengeluaran Operasional') ELSE 'Pembelian Operasional / PO' END
           ) AS notes,
           COALESCE(t.net_amount, 0)::numeric(16,2) AS total_amount,
           CASE
             WHEN UPPER(COALESCE(t.payment_status, 'UNPAID')) = 'PAID' THEN COALESCE(t.net_amount, 0)
             ELSE LEAST(COALESCE(t.net_amount, 0), COALESCE(pmt.total_paid, 0))
           END::numeric(16,2) AS paid_amount,
           NULL::text AS due_date,
           COALESCE(NULLIF(BTRIM(t.payment_method), ''), 'Cash') AS payment_method,
           UPPER(COALESCE(t.payment_status, 'UNPAID')) AS payment_status,
           COALESCE(NULLIF(BTRIM(t.recipient_bank_name), ''), s.bank_name) AS bank_name,
           COALESCE(NULLIF(BTRIM(t.recipient_bank_account), ''), s.bank_account) AS bank_account,
           COALESCE(NULLIF(BTRIM(t.recipient_bank_holder), ''), s.bank_holder) AS bank_holder,
           COALESCE(NULLIF(BTRIM(t.recipient_email), ''), s.email) AS supplier_email,
           COALESCE(
             sl_po.code,
             (
               SELECT sl_gr.code
               FROM pos_goods_receipts gr
               JOIN stock_locations sl_gr ON sl_gr.id = gr.location_id
               WHERE (gr.transaction_id = t.id OR (t.po_id IS NOT NULL AND gr.po_id = t.po_id))
               LIMIT 1
             ),
             CASE WHEN t.transaction_type IN ('EXPENSE', 'PURCHASE') THEN COALESCE(t.department_code, '—') ELSE '—' END
           ) AS warehouse_code,
           (
             SELECT json_build_object(
               'id', ta.id,
               'original_name', ta.original_name,
               'file_name', ta.file_name,
               'mime_type', ta.mime_type
             )
             FROM transaction_attachments ta
             WHERE ta.transaction_id = t.id AND ta.property_id = t.property_id
               AND (
                 ta.attachment_purpose = 'INVOICE'
                 OR (
                   t.transaction_type IN ('EXPENSE', 'PURCHASE')
                   AND COALESCE(ta.uploaded_by, '') != 'Akuntansi'
                   AND ta.attachment_purpose != 'PAYMENT_PROOF'
                 )
               )
             ORDER BY CASE WHEN ta.attachment_purpose = 'INVOICE' THEN 0 ELSE 1 END, ta.id DESC
             LIMIT 1
           ) AS invoice_attachment,
           COALESCE(
             (
               SELECT json_agg(
                 json_build_object(
                   'id', ta.id,
                   'original_name', ta.original_name,
                   'file_name', ta.file_name,
                   'mime_type', ta.mime_type
                 ) ORDER BY ta.id ASC
               )
               FROM transaction_attachments ta
               WHERE ta.transaction_id = t.id AND ta.property_id = t.property_id
                 AND (
                   ta.attachment_purpose = 'INVOICE'
                   OR (
                     t.transaction_type IN ('EXPENSE', 'PURCHASE')
                     AND COALESCE(ta.uploaded_by, '') != 'Akuntansi'
                     AND ta.attachment_purpose != 'PAYMENT_PROOF'
                   )
                 )
             ),
             '[]'::json
           ) AS invoice_attachments,
           (
             SELECT json_build_object(
               'id', ta.id,
               'original_name', ta.original_name,
               'file_name', ta.file_name,
               'mime_type', ta.mime_type
             )
             FROM transaction_attachments ta
             WHERE ta.transaction_id = t.id AND ta.property_id = t.property_id
               AND (
                 ta.attachment_purpose = 'PAYMENT_PROOF'
                 OR COALESCE(ta.uploaded_by, '') = 'Akuntansi'
               )
             ORDER BY CASE WHEN ta.attachment_purpose = 'PAYMENT_PROOF' THEN 0 ELSE 1 END, ta.id DESC
             LIMIT 1
           ) AS payment_proof_attachment,
           CASE
             WHEN UPPER(COALESCE(t.payment_status, '')) = 'PAID' THEN 'APPROVED'
             WHEN t.approval_status IS NOT NULL AND BTRIM(t.approval_status) != '' THEN UPPER(t.approval_status)
             WHEN t.transaction_type = 'PURCHASE' THEN 'APPROVED'
             ELSE 'PENDING_APPROVAL'
           END AS approval_status,
           COALESCE(
             NULLIF(BTRIM(u_po.full_name), ''),
             NULLIF(BTRIM(u_tx.full_name), ''),
             CASE WHEN BTRIM(COALESCE(ppo.submitted_by_name_snapshot, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') THEN BTRIM(ppo.submitted_by_name_snapshot) ELSE NULL END,
             CASE WHEN BTRIM(COALESCE(ppo.created_by::text, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') AND BTRIM(COALESCE(ppo.created_by::text, '')) !~ '^[0-9]+$' THEN BTRIM(ppo.created_by::text) ELSE NULL END,
             CASE WHEN BTRIM(COALESCE(t.created_by, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') AND BTRIM(COALESCE(t.created_by, '')) !~ '^[0-9]+$' THEN BTRIM(t.created_by) ELSE NULL END,
             NULLIF(BTRIM(u_po.username), ''),
             NULLIF(BTRIM(u_tx.username), ''),
             NULLIF(BTRIM(ppo.submitted_by_name_snapshot), ''),
             NULLIF(BTRIM(ppo.created_by::text), ''),
             NULLIF(BTRIM(t.created_by), ''),
             'Staff'
           ) AS requested_by
         FROM transactions t
         LEFT JOIN LATERAL (
           SELECT s1.id, s1.name, s1.bank_name, s1.bank_account, s1.bank_holder, s1.email
           FROM suppliers s1
           WHERE s1.property_id = t.property_id
             AND s1.deleted_at IS NULL
             AND (
               s1.id = t.supplier_id
               OR (t.supplier_id IS NULL AND NULLIF(BTRIM(t.party_name), '') IS NOT NULL AND LOWER(BTRIM(s1.name)) = LOWER(BTRIM(t.party_name)))
             )
           ORDER BY CASE WHEN s1.id = t.supplier_id THEN 0 ELSE 1 END, s1.id DESC
           LIMIT 1
         ) s ON TRUE
         LEFT JOIN pos_purchase_orders ppo ON ppo.id = t.po_id AND ppo.property_id = t.property_id
         LEFT JOIN users u_po ON u_po.id::text = COALESCE(ppo.submitted_by_user_id::text, BTRIM(ppo.created_by::text))
         LEFT JOIN users u_tx ON u_tx.id::text = BTRIM(COALESCE(t.created_by, ''))
         LEFT JOIN stock_locations sl_po ON sl_po.id = ppo.destination_location_id AND sl_po.property_id = t.property_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(pt.amount), 0)::numeric(16,2) AS total_paid
           FROM payment_transactions pt
           WHERE pt.transaction_id = t.id
             AND pt.status = 'SUCCESS'
             AND pt.transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
         ) pmt ON TRUE
         WHERE t.property_id = $1
           AND t.deleted_at IS NULL
           AND t.reversal_of_transaction_id IS NULL
           AND (t.po_id IS NULL OR (ppo.archived_at IS NULL AND COALESCE(UPPER(ppo.status), '') != 'CANCELLED'))
           AND COALESCE(UPPER(t.transaction_status), 'POSTED') NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
           AND COALESCE(UPPER(t.purchase_workflow_status), 'PROSES') NOT IN ('BATAL', 'HAPUS')
           AND COALESCE(UPPER(t.expense_workflow_status), 'PROSES') NOT IN ('BATAL', 'HAPUS')
           AND NOT EXISTS (
             SELECT 1
             FROM transactions rev
             WHERE rev.property_id = t.property_id
               AND rev.reversal_of_transaction_id = t.id
           )
           AND (
             (t.transaction_type = 'PURCHASE' AND COALESCE(UPPER(t.approval_status), 'APPROVED') != 'REJECTED')
             OR (t.transaction_type = 'EXPENSE' AND COALESCE(UPPER(t.approval_status), 'PENDING_APPROVAL') != 'REJECTED')
           )

         UNION ALL

         SELECT
           ppo.id,
           'PURCHASE'::text AS transaction_type,
           ppo.po_number AS transaction_no,
           to_char(ppo.order_date, 'YYYY-MM-DD') AS tx_date,
           COALESCE(ps.name, 'Supplier PO') AS supplier_name,
           'Purchase Order POS' AS notes,
           COALESCE(ppo.total_estimated_amount, 0)::numeric(16,2) AS total_amount,
           CASE
             WHEN ppo.status = 'COMPLETED' THEN COALESCE(ppo.total_estimated_amount, 0)
             ELSE 0
           END::numeric(16,2) AS paid_amount,
           NULL::text AS due_date,
           'Cash' AS payment_method,
           CASE WHEN ppo.status = 'COMPLETED' THEN 'PAID' ELSE 'UNPAID' END AS payment_status,
           s_pos.bank_name,
           s_pos.bank_account,
           s_pos.bank_holder,
           COALESCE(s_pos.email, ps.email) AS supplier_email,
           COALESCE(sl_ppo.code, '—') AS warehouse_code,
           NULL::json AS invoice_attachment,
           '[]'::json AS invoice_attachments,
           NULL::json AS payment_proof_attachment,
           COALESCE(UPPER(ppo.approval_status), 'APPROVED') AS approval_status,
           COALESCE(
             NULLIF(BTRIM(u_po2.full_name), ''),
             CASE WHEN BTRIM(COALESCE(ppo.submitted_by_name_snapshot, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') THEN BTRIM(ppo.submitted_by_name_snapshot) ELSE NULL END,
             CASE WHEN BTRIM(COALESCE(ppo.created_by::text, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') AND BTRIM(COALESCE(ppo.created_by::text, '')) !~ '^[0-9]+$' THEN BTRIM(ppo.created_by::text) ELSE NULL END,
             NULLIF(BTRIM(u_po2.username), ''),
             NULLIF(BTRIM(ppo.submitted_by_name_snapshot), ''),
             NULLIF(BTRIM(ppo.created_by::text), ''),
             'Staff'
           ) AS requested_by
         FROM pos_purchase_orders ppo
         LEFT JOIN users u_po2 ON u_po2.id::text = COALESCE(ppo.submitted_by_user_id::text, BTRIM(ppo.created_by::text))
         LEFT JOIN pos_suppliers ps ON ps.id = ppo.supplier_id AND ps.property_id = ppo.property_id
         LEFT JOIN suppliers s_pos ON s_pos.id = COALESCE(ppo.canonical_supplier_id, ps.canonical_supplier_id)
         LEFT JOIN stock_locations sl_ppo ON sl_ppo.id = ppo.destination_location_id AND sl_ppo.property_id = ppo.property_id
         WHERE ppo.property_id = $1
           AND ppo.archived_at IS NULL
           AND COALESCE(UPPER(ppo.status), 'DRAFT') = 'COMPLETED'
           AND COALESCE(UPPER(ppo.approval_status), 'APPROVED') != 'REJECTED'
           AND NOT EXISTS (
             SELECT 1
             FROM transactions t
             WHERE t.property_id = ppo.property_id
               AND t.transaction_type = 'PURCHASE'
               AND (t.po_id = ppo.id OR t.source_reference = ppo.po_number)
           )
       ) combined_pur
       ORDER BY tx_date DESC, id DESC
       LIMIT 500`,
      [propertyId]
    ),
  ]);

  const payablesItems: Array<{
    id: string;
    source: 'HIMS_PURCHASE' | 'MANUAL';
    tx_type?: string;
    raw_id: number;
    supplier_name: string;
    transaction_no: string;
    tx_date: string;
    due_date: string | null;
    total_amount: number;
    paid_amount: number;
    remaining_amount: number;
    status: 'UNPAID' | 'PARTIAL' | 'PAID';
    approval_status?: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
    notes: string | null;
    payment_method?: string;
    bank_name?: string | null;
    bank_account?: string | null;
    bank_holder?: string | null;
    supplier_email?: string | null;
    warehouse_code?: string | null;
    requested_by?: string | null;
    proof_url?: string | null;
    invoice_attachment?: any;
    invoice_attachments?: any[];
    payment_proof_attachment?: any;
  }> = [];

  for (const p of himsPurchasesRes.rows) {
    const total = Math.max(0, Math.round(Number(p.total_amount) || 0));
    const paid = Math.max(0, Math.min(total, Math.round(Number(p.paid_amount) || 0)));
    const remaining = Math.max(0, total - paid);
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
    const approvalStatusRaw = String(p.approval_status || 'APPROVED').toUpperCase();
    const approvalStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' =
      approvalStatusRaw === 'PENDING_APPROVAL'
        ? 'PENDING_APPROVAL'
        : approvalStatusRaw === 'REJECTED'
        ? 'REJECTED'
        : 'APPROVED';
    const proofUrl = p.payment_proof_attachment
      ? `/api/transactions/${p.id}/attachments/${p.payment_proof_attachment.id}/file`
      : null;
    payablesItems.push({
      id: `HIMS-PUR-${p.id}`,
      source: 'HIMS_PURCHASE',
      tx_type: String(p.transaction_type || 'PURCHASE').toUpperCase(),
      raw_id: Number(p.id),
      supplier_name: String(p.supplier_name || '-'),
      transaction_no: String(p.transaction_no || `PO-${p.id}`),
      tx_date: String(p.tx_date || ''),
      due_date: p.due_date || null,
      total_amount: total,
      paid_amount: paid,
      remaining_amount: remaining,
      status,
      approval_status: approvalStatus,
      notes: p.notes ? String(p.notes) : null,
      payment_method: String(p.payment_method || 'Cash'),
      bank_name: p.bank_name || null,
      bank_account: p.bank_account || null,
      bank_holder: p.bank_holder || null,
      supplier_email: p.supplier_email || null,
      warehouse_code: p.warehouse_code || '—',
      requested_by: p.requested_by ? String(p.requested_by) : 'Staff',
      proof_url: proofUrl,
      invoice_attachment: p.invoice_attachment || null,
      invoice_attachments: Array.isArray(p.invoice_attachments) ? p.invoice_attachments : (p.invoice_attachment ? [p.invoice_attachment] : []),
      payment_proof_attachment: p.payment_proof_attachment || null,
    });
  }

  for (const mp of manualPayablesRes.rows) {
    const total = Math.max(0, Math.round(Number(mp.total_amount) || 0));
    const paid = Math.max(0, Math.min(total, Math.round(Number(mp.paid_amount) || 0)));
    const remaining = Math.max(0, total - paid);
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 || String(mp.status).toUpperCase() === 'PAID'
        ? 'PAID'
        : paid > 0
        ? 'PARTIAL'
        : 'UNPAID';
    payablesItems.push({
      id: `MANUAL-AP-${mp.id}`,
      source: 'MANUAL',
      raw_id: Number(mp.id),
      supplier_name: String(mp.supplier_name || '-'),
      transaction_no: String(mp.transaction_no || `HTG-${mp.id}`),
      tx_date: String(mp.tx_date || ''),
      due_date: mp.due_date || null,
      total_amount: total,
      paid_amount: status === 'PAID' ? total : paid,
      remaining_amount: status === 'PAID' ? 0 : remaining,
      status,
      approval_status: 'APPROVED',
      notes: mp.notes ? String(mp.notes) : null,
      bank_name: mp.bank_name || null,
      bank_account: mp.bank_account || null,
      bank_holder: mp.bank_holder || null,
      supplier_email: mp.supplier_email || null,
      warehouse_code: mp.warehouse_code || '—',
      requested_by: 'Akuntansi',
      proof_url: (mp.proof_url || mp.proof_filename) ? `/api/reports/accounting/payables/${mp.id}/proof` : null,
      payment_proof_attachment: mp.proof_filename
        ? { id: mp.id, original_name: mp.proof_filename, file_name: mp.proof_filename, mime_type: mp.proof_mime_type || null }
        : null,
    });
  }

  payablesItems.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
  const approvedPayablesItems = payablesItems.filter((i) => i.approval_status !== 'PENDING_APPROVAL');
  const payablesTotalAmount = approvedPayablesItems.reduce((s, i) => s + i.total_amount, 0);
  const payablesPaidTotal = approvedPayablesItems.reduce((s, i) => s + i.paid_amount, 0);
  const payablesUnpaidTotal = approvedPayablesItems.reduce((s, i) => s + i.remaining_amount, 0);
  const payablesUnpaidCount = approvedPayablesItems.filter((i) => i.remaining_amount > 0).length;

  return {
    items: payablesItems,
    total_amount: payablesTotalAmount,
    paid_total: payablesPaidTotal,
    unpaid_total: payablesUnpaidTotal,
    unpaid_count: payablesUnpaidCount,
  };
}

export async function buildAccountingSubledgerData(pool: Pool, ctx: AccountingHubContext) {
  await ensureAccountingSchema(pool, ctx.propertyId);

  try {
    await pool.query(
      `UPDATE pos_purchase_orders po
          SET status = 'CANCELLED',
              archived_at = COALESCE(po.archived_at, NOW()),
              archive_reason = COALESCE(po.archive_reason, 'Dihapus melalui Transaksi Pembelian'),
              updated_at = NOW()
        WHERE po.property_id = $1
          AND (po.archived_at IS NULL OR po.status <> 'CANCELLED')
          AND EXISTS (
            SELECT 1 FROM transactions t_del
             WHERE t_del.property_id = po.property_id
               AND (t_del.po_id = po.id OR t_del.source_reference = po.po_number)
               AND t_del.transaction_type = 'PURCHASE'
               AND t_del.deleted_at IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM transactions t_act
             WHERE t_act.property_id = po.property_id
               AND (t_act.po_id = po.id OR t_act.source_reference = po.po_number)
               AND t_act.transaction_type = 'PURCHASE'
               AND t_act.deleted_at IS NULL
          )`,
      [ctx.propertyId]
    );

    const missingPoRes = await pool.query(
      `SELECT po.id
         FROM pos_purchase_orders po
        WHERE po.property_id = $1
          AND po.archived_at IS NULL
          AND po.status <> 'CANCELLED'
          AND NOT EXISTS (
            SELECT 1 FROM transactions t
             WHERE t.property_id = po.property_id
               AND (t.po_id = po.id OR t.source_reference = po.po_number)
               AND t.transaction_type = 'PURCHASE'
          )
        ORDER BY po.id ASC
        LIMIT 25`,
      [ctx.propertyId]
    );
    if ((missingPoRes.rowCount ?? 0) > 0) {
      const client = await pool.connect();
      try {
        for (const r of missingPoRes.rows) {
          await client.query('BEGIN');
          await syncPurchaseTransactionForPo(client, ctx.propertyId, Number(r.id));
          await client.query('COMMIT');
        }
      } catch {
        await client.query('ROLLBACK').catch(() => {});
      } finally {
        client.release();
      }
    }
  } catch {
    // non-fatal
  }

  const [
    coaRes,
    manualBanksRes,
    investorTransfersRes,
    fixedAssetsRes,
    assetCategoriesRes,
    manualPayablesRes,
    himsPurchasesRes,
    manualReceivablesRes,
    settledHimsArRes,
    otaReceivablesRes,
    receivableProofsRes,
    bidPaymentProofsRes,
  ] = await Promise.all([
    pool.query(
      `SELECT id, property_id, account_number, account_name, classification,
              opening_balance::numeric(16,2) AS opening_balance,
              to_char(opening_date, 'YYYY-MM-DD') AS opening_date,
              is_system
       FROM accounting_coa_accounts
       WHERE property_id = $1
       ORDER BY account_number ASC, id ASC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, property_id, bank_name, account_number, account_holder,
              balance::numeric(16,2) AS balance, notes
       FROM accounting_bank_accounts
       WHERE property_id = $1
       ORDER BY id ASC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, property_id, source_account, investor_name,
              amount::numeric(16,2) AS amount,
              to_char(transfer_date, 'YYYY-MM-DD') AS transfer_date,
              notes,
              to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_at
       FROM accounting_investor_transfers
       WHERE property_id = $1
       ORDER BY transfer_date DESC, id DESC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, property_id,
              COALESCE(NULLIF(BTRIM(asset_code), ''), 'AST-' || LPAD(id::text, 4, '0')) AS asset_code,
              asset_name, category,
              COALESCE(NULLIF(BTRIM(brand), ''), '-') AS brand,
              COALESCE(NULLIF(BTRIM(serial_number), ''), '-') AS serial_number,
              CASE
                WHEN ROW_NUMBER() OVER (
                  PARTITION BY UPPER(BTRIM(asset_name)),
                               UPPER(BTRIM(category)),
                               UPPER(BTRIM(COALESCE(NULLIF(BTRIM(brand), ''), '-'))),
                               UPPER(BTRIM(COALESCE(NULLIF(BTRIM(storage_location), ''), '-'))),
                               UPPER(BTRIM(COALESCE(status, 'ACTIVE')))
                  ORDER BY (photo_data_url IS NOT NULL) DESC, id ASC
                ) = 1 THEN photo_data_url
                ELSE NULL
              END AS photo_data_url,
              COALESCE(NULLIF(BTRIM(storage_location), ''), '-') AS storage_location,
              to_char(purchase_date, 'YYYY-MM-DD') AS purchase_date,
              purchase_price::numeric(16,2) AS purchase_price,
              current_value::numeric(16,2) AS current_value,
              depreciation_rate::numeric(6,2) AS depreciation_rate,
              status, notes,
              to_char(disposal_date, 'YYYY-MM-DD') AS disposal_date,
              COALESCE(disposal_price, 0)::numeric(16,2) AS disposal_price,
              disposal_payment_method,
              disposal_reason
       FROM accounting_fixed_assets
       WHERE property_id = $1
       ORDER BY purchase_date DESC, id DESC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, property_id, category_name, is_system
       FROM accounting_asset_categories
       WHERE property_id = $1
       ORDER BY is_system DESC, category_name ASC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, property_id, supplier_name, transaction_no,
              total_amount::numeric(16,2) AS total_amount,
              paid_amount::numeric(16,2) AS paid_amount,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              status, notes,
              to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS tx_date,
              bank_name, bank_account, bank_holder, supplier_email,
              COALESCE(warehouse_code, '—') AS warehouse_code,
              proof_url, proof_filename, proof_mime_type
       FROM accounting_manual_payables
       WHERE property_id = $1
       ORDER BY created_at DESC, id DESC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT * FROM (
         SELECT
           t.id,
           t.transaction_type,
           COALESCE(ppo.po_number, t.transaction_no) AS transaction_no,
           to_char(t.transaction_date, 'YYYY-MM-DD') AS tx_date,
           COALESCE(s.name, NULLIF(BTRIM(t.party_name), ''), 'Supplier / Vendor') AS supplier_name,
           COALESCE(
             NULLIF(BTRIM(t.description), ''),
             CASE WHEN t.transaction_type = 'EXPENSE' THEN COALESCE(t.category_name, 'Pengeluaran Operasional') ELSE 'Pembelian Operasional / PO' END
           ) AS notes,
           COALESCE(t.net_amount, 0)::numeric(16,2) AS total_amount,
           CASE
             WHEN UPPER(COALESCE(t.payment_status, 'UNPAID')) = 'PAID' THEN COALESCE(t.net_amount, 0)
             ELSE LEAST(COALESCE(t.net_amount, 0), COALESCE(pmt.total_paid, 0))
           END::numeric(16,2) AS paid_amount,
           NULL::text AS due_date,
           COALESCE(NULLIF(BTRIM(t.payment_method), ''), 'Cash') AS payment_method,
           UPPER(COALESCE(t.payment_status, 'UNPAID')) AS payment_status,
           COALESCE(NULLIF(BTRIM(t.recipient_bank_name), ''), s.bank_name) AS bank_name,
           COALESCE(NULLIF(BTRIM(t.recipient_bank_account), ''), s.bank_account) AS bank_account,
           COALESCE(NULLIF(BTRIM(t.recipient_bank_holder), ''), s.bank_holder) AS bank_holder,
           COALESCE(NULLIF(BTRIM(t.recipient_email), ''), s.email) AS supplier_email,
           COALESCE(
             sl_po.code,
             (
               SELECT sl_gr.code
               FROM pos_goods_receipts gr
               JOIN stock_locations sl_gr ON sl_gr.id = gr.location_id
               WHERE (gr.transaction_id = t.id OR (t.po_id IS NOT NULL AND gr.po_id = t.po_id))
               LIMIT 1
             ),
             CASE WHEN t.transaction_type IN ('EXPENSE', 'PURCHASE') THEN COALESCE(t.department_code, '—') ELSE '—' END
           ) AS warehouse_code,
           (
             SELECT json_build_object(
               'id', ta.id,
               'original_name', ta.original_name,
               'file_name', ta.file_name,
               'mime_type', ta.mime_type
             )
             FROM transaction_attachments ta
             WHERE ta.transaction_id = t.id AND ta.property_id = t.property_id
               AND (
                 ta.attachment_purpose = 'INVOICE'
                 OR (
                   t.transaction_type IN ('EXPENSE', 'PURCHASE')
                   AND COALESCE(ta.uploaded_by, '') != 'Akuntansi'
                   AND ta.attachment_purpose != 'PAYMENT_PROOF'
                 )
               )
             ORDER BY CASE WHEN ta.attachment_purpose = 'INVOICE' THEN 0 ELSE 1 END, ta.id DESC
             LIMIT 1
           ) AS invoice_attachment,
           COALESCE(
             (
               SELECT json_agg(
                 json_build_object(
                   'id', ta.id,
                   'original_name', ta.original_name,
                   'file_name', ta.file_name,
                   'mime_type', ta.mime_type
                 ) ORDER BY ta.id ASC
               )
               FROM transaction_attachments ta
               WHERE ta.transaction_id = t.id AND ta.property_id = t.property_id
                 AND (
                   ta.attachment_purpose = 'INVOICE'
                   OR (
                     t.transaction_type IN ('EXPENSE', 'PURCHASE')
                     AND COALESCE(ta.uploaded_by, '') != 'Akuntansi'
                     AND ta.attachment_purpose != 'PAYMENT_PROOF'
                   )
                 )
             ),
             '[]'::json
           ) AS invoice_attachments,
           (
             SELECT json_build_object(
               'id', ta.id,
               'original_name', ta.original_name,
               'file_name', ta.file_name,
               'mime_type', ta.mime_type
             )
             FROM transaction_attachments ta
             WHERE ta.transaction_id = t.id AND ta.property_id = t.property_id
               AND (
                 ta.attachment_purpose = 'PAYMENT_PROOF'
                 OR COALESCE(ta.uploaded_by, '') = 'Akuntansi'
               )
             ORDER BY CASE WHEN ta.attachment_purpose = 'PAYMENT_PROOF' THEN 0 ELSE 1 END, ta.id DESC
             LIMIT 1
           ) AS payment_proof_attachment,
           CASE
             WHEN UPPER(COALESCE(t.payment_status, '')) = 'PAID' THEN 'APPROVED'
             WHEN t.approval_status IS NOT NULL AND BTRIM(t.approval_status) != '' THEN UPPER(t.approval_status)
             WHEN t.transaction_type = 'PURCHASE' THEN 'APPROVED'
             ELSE 'PENDING_APPROVAL'
           END AS approval_status,
           COALESCE(
             NULLIF(BTRIM(u_po.full_name), ''),
             NULLIF(BTRIM(u_tx.full_name), ''),
             CASE WHEN BTRIM(COALESCE(ppo.submitted_by_name_snapshot, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') THEN BTRIM(ppo.submitted_by_name_snapshot) ELSE NULL END,
             CASE WHEN BTRIM(COALESCE(ppo.created_by::text, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') AND BTRIM(COALESCE(ppo.created_by::text, '')) !~ '^[0-9]+$' THEN BTRIM(ppo.created_by::text) ELSE NULL END,
             CASE WHEN BTRIM(COALESCE(t.created_by, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') AND BTRIM(COALESCE(t.created_by, '')) !~ '^[0-9]+$' THEN BTRIM(t.created_by) ELSE NULL END,
             NULLIF(BTRIM(u_po.username), ''),
             NULLIF(BTRIM(u_tx.username), ''),
             NULLIF(BTRIM(ppo.submitted_by_name_snapshot), ''),
             NULLIF(BTRIM(ppo.created_by::text), ''),
             NULLIF(BTRIM(t.created_by), ''),
             'Staff'
           ) AS requested_by
         FROM transactions t
         LEFT JOIN LATERAL (
           SELECT s1.id, s1.name, s1.bank_name, s1.bank_account, s1.bank_holder, s1.email
           FROM suppliers s1
           WHERE s1.property_id = t.property_id
             AND s1.deleted_at IS NULL
             AND (
               s1.id = t.supplier_id
               OR (t.supplier_id IS NULL AND NULLIF(BTRIM(t.party_name), '') IS NOT NULL AND LOWER(BTRIM(s1.name)) = LOWER(BTRIM(t.party_name)))
             )
           ORDER BY CASE WHEN s1.id = t.supplier_id THEN 0 ELSE 1 END, s1.id DESC
           LIMIT 1
         ) s ON TRUE
         LEFT JOIN pos_purchase_orders ppo ON ppo.id = t.po_id AND ppo.property_id = t.property_id
         LEFT JOIN users u_po ON u_po.id::text = COALESCE(ppo.submitted_by_user_id::text, BTRIM(ppo.created_by::text))
         LEFT JOIN users u_tx ON u_tx.id::text = BTRIM(COALESCE(t.created_by, ''))
         LEFT JOIN stock_locations sl_po ON sl_po.id = ppo.destination_location_id AND sl_po.property_id = t.property_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(pt.amount), 0)::numeric(16,2) AS total_paid
           FROM payment_transactions pt
           WHERE pt.transaction_id = t.id
             AND pt.status = 'SUCCESS'
             AND pt.transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
         ) pmt ON TRUE
         WHERE t.property_id = $1
           AND t.deleted_at IS NULL
           AND t.reversal_of_transaction_id IS NULL
           AND (t.po_id IS NULL OR (ppo.archived_at IS NULL AND COALESCE(UPPER(ppo.status), '') != 'CANCELLED'))
           AND COALESCE(UPPER(t.transaction_status), 'POSTED') NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
           AND COALESCE(UPPER(t.purchase_workflow_status), 'PROSES') NOT IN ('BATAL', 'HAPUS')
           AND COALESCE(UPPER(t.expense_workflow_status), 'PROSES') NOT IN ('BATAL', 'HAPUS')
           AND NOT EXISTS (
             SELECT 1
             FROM transactions rev
             WHERE rev.property_id = t.property_id
               AND rev.reversal_of_transaction_id = t.id
           )
           AND (
             (t.transaction_type = 'PURCHASE' AND COALESCE(UPPER(t.approval_status), 'APPROVED') != 'REJECTED')
             OR (t.transaction_type = 'EXPENSE' AND COALESCE(UPPER(t.approval_status), 'PENDING_APPROVAL') != 'REJECTED')
           )

         UNION ALL

         SELECT
           ppo.id,
           'PURCHASE'::text AS transaction_type,
           ppo.po_number AS transaction_no,
           to_char(ppo.order_date, 'YYYY-MM-DD') AS tx_date,
           COALESCE(ps.name, 'Supplier PO') AS supplier_name,
           'Purchase Order POS' AS notes,
           COALESCE(ppo.total_estimated_amount, 0)::numeric(16,2) AS total_amount,
           CASE
             WHEN ppo.status = 'COMPLETED' THEN COALESCE(ppo.total_estimated_amount, 0)
             ELSE 0
           END::numeric(16,2) AS paid_amount,
           NULL::text AS due_date,
           'Cash' AS payment_method,
           CASE WHEN ppo.status = 'COMPLETED' THEN 'PAID' ELSE 'UNPAID' END AS payment_status,
           s_pos.bank_name,
           s_pos.bank_account,
           s_pos.bank_holder,
           COALESCE(s_pos.email, ps.email) AS supplier_email,
           COALESCE(sl_ppo.code, '—') AS warehouse_code,
           NULL::json AS invoice_attachment,
           '[]'::json AS invoice_attachments,
           NULL::json AS payment_proof_attachment,
           COALESCE(UPPER(ppo.approval_status), 'APPROVED') AS approval_status,
           COALESCE(
             NULLIF(BTRIM(u_po2.full_name), ''),
             CASE WHEN BTRIM(COALESCE(ppo.submitted_by_name_snapshot, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') THEN BTRIM(ppo.submitted_by_name_snapshot) ELSE NULL END,
             CASE WHEN BTRIM(COALESCE(ppo.created_by::text, '')) NOT IN ('', 'Front Desk Staff', 'Staff', 'Staff Purchasing') AND BTRIM(COALESCE(ppo.created_by::text, '')) !~ '^[0-9]+$' THEN BTRIM(ppo.created_by::text) ELSE NULL END,
             NULLIF(BTRIM(u_po2.username), ''),
             NULLIF(BTRIM(ppo.submitted_by_name_snapshot), ''),
             NULLIF(BTRIM(ppo.created_by::text), ''),
             'Staff'
           ) AS requested_by
         FROM pos_purchase_orders ppo
         LEFT JOIN users u_po2 ON u_po2.id::text = COALESCE(ppo.submitted_by_user_id::text, BTRIM(ppo.created_by::text))
         LEFT JOIN pos_suppliers ps ON ps.id = ppo.supplier_id AND ps.property_id = ppo.property_id
         LEFT JOIN suppliers s_pos ON s_pos.id = COALESCE(ppo.canonical_supplier_id, ps.canonical_supplier_id)
         LEFT JOIN stock_locations sl_ppo ON sl_ppo.id = ppo.destination_location_id AND sl_ppo.property_id = ppo.property_id
         WHERE ppo.property_id = $1
           AND ppo.archived_at IS NULL
           AND COALESCE(UPPER(ppo.status), 'DRAFT') = 'COMPLETED'
           AND COALESCE(UPPER(ppo.approval_status), 'APPROVED') != 'REJECTED'
           AND NOT EXISTS (
             SELECT 1
             FROM transactions t
             WHERE t.property_id = ppo.property_id
               AND t.transaction_type = 'PURCHASE'
               AND (t.po_id = ppo.id OR t.source_reference = ppo.po_number)
           )
       ) combined_pur
       ORDER BY tx_date DESC, id DESC
       LIMIT 500`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, property_id, customer_name, transaction_no,
              total_amount::numeric(16,2) AS total_amount,
              paid_amount::numeric(16,2) AS paid_amount,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              status, notes,
              to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS tx_date,
              proof_url, proof_filename, proof_mime_type
       FROM accounting_manual_receivables
       WHERE property_id = $1
       ORDER BY created_at DESC, id DESC`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT
         COALESCE(b.bid, r.booking_number, t.transaction_no) AS bid,
         MAX(COALESCE(NULLIF(BTRIM(r.guest_name), ''), NULLIF(BTRIM(t.party_name), ''), 'Tamu Hotel')) AS guest_name,
         STRING_AGG(DISTINCT COALESCE(rm.room_number, '') || ' ' || COALESCE(rt.name, ''), ', ') AS room_summary,
         MIN(to_char(r.check_in::date, 'YYYY-MM-DD')) AS check_in,
         MAX(to_char(r.check_out::date, 'YYYY-MM-DD')) AS check_out,
         MAX(NULLIF(BTRIM(COALESCE(r.referral, b.referral, '')), '')) AS ota_booking_number,
         GREATEST(
           SUM(COALESCE(t.net_amount, 0)),
           MAX(COALESCE(r.total_price, 0)),
           COALESCE(MAX(pmt_sum.total_paid), 0)
         )::numeric(16,2) AS net_amount
       FROM transactions t
       JOIN reservations r ON r.id = t.reservation_id
       LEFT JOIN bookings b ON b.id = r.booking_id
       LEFT JOIN rooms rm ON rm.id = r.room_id
       LEFT JOIN room_types rt ON rt.id = COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot)
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(pt2.amount), 0) AS total_paid
         FROM payment_transactions pt2
         WHERE (pt2.transaction_id = t.id OR pt2.reservation_id = r.id)
           AND pt2.status = 'SUCCESS'
           AND pt2.transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
       ) pmt_sum ON TRUE
       WHERE t.property_id = $1
         AND t.transaction_type = 'SALE'
         AND t.deleted_at IS NULL
         AND r.status = 'CHECKED_OUT'
         AND UPPER(COALESCE(t.payment_status, '')) = 'PAID'
         AND COALESCE(b.payment_responsibility, 'HOTEL_COLLECT') != 'OTA_COLLECT'
         AND UPPER(COALESCE(b.booking_channel, '')) != 'OTA'
         AND UPPER(COALESCE(r.booking_channel, '')) != 'OTA'
         AND r.ota_source_id IS NULL
         AND b.ota_source_id IS NULL
         AND EXISTS (
           SELECT 1 FROM payment_transactions pt
           WHERE (pt.transaction_id = t.id OR pt.reservation_id = r.id)
             AND pt.status = 'SUCCESS'
             AND (
               COALESCE(pt.reference_code, '') ILIKE 'PELUNASAN-%'
               OR COALESCE(pt.reference_code, '') ILIKE 'PIUTANG-%'
             )
         )
       GROUP BY COALESCE(b.bid, r.booking_number, t.transaction_no)
       ORDER BY MAX(r.check_out) DESC
       LIMIT 200`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT
         COALESCE(b.bid, r.booking_number) AS bid,
         MAX(r.booking_number) AS booking_number,
         MAX(NULLIF(BTRIM(COALESCE(r.referral, b.referral, '')), '')) AS ota_booking_number,
         MAX(COALESCE(NULLIF(BTRIM(r.guest_name), ''), NULLIF(BTRIM(b.guest_name_snapshot), ''), 'Tamu OTA')) AS guest_name,
         STRING_AGG(DISTINCT COALESCE(rm.room_number, '') || ' ' || COALESCE(rt.name, ''), ', ') AS room_summary,
         MIN(to_char(r.check_in::date, 'YYYY-MM-DD')) AS check_in,
         MAX(to_char(r.check_out::date, 'YYYY-MM-DD')) AS check_out,
         MAX(COALESCE(
           NULLIF(BTRIM(os.name), ''),
           NULLIF(BTRIM(b.booking_source), ''),
           NULLIF(BTRIM(r.booking_channel), ''),
           NULLIF(BTRIM(b.booking_channel), ''),
           'OTA'
         )) AS ota_platform,
         MAX(COALESCE(b.payment_responsibility, 'OTA_COLLECT')) AS payment_responsibility,
         COALESCE(SUM(r.total_price), 0)::numeric(16,2) AS total_price,
         COALESCE(SUM(r.amount_paid), 0)::numeric(16,2) AS amount_paid,
         COALESCE(SUM(r.remaining_balance), 0)::numeric(16,2) AS remaining_balance,
         MAX(r.payment_status) AS payment_status,
         MAX(to_char(r.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')) AS tx_date
       FROM reservations r
       JOIN bookings b ON b.id = r.booking_id
       LEFT JOIN ota_sources os ON os.id = COALESCE(r.ota_source_id, b.ota_source_id)
       LEFT JOIN rooms rm ON rm.id = r.room_id
       LEFT JOIN room_types rt ON rt.id = COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot)
       WHERE b.property_id = $1
         AND (
           b.payment_responsibility = 'OTA_COLLECT'
           OR UPPER(COALESCE(b.booking_channel, '')) = 'OTA'
           OR UPPER(COALESCE(r.booking_channel, '')) = 'OTA'
           OR UPPER(COALESCE(b.booking_source, '')) IN ('AGODA', 'TRIP_COM', 'TRAVELOKA', 'BOOKING_COM', 'TIKET_COM', 'EXPEDIA', 'AIRBNB')
           OR r.ota_source_id IS NOT NULL
         )
         AND (
           r.status = 'CHECKED_OUT'
           OR (r.status = 'CHECKED_IN' AND r.check_out::date <= CURRENT_DATE)
         )
         AND r.stay_status NOT IN ('CANCELLED', 'NO_SHOW')
         AND b.booking_status != 'CANCELLED'
         AND COALESCE(r.discount_percent, 0) < 100
         AND COALESCE(r.payment_status, '') != 'COMPLIMENTARY'
       GROUP BY COALESCE(b.bid, r.booking_number)
       ORDER BY MAX(r.check_out) DESC
       LIMIT 500`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT id, receivable_id, proof_url, proof_filename, proof_mime_type
       FROM accounting_receivable_proofs
       WHERE property_id = $1`,
      [ctx.propertyId]
    ),
    pool.query(
      `SELECT DISTINCT ON (bid)
         COALESCE(b.bid, r.booking_number, t.transaction_no) AS bid,
         ta.id AS attachment_id,
         ta.transaction_id,
         ta.original_name,
         ta.file_name,
         ta.mime_type
       FROM transaction_attachments ta
       JOIN transactions t ON t.id = ta.transaction_id
       LEFT JOIN reservations r ON r.id = t.reservation_id
       LEFT JOIN bookings b ON b.id = COALESCE(t.booking_id, r.booking_id)
       WHERE ta.property_id = $1
         AND t.deleted_at IS NULL
         AND (ta.attachment_purpose = 'PAYMENT_PROOF' OR COALESCE(ta.uploaded_by, '') = 'Akuntansi')
         AND COALESCE(b.bid, r.booking_number, t.transaction_no) IS NOT NULL
       ORDER BY bid, ta.id DESC`,
      [ctx.propertyId]
    ),
  ]);

  // 1. Investor transfers aggregation
  const transfersBySource = new Map<string, number>();
  let periodInvestorTransfers = 0;
  for (const tr of investorTransfersRes.rows) {
    const amt = Math.max(0, Number(tr.amount) || 0);
    const src = String(tr.source_account || '').toUpperCase();
    const tDate = String(tr.transfer_date || '').slice(0, 10);
    if (tDate <= ctx.endDate) {
      transfersBySource.set(src, (transfersBySource.get(src) || 0) + amt);
    }
    if (tDate >= ctx.startDate && tDate <= ctx.endDate) {
      periodInvestorTransfers += amt;
    }
  }

  // 2. Fixed assets valuation
  const assetsItems = fixedAssetsRes.rows.map((a: any) => {
    const purchasePrice = Number(a.purchase_price) || 0;
    const currentOverride = Number(a.current_value) || purchasePrice;
    const depRate = Number(a.depreciation_rate) || 0;
    const effectiveValue = computeDepreciatedValue(
      purchasePrice,
      currentOverride,
      depRate,
      a.purchase_date,
      ctx.endDate
    );
    return {
      id: Number(a.id),
      property_id: Number(a.property_id || ctx.propertyId),
      asset_code: String(a.asset_code || `AST-${String(a.id).padStart(4, '0')}`),
      asset_name: String(a.asset_name || '-'),
      category: String(a.category || 'PERALATAN'),
      brand: String(a.brand || '-'),
      serial_number: String(a.serial_number || '-'),
      photo_data_url: a.photo_data_url ? String(a.photo_data_url) : null,
      storage_location: String(a.storage_location || '-'),
      purchase_date: String(a.purchase_date || ''),
      purchase_price: purchasePrice,
      current_value: effectiveValue,
      depreciation_rate: depRate,
      status: String(a.status || 'ACTIVE').toUpperCase(),
      notes: a.notes ? String(a.notes) : null,
      disposal_date: a.disposal_date ? String(a.disposal_date) : null,
      disposal_price: Number(a.disposal_price || 0),
      disposal_payment_method: a.disposal_payment_method ? String(a.disposal_payment_method) : null,
      disposal_reason: a.disposal_reason ? String(a.disposal_reason) : null,
    };
  });

  const activeAssets = assetsItems.filter(
    (a) =>
      a.status === 'ACTIVE' ||
      a.status === 'AKTIF' ||
      a.status === 'MAINTENANCE' ||
      a.status === 'DALAM PERBAIKAN' ||
      a.status === 'DALAM_PERBAIKAN'
  );
  const activeAssetsTotalValue = activeAssets.reduce((s, a) => s + a.current_value, 0);
  const periodAssetPurchases = assetsItems
    .filter((a) => a.purchase_date >= ctx.startDate && a.purchase_date <= ctx.endDate)
    .reduce((s, a) => s + a.purchase_price, 0);

  let soldAssetCashIn = 0;
  let soldAssetTransferIn = 0;
  let soldAssetQrisIn = 0;
  for (const a of assetsItems) {
    if (a.status !== 'SOLD') continue;
    const price = Math.max(0, Number(a.disposal_price) || 0);
    if (price <= 0) continue;
    const dDate = a.disposal_date || a.purchase_date || ctx.endDate;
    if (dDate > ctx.endDate) continue;
    const methodUpper = String(a.disposal_payment_method || 'CASH').toUpperCase();
    if (methodUpper.includes('QRIS')) {
      soldAssetQrisIn += price;
    } else if (methodUpper.includes('TRANSFER') || methodUpper.includes('BANK') || methodUpper.includes('BCA') || methodUpper.includes('MANDIRI') || methodUpper.includes('BRI') || methodUpper.includes('BNI')) {
      soldAssetTransferIn += price;
    } else {
      soldAssetCashIn += price;
    }
  }

  // 3. Payables (HIMS Purchases + Manual Payables)
  const payablesItems: Array<{
    id: string;
    source: 'HIMS_PURCHASE' | 'MANUAL';
    tx_type?: string;
    raw_id: number;
    supplier_name: string;
    transaction_no: string;
    tx_date: string;
    due_date: string | null;
    total_amount: number;
    paid_amount: number;
    remaining_amount: number;
    status: 'UNPAID' | 'PARTIAL' | 'PAID';
    approval_status?: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
    notes: string | null;
    payment_method?: string;
    bank_name?: string | null;
    bank_account?: string | null;
    bank_holder?: string | null;
    supplier_email?: string | null;
    warehouse_code?: string | null;
    requested_by?: string | null;
    proof_url?: string | null;
    invoice_attachment?: any;
    invoice_attachments?: any[];
    payment_proof_attachment?: any;
  }> = [];

  for (const p of himsPurchasesRes.rows) {
    const total = Math.max(0, Math.round(Number(p.total_amount) || 0));
    const paid = Math.max(0, Math.min(total, Math.round(Number(p.paid_amount) || 0)));
    const remaining = Math.max(0, total - paid);
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
    const approvalStatusRaw = String(p.approval_status || 'APPROVED').toUpperCase();
    const approvalStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' =
      approvalStatusRaw === 'PENDING_APPROVAL'
        ? 'PENDING_APPROVAL'
        : approvalStatusRaw === 'REJECTED'
        ? 'REJECTED'
        : 'APPROVED';
    const proofUrl = p.payment_proof_attachment
      ? `/api/transactions/${p.id}/attachments/${p.payment_proof_attachment.id}/file`
      : null;
    payablesItems.push({
      id: `HIMS-PUR-${p.id}`,
      source: 'HIMS_PURCHASE',
      tx_type: String(p.transaction_type || 'PURCHASE').toUpperCase(),
      raw_id: Number(p.id),
      supplier_name: String(p.supplier_name || '-'),
      transaction_no: String(p.transaction_no || `PO-${p.id}`),
      tx_date: String(p.tx_date || ''),
      due_date: p.due_date || null,
      total_amount: total,
      paid_amount: paid,
      remaining_amount: remaining,
      status,
      approval_status: approvalStatus,
      notes: p.notes ? String(p.notes) : null,
      payment_method: String(p.payment_method || 'Cash'),
      bank_name: p.bank_name || null,
      bank_account: p.bank_account || null,
      bank_holder: p.bank_holder || null,
      supplier_email: p.supplier_email || null,
      warehouse_code: p.warehouse_code || '—',
      requested_by: p.requested_by ? String(p.requested_by) : 'Staff',
      proof_url: proofUrl,
      invoice_attachment: p.invoice_attachment || null,
      invoice_attachments: Array.isArray(p.invoice_attachments) ? p.invoice_attachments : (p.invoice_attachment ? [p.invoice_attachment] : []),
      payment_proof_attachment: p.payment_proof_attachment || null,
    });
  }

  for (const mp of manualPayablesRes.rows) {
    const total = Math.max(0, Math.round(Number(mp.total_amount) || 0));
    const paid = Math.max(0, Math.min(total, Math.round(Number(mp.paid_amount) || 0)));
    const remaining = Math.max(0, total - paid);
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 || String(mp.status).toUpperCase() === 'PAID'
        ? 'PAID'
        : paid > 0
        ? 'PARTIAL'
        : 'UNPAID';
    payablesItems.push({
      id: `MANUAL-AP-${mp.id}`,
      source: 'MANUAL',
      raw_id: Number(mp.id),
      supplier_name: String(mp.supplier_name || '-'),
      transaction_no: String(mp.transaction_no || `HTG-${mp.id}`),
      tx_date: String(mp.tx_date || ''),
      due_date: mp.due_date || null,
      total_amount: total,
      paid_amount: status === 'PAID' ? total : paid,
      remaining_amount: status === 'PAID' ? 0 : remaining,
      status,
      approval_status: 'APPROVED',
      notes: mp.notes ? String(mp.notes) : null,
      bank_name: mp.bank_name || null,
      bank_account: mp.bank_account || null,
      bank_holder: mp.bank_holder || null,
      supplier_email: mp.supplier_email || null,
      warehouse_code: mp.warehouse_code || '—',
      requested_by: 'Akuntansi',
      proof_url: (mp.proof_url || mp.proof_filename) ? `/api/reports/accounting/payables/${mp.id}/proof` : null,
      payment_proof_attachment: mp.proof_filename ? { id: mp.id, original_name: mp.proof_filename, file_name: mp.proof_filename, mime_type: mp.proof_mime_type || null } : null,
    });
  }

  payablesItems.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
  const approvedPayablesItems = payablesItems.filter((i) => i.approval_status !== 'PENDING_APPROVAL');
  const payablesTotalAmount = approvedPayablesItems.reduce((s, i) => s + i.total_amount, 0);
  const payablesPaidTotal = approvedPayablesItems.reduce((s, i) => s + i.paid_amount, 0);
  const payablesUnpaidTotal = approvedPayablesItems.reduce((s, i) => s + i.remaining_amount, 0);
  const payablesUnpaidCount = approvedPayablesItems.filter((i) => i.remaining_amount > 0).length;

  // 4. Receivables (Real HIMS Sheet Piutang + Manual Receivables + Piutang OTA)
  const receivableProofMap = new Map<
    string,
    { id: number; proof_url: string | null; proof_filename: string | null; proof_mime_type: string | null }
  >();
  for (const rp of receivableProofsRes.rows) {
    const recId = String(rp.receivable_id || '').trim();
    if (!recId) continue;
    receivableProofMap.set(recId, {
      id: Number(rp.id),
      proof_url: rp.proof_url ? String(rp.proof_url) : null,
      proof_filename: rp.proof_filename ? String(rp.proof_filename) : null,
      proof_mime_type: rp.proof_mime_type ? String(rp.proof_mime_type) : null,
    });
  }

  const bidProofAttachmentMap = new Map<
    string,
    { id: number; transaction_id: number; original_name: string; file_name: string; mime_type: string | null }
  >();
  for (const bp of bidPaymentProofsRes.rows) {
    const bidStr = String(bp.bid || '').trim();
    if (!bidStr) continue;
    bidProofAttachmentMap.set(bidStr, {
      id: Number(bp.attachment_id),
      transaction_id: Number(bp.transaction_id),
      original_name: String(bp.original_name || bp.file_name || 'bukti-bayar'),
      file_name: String(bp.file_name || 'bukti-bayar'),
      mime_type: bp.mime_type ? String(bp.mime_type) : null,
    });
  }

  const resolveReceivableProof = (recId: string, bidStr?: string, manualRow?: any) => {
    const directProof = receivableProofMap.get(recId);
    if (directProof && (directProof.proof_url || directProof.proof_filename)) {
      return {
        proof_url: `/api/reports/accounting/receivables/${encodeURIComponent(recId)}/proof?property_id=${ctx.propertyId}`,
        payment_proof_attachment: {
          id: directProof.id,
          original_name: directProof.proof_filename || 'bukti-bayar',
          file_name: directProof.proof_filename || 'bukti-bayar',
          mime_type: directProof.proof_mime_type || null,
        },
      };
    }
    if (manualRow && (manualRow.proof_url || manualRow.proof_filename)) {
      return {
        proof_url: `/api/reports/accounting/receivables/${encodeURIComponent(recId)}/proof?property_id=${ctx.propertyId}`,
        payment_proof_attachment: {
          id: Number(manualRow.id),
          original_name: String(manualRow.proof_filename || 'bukti-bayar'),
          file_name: String(manualRow.proof_filename || 'bukti-bayar'),
          mime_type: manualRow.proof_mime_type ? String(manualRow.proof_mime_type) : null,
        },
      };
    }
    if (bidStr) {
      const bidProof = bidProofAttachmentMap.get(bidStr);
      if (bidProof) {
        return {
          proof_url: `/api/transactions/${bidProof.transaction_id}/attachments/${bidProof.id}/file`,
          payment_proof_attachment: {
            id: bidProof.id,
            original_name: bidProof.original_name,
            file_name: bidProof.file_name,
            mime_type: bidProof.mime_type,
          },
        };
      }
    }
    return { proof_url: null, payment_proof_attachment: null };
  };

  const otaBidsSet = new Set<string>();
  for (const ota of otaReceivablesRes.rows) {
    const b = String(ota.bid || ota.booking_number || '').trim();
    if (b) otaBidsSet.add(b);
  }

  const receivablesItems: Array<{
    id: string;
    source: 'HIMS_RESERVATION' | 'MANUAL' | 'OTA';
    platform?: string;
    ota_booking_number?: string | null;
    check_in_date?: string | null;
    raw_id: number | string;
    customer_name: string;
    transaction_no: string;
    tx_date: string;
    due_date: string | null;
    room_summary?: string;
    total_amount: number;
    paid_amount: number;
    remaining_amount: number;
    status: 'UNPAID' | 'PARTIAL' | 'PAID';
    notes: string | null;
    proof_url?: string | null;
    payment_proof_attachment?: any;
  }> = [];

  const activePiutangBids = new Set<string>();
  for (const item of ctx.allTimePiutangItems || []) {
    const bidStr = String(item.bid || '-').trim();
    if (otaBidsSet.has(bidStr)) continue;
    if (activePiutangBids.has(bidStr)) continue;
    const total = Math.max(0, Math.round(Number(item.net) || 0));
    const paid = Math.max(0, Math.round(Number(item.paid) || 0));
    const remaining = Math.max(0, Math.round(Number(item.remaining) || 0));
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
    const recId = `HIMS-AR-${bidStr}`;
    const proofMeta = resolveReceivableProof(recId, bidStr);
    activePiutangBids.add(bidStr);
    receivablesItems.push({
      id: recId,
      source: 'HIMS_RESERVATION',
      raw_id: bidStr,
      customer_name: String(item.guest_name || '-'),
      transaction_no: bidStr,
      tx_date: String(item.tx_date || item.check_in || ''),
      check_in_date: item.check_in ? String(item.check_in) : String(item.tx_date || ''),
      due_date: item.check_out || null,
      room_summary: String(item.room_summary || ''),
      total_amount: total,
      paid_amount: paid,
      remaining_amount: remaining,
      status,
      notes: 'Reservasi Check-Out Belum Lunas (Sheet Piutang)',
      proof_url: proofMeta.proof_url,
      payment_proof_attachment: proofMeta.payment_proof_attachment,
    });
  }

  for (const sItem of settledHimsArRes.rows) {
    const bidStr = String(sItem.bid || '-').trim();
    if (otaBidsSet.has(bidStr)) continue;
    if (activePiutangBids.has(bidStr)) continue;
    const total = Math.max(0, Math.round(Number(sItem.net_amount) || 0));
    if (total <= 0) continue;
    const recId = `HIMS-AR-${bidStr}`;
    const proofMeta = resolveReceivableProof(recId, bidStr);
    activePiutangBids.add(bidStr);
    receivablesItems.push({
      id: recId,
      source: 'HIMS_RESERVATION',
      raw_id: bidStr,
      customer_name: String(sItem.guest_name || '-'),
      transaction_no: bidStr,
      tx_date: String(sItem.check_in || ''),
      check_in_date: sItem.check_in ? String(sItem.check_in) : null,
      due_date: sItem.check_out || null,
      room_summary: String(sItem.room_summary || '').trim(),
      total_amount: total,
      paid_amount: total,
      remaining_amount: 0,
      status: 'PAID',
      notes: 'Reservasi Piutang Lunas (Sheet Selesai)',
      proof_url: proofMeta.proof_url,
      payment_proof_attachment: proofMeta.payment_proof_attachment,
    });
  }

  for (const mr of manualReceivablesRes.rows) {
    const total = Math.max(0, Math.round(Number(mr.total_amount) || 0));
    const paid = Math.max(0, Math.min(total, Math.round(Number(mr.paid_amount) || 0)));
    const remaining = Math.max(0, total - paid);
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 || String(mr.status).toUpperCase() === 'PAID'
        ? 'PAID'
        : paid > 0
        ? 'PARTIAL'
        : 'UNPAID';
    const recId = `MANUAL-AR-${mr.id}`;
    const proofMeta = resolveReceivableProof(recId, undefined, mr);
    receivablesItems.push({
      id: recId,
      source: 'MANUAL',
      raw_id: Number(mr.id),
      customer_name: String(mr.customer_name || '-'),
      transaction_no: String(mr.transaction_no || `PTG-${mr.id}`),
      tx_date: String(mr.tx_date || ''),
      check_in_date: String(mr.tx_date || ''),
      due_date: mr.due_date || null,
      total_amount: total,
      paid_amount: status === 'PAID' ? total : paid,
      remaining_amount: status === 'PAID' ? 0 : remaining,
      status,
      notes: mr.notes ? String(mr.notes) : null,
      proof_url: proofMeta.proof_url,
      payment_proof_attachment: proofMeta.payment_proof_attachment,
    });
  }

  const seenOtaBids = new Set<string>();
  for (const ota of otaReceivablesRes.rows) {
    const bidStr = String(ota.bid || ota.booking_number || '-').trim();
    if (seenOtaBids.has(bidStr)) continue;
    seenOtaBids.add(bidStr);
    const total = Math.max(0, Math.round(Number(ota.total_price) || 0));
    const paid = Math.max(0, Math.round(Number(ota.amount_paid) || 0));
    const remaining = Math.max(0, Math.round(Number(ota.remaining_balance) || (total - paid)));
    const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
      remaining <= 0 ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
    const platform = String(ota.ota_platform || 'OTA').toUpperCase();
    const recId = `OTA-AR-${bidStr}`;
    const proofMeta = resolveReceivableProof(recId, bidStr);
    receivablesItems.push({
      id: recId,
      source: 'OTA',
      platform,
      ota_booking_number: ota.ota_booking_number ? String(ota.ota_booking_number).trim() : null,
      check_in_date: ota.check_in ? String(ota.check_in) : String(ota.tx_date || ''),
      raw_id: bidStr,
      customer_name: String(ota.guest_name || '-'),
      transaction_no: bidStr,
      tx_date: String(ota.check_in || ota.tx_date || ''),
      due_date: ota.check_out || null,
      room_summary: String(ota.room_summary || '').trim(),
      total_amount: total,
      paid_amount: paid,
      remaining_amount: remaining,
      status,
      notes: `Tagihan Kamar Ditanggung OTA (${platform})`,
      proof_url: proofMeta.proof_url,
      payment_proof_attachment: proofMeta.payment_proof_attachment,
    });
  }

  receivablesItems.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
  const receivablesTotalAmount = receivablesItems.reduce((s, i) => s + i.total_amount, 0);
  const receivablesPaidTotal = receivablesItems.reduce((s, i) => s + i.paid_amount, 0);
  const receivablesUnpaidTotal = receivablesItems.reduce((s, i) => s + i.remaining_amount, 0);
  const receivablesUnpaidCount = receivablesItems.filter((i) => i.remaining_amount > 0).length;

  const guestReceivablesItems = receivablesItems.filter((i) => i.source !== 'OTA');
  const otaReceivablesItems = receivablesItems.filter((i) => i.source === 'OTA');

  const guestTotalAmount = guestReceivablesItems.reduce((s, i) => s + i.total_amount, 0);
  const guestPaidTotal = guestReceivablesItems.reduce((s, i) => s + i.paid_amount, 0);
  const guestUnpaidTotal = guestReceivablesItems.reduce((s, i) => s + i.remaining_amount, 0);
  const guestUnpaidCount = guestReceivablesItems.filter((i) => i.remaining_amount > 0).length;

  const otaTotalAmount = otaReceivablesItems.reduce((s, i) => s + i.total_amount, 0);
  const otaPaidTotal = otaReceivablesItems.reduce((s, i) => s + i.paid_amount, 0);
  const otaUnpaidTotal = otaReceivablesItems.reduce((s, i) => s + i.remaining_amount, 0);
  const otaUnpaidCount = otaReceivablesItems.filter((i) => i.remaining_amount > 0).length;

  // 5. Manual Banks
  const manualBanksTotal = manualBanksRes.rows.reduce(
    (s: number, b: any) => s + (Number(b.balance) || 0),
    0
  );

  // 6. Chart of Accounts (COA) live balances
  const coaAccounts = coaRes.rows.map((row: any) => {
    const accNum = String(row.account_number || '').trim();
    const opening = Number(row.opening_balance) || 0;
    const deductedByAccNum = transfersBySource.get(accNum.toUpperCase()) || 0;
    let liveMovement = 0;

    if (accNum === '11101') {
      liveMovement = ctx.cashOnHand + soldAssetCashIn - (transfersBySource.get('CASH') || 0);
    } else if (accNum === '11102') {
      liveMovement = ctx.bankAccount + manualBanksTotal - (transfersBySource.get('BANK') || 0);
    } else if (accNum === '11105') {
      liveMovement =
        ctx.transferBank +
        soldAssetTransferIn -
        (transfersBySource.get('TRANSFER_BANK') || 0) -
        (transfersBySource.get('TRANSFER BANK') || 0);
    } else if (accNum === '11106') {
      liveMovement = ctx.qrisBalance + soldAssetQrisIn - (transfersBySource.get('QRIS') || 0);
    } else if (accNum === '11300') {
      liveMovement = receivablesUnpaidTotal;
    } else if (accNum === '11400') {
      liveMovement = ctx.inventoryValue;
    } else if (accNum === '12000') {
      liveMovement = activeAssetsTotalValue;
    } else if (accNum === '21000') {
      liveMovement = payablesUnpaidTotal;
    }

    const currentBalance = Math.max(0, Math.round(opening + liveMovement - deductedByAccNum));
    return {
      id: Number(row.id),
      property_id: Number(row.property_id || ctx.propertyId),
      account_number: accNum,
      account_name: String(row.account_name || ''),
      classification: String(row.classification || 'Kas & Bank'),
      opening_balance: Math.round(opening),
      opening_date: row.opening_date || null,
      current_balance: currentBalance,
      is_system: Boolean(row.is_system),
    };
  });

  // 7. Bank List (Auto HIMS payment methods + Manual banks)
  const autoBankList = [
    {
      id: 'AUTO-CASH',
      bank_name: 'Cash',
      account_number: '-',
      account_holder: '-',
      balance: Math.max(
        0,
        Math.round(
          ctx.cashOnHand +
            soldAssetCashIn -
            (transfersBySource.get('CASH') || 0) -
            (transfersBySource.get('11101') || 0)
        )
      ),
      source_type: 'AUTO' as const,
      method_code: 'CASH',
    },
    {
      id: 'AUTO-TRANSFER',
      bank_name: 'Transfer Bank',
      account_number: '-',
      account_holder: '-',
      balance: Math.max(
        0,
        Math.round(
          ctx.transferBank +
            soldAssetTransferIn -
            (transfersBySource.get('TRANSFER_BANK') || 0) -
            (transfersBySource.get('TRANSFER BANK') || 0) -
            (transfersBySource.get('11105') || 0)
        )
      ),
      source_type: 'AUTO' as const,
      method_code: 'TRANSFER_BANK',
    },
    {
      id: 'AUTO-QRIS',
      bank_name: 'QRIS',
      account_number: '-',
      account_holder: '-',
      balance: Math.max(
        0,
        Math.round(
          ctx.qrisBalance +
            soldAssetQrisIn -
            (transfersBySource.get('QRIS') || 0) -
            (transfersBySource.get('11106') || 0)
        )
      ),
      source_type: 'AUTO' as const,
      method_code: 'QRIS',
    },
    ...(ctx.cardEdc > 0
      ? [
          {
            id: 'AUTO-EDC',
            bank_name: 'EDC / Kartu Debit & Kredit',
            account_number: '-',
            account_holder: '-',
            balance: Math.max(
              0,
              Math.round(ctx.cardEdc - (transfersBySource.get('EDC') || 0))
            ),
            source_type: 'AUTO' as const,
            method_code: 'EDC',
          },
        ]
      : []),
    {
      id: 'AUTO-AR',
      bank_name: 'PIUTANG',
      account_number: '-',
      account_holder: '-',
      balance: Math.max(0, Math.round(receivablesUnpaidTotal)),
      source_type: 'AUTO' as const,
      method_code: 'AR',
    },
  ];

  const manualBankList = manualBanksRes.rows.map((b: any) => {
    const bankNameUpper = String(b.bank_name || '').toUpperCase();
    const deducted = transfersBySource.get(bankNameUpper) || 0;
    return {
      id: `MANUAL-BANK-${b.id}`,
      bank_name: String(b.bank_name || ''),
      account_number: String(b.account_number || '-'),
      account_holder: String(b.account_holder || '-'),
      balance: Math.max(0, Math.round((Number(b.balance) || 0) - deducted)),
      source_type: 'MANUAL' as const,
      manual_id: Number(b.id),
    };
  });

  const bankList = [...autoBankList, ...manualBankList];

  // 8. General Journal (Jurnal Umum)
  const rawJournal: Array<{
    sortKey: string;
    id: string;
    bid_or_ref: string;
    badge_type: 'Penjualan' | 'Pemasukan' | 'Pengeluaran' | 'Pembelian' | 'Transfer Investor';
    tx_date: string;
    tx_datetime: string;
    description: string;
    payment_method: string;
    cash_in: number;
    cash_out: number;
  }> = [];

  for (const r of ctx.roomSales || []) {
    if (r.is_complimentary) continue;
    const pMethod = String(r.payment_method || '').trim();
    const pMethodUpper = pMethod.toUpperCase();
    const pStatusUpper = String(r.payment_status || '').toUpperCase();
    if (pMethodUpper.includes('BELUM BAYAR') || pMethodUpper.includes('PIUTANG')) continue;
    const paidAmt = Math.round(Number(r.amount_paid) || 0);
    const totalAmt = Math.round(Number(r.total_price) || 0);
    const isPaidOrOtaCollect =
      pStatusUpper === 'PAID' ||
      pStatusUpper === 'LUNAS' ||
      pMethodUpper === 'OTA COLLECT';
    const amount = paidAmt > 0 ? paidAmt : isPaidOrOtaCollect ? totalAmt : 0;
    if (amount <= 0) continue;
    const txDate = String(r.tx_date || r.check_in || '').slice(0, 10);
    const txDatetime = r.tx_datetime ? String(r.tx_datetime).slice(0, 16) : `${txDate}, 14.00`;
    const stayLabel =
      String(r.stay_type || '').toUpperCase() === 'DAY_USE'
        ? 'Day Use'
        : `${r.nights || 1} malam`;
    rawJournal.push({
      sortKey: `${txDate}_1_${r.booking_code || r.reservation_id}`,
      id: `JRN-RM-${r.reservation_id}`,
      bid_or_ref: String(r.booking_code || `RES-${r.reservation_id}`),
      badge_type: 'Penjualan',
      tx_date: txDate,
      tx_datetime: txDatetime,
      description: `Booking ${r.guest_name || 'Tamu'} (${r.check_in || txDate} - ${r.check_out || txDate}, ${stayLabel}) • Kamar ${r.room_number || '-'}`,
      payment_method: String(r.payment_method || 'Cash'),
      cash_in: amount,
      cash_out: 0,
    });
  }

  for (const p of ctx.posItemSales || []) {
    if (p.is_complimentary) continue;
    const pStatusUpper = String(p.payment_status || 'PAID').toUpperCase();
    const pMethodUpper = String(p.payment_method || '').toUpperCase();
    if (
      ['UNPAID', 'OPEN', 'PENDING', 'BILL_TO_ROOM', 'BILLED_TO_ROOM'].includes(pStatusUpper) ||
      pMethodUpper.includes('BELUM BAYAR') ||
      pMethodUpper.includes('PIUTANG')
    ) {
      continue;
    }
    const amount = Math.round(Number(p.line_total) || 0);
    if (amount <= 0) continue;
    const txDate = String(p.tx_date || '').slice(0, 10);
    const txDatetime = p.tx_datetime ? String(p.tx_datetime).slice(0, 16) : `${txDate}, 12.00`;
    rawJournal.push({
      sortKey: `${txDate}_2_${p.booking_or_order_no || p.order_item_id}`,
      id: `JRN-POS-${p.order_item_id}`,
      bid_or_ref: String(p.booking_or_order_no || `POS-${p.order_id}`),
      badge_type: 'Penjualan',
      tx_date: txDate,
      tx_datetime: txDatetime,
      description: `POS ${p.item_name || 'Produk'} (${Number(p.quantity) || 1}x) — ${p.customer_name || 'Walk-In'}`,
      payment_method: String(p.payment_method || 'Cash'),
      cash_in: amount,
      cash_out: 0,
    });
  }

  for (const inc of ctx.financialsData?.other_income?.items || []) {
    if (String((inc as any).payment_status || 'PAID').toUpperCase() === 'UNPAID') continue;
    const amount = Math.round(Number(inc.net_amount) || 0);
    if (amount <= 0) continue;
    const txDate = String(inc.transaction_date || '').slice(0, 10);
    rawJournal.push({
      sortKey: `${txDate}_3_${inc.transaction_no || inc.id}`,
      id: `JRN-INC-${inc.id}`,
      bid_or_ref: String(inc.transaction_no || `INC-${inc.id}`),
      badge_type: 'Pemasukan',
      tx_date: txDate,
      tx_datetime: `${txDate}, 10.00`,
      description: `${inc.description || inc.category_name || 'Pemasukan Lain'} (${inc.party_name || '-'})`,
      payment_method: String(inc.payment_method || 'Cash'),
      cash_in: amount,
      cash_out: 0,
    });
  }

  for (const exp of ctx.financialsData?.expense?.items || []) {
    if (String((exp as any).payment_status || 'PAID').toUpperCase() === 'UNPAID') continue;
    const amount = Math.round(Number(exp.net_amount) || 0);
    if (amount <= 0) continue;
    const txDate = String(exp.transaction_date || '').slice(0, 10);
    rawJournal.push({
      sortKey: `${txDate}_4_${exp.transaction_no || exp.id}`,
      id: `JRN-EXP-${exp.id}`,
      bid_or_ref: String(exp.transaction_no || `EXP-${exp.id}`),
      badge_type: 'Pengeluaran',
      tx_date: txDate,
      tx_datetime: `${txDate}, 15.00`,
      description: `${exp.description || exp.category_name || 'Pengeluaran Operasional'}`,
      payment_method: String(exp.payment_method || 'Cash'),
      cash_in: 0,
      cash_out: amount,
    });
  }

  for (const pur of payablesItems) {
    if (pur.tx_type === 'EXPENSE') continue;
    if (pur.tx_date < ctx.startDate || pur.tx_date > ctx.endDate) continue;
    const paidAmt = Math.round(Number(pur.paid_amount) || 0);
    if (paidAmt <= 0) continue;
    rawJournal.push({
      sortKey: `${pur.tx_date}_5_${pur.transaction_no}`,
      id: `JRN-PUR-${pur.id}`,
      bid_or_ref: pur.transaction_no,
      badge_type: 'Pembelian',
      tx_date: pur.tx_date,
      tx_datetime: `${pur.tx_date}, 11.00`,
      description: `${pur.notes || 'Pembelian Barang'} — ${pur.supplier_name}`,
      payment_method: String(pur.payment_method || 'Cash'),
      cash_in: 0,
      cash_out: paidAmt,
    });
  }

  for (const tr of investorTransfersRes.rows) {
    const tDate = String(tr.transfer_date || '').slice(0, 10);
    if (tDate < ctx.startDate || tDate > ctx.endDate) continue;
    const amount = Math.round(Number(tr.amount) || 0);
    if (amount <= 0) continue;
    rawJournal.push({
      sortKey: `${tDate}_6_${tr.id}`,
      id: `JRN-INV-${tr.id}`,
      bid_or_ref: `INV-${tr.id}`,
      badge_type: 'Transfer Investor',
      tx_date: tDate,
      tx_datetime: String(tr.created_at || `${tDate}, 16.00`),
      description: `Transfer ke Investor: ${tr.investor_name}${tr.notes ? ` (${tr.notes})` : ''}`,
      payment_method: String(tr.source_account || 'Kas & Bank'),
      cash_in: 0,
      cash_out: amount,
    });
  }

  for (const a of assetsItems) {
    if (a.status !== 'SOLD') continue;
    const price = Math.round(Number(a.disposal_price) || 0);
    if (price <= 0) continue;
    const dDate = String(a.disposal_date || a.purchase_date || '').slice(0, 10);
    if (!dDate || dDate < ctx.startDate || dDate > ctx.endDate) continue;
    rawJournal.push({
      sortKey: `${dDate}_3_AST_${a.id}`,
      id: `JRN-AST-SOLD-${a.id}`,
      bid_or_ref: String(a.asset_code || `AST-${a.id}`),
      badge_type: 'Pemasukan',
      tx_date: dDate,
      tx_datetime: `${dDate}, 12.00`,
      description: `Penjualan Aset Tetap: ${a.asset_name} (${a.asset_code})${a.disposal_reason ? ` — ${a.disposal_reason}` : ''}`,
      payment_method: String(a.disposal_payment_method || 'Cash'),
      cash_in: price,
      cash_out: 0,
    });
  }

  rawJournal.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  let runningBalance = 0;
  let totalIn = 0;
  let totalOut = 0;
  const journalRows = rawJournal.map((row, idx) => {
    totalIn += row.cash_in;
    totalOut += row.cash_out;
    runningBalance += row.cash_in - row.cash_out;
    return {
      row_no: idx + 1,
      id: row.id,
      bid_or_ref: row.bid_or_ref,
      badge_type: row.badge_type,
      tx_date: row.tx_date,
      tx_datetime: row.tx_datetime,
      description: row.description,
      payment_method: row.payment_method,
      cash_in: row.cash_in,
      cash_out: row.cash_out,
      running_balance: runningBalance,
    };
  });

  // 9. PPN Summary (Rekap Pajak PPN) & Service Charge Summary
  const taxPct = Number(
    ctx.pricingSettings?.tax_percentage ?? ctx.pricingSettings?.tax_percent ?? 11
  );
  const servicePct = Number(
    ctx.pricingSettings?.service_charge_percentage ??
      ctx.pricingSettings?.service_charge_percent ??
      0
  );

  const ppnRows: Array<{
    id: string;
    tx_date: string;
    ref_no: string;
    source: 'KAMAR' | 'POS' | 'PEMBELIAN';
    party_name: string;
    dpp_amount: number;
    ppn_amount: number;
    total_amount: number;
  }> = [];

  const serviceChargeRows: Array<{
    id: string;
    tx_date: string;
    ref_no: string;
    source: 'KAMAR' | 'POS';
    party_name: string;
    dpp_amount: number;
    service_amount: number;
    total_amount: number;
  }> = [];

  let roomTaxTotal = 0;
  let posTaxTotal = 0;
  const purchaseTaxTotal = 0;

  let roomServiceTotal = 0;
  let posServiceTotal = 0;

  for (const r of ctx.roomSales || []) {
    if (r.is_complimentary) continue;
    if (String(r.reservation_status || '').toUpperCase() === 'CANCELLED') continue;
    const payStatus = String(r.payment_status || '').trim().toUpperCase();
    const payMethod = String(r.payment_method || '').trim().toUpperCase();
    const remBal = Number(r.full_remaining_balance ?? r.remaining_balance ?? 0);
    if (payStatus !== 'PAID' || remBal > 0) continue;
    if (payMethod.includes('COMP') || payMethod.includes('BELUM BAYAR') || payMethod.includes('PIUTANG')) continue;
    if (payStatus.includes('COMP')) continue;
    const total = Math.round(Number(r.total_price) || 0);
    if (total <= 0) continue;
    const taxAmt = Math.round(Number(r.tax_amount) || 0);
    const svcAmt = Math.round(Number(r.service_amount) || 0);
    const txDate = String(r.tx_date || r.check_in || '').slice(0, 10);
    const refNo = String(r.booking_code || `RES-${r.reservation_id}`);
    const partyName = String(r.guest_name || '-');

    if (taxAmt > 0) {
      roomTaxTotal += taxAmt;
      ppnRows.push({
        id: `PPN-RM-${r.reservation_id}`,
        tx_date: txDate,
        ref_no: refNo,
        source: 'KAMAR',
        party_name: partyName,
        dpp_amount: Math.max(0, total - taxAmt - svcAmt),
        ppn_amount: taxAmt,
        total_amount: total,
      });
    }

    if (svcAmt > 0) {
      roomServiceTotal += svcAmt;
      serviceChargeRows.push({
        id: `SVC-RM-${r.reservation_id}`,
        tx_date: txDate,
        ref_no: refNo,
        source: 'KAMAR',
        party_name: partyName,
        dpp_amount: Math.max(0, total - taxAmt - svcAmt),
        service_amount: svcAmt,
        total_amount: total,
      });
    }
  }

  const posOrderMap = new Map<
    string,
    {
      id: string;
      tx_date: string;
      ref_no: string;
      party_name: string;
      total_amount: number;
      tax_amount: number;
      service_amount: number;
    }
  >();

  for (const p of ctx.posItemSales || []) {
    if (p.is_complimentary) continue;
    const posPayStatus = String(p.payment_status || '').trim().toUpperCase();
    const posPayMethod = String(p.payment_method || '').trim().toUpperCase();
    if (posPayStatus !== 'PAID') continue;
    if (posPayMethod.includes('COMP') || posPayMethod.includes('BELUM BAYAR') || posPayMethod.includes('PIUTANG')) continue;
    const key = String(p.order_id ?? p.transaction_id ?? p.order_item_id);
    const lineTotal = Math.round(Number(p.line_total) || 0);
    if (lineTotal <= 0) continue;
    const taxAmt = Math.round(Number(p.tax_amount) || 0);
    const svcAmt = Math.round(Number(p.service_amount) || 0);
    const existing = posOrderMap.get(key);
    if (!existing) {
      posOrderMap.set(key, {
        id: key,
        tx_date: String(p.tx_date || '').slice(0, 10),
        ref_no: String(p.booking_or_order_no || `POS-${p.order_id}`),
        party_name: String(p.customer_name || 'Walk-In'),
        total_amount: lineTotal,
        tax_amount: taxAmt,
        service_amount: svcAmt,
      });
    } else {
      existing.total_amount += lineTotal;
      if (taxAmt > existing.tax_amount) existing.tax_amount = taxAmt;
      if (svcAmt > existing.service_amount) existing.service_amount = svcAmt;
    }
  }

  for (const posOrd of posOrderMap.values()) {
    const dpp = Math.max(0, posOrd.total_amount);
    const grandTotal = dpp + posOrd.service_amount + posOrd.tax_amount;
    if (posOrd.tax_amount > 0) {
      posTaxTotal += posOrd.tax_amount;
      ppnRows.push({
        id: `PPN-POS-${posOrd.id}`,
        tx_date: posOrd.tx_date,
        ref_no: posOrd.ref_no,
        source: 'POS',
        party_name: posOrd.party_name,
        dpp_amount: dpp,
        ppn_amount: posOrd.tax_amount,
        total_amount: grandTotal,
      });
    }
    if (posOrd.service_amount > 0) {
      posServiceTotal += posOrd.service_amount;
      serviceChargeRows.push({
        id: `SVC-POS-${posOrd.id}`,
        tx_date: posOrd.tx_date,
        ref_no: posOrd.ref_no,
        source: 'POS',
        party_name: posOrd.party_name,
        dpp_amount: dpp,
        service_amount: posOrd.service_amount,
        total_amount: grandTotal,
      });
    }
  }

  // Also include any folio_entries or standalone transactions with service_amount > 0 not already in serviceChargeRows
  const extraSvcRes = await pool.query(
    `SELECT
       t.id,
       to_char(t.transaction_date, 'YYYY-MM-DD') AS tx_date,
       COALESCE(b.bid, r.booking_number, t.transaction_no) AS ref_no,
       CASE
         WHEN UPPER(COALESCE(t.source_type, '')) IN ('POS', 'POS_ORDER')
           OR UPPER(COALESCE(t.category_code, '')) LIKE '%POS%'
           OR UPPER(COALESCE(t.category_code, '')) LIKE '%FNB%'
         THEN 'POS'
         ELSE 'KAMAR'
       END AS source,
       COALESCE(NULLIF(BTRIM(t.guest_name_snapshot), ''), NULLIF(BTRIM(t.party_name), ''), NULLIF(BTRIM(r.guest_name), ''), 'Tamu Hotel') AS party_name,
       COALESCE(t.amount, t.net_amount, 0)::numeric(14,2) AS gross_amount,
       COALESCE(t.service_amount, 0)::numeric(14,2) AS service_amount,
       COALESCE(t.net_amount, 0)::numeric(14,2) AS net_amount
     FROM transactions t
     LEFT JOIN reservations r ON r.id = t.reservation_id
     LEFT JOIN bookings b ON b.id = COALESCE(t.booking_id, r.booking_id)
     WHERE t.property_id = $1
       AND t.transaction_type IN ('SALE', 'INCOME')
       AND t.deleted_at IS NULL
       AND COALESCE(t.transaction_status, 'POSTED') NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
       AND UPPER(COALESCE(t.payment_status, '')) = 'PAID'
       AND NOT EXISTS (
         SELECT 1 FROM transactions t_rev
         WHERE t_rev.property_id = t.property_id
           AND t_rev.reversal_of_transaction_id = t.id
           AND t_rev.deleted_at IS NULL
       )
       AND (r.id IS NULL OR (
         COALESCE(UPPER(r.status), '') NOT IN ('CANCELLED', 'NO_SHOW', 'VOID', 'VOIDED')
         AND COALESCE(UPPER(r.stay_status), '') NOT IN ('CANCELLED', 'NO_SHOW')
         AND COALESCE(r.discount_percent, 0) < 100
         AND COALESCE(r.total_price, 0) > 0
         AND UPPER(COALESCE(r.payment_status, '')) = 'PAID'
         AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
         AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
         AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%FREE%'
         AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%VOUCHER%'
         AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
         AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
         AND NOT EXISTS (
           SELECT 1 FROM reservation_complimentary_requests rcr
           WHERE rcr.reservation_id = r.id
             AND UPPER(COALESCE(rcr.status, '')) IN ('APPROVED', 'APPLIED', 'ACTIVE', 'COMPLETED')
         )
       ))
       AND (b.id IS NULL OR COALESCE(UPPER(b.booking_status), '') NOT IN ('CANCELLED', 'NO_SHOW', 'VOID', 'VOIDED'))
       AND COALESCE(t.net_amount, 0) > 0
       AND UPPER(COALESCE(t.payment_method, '')) NOT LIKE '%COMP%'
       AND UPPER(COALESCE(t.payment_status, '')) NOT LIKE '%COMP%'
       AND UPPER(COALESCE(t.description, '')) NOT LIKE '%COMPLIMENT%'
       AND UPPER(COALESCE(t.description, '')) NOT LIKE '%HOUSE USE%'
       AND COALESCE(t.service_amount, 0) > 0
       AND t.transaction_date >= $2::date
       AND t.transaction_date <= $3::date
     ORDER BY t.transaction_date DESC, t.id DESC`,
    [ctx.propertyId, ctx.startDate, ctx.endDate]
  );

  const existingSvcRefSet = new Set(serviceChargeRows.map((s) => `${s.source}:${s.ref_no}`));
  for (const ex of extraSvcRes.rows) {
    const src = String(ex.source) === 'POS' ? ('POS' as const) : ('KAMAR' as const);
    const refNo = String(ex.ref_no || `TRX-${ex.id}`);
    if (existingSvcRefSet.has(`${src}:${refNo}`)) continue;
    const svcAmt = Math.round(Number(ex.service_amount) || 0);
    if (svcAmt <= 0) continue;
    const totalAmt = Math.round(Number(ex.net_amount) || 0);
    const dppAmt = Math.max(0, totalAmt - svcAmt);
    existingSvcRefSet.add(`${src}:${refNo}`);
    if (src === 'POS') posServiceTotal += svcAmt;
    else roomServiceTotal += svcAmt;
    serviceChargeRows.push({
      id: `SVC-TX-${ex.id}`,
      tx_date: String(ex.tx_date || ''),
      ref_no: refNo,
      source: src,
      party_name: String(ex.party_name || '-'),
      dpp_amount: dppAmt,
      service_amount: svcAmt,
      total_amount: totalAmt,
    });
  }

  ppnRows.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
  serviceChargeRows.sort((a, b) => b.tx_date.localeCompare(a.tx_date));

  return {
    coa_accounts: coaAccounts,
    bank_list: bankList,
    investor_transfers: investorTransfersRes.rows.map((r: any) => ({
      id: Number(r.id),
      property_id: Number(r.property_id || ctx.propertyId),
      source_account: String(r.source_account || ''),
      investor_name: String(r.investor_name || ''),
      amount: Math.round(Number(r.amount) || 0),
      transfer_date: String(r.transfer_date || ''),
      notes: r.notes ? String(r.notes) : null,
      created_at: String(r.created_at || ''),
    })),
    fixed_assets: {
      items: assetsItems,
      categories: assetCategoriesRes.rows.map((c: any) => ({
        id: Number(c.id),
        category_name: String(c.category_name || ''),
        is_system: Boolean(c.is_system),
      })),
      active_count: activeAssets.length,
      active_total_value: activeAssetsTotalValue,
      period_purchase_total: periodAssetPurchases,
    },
    payables: {
      items: payablesItems,
      total_amount: payablesTotalAmount,
      paid_total: payablesPaidTotal,
      unpaid_total: payablesUnpaidTotal,
      unpaid_count: payablesUnpaidCount,
    },
    receivables: {
      items: receivablesItems,
      total_amount: receivablesTotalAmount,
      paid_total: receivablesPaidTotal,
      unpaid_total: receivablesUnpaidTotal,
      unpaid_count: receivablesUnpaidCount,
      guest_total_amount: guestTotalAmount,
      guest_paid_total: guestPaidTotal,
      guest_unpaid_total: guestUnpaidTotal,
      guest_unpaid_count: guestUnpaidCount,
      ota_total_amount: otaTotalAmount,
      ota_paid_total: otaPaidTotal,
      ota_unpaid_total: otaUnpaidTotal,
      ota_unpaid_count: otaUnpaidCount,
    },
    general_journal: {
      opening_balance: 0,
      total_in: totalIn,
      total_out: totalOut,
      closing_balance: runningBalance,
      tx_count: journalRows.length,
      rows: journalRows,
    },
    ppn_summary: {
      tax_percentage: taxPct,
      room_tax_total: roomTaxTotal,
      pos_tax_total: posTaxTotal,
      purchase_tax_total: purchaseTaxTotal,
      net_ppn_payable: Math.max(0, roomTaxTotal + posTaxTotal - purchaseTaxTotal),
      rows: ppnRows,
    },
    service_charge_summary: {
      service_percentage: servicePct,
      room_service_total: roomServiceTotal,
      pos_service_total: posServiceTotal,
      total_service_charge: roomServiceTotal + posServiceTotal,
      rows: serviceChargeRows,
    },
    period_investor_transfers: periodInvestorTransfers,
  };
}
