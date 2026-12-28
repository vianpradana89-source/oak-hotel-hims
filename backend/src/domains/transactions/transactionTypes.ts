export type TransactionType = 'SALE' | 'PURCHASE' | 'EXPENSE' | 'INCOME';

export type TransactionStatus = 'POSTED' | 'VOIDED' | 'REVERSED' | 'CORRECTED' | 'DRAFT';

export type OperationalSheet = 'PROSES' | 'SELESAI' | 'BATAL' | 'HAPUS';

/** Canonical Purchase operational workflow (PURCHASE-2A1). BATAL is not stored here. */
export type PurchaseWorkflowStatus = 'PROSES' | 'SELESAI';
export type PurchaseApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

/** Canonical Expense operational workflow (EXPENSE-1B). BATAL is not stored here. */
export type ExpenseWorkflowStatus = 'PROSES' | 'SELESAI';

export const PURCHASE_WORKFLOW_STATUSES: readonly PurchaseWorkflowStatus[] = ['PROSES', 'SELESAI'];
export const EXPENSE_WORKFLOW_STATUSES: readonly ExpenseWorkflowStatus[] = ['PROSES', 'SELESAI'];

/**
 * SQL CASE branches for PURCHASE sheet after terminal financial statuses are handled.
 * Must stay in lockstep with deriveOperationalSheet() purchase branch.
 */
export const PURCHASE_WORKFLOW_SHEET_SQL = `
  WHEN UPPER(t.transaction_type) = 'PURCHASE'
    AND (
      UPPER(COALESCE(t.purchase_workflow_status, 'PROSES')) = 'SELESAI'
      OR UPPER(COALESCE(t.verification_status, '')) = 'VERIFIED'
    ) THEN 'SELESAI'
  WHEN UPPER(t.transaction_type) = 'PURCHASE' THEN 'PROSES'`;

/**
 * SQL CASE branches for EXPENSE sheet after terminal financial statuses are handled.
 * Must stay in lockstep with deriveOperationalSheet() expense branch (EXPENSE-1B).
 */
export const EXPENSE_WORKFLOW_SHEET_SQL = `
  WHEN UPPER(t.transaction_type) = 'EXPENSE'
    AND UPPER(COALESCE(t.approval_status, 'PENDING_APPROVAL')) = 'REJECTED' THEN 'BATAL'
  WHEN UPPER(t.transaction_type) = 'EXPENSE'
    AND UPPER(COALESCE(t.expense_workflow_status, 'PROSES')) = 'SELESAI' THEN 'SELESAI'
  WHEN UPPER(t.transaction_type) = 'EXPENSE' THEN 'PROSES'`;

/**
 * ============================================================================
 * REPORTING ELIGIBILITY CONTRACT (TRANSACTION-2E + PURCHASE-2A1)
 * ============================================================================
 * 
 * Reporting eligibility is STRICTLY DERIVED from the operational lifecycle sheet:
 * - PROSES  -> reporting_eligible = false (WIP, draft, incomplete purchases)
 * - SELESAI -> reporting_eligible = true  (Finalized/posted revenue & expense; purchase workflow SELESAI)
 * - BATAL   -> reporting_eligible = false (Voided/cancelled/reversed transactions excluded from active performance)
 * - HAPUS   -> reporting_eligible = false (Soft-deleted drafts strictly excluded)
 * 
 * PURCHASE SHEET CONTRACT (PURCHASE-2A1):
 * - purchase_workflow_status = PROSES  -> PROSES  (NULL fail-safe = PROSES)
 * - purchase_workflow_status = SELESAI -> SELESAI
 * - terminal transaction_status (VOIDED/CANCELLED/REVERSED) -> BATAL (wins over workflow SELESAI)
 * - deleted_at set -> HAPUS
 * Receiving / verification do not directly determine the sheet after 2A1.
 * Historical backfill mapped fully-received purchases to SELESAI once; new creates start as PROSES.
 * 
 * Future Reporting Domain must dynamically query canonical data using this rule.
 * DO NOT create duplicate reporting tables (e.g., sales_report_transactions).
 */
export function isReportingEligible(sheet: OperationalSheet): boolean {
  return sheet === 'SELESAI';
}

export type VerificationStatus = 'UNVERIFIED' | 'VERIFIED' | 'REJECTED';

export type ReceivingStatus = 'BELUM_DITERIMA' | 'DITERIMA_SEBAGIAN' | 'DITERIMA' | 'DITERIMA_LENGKAP';

export type AttachmentPurpose = 'RECEIPT' | 'PAYMENT_PROOF' | 'INVOICE' | 'OTHER';

export type TransactionSourceType =
  | 'ROOM_CHARGE'
  | 'DAY_USE_ROOM'
  | 'EXTRA_BED'
  | 'EXTRA_PERSON'
  | 'EARLY_CHECKIN'
  | 'LATE_CHECKOUT'
  | 'UPGRADE_ROOM'
  | 'PENALTY'
  | 'POS'
  | 'POS_ORDER'
  | 'MANUAL_INCOME'
  | 'MANUAL_EXPENSE'
  | 'MANUAL_PURCHASE'
  | 'MANUAL_SALE'
  | 'OTHER_SALE'
  | 'OTHER_INCOME'
  | 'OTHER_EXPENSE';

export type DepartmentCode =
  | 'FRONT_OFFICE'
  | 'HOUSEKEEPING'
  | 'FNB'
  | 'MAINTENANCE'
  | 'ADMIN'
  | 'HRD'
  | 'GENERAL';

export interface TransactionLine {
  id: string; // BIGINT as string
  property_id: number;
  transaction_id: string;
  po_item_id?: string | number | null;
  product_id?: string | number | null;
  packaging_id?: string | number | null;
  line_type?: 'STOCK' | 'NON_STOCK' | string | null;
  received_quantity?: number | string | null;
  description_snapshot: string;
  quantity: number | string; // NUMERIC(12,3)
  unit: string;
  unit_price: number | string; // BIGINT integer IDR
  discount_amount: number | string; // BIGINT integer IDR
  line_total: number | string; // BIGINT integer IDR
  sort_order: number;
  created_at: string;
}

export interface TransactionLineInput {
  product_id?: number | string | null;
  po_item_id?: number | string | null;
  packaging_id?: number | string | null;
  line_type?: 'STOCK' | 'NON_STOCK' | string | null;
  description?: string;
  description_snapshot?: string;
  quantity: number;
  unit?: string;
  unit_price: number; // Integer IDR
  discount_amount?: number; // Integer IDR
}

export interface TransactionAttachment {
  id: string;
  property_id: number;
  transaction_id: string;
  file_name: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  uploaded_by: string | null;
  uploaded_at: string;
  attachment_purpose: AttachmentPurpose;
}

export interface TransactionPaymentRecord {
  id: number;
  transaction_id: string;
  amount: number;
  payment_method: string;
  reference_code: string | null;
  status: string;
  created_by: string | null;
  created_at: string;
}

export interface TransactionRow {
  id: string; // BIGINT as string from pg
  property_id: number;
  transaction_no: string;
  transaction_date: string; // 'YYYY-MM-DD'
  transaction_time: string;
  transaction_type: TransactionType;
  source_type: string;
  source_id: string | null;
  source_reference: string | null;
  party_name: string | null;
  phone?: string | null;
  category_code: string;
  category_name: string;
  department_code: string;
  purchase_category_id?: number | string | null;
  department_id?: number | string | null;
  department_name_snapshot?: string | null;
  description: string;
  amount: string | number; // BIGINT integer IDR (Subtotal or Gross)
  discount_amount: string | number;
  service_amount: string | number;
  tax_amount: string | number;
  rounding_amount: string | number;
  net_amount: string | number;
  paid_amount?: string | number; // Derived dynamically from payment_transactions
  outstanding_amount?: string | number; // Derived dynamically
  payment_status: string;
  payment_method: string | null;
  transaction_status: TransactionStatus;
  guest_id: number | null;
  guest_name_snapshot: string | null;
  room_number_snapshot: string | null;
  reservation_id: number | null;
  booking_id: string | null;
  stay_type?: string | null;
  po_id?: string | number | null;
  po_number?: string | null;
  is_legacy_without_po?: boolean;
  has_po_variance?: boolean;
  po_variance_summary?: Record<string, any> | null;
  archived_at?: string | null;
  archived_by_user_id?: string | null;
  archived_by_name_snapshot?: string | null;
  archive_reason?: string | null;
  supplier_id?: string | number | null;
  supplier_name?: string | null;
  supplier_phone?: string | null;
  supplier_bank_name?: string | null;
  supplier_bank_account?: string | null;
  supplier_bank_holder?: string | null;
  supplier_address?: string | null;
  receiving_status?: ReceivingStatus | null;
  received_at?: string | null;
  purchase_workflow_status?: PurchaseWorkflowStatus | null;
  approval_status?: PurchaseApprovalStatus | null;
  approved_by_user_id?: string | null;
  approved_by_name_snapshot?: string | null;
  approved_at?: string | null;
  rejection_reason?: string | null;
  source_revision?: number | null;
  /** EXPENSE-1B: recipient bank snapshot (manual per-transaction, independent of Supplier Master) */
  recipient_bank_name?: string | null;
  recipient_bank_account?: string | null;
  recipient_bank_holder?: string | null;
  recipient_email?: string | null;
  supplier_email?: string | null;
  invoice_attachment?: {
    id: number | string;
    original_name: string;
    file_name: string;
    mime_type: string;
  } | null;
  /** EXPENSE-1B: expense operational workflow (PROSES/SELESAI). NULL for non-expense. */
  expense_workflow_status?: ExpenseWorkflowStatus | null;
  verification_status: VerificationStatus;
  verified_by_user_id?: string | null;
  verified_by_name_snapshot?: string | null;
  verified_at?: string | null;
  verification_note?: string | null;
  reversal_of_transaction_id: string | null;
  correction_group_id: string | null;
  notes: string | null;
  metadata: Record<string, any>;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by_user_id?: string | null;
  deleted_by_name_snapshot?: string | null;
  delete_reason?: string | null;
  operational_sheet?: OperationalSheet;
  effective_net_amount?: number;
  lifecycle_raw_net_amount?: number;
  lifecycle_group_key?: string;
  lifecycle_member_count?: number;
  is_lifecycle_primary?: boolean;
  lifecycle_status_label?: string;
  lifecycle?: TransactionLifecycleHistory;
  lines?: TransactionLine[];
  attachments?: TransactionAttachment[];
  payments?: TransactionPaymentRecord[];
}

export interface TransactionLifecycleMember {
  id: number;
  transaction_no: string | null;
  role: 'Original Sale' | 'Reversal' | 'Correction';
  amount: number;
  net_amount: number;
  transaction_status: string | null;
  transaction_date: string | null;
}

export interface TransactionLifecycleHistory {
  group_key: string;
  effective_net_amount: number;
  operational_sheet: OperationalSheet;
  primary_transaction_id: number;
  member_count: number;
  members: TransactionLifecycleMember[];
}

export interface CreateTransactionInput {
  propertyId: number;
  transactionNo?: string;
  transactionDate?: string; // default today hotel date
  transactionType: TransactionType;
  sourceType: string;
  sourceId?: string | null;
  sourceReference?: string | null;
  partyName?: string | null;
  phone?: string | null;
  categoryCode: string;
  categoryName: string;
  departmentCode?: DepartmentCode | string;
  description: string;
  amount: number; // integer IDR
  discountAmount?: number;
  serviceAmount?: number;
  taxAmount?: number;
  roundingAmount?: number;
  netAmount?: number;
  paymentStatus?: string;
  paymentMethod?: string | null;
  paidAmount?: number; // Initial payment amount if paid at transaction time
  transactionStatus?: TransactionStatus;
  guestId?: number | null;
  guestNameSnapshot?: string | null;
  roomNumberSnapshot?: string | null;
  reservationId?: number | null;
  bookingId?: number | string | null;
  supplierId?: number | string | null;
  receivingStatus?: ReceivingStatus | null;
  receivedAt?: string | null;
  verificationStatus?: VerificationStatus;
  reversalOfTransactionId?: number | string | null;
  correctionGroupId?: string | null;
  notes?: string | null;
  metadata?: Record<string, any>;
  lines?: TransactionLineInput[];
  actorUserId?: string | null;
  actorName?: string | null;
}

export interface CreatePurchaseTransactionDto {
  property_id: number;
  transaction_date?: string;
  category_code?: string;
  category_name?: string;
  supplier_id?: number | string | null;
  supplier_name?: string | null;
  supplier_phone?: string | null;
  supplier_bank_name?: string | null;
  supplier_bank_account?: string | null;
  supplier_address?: string | null;
  source_reference?: string | null; // e.g. No. Nota / Faktur
  po_id?: number | string | null;
  receiving_status?: ReceivingStatus;
  received_at?: string | null;
  department_code?: string;
  purchase_category_id?: number | string | null;
  department_id?: number | string | null;
  description?: string | null;
  lines: TransactionLineInput[];
  discount_amount?: number;
  transaction_discount?: number; // IDR
  rounding_amount?: number; // IDR
  payment_method?: string | null;
  paid_amount?: number; // IDR paid immediately
  is_immediately_paid?: boolean;
  transaction_status?: TransactionStatus;
  /** PURCHASE-2A1/2A2: explicit initial workflow (defaults PROSES). */
  purchase_workflow_status?: PurchaseWorkflowStatus | null;
  /** PURCHASE-2A1/2A2: explicit initial verification (defaults UNVERIFIED). */
  verification_status?: VerificationStatus | null;
  notes?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface UpdatePurchaseLineInput {
  id?: number | string | null; // Stable line identity if existing
  po_item_id?: number | string | null;
  product_id?: number | string | null;
  packaging_id?: number | string | null;
  line_type?: 'STOCK' | 'NON_STOCK' | string | null;
  description?: string;
  description_snapshot?: string;
  quantity: number | string;
  unit?: string;
  unit_price: number | string; // Integer IDR
  discount_amount?: number | string; // Integer IDR
}

/** DTO for updating an existing Purchase transaction (PROSES only) */
export interface UpdatePurchaseTransactionDto {
  property_id: number;
  po_id?: number | string | null;
  transaction_date?: string;
  category_code?: string;
  category_name?: string;
  department_code?: string;
  purchase_category_id?: number | string | null;
  department_id?: number | string | null;
  supplier_id?: number | string | null;
  supplier_name?: string | null;
  supplier_phone?: string | null;
  supplier_bank_name?: string | null;
  supplier_bank_account?: string | null;
  supplier_address?: string | null;
  source_reference?: string | null;
  description?: string | null;
  lines?: UpdatePurchaseLineInput[];
  discount_amount?: number;
  transaction_discount?: number;
  rounding_amount?: number;
  payment_method?: string | null;
  receiving_status?: ReceivingStatus | null;
  received_at?: string | null;
  notes?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface CreateExpenseTransactionDto {
  property_id: number;
  transaction_date?: string;
  category_code: string;
  category_name?: string;
  department_code?: string;
  supplier_id?: number | null;
  party_name?: string | null;
  description: string;
  amount: number; // BIGINT integer IDR
  payment_method?: string | null;
  source_reference?: string | null;
  is_paid?: boolean; // If true, registers payment immediately
  transaction_status?: TransactionStatus;
  notes?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
  /** EXPENSE-1B: manual recipient bank snapshot */
  recipient_bank_name?: string | null;
  recipient_bank_account?: string | null;
  recipient_bank_holder?: string | null;
  recipient_email?: string | null;
}

/** EDIT-1B: DTO for updating an existing Expense transaction (PROSES only) */
export interface UpdateExpenseTransactionDto {
  property_id: number;
  transaction_date?: string;
  category_code: string;
  category_name?: string;
  department_code?: string;
  supplier_id?: number | null;
  party_name?: string | null;
  description: string;
  amount: number;
  payment_method?: string | null;
  source_reference?: string | null;
  notes?: string | null;
  recipient_bank_name?: string | null;
  recipient_bank_account?: string | null;
  recipient_bank_holder?: string | null;
  recipient_email?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface CreateIncomeTransactionDto {
  property_id: number;
  transaction_date?: string;
  category_code?: string;
  category_name?: string;
  department_code?: string;
  customer_name: string;
  phone?: string | null;
  description: string;
  amount: number; // BIGINT integer IDR
  payment_method: string;
  source_reference?: string | null;
  lines?: TransactionLineInput[];
  transaction_status?: TransactionStatus;
  notes?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface VerifyTransactionDto {
  property_id: number;
  verification_status: VerificationStatus;
  verification_note?: string | null;
  actor_user_id?: string | null;
  actor_name?: string | null;
}

export interface CreateCustomCategoryDto {
  property_id: number;
  code: string;
  name: string;
  transaction_type: TransactionType;
  department_code?: string;
}

export interface CustomCategoryRow {
  id: string;
  property_id: number;
  code: string;
  name: string;
  transaction_type: string;
  department_code: string;
  is_active: boolean;
  created_at: string;
}

export interface CreateManualTransactionDto {
  property_id: number;
  transaction_type: TransactionType;
  category_code: string;
  category_name?: string;
  department_code?: DepartmentCode | string;
  description: string;
  amount: number; // Integer IDR
  party_name?: string | null;
  phone?: string | null;
  source_reference?: string | null;
  payment_method?: string | null;
  notes?: string | null;
  booking_id?: number | null;
  reservation_id?: number | null;
  supplier_id?: number | null;
  lines?: TransactionLineInput[];
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface TransactionFilterParams {
  property_id: number;
  transaction_type?: TransactionType;
  source_type?: string;
  category_code?: string;
  department_code?: string;
  payment_status?: string;
  payment_method?: string;
  transaction_status?: TransactionStatus;
  verification_status?: VerificationStatus;
  receiving_status?: ReceivingStatus;
  operational_status?: string; // 'ALL' | 'PROSES' | 'SELESAI' | 'BATAL' | 'HAPUS'
  operational_sheet?: OperationalSheet | string;
  start_date?: string;
  end_date?: string;
  search?: string;
  party_name?: string;
  reservation_id?: number;
  booking_id?: number | string;
  supplier_id?: number;
  limit?: number;
  offset?: number;
  /**
   * Ketika true, statistik POS (pos_order_count, pos_open_count)
   * diikutkan pada booking_bid_group.children. Ditetapkan oleh router
   * dari permission pos.view. Default: false — field tidak ada.
   */
  includePosStats?: boolean;
  /**
   * Ketika true (atau saat operational_sheet === 'PIUTANG'), sheet_counts.piutang
   * dihitung dan disertakan pada respons.
   */
  includePiutangCount?: boolean;
}

export interface TransactionSummary {
  total_sale: number;
  total_purchase: number;
  total_expense: number;
  total_income: number;
  count_sale: number;
  count_purchase: number;
  count_expense: number;
  count_income: number;
}

export interface TransactionSheetCounts {
  proses: number;
  piutang?: number;
  selesai: number;
  batal: number;
  hapus?: number;
}

export interface TransactionListFetchStats {
  mode: 'PERIOD' | 'ALL_TIME' | 'HAPUS';
  fetched_transaction_rows: number;
  presented_total: number;
  presented_page: number;
}

export interface TransactionQueryResult {
  transactions: TransactionRow[];
  total_count: number;
  /** Per-tab summary — follows active domain/tab. Kept for existing test contracts. */
  summary: TransactionSummary;
  /** Global period summary — independent of activeTab/operational_sheet. For dashboard cards. */
  global_summary: TransactionSummary;
  /** Active period summary — excludes BATAL and HAPUS rows. Used by daily summary cards. */
  active_summary?: TransactionSummary;
  sheet_counts: TransactionSheetCounts;
  limit: number;
  offset: number;
  list_fetch_stats?: TransactionListFetchStats;
}

export interface UpdateReceivingStatusDto {
  property_id: number;
  receiving_status: ReceivingStatus;
  received_at?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface SettleTransactionPaymentDto {
  property_id: number;
  amount: number;
  payment_method: string;
  notes?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

export interface SoftDeleteTransactionDto {
  property_id: number;
  delete_reason: string;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

/** PURCHASE-2A2: canonical purchase lifecycle action enum. */
export type PurchaseLifecycleAction = 'SET_RECEIVING' | 'SET_VERIFICATION' | 'SET_WORKFLOW' | 'SET_APPROVAL' | 'ARCHIVE' | 'UNARCHIVE';

/** EXPENSE-1C: canonical expense lifecycle action enum. */
export type ExpenseLifecycleAction = 'SET_VERIFICATION' | 'SET_WORKFLOW';

export interface PurchaseLifecycleDto {
  property_id: number;
  action: PurchaseLifecycleAction;
  /** Approval action only (Inventori 01). */
  approval_status?: PurchaseApprovalStatus | null;
  /** Receiving action only. */
  receiving_status?: ReceivingStatus | null;
  /** Receiving action optional override for received_at. */
  received_at?: string | null;
  /** Verification action only. */
  verification_status?: VerificationStatus | null;
  /** Workflow action only. */
  workflow_status?: PurchaseWorkflowStatus | null;
  reason?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

/** Payload emitted inside audit_logs.new_value for PURCHASE_LIFECYCLE_UPDATED. */
export interface PurchaseLifecycleAuditPayload {
  transaction_id: number;
  property_id: number;
  action: PurchaseLifecycleAction;
  previous: {
    receiving_status: string | null;
    verification_status: string | null;
    purchase_workflow_status: string | null;
    verified_by_user_id: string | null;
    verified_by_name_snapshot: string | null;
    verified_at: string | null;
    approval_status?: string | null;
    approved_by_user_id?: string | null;
    approved_by_name_snapshot?: string | null;
    approved_at?: string | null;
    rejection_reason?: string | null;
  };
  next: {
    receiving_status: string | null;
    verification_status: string | null;
    purchase_workflow_status: string | null;
    verified_by_user_id: string | null;
    verified_by_name_snapshot: string | null;
    verified_at: string | null;
    approval_status?: string | null;
    approved_by_user_id?: string | null;
    approved_by_name_snapshot?: string | null;
    approved_at?: string | null;
    rejection_reason?: string | null;
  };
  auto_rules: {
    verified_forced_workflow_complete: boolean;
    workflow_process_forced_unverify: boolean;
  };
  reason: string | null;
  actor: string | null;
  timestamp: string;
}

/** EXPENSE-1C: DTO for expense lifecycle mutations. */
export interface ExpenseLifecycleDto {
  property_id: number;
  action: ExpenseLifecycleAction;
  verification_status?: VerificationStatus | null;
  workflow_status?: ExpenseWorkflowStatus | null;
  reason?: string | null;
  actor_name?: string | null;
  actor_user_id?: string | null;
}

/** Payload emitted inside audit_logs.new_value for EXPENSE_LIFECYCLE_UPDATED. */
export interface ExpenseLifecycleAuditPayload {
  transaction_id: number;
  property_id: number;
  action: ExpenseLifecycleAction;
  previous: {
    verification_status: string | null;
    expense_workflow_status: string | null;
    verified_by_user_id: string | null;
    verified_by_name_snapshot: string | null;
    verified_at: string | null;
  };
  next: {
    verification_status: string | null;
    expense_workflow_status: string | null;
    verified_by_user_id: string | null;
    verified_by_name_snapshot: string | null;
    verified_at: string | null;
  };
  auto_rules: {
    verified_forced_workflow_complete: boolean;
    workflow_process_forced_unverify: boolean;
  };
  reason: string | null;
  actor: string | null;
  timestamp: string;
}
