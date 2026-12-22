export type TransactionType = 'SALE' | 'PURCHASE' | 'EXPENSE' | 'INCOME';
export type TransactionStatus = 'POSTED' | 'VOIDED' | 'REVERSED' | 'CORRECTED';
export type VerificationStatus = 'UNVERIFIED' | 'VERIFIED' | 'REJECTED';
export type ReceivingStatus = 'BELUM_DITERIMA' | 'DITERIMA_SEBAGIAN' | 'DITERIMA' | 'DITERIMA_LENGKAP';
export type AttachmentPurpose = 'RECEIPT' | 'PAYMENT_PROOF' | 'INVOICE' | 'OTHER';
export type DepartmentCode = 'FRONT_OFFICE' | 'HOUSEKEEPING' | 'FNB' | 'MAINTENANCE' | 'ADMIN' | 'HRD' | 'GENERAL' | (string & {});

export type PurchaseApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

/** PURCHASE-2A3: canonical lifecycle action for inline purchase controls. */
export type PurchaseLifecycleAction = 'SET_RECEIVING' | 'SET_VERIFICATION' | 'SET_WORKFLOW' | 'SET_APPROVAL' | 'ARCHIVE' | 'UNARCHIVE';

/** EXPENSE-1C: canonical lifecycle action for inline expense controls. */
export type ExpenseLifecycleAction = 'SET_VERIFICATION' | 'SET_WORKFLOW' | 'SET_APPROVAL';

export type SupplierEntityType = 'SUPPLIER' | 'VENDOR' | 'BOTH';
export type SupplierStatus = 'ACTIVE' | 'INACTIVE' | 'BLACKLISTED';

export interface Supplier {
  id: string | number;
  property_id: number;
  code?: string | null;
  name: string;
  legal_name?: string | null;
  entity_type?: SupplierEntityType;
  category?: string | null;
  contact_person?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  bank_name?: string | null;
  bank_account?: string | null;
  bank_holder?: string | null;
  address?: string | null;
  city?: string | null;
  province?: string | null;
  tax_id?: string | null;
  payment_terms_days?: number | null;
  default_department_code?: string | null;
  status?: SupplierStatus;
  notes?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}


export interface TransactionLine {
  id: string;
  property_id: number;
  transaction_id: string;
  product_id?: string | number | null;
  packaging_id?: string | number | null;
  po_item_id?: string | number | null;
  po_ordered_quantity?: number | string | null;
  po_unit_cost?: number | string | null;
  ordered_quantity?: number | string | null;
  line_type?: 'STOCK_PRODUCT' | 'NON_STOCK_EXPENSE';
  received_quantity?: number | string;
  description_snapshot: string;
  quantity: number | string;
  unit: string;
  unit_price: number | string;
  discount_amount: number | string;
  line_total: number | string;
  sort_order: number;
  created_at: string;
}

export interface TransactionLineInput {
  id?: number | string | null;
  product_id?: number | string | null;
  packaging_id?: number | string | null;
  line_type?: 'STOCK_PRODUCT' | 'NON_STOCK_EXPENSE';
  description?: string;
  description_snapshot?: string;
  quantity: number;
  unit?: string;
  unit_price: number;
  discount_amount?: number;
}

export interface TransactionAttachment {
  id: number | string;
  property_id: number;
  transaction_id: number | string;
  file_name: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  uploaded_by: string | null;
  uploaded_at: string;
  attachment_purpose: AttachmentPurpose;
}

export interface CustomCategory {
  id: string;
  property_id: number;
  code: string;
  name: string;
  transaction_type: string;
  department_code: string;
  is_active: boolean;
  created_at: string;
}

export interface TransactionRecord {
  id: number | string;
  property_id: number;
  transaction_no: string;
  transaction_date: string;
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
  amount: number;
  discount_amount: number;
  service_amount: number;
  tax_amount: number;
  rounding_amount?: number;
  net_amount: number;
  paid_amount?: number;
  outstanding_amount?: number;
  payment_status: string;
  payment_method: string | null;
  transaction_status: TransactionStatus;
  guest_id: number | null;
  guest_name_snapshot: string | null;
  room_number_snapshot: string | null;
  reservation_id: number | null;
  booking_id: number | string | null;
  booking_number?: string | null;
  booking_bid?: string | null;
  stay_type?: string | null;
  stay_sequence?: number | null;
  check_in?: string | null;
  check_out?: string | null;
  room_type_name?: string | null;
  booked_room_type_name_snapshot?: string | null;
  reservation_amount_paid?: number | null;
  reservation_remaining_balance?: number | null;
  reservation_status?: string | null;
  reservation_stay_status?: string | null;
  booking_status?: string | null;
  booking_source?: string | null;
  booking_channel?: string | null;
  ota_source_id?: number | null;
  ota_source_name?: string | null;
  /** 'HOTEL_COLLECT' | 'OTA_COLLECT' — which party settles the room charge */
  payment_responsibility?: string | null;
  // UI-3: Canonical hotel collectible balance (computed from folio for reservation-linked sales)
  hotel_collectible_total?: number;
  hotel_collectible_remaining_balance?: number;
  canonical_amount_paid?: number;
  canonical_applied_deposit?: number;
  supplier_id?: string | number | null;
  supplier_name?: string | null;
  supplier_phone?: string | null;
  supplier_bank_name?: string | null;
  supplier_bank_account?: string | null;
  supplier_bank_holder?: string | null;
  supplier_email?: string | null;
  supplier_address?: string | null;
  invoice_attachment?: {
    id: number;
    file_path?: string;
    original_name?: string;
    file_name?: string;
    mime_type?: string;
  } | null;
  payment_proof_attachment?: {
    id: number;
    file_path: string;
    original_name?: string;
  } | null;
  /** EXPENSE-1B: recipient bank snapshot (manual per-transaction, independent of Supplier Master) */
  recipient_bank_name?: string | null;
  recipient_bank_account?: string | null;
  recipient_bank_holder?: string | null;
  recipient_email?: string | null;
  /** EXPENSE-1B: expense operational workflow (PROSES/SELESAI). NULL for non-expense. */
  expense_workflow_status?: string | null;
  approval_status?: PurchaseApprovalStatus | null;
  approved_by_user_id?: string | null;
  approved_by_name_snapshot?: string | null;
  approved_at?: string | null;
  rejection_reason?: string | null;
  receiving_status?: ReceivingStatus | null;
  received_at?: string | null;
  verification_status: VerificationStatus;
  verified_by_user_id?: string | null;
  verified_by_name_snapshot?: string | null;
  verified_at?: string | null;
  verification_note?: string | null;
  po_id?: number | string | null;
  po_number?: string | null;
  po_number_snapshot?: string | null;
  po_status?: string | null;
  pos_table_number?: string | null;
  pos_order_items?: Array<{
    id: number;
    menu_item_id?: number | null;
    item_name: string;
    item_code?: string | null;
    quantity: number;
    unit_price: number;
    discount_amount?: number;
    notes?: string | null;
  }>;
  is_legacy_without_po?: boolean;
  has_po_variance?: boolean;
  po_variance_summary?: any | null;
  balance_amount?: number | string | null;
  workflow_status?: string | null;
  archived_at?: string | null;
  archived_by_user_id?: string | null;
  archived_by_name_snapshot?: string | null;
  archive_reason?: string | null;
  linked_goods_receipts?: Array<{
    id: number;
    grn_number: string;
    receipt_date: string;
    status: string;
    location_id?: number | null;
    location_name?: string | null;
    received_by?: string | null;
    posted_by?: string | null;
    total_amount?: number | string | null;
  }>;
  reversal_of_transaction_id: number | string | null;
  correction_group_id: string | null;
  notes: string | null;
  metadata: any;
  created_by: string | null;
  created_at: string;
  updated_by?: string | null;
  updated_at?: string;
  deleted_at?: string | null;
  deleted_by_user_id?: string | null;
  deleted_by_name_snapshot?: string | null;
  delete_reason?: string | null;
  operational_sheet?: OperationalSheet;
  booking_bid_group?: {
    bid: string;
    booking_id?: number | string | null;
    guest_name: string;
    room_count: number;
    stay_type_label: string;
    totals_scope?: 'PERIOD_ACTIVITY';
    member_transaction_ids?: number[];
    gross: number;
    discount: number;
    net: number;
    paid: number;
    remaining: number;
    payment_status: string;
    /** 'HOTEL_COLLECT' | 'OTA_COLLECT' */
    payment_responsibility?: string;
    unapplied_advance_deposit?: number;
    operational_sheet: OperationalSheet;
    canonical_operational_sheet?: OperationalSheet;
    children: Array<{
      reservation_id: number | null;
      primary_transaction_id: number | string;
      room_number: string;
      room_type_name: string;
      check_in: string | null;
      check_out: string | null;
      stay_type: string | null;
      stay_sequence?: number | null;
      gross: number;
      discount: number;
      net: number;
      paid: number;
      remaining: number;
      payment_status: string;
      /** 'HOTEL_COLLECT' | 'OTA_COLLECT' */
      payment_responsibility?: string;
      unapplied_advance_deposit?: number;
      active_advance_deposit_id?: number | null;
      reservation_status: string | null;
      operational_sheet: OperationalSheet;
    }>;
  };
  effective_net_amount?: number;
  lifecycle_raw_net_amount?: number;
  lifecycle_group_key?: string;
  lifecycle_member_count?: number;
  is_lifecycle_primary?: boolean;
  lifecycle_status_label?: string;
  lifecycle?: {
    group_key: string;
    effective_net_amount: number;
    operational_sheet: OperationalSheet;
    primary_transaction_id: number;
    member_count: number;
    members: Array<{
      id: number;
      transaction_no: string | null;
      role: 'Original Sale' | 'Reversal' | 'Correction';
      amount: number;
      net_amount: number;
      transaction_status: string | null;
      transaction_date: string | null;
    }>;
  };
  lines?: TransactionLine[];
  attachments?: TransactionAttachment[];
  linked_payments?: Array<{
    id: number | string;
    source?: 'POS_SETTLEMENT' | 'PAYMENT_TRANSACTION' | undefined;
    settlement_id?: number;
    pos_order_id?: number | null;
    payment_id?: number;
    payment_no?: string | null;
    scope?: string;
    transaction_type?: string;
    amount: number | string;
    payment_method: string;
    reference_code: string | null;
    status: string;
    created_by?: string | null;
    created_at: string;
  }>;
  /**
   * POS settlements specific to this transaction (SALE POS_ORDER/POS).
   * Separate from linked_payments to avoid ID collision and to make it
   * clear that pos_settlements are NOT room-balance components.
   * Empty array for non-POS transactions.
   *
   * ID fields are string because the backend SQL casts BIGINT to ::text.
   * amount is string because NUMERIC is returned as string by pg driver.
   */
  pos_settlements?: Array<{
    settlement_id: string;
    property_id: number;
    pos_order_id: string;
    sale_id: string;
    amount: string;
    payment_method: string;
    settlement_status: string;
    created_by: string | null;
    created_at: string;
  }>;
  audit_logs?: Array<{
    id: number;
    action: string;
    details: any;
    created_at: string;
  }>;
}

export interface TransactionDetailResponse {
  transaction: TransactionRecord;
  lines: TransactionLine[];
  attachments: TransactionAttachment[];
  payment_ledger: Array<{
    id: number | string;
    payment_no: string;
    amount: number;
    payment_method: string;
    status: string;
    created_at: string;
    notes?: string | null;
  }>;
  audit_logs?: Array<{
    id: number;
    action: string;
    details: any;
    created_at: string;
  }>;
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

export interface CategoryOption {
  code: string;
  name: string;
  type: TransactionType;
  default_department: DepartmentCode;
  allow_manual?: boolean;
  is_custom?: boolean;
  is_active?: boolean;
}

export interface DepartmentOption {
  code: DepartmentCode;
  name: string;
}

export type OperationalSheet = 'PROSES' | 'SELESAI' | 'BATAL' | 'HAPUS';
export type OperationalStatus = 'ALL' | 'PROSES' | 'PIUTANG' | 'SELESAI' | 'BATAL' | 'HAPUS';

export interface TransactionSheetCounts {
  proses: number;
  piutang?: number;
  selesai: number;
  batal: number;
  hapus?: number;
}

export interface TransactionQueryResult {
  transactions: TransactionRecord[];
  total_count: number;
  /** Per-tab summary — follows active domain/tab. */
  summary: TransactionSummary;
  /** Global period summary — independent of activeTab/operational_sheet. For dashboard cards. */
  global_summary: TransactionSummary;
  /** Active period summary — excludes BATAL and HAPUS rows. Used by daily summary cards. */
  active_summary?: TransactionSummary;
  sheet_counts: TransactionSheetCounts;
  limit: number;
  offset: number;
}

export interface SoftDeleteTransactionPayload {
  property_id: number;
  delete_reason: string;
  actor_name?: string;
  actor_user_id?: string;
}

export interface OperationalStatusDisplay {
  label: string;
  group: 'PROSES' | 'SELESAI' | 'BATAL' | 'HAPUS';
  badgeClass: string;
}

export function formatReservationStayType(stayType?: string | null): 'DAY USE' | 'OVERNIGHT' | '-' {
  const raw = String(stayType || '').trim().toUpperCase();
  if (raw === 'DAY_USE') return 'DAY USE';
  if (raw === 'OVERNIGHT') return 'OVERNIGHT';
  return '-';
}

export function stayTypeBadgeClass(stayType?: string | null): string {
  const label = formatReservationStayType(stayType);
  if (label === 'DAY USE') {
    return 'bg-cyan-50 text-cyan-800 border-cyan-200';
  }
  if (label === 'OVERNIGHT') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  return 'bg-transparent text-slate-400 border-transparent';
}

export function displayTransactionNet(tx: {
  effective_net_amount?: number | string | null;
  net_amount?: number | string | null;
}): number {
  if (tx.effective_net_amount !== undefined && tx.effective_net_amount !== null && tx.effective_net_amount !== '') {
    return Number(tx.effective_net_amount || 0);
  }
  return Number(tx.net_amount || 0);
}

function reservationLinkedSaleSheet(tx: {
  transaction_type?: string;
  source_type?: string | null;
  reservation_id?: unknown;
  reservation_status?: string | null;
  reservation_stay_status?: string | null;
}): OperationalSheet | null {
  if (String(tx.transaction_type || '').toUpperCase() !== 'SALE') return null;
  const source = String(tx.source_type || '').toUpperCase();
  if (source === 'POS' || source === 'POS_ORDER') return null;
  const reservationId = Number(tx.reservation_id);
  const hasReservation = Number.isInteger(reservationId) && reservationId > 0;
  const reservationStatus = String(tx.reservation_status || '').trim().toUpperCase();
  const stayStatus = String(tx.reservation_stay_status || '').trim().toUpperCase();
  if (!hasReservation && !reservationStatus && !stayStatus) return null;
  if (!reservationStatus && !stayStatus) return null;
  if (reservationStatus === 'CANCELLED' || stayStatus === 'CANCELLED') return 'BATAL';
  if (reservationStatus === 'CHECKED_OUT' || stayStatus === 'CHECKED_OUT') return 'SELESAI';
  if (
    reservationStatus === 'BOOKED'
    || reservationStatus === 'CHECKED_IN'
    || stayStatus === 'RESERVED'
    || stayStatus === 'CHECKED_IN'
    || stayStatus === 'BOOKED'
  ) {
    return 'PROSES';
  }
  return hasReservation ? 'PROSES' : null;
}

/**
 * UI-1 Audit Overlay — presentation-only.
 *
 * Canonical lifecycle is NEVER overridden by audit:
 *   BATAL / HAPUS terminal states ALWAYS win (rule #4).
 *
 * For SALE reservation-linked items that are NOT terminal:
 *   UNVERIFIED + CHECKED_OUT => tetap SELESAI   (rule #1)
 *   VERIFIED + CHECKED_OUT => tetap SELESAI     (rule #2)
 *   VERIFIED + active stay => tetap PROSES      (rule #2)
 *   REJECTED + non-terminal => paksa PROSES     (rule #3)
 */
export function applyAuditOverlay(
  tx: {
    transaction_type?: string;
    source_type?: string | null;
    reservation_id?: unknown;
    reservation_status?: string | null;
    reservation_stay_status?: string | null;
    verification_status?: VerificationStatus | null;
    operational_sheet?: OperationalSheet | null;
    transaction_status?: string | null;
  },
  existingSheet?: OperationalSheet | null
): OperationalSheet {
  // Start from provided sheet or derive from reservation-linked logic.
  const derived = reservationLinkedSaleSheet(tx);
  const canonical: OperationalSheet = (existingSheet as OperationalSheet | null) ?? derived ?? 'PROSES';
  // Terminal states from backend/lifecycle always win (rule #4).
  if (canonical === 'BATAL' || canonical === 'HAPUS') return canonical;
  // Only SALE reservation-linked items are subject to the REJECTED overlay.
  const isSaleReservationLinked =
    String(tx.transaction_type || '').toUpperCase() === 'SALE'
    && (Number(tx.reservation_id) > 0 || !!tx.reservation_status || !!tx.reservation_stay_status);
  if (!isSaleReservationLinked) return canonical;
  if (tx.verification_status === 'REJECTED') return 'PROSES';
  return canonical;
}

export function mapToOperationalStatus(tx: {
  transaction_type?: string;
  transaction_status: string;
  receiving_status?: string | null;
  deleted_at?: string | null;
  operational_sheet?: OperationalSheet;
  reservation_status?: string | null;
  reservation_stay_status?: string | null;
  reservation_id?: unknown;
  source_type?: string | null;
  booking_status?: string | null;
  is_lifecycle_primary?: boolean;
  lifecycle_status_label?: string | null;
}): OperationalStatusDisplay {
  if (tx.operational_sheet === 'HAPUS' || tx.deleted_at) {
    return {
      label: 'Hapus',
      group: 'HAPUS',
      badgeClass: 'bg-slate-100 text-slate-500 border-slate-300'
    };
  }

  if (tx.is_lifecycle_primary && tx.operational_sheet === 'BATAL') {
    return {
      label: tx.lifecycle_status_label || 'Dibatalkan',
      group: 'BATAL',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
    };
  }
  if (tx.is_lifecycle_primary && tx.operational_sheet === 'SELESAI') {
    return {
      label: tx.lifecycle_status_label || 'Selesai',
      group: 'SELESAI',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
  }
  if (tx.is_lifecycle_primary && tx.operational_sheet === 'PROSES') {
    return {
      label: tx.lifecycle_status_label || 'Proses',
      group: 'PROSES',
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
    };
  }

  // Sale/purchase lifecycle is this transaction row only.
  // reservation_status / booking_status of sibling stays must not inherit Batal.
  const tStatus = String(tx.transaction_status || '').toUpperCase();
  if (['VOIDED', 'CANCELLED', 'REVERSED'].includes(tStatus)) {
    return {
      label: 'Batal',
      group: 'BATAL',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
    };
  }

  const reservationSheet = reservationLinkedSaleSheet(tx);
  if (reservationSheet === 'BATAL') {
    return {
      label: 'Dibatalkan',
      group: 'BATAL',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
    };
  }
  if (reservationSheet === 'SELESAI') {
    return {
      label: 'Selesai',
      group: 'SELESAI',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
  }
  if (reservationSheet === 'PROSES') {
    return {
      label: 'Proses',
      group: 'PROSES',
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
    };
  }

  const type = String(tx.transaction_type || '').toUpperCase();
  if (type === 'EXPENSE') {
    if (String((tx as any).approval_status || '').toUpperCase() === 'REJECTED') {
      return {
        label: 'Ditolak / Batal',
        group: 'BATAL',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
      };
    }
    if (String((tx as any).expense_workflow_status || '').toUpperCase() === 'SELESAI') {
      return {
        label: 'Selesai',
        group: 'SELESAI',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
      };
    }
    return {
      label: 'Proses',
      group: 'PROSES',
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
    };
  }
  if (type === 'PURCHASE') {
    const recStatus = String(tx.receiving_status || '').toUpperCase();
    const verStatus = String((tx as any).verification_status || '').toUpperCase();
    const wfStatus = String((tx as any).purchase_workflow_status || '').toUpperCase();
    if (['DITERIMA', 'DITERIMA_LENGKAP'].includes(recStatus) || verStatus === 'VERIFIED' || wfStatus === 'SELESAI') {
      return {
        label: 'Selesai',
        group: 'SELESAI',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
      };
    }
    return {
      label: 'Proses',
      group: 'PROSES',
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
    };
  }

  if (tStatus === 'POSTED') {
    return {
      label: 'Selesai',
      group: 'SELESAI',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
  }

  return {
    label: 'Proses',
    group: 'PROSES',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
  };
}

/**
 * ============================================================================
 * REPORTING ELIGIBILITY CONTRACT (TRANSACTION-2E FREEZE)
 * ============================================================================
 * 
 * Reporting eligibility is STRICTLY DERIVED from the operational lifecycle sheet:
 * - PROSES  -> reporting_eligible = false (WIP, draft, unreceived/partial purchases)
 * - SELESAI -> reporting_eligible = true  (Finalized/posted revenue & expense; fully received purchases)
 * - BATAL   -> reporting_eligible = false (Voided/cancelled/reversed transactions excluded from active performance)
 * - HAPUS   -> reporting_eligible = false (Soft-deleted drafts strictly excluded)
 * 
 * PURCHASE REPORTING CONTRACT:
 * - BELUM_DITERIMA     -> PROSES  -> reporting_eligible = false
 * - DITERIMA_SEBAGIAN  -> PROSES  -> reporting_eligible = false
 * - DITERIMA (LENGKAP) -> SELESAI -> reporting_eligible = true
 * - DITERIMA + UNPAID  -> SELESAI -> reporting_eligible = true (receiving drives operational recognition, NOT payment)
 * 
 * Future Reporting Domain must dynamically query canonical data using this rule.
 * DO NOT create duplicate reporting tables (e.g., sales_report_transactions).
 */
export function isReportingEligible(sheet: OperationalSheet): boolean {
  return sheet === 'SELESAI';
}

// ============================================================================
// EDIT-1A: Unified Transaction Editability Contract
// ============================================================================

/**
 * EDIT-1A canonical editability rule for operational edit domains PURCHASE, EXPENSE, INCOME.
 *
 * Edit / Revisi action is permitted ONLY when operational_sheet === 'PROSES'.
 * Terminal states SELESAI, BATAL, HAPUS are always read-only.
 *
 * Financial status (transaction_status === 'POSTED') does NOT override this rule —
 * an operational workflow state and a financial posting are independent dimensions.
 */
export function isTransactionEditable(tx: {
  operational_sheet?: OperationalSheet | null;
}): boolean {
  return tx.operational_sheet === 'PROSES';
}

/**
 * EDIT-1A domain-scope helper.
 *
 * Returns true for transaction types that are subject to the unified
 * PROSES-only editability contract (PURCHASE, EXPENSE, INCOME).
 *
 * Transaction types outside this domain (e.g. SALE) preserve their
 * existing verification behavior and must NOT be gated by
 * isTransactionEditable().
 */
export function isOperationalEditDomainType(transactionType?: string | null): boolean {
  return transactionType === 'PURCHASE' || transactionType === 'EXPENSE' || transactionType === 'INCOME';
}

/**
 * EDIT-1A verification eligibility helper for the drawer's generic
 * "Ubah" verification button.
 *
 * For PURCHASE / EXPENSE / INCOME: governed by PROSES-only editability.
 * For other types (SALE, etc.): governed by BATAL/HAPUS terminal guard.
 *
 * This is the single source of truth consumed by TransactionDetailDrawer
 * to avoid duplicating the conditional logic in the component.
 */
export function isTransactionVerificationEditable(tx: {
  transaction_type?: string | null;
  operational_sheet?: OperationalSheet | null;
}): boolean {
  if (isOperationalEditDomainType(tx.transaction_type)) {
    return isTransactionEditable(tx);
  }
  return tx.operational_sheet !== 'BATAL' && tx.operational_sheet !== 'HAPUS';
}

/**
 * Purchase lifecycle color helpers for inline inline controls.
 */

export interface PurchasePillClass {
  bg: string;
  border: string;
  text: string;
}

export function getPurchaseApprovalClass(status: string | null | undefined): PurchasePillClass {
  switch (status) {
    case 'APPROVED':
      return { bg: 'bg-emerald-50', border: 'border-emerald-300', text: 'text-emerald-700' };
    case 'REJECTED':
      return { bg: 'bg-rose-50', border: 'border-rose-300', text: 'text-rose-700' };
    case 'PENDING_APPROVAL':
    default:
      return { bg: 'bg-amber-50', border: 'border-amber-300', text: 'text-amber-700' };
  }
}

export function getPurchaseReceivingClass(status: string): PurchasePillClass {
  switch (status) {
    case 'DITERIMA':
    case 'DITERIMA_LENGKAP':
      return { bg: 'bg-emerald-50', border: 'border-emerald-300', text: 'text-emerald-700' };
    case 'DITERIMA_SEBAGIAN':
      return { bg: 'bg-sky-50', border: 'border-sky-300', text: 'text-sky-700' };
    case 'BELUM_DITERIMA':
    default:
      return { bg: 'bg-amber-50', border: 'border-amber-300', text: 'text-amber-700' };
  }
}

export function getPurchaseVerificationClass(status: string): PurchasePillClass {
  switch (status) {
    case 'VERIFIED':
      return { bg: 'bg-emerald-50', border: 'border-emerald-300', text: 'text-emerald-700' };
    case 'REJECTED':
      return { bg: 'bg-rose-50', border: 'border-rose-300', text: 'text-rose-700' };
    case 'UNVERIFIED':
    default:
      return { bg: 'bg-amber-50', border: 'border-amber-300', text: 'text-amber-700' };
  }
}

export function getPurchaseWorkflowClass(status: string): PurchasePillClass {
  switch (status) {
    case 'SELESAI':
      return { bg: 'bg-emerald-50', border: 'border-emerald-300', text: 'text-emerald-700' };
    case 'BATAL':
      return { bg: 'bg-rose-50', border: 'border-rose-300', text: 'text-rose-700' };
    case 'HAPUS':
      return { bg: 'bg-slate-100', border: 'border-slate-300', text: 'text-slate-500' };
    case 'PROSES':
    default:
      return { bg: 'bg-amber-50', border: 'border-amber-300', text: 'text-amber-700' };
  }
}

/**
 * Normalizes a transaction business date into a canonical YYYY-MM-DD calendar string.
 * Preserves plain YYYY-MM-DD strings as-is and converts timestamps/Date values in Asia/Jakarta.
 */
export function toTransactionBusinessDateYmd(value?: string | Date | null): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return value.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  }
  const str = String(value).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  }
  return str.slice(0, 10);
}

export function toJakartaDateInput(val?: string | Date | null): string {
  const ymd = toTransactionBusinessDateYmd(val);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

export function formatTransactionBusinessDate(value: string | Date | null | undefined): string {
  const raw = toTransactionBusinessDateYmd(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return raw || '-';

  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(date.getTime())) return raw;

  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

export type BookingSaleSourceCategory =
  | 'ROOM'
  | 'STAY_EXTRA'
  | 'LAUNDRY'
  | 'POS'
  | 'PENALTY'
  | 'OTHER_OUTLET'
  | 'OTHER';

export interface BookingSalesDetail {
  context_label: 'Seluruh Booking';
  scope: 'LIFETIME_BOOKING';
  booking: {
    booking_id: number;
    bid: string;
    property_id: number;
    guest_name: string;
    booker_name: string | null;
    booking_source: string | null;
    booking_channel: string | null;
    ota_source_id: number | null;
    ota_source_name: string | null;
    booking_status: string | null;
    check_in: string | null;
    check_out: string | null;
    room_count: number;
  };
  financial: {
    scope: 'LIFETIME_BOOKING';
    gross: number;
    discount: number;
    net: number;
    paid: number;
    remaining: number;
    payment_status: string;
  };
  source_breakdown: Array<{
    category: BookingSaleSourceCategory;
    source_type: string;
    gross: number;
    discount: number;
    net: number;
    transaction_count: number;
  }>;
  children: Array<{
    reservation_id: number;
    room_id: number | null;
    room_number: string;
    room_type_name: string;
    stay_sequence: number | null;
    stay_type: string | null;
    check_in: string | null;
    check_out: string | null;
    reservation_status: string | null;
    operational_sheet: OperationalSheet;
    payment_status: string;
    payment_responsibility?: string;
    gross: number;
    discount: number;
    net: number;
    paid: number;
    remaining: number;
    primary_transaction_id?: number | string | null;
    unapplied_advance_deposit?: number;
    active_advance_deposit_id?: number | null;
  }>;
  payments: Array<{
    payment_id: number;
    reservation_id: number | null;
    transaction_id: number | string | null;
    method: string | null;
    amount: number;
    status: string;
    paid_at: string | null;
    reference: string | null;
    evidence_reference: string | null;
  }>;
}
