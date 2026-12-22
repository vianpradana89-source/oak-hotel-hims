'use strict';

const crypto = require('node:crypto');

const FORBIDDEN_EXACT_DB_NAMES = new Set([
  'oak_hims_edit_reservasi',
  'oak_hims_qb_payment_uat_20261111',
  'oak_hotel_db',
  'postgres',
  'template0',
  'template1'
]);

const FORBIDDEN_DB_SUBSTRINGS = [
  'edit_reservasi',
  'payment_uat',
  '_uat',
  'production',
  'prod_'
];

// Authoritative run-owned clone naming contract from database_ops.py / runtime_guard.cjs
const OAK_QBL_DB_REGEX = /^oak_qbl_([0-9a-f_]+)_(?:base|[0-9]{2})$/;
const OAK_QBL_SUITE_CLONE_REGEX = /^oak_qbl_([0-9a-f_]+)_([0-9]{2})$/;
const OAK_QBL_ROLE_REGEX = /^oak_qbl_([0-9a-f_]+)_r$/;

// Allowlist of sequence-backed tables proven to require floor normalization during clone provisioning
const PROVISIONED_SEQUENCE_TABLE_ALLOWLIST = Object.freeze(['public.roles']);
const OBSERVED_SEQUENCE_TABLES = Object.freeze([
  'public.roles',
  'public.role_permissions',
  'public.users'
]);

// Backward-compatible export alias pointing to the strict oak_qbl_* clone contract
const ISOLATED_DB_MARKER_REGEX = OAK_QBL_DB_REGEX;

// Minimal valid 1x1 transparent PNG (68 bytes, non-PII, passes magic-byte & MIME validation)
const SYNTHETIC_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// Authoritative schema column map verified against ACCEPTED_SCHEMA.json / CLONE_SCHEMA.json & backend/src/db/schema_v3.ts
const AUTHORITATIVE_SCHEMA_COLUMNS = Object.freeze({
  availability_dates: new Set(['id', 'room_type', 'date', 'total_rooms', 'reserved_qty', 'room_type_id']),
  availability_locks: new Set([
    'id', 'reservation_id', 'room_type', 'date', 'qty_locked', 'lock_expires_at', 'created_at', 'room_type_id'
  ]),
  booking_create_requests: new Set([
    'id', 'property_id', 'request_key', 'status', 'fingerprint', 'fingerprint_version',
    'payment_intent', 'booking_id', 'result', 'response_status', 'created_at', 'updated_at', 'finalized_at'
  ]),
  bookings: new Set([
    'id', 'bid', 'property_id', 'guest_name_snapshot', 'guest_phone_snapshot', 'booking_source',
    'channel', 'booking_status', 'currency_code', 'legacy_booking_number', 'created_by',
    'correlation_id', 'created_at', 'updated_at', 'payment_responsibility', 'booker_name',
    'booker_phone', 'booking_channel', 'ota_source_id', 'referral', 'global_discount_type',
    'global_discount_value', 'global_discount_amount', 'global_discount_reason',
    'global_discount_gross_before', 'global_discount_net_after'
  ]),
  deposit_events: new Set([
    'id', 'deposit_id', 'property_id', 'reservation_id', 'event_type', 'amount',
    'payment_transaction_id', 'folio_entry_id', 'reversal_of_event_id', 'idempotency_key',
    'performed_by', 'performed_at', 'notes', 'created_at'
  ]),
  deposits: new Set([
    'id', 'property_id', 'reservation_id', 'deposit_number', 'original_amount', 'payment_method',
    'status', 'received_by', 'received_at', 'notes', 'created_at', 'updated_at', 'purpose',
    'booking_id', 'scope'
  ]),
  folio_entries: new Set([
    'id', 'reservation_id', 'entry_type', 'description', 'amount', 'direction', 'created_at',
    'is_voided', 'reversal_of_entry_id', 'status', 'property_id', 'source_type', 'source_id',
    'unit_price', 'quantity', 'tax_amount', 'service_amount', 'actor_user_id', 'actor_name_snapshot',
    'actor_role_snapshot', 'void_reason', 'voided_at', 'voided_by', 'correction_group_id',
    'base_amount', 'notes', 'rule_id', 'rule_code_snapshot', 'rule_name_snapshot',
    'calculation_method_snapshot', 'original_rule_amount', 'is_override', 'override_amount',
    'override_reason', 'override_by', 'override_at', 'revenue_category', 'unit'
  ]),
  payment_transactions: new Set([
    'id', 'reservation_id', 'transaction_type', 'amount', 'payment_method', 'reference_code',
    'status', 'reference_payment_id', 'correction_group_id', 'reason_code', 'reason_text',
    'created_by', 'created_at', 'transaction_id', 'property_id', 'booking_id', 'scope'
  ]),
  properties: new Set([
    'id', 'name', 'property_code', 'address', 'phone', 'email', 'timezone', 'currency_code',
    'is_active', 'created_at', 'updated_at', 'currency'
  ]),
  reservation_room_moves: new Set([
    'id', 'reservation_id', 'property_id', 'from_room_id', 'to_room_id', 'from_room_type_id',
    'to_room_type_id', 'effective_from_date', 'moved_at', 'moved_by_user_id', 'moved_by',
    'moved_by_role', 'reason_category', 'reason_detail', 'pricing_treatment', 'old_rate_context',
    'new_rate_context', 'correlation_id', 'idempotency_key', 'created_at'
  ]),
  reservations: new Set([
    'id', 'room_id', 'guest_name', 'guest_phone', 'guest_segment', 'check_in', 'check_out',
    'total_price', 'payment_status', 'booking_number', 'booking_type', 'correlation_id',
    'booked_room_type_id_snapshot', 'booked_room_type_code_snapshot', 'booked_room_type_name_snapshot',
    'booked_room_category_id_snapshot', 'booked_room_category_code_snapshot',
    'booked_room_category_name_snapshot', 'classification_snapshot_source',
    'classification_snapshotted_at', 'ktp_path', 'bukti_bayar_path', 'discount_amount',
    'discount_percent', 'amount_paid', 'remaining_balance', 'booking_id', 'stay_sequence',
    'status', 'checked_in_at', 'checked_out_at', 'stay_status', 'discount_reason', 'applied_deposit',
    'rate_plan_id', 'rate_plan_code_snapshot', 'rate_plan_name_snapshot', 'subtotal_amount',
    'tax_amount', 'service_amount', 'meal_plan_id', 'meal_plan_code_snapshot', 'meal_plan_name_snapshot',
    'stay_type', 'start_at', 'end_at', 'is_manual_override', 'manual_override_reason', 'booker_name',
    'booker_phone', 'booking_channel', 'ota_source_id', 'referral', 'special_requests',
    'identity_number', 'has_valid_identity', 'cancelled_at'
  ]),
  room_types: new Set([
    'id', 'property_id', 'name', 'code', 'base_rate', 'capacity', 'created_at', 'description',
    'max_adults', 'max_children', 'bed_type', 'is_active', 'display_order', 'updated_at', 'room_category_id'
  ]),
  rooms: new Set([
    'id', 'room_number', 'name', 'status', 'property_id', 'room_type_id', 'floor', 'notes',
    'is_active', 'updated_at'
  ]),
  room_categories: new Set([
    'id', 'property_id', 'code', 'name', 'description', 'is_active', 'display_order',
    'created_at', 'updated_at'
  ]),
  rate_plans: new Set([
    'id', 'property_id', 'room_type_id', 'code', 'name', 'description', 'base_rate', 'currency',
    'meal_plan', 'refundable', 'cancellation_policy', 'payment_policy', 'valid_from', 'valid_until',
    'min_stay', 'max_stay', 'min_advance_days', 'max_advance_days', 'extra_person_rate',
    'extra_bed_rate', 'days_of_week', 'is_active', 'is_archived', 'sort_order', 'created_by',
    'created_at', 'updated_by', 'updated_at', 'meal_plan_id', 'rate_type', 'duration_minutes',
    'earliest_start_time', 'latest_start_time', 'turnaround_buffer_minutes'
  ]),
  guests: new Set([
    'id', 'full_name', 'preferred_name', 'gender', 'birth_place', 'birth_date', 'nationality',
    'phone', 'email', 'address', 'city', 'province', 'country', 'vip_status', 'is_blacklisted',
    'blacklist_reason', 'notes', 'created_property_id', 'created_at', 'updated_at', 'created_by',
    'identity_type', 'identity_number', 'identity_path', 'has_valid_identity', 'guest_code',
    'normalized_name', 'normalized_phone', 'normalized_email', 'normalized_identity_number',
    'is_archived', 'is_active', 'preferences', 'guest_segment', 'rt_rw', 'village_kelurahan',
    'district_kecamatan', 'religion', 'marital_status', 'occupation', 'citizenship', 'valid_until',
    'ktp_extracted_at', 'ktp_ocr_provider', 'ktp_ocr_confidence', 'identity_storage_key',
    'identity_mime_type', 'identity_file_hash', 'identity_original_filename',
    'identity_uploaded_at', 'identity_uploaded_by', 'ktp_regency_id'
  ]),
  reservation_guests: new Set([
    'id', 'reservation_id', 'guest_id', 'role', 'relationship', 'is_staying', 'identity_verified',
    'relation_source', 'is_legacy_inferred', 'checked_in_at', 'checked_out_at', 'created_at', 'updated_at'
  ]),
  payment_allocations: new Set([
    'id', 'property_id', 'booking_id', 'reservation_id', 'payment_transaction_id', 'allocated_amount',
    'allocation_sequence', 'status', 'notes', 'created_by', 'created_at', 'updated_at'
  ]),
  payment_evidences: new Set([
    'id', 'property_id', 'reservation_id', 'payment_transaction_id', 'evidence_type', 'storage_key',
    'original_filename', 'mime_type', 'file_size_bytes', 'note', 'is_active', 'uploaded_by_user_id',
    'uploaded_by_name_snapshot', 'uploaded_by_role_snapshot', 'uploaded_at', 'deactivated_by_user_id',
    'deactivated_by_name_snapshot', 'deactivated_by_role_snapshot', 'deactivated_at',
    'deactivation_reason', 'created_at', 'updated_at'
  ]),
  reservation_nightly_rates: new Set([
    'id', 'reservation_id', 'property_id', 'stay_date', 'room_type_id', 'room_type_code_snapshot',
    'room_type_name_snapshot', 'rate_plan_id', 'rate_plan_code_snapshot', 'rate_plan_name_snapshot',
    'base_rate', 'applied_override_rate', 'final_room_rate', 'service_amount', 'tax_amount',
    'total_amount', 'created_at', 'meal_plan_id', 'meal_plan_code_snapshot', 'meal_plan_name_snapshot',
    'is_manual_override', 'manual_override_reason'
  ]),
  housekeeping_tasks: new Set([
    'id', 'property_id', 'room_number', 'task_type', 'priority', 'status', 'assignee', 'notes',
    'due_at', 'created_at', 'task_number', 'task_category', 'room_id', 'reservation_id', 'guest_id',
    'title', 'description', 'assigned_department', 'assigned_user_id', 'assigned_user_name_snapshot',
    'requested_by_user_id', 'requested_by_name_snapshot', 'requested_by_role_snapshot', 'scheduled_at',
    'acknowledged_at', 'started_at', 'completed_at', 'verified_at', 'completion_note', 'blocked_reason',
    'source_type', 'source_entity_id', 'inspection_result', 'issue_type', 'issue_note',
    'estimated_charge', 'updated_at', 'is_archived', 'archived_at', 'archived_by', 'archive_reason',
    'assigned_employee_id'
  ]),
  guest_receivables: new Set([
    'id', 'property_id', 'reservation_id', 'guest_name', 'total_amount', 'paid_amount', 'status', 'created_at'
  ]),
  transactions: new Set([
    'id', 'property_id', 'transaction_no', 'transaction_date', 'transaction_time', 'transaction_type',
    'source_type', 'source_id', 'source_reference', 'category_code', 'category_name', 'department_code',
    'description', 'amount', 'discount_amount', 'service_amount', 'tax_amount', 'net_amount',
    'payment_status', 'payment_method', 'transaction_status', 'guest_id', 'guest_name_snapshot',
    'room_number_snapshot', 'reservation_id', 'booking_id', 'reversal_of_transaction_id',
    'correction_group_id', 'notes', 'metadata', 'created_by', 'created_at', 'updated_by',
    'updated_at', 'party_name'
  ]),
  transaction_lines: new Set([
    'id', 'property_id', 'transaction_id', 'product_id', 'description_snapshot', 'quantity',
    'unit', 'unit_price', 'discount_amount', 'line_total', 'sort_order', 'created_at'
  ]),
  transaction_attachments: new Set([
    'id', 'property_id', 'transaction_id', 'file_name', 'original_name', 'mime_type', 'file_size',
    'storage_path', 'uploaded_by', 'uploaded_at'
  ]),
  transaction_daily_sequences: new Set(['property_id', 'date_key', 'last_seq']),
  audit_logs: new Set([
    'audit_id', 'module', 'action', 'entity', 'record_id', 'new_value', 'timestamp',
    'correlation_id', 'property_id', 'actor_user_id'
  ]),
  roles: new Set([
    'id', 'name', 'description', 'created_at', 'property_id', 'is_system_role', 'is_active',
    'created_by', 'updated_at', 'updated_by', 'is_test_data'
  ]),
  users: new Set([
    'id', 'property_id', 'employee_id', 'role_id', 'username', 'email', 'password_hash',
    'full_name', 'is_active', 'account_status', 'must_change_password', 'activated_at',
    'temp_password_expires_at', 'google_sub', 'google_email', 'google_linked_at',
    'local_password_enabled', 'last_login_at', 'last_login_provider', 'created_at',
    'updated_at', 'access_type', 'is_test_data'
  ]),
  hr_employees: new Set(['id', 'property_id', 'employee_code', 'full_name', 'status', 'is_active']),
  permissions: new Set(['id', 'resource', 'action', 'key', 'description', 'is_system', 'created_at']),
  role_permissions: new Set(['id', 'role_id', 'permission_id', 'granted', 'created_at', 'created_by']),
  user_permission_overrides: new Set([
    'id', 'property_id', 'user_id', 'resource', 'action', 'effect', 'reason', 'created_at',
    'created_by_user_id', 'created_by_name', 'updated_at', 'updated_by_user_id', 'updated_by_name'
  ]),
  idempotency_keys: new Set([
    'key', 'request_hash', 'response_body', 'response_headers', 'status_code', 'created_at', 'expires_at'
  ]),
  property_pricing_settings: new Set([
    'property_id', 'tax_percent', 'service_charge_percent', 'prices_include_tax',
    'prices_include_service', 'created_at', 'updated_at'
  ]),
  property_housekeeping_settings: new Set([
    'id', 'property_id', 'require_final_inspection', 'require_checkout_room_check',
    'allow_calendar_room_status_override', 'default_cleaning_template_code',
    'default_checkout_template_code', 'housekeeping_category_bulk_check_enabled',
    'created_at', 'updated_at'
  ]),
  property_quick_booking_rules: new Set([
    'id', 'property_id', 'channel_type', 'field_key', 'field_mode', 'created_by',
    'created_at', 'updated_by', 'updated_at'
  ]),
  room_operational_blocks: new Set([
    'id', 'property_id', 'room_id', 'room_type_id', 'block_type', 'start_date', 'end_date',
    'reason', 'maintenance_task_id', 'status', 'created_by', 'created_at', 'released_by', 'released_at'
  ]),
  identity_custody: new Set([
    'id', 'property_id', 'reservation_id', 'booking_id', 'document_type', 'document_holder_name',
    'document_number_masked', 'scope', 'status', 'held_by_user_id', 'held_by_name_snapshot',
    'held_by_role_snapshot', 'held_at', 'hold_note', 'returned_by_user_id',
    'returned_by_name_snapshot', 'returned_by_role_snapshot', 'returned_at', 'return_note',
    'created_at', 'updated_at'
  ]),
  identity_document_uploads: new Set([
    'id', 'property_id', 'uploaded_by_user_id', 'storage_key', 'mime_type', 'file_hash',
    'original_filename', 'status', 'created_at', 'expires_at', 'confirmed_at', 'confirmed_guest_id'
  ]),
  pg_stat_activity: new Set(['datname', 'pid', 'usename', 'state', 'application_name']),
  pg_sequences: new Set([
    'schemaname', 'sequencename', 'sequenceowner', 'data_type', 'start_value',
    'min_value', 'max_value', 'increment_by', 'cycle', 'cache_size', 'last_value'
  ]),
  roles_id_seq: new Set(['last_value', 'log_cnt', 'is_called']),
  role_permissions_id_seq1: new Set(['last_value', 'log_cnt', 'is_called']),
  users_id_seq: new Set(['last_value', 'log_cnt', 'is_called'])
});

// Authoritative VARCHAR length limits from ACCEPTED_SCHEMA.json for fixture INSERT/UPDATE parameter validation
const AUTHORITATIVE_COLUMN_MAX_LENGTHS = Object.freeze({
  availability_dates: Object.freeze({ room_type: 100 }),
  properties: Object.freeze({
    name: 150,
    property_code: 6,
    timezone: 50,
    currency_code: 10,
    currency: 10,
    phone: 30,
    email: 120
  }),
  room_categories: Object.freeze({ code: 20, name: 100 }),
  room_types: Object.freeze({ code: 20, name: 100, bed_type: 50 }),
  rate_plans: Object.freeze({ code: 50, name: 120, currency: 10, meal_plan: 30 }),
  rooms: Object.freeze({ room_number: 10, name: 100, status: 20 }),
  roles: Object.freeze({ name: 100 }),
  role_permissions: Object.freeze({ created_by: 100 }),
  users: Object.freeze({
    username: 100,
    email: 150,
    full_name: 150,
    account_status: 30,
    access_type: 30
  })
});

const SQL_KEYWORDS_NOT_ALIASES = new Set([
  'where', 'set', 'values', 'join', 'left', 'right', 'inner', 'outer', 'cross', 'on',
  'order', 'group', 'limit', 'offset', 'returning', 'for', 'and', 'or', 'not', 'in',
  'exists', 'as', 'select', 'from', 'into', 'update', 'delete', 'insert', 'conflict',
  'do', 'nothing', 'using', 'having', 'union', 'all', 'distinct', 'case', 'when', 'then',
  'else', 'end', 'asc', 'desc', 'null', 'true', 'false', 'is'
]);

function createFixtureError(code, message, extra = {}) {
  const err = new Error(`${code}: ${message}`);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/**
 * Schema-aware SQL contract validator (DB-free).
 * Rejects unknown tables (42P01), unknown columns (42703), and overlong INSERT string parameters (22001).
 */
// Authoritative column scalar types for SQL parameter/cast compatibility validation
const AUTHORITATIVE_COLUMN_TYPES = Object.freeze({
  identity_document_uploads: Object.freeze({
    id: 'uuid',
    property_id: 'int',
    uploaded_by_user_id: 'int',
    storage_key: 'text',
    mime_type: 'text',
    file_hash: 'text',
    original_filename: 'text',
    status: 'text',
    confirmed_guest_id: 'int'
  }),
  payment_transactions: Object.freeze({
    id: 'uuid',
    property_id: 'int',
    booking_id: 'bigint',
    reservation_id: 'int'
  }),
  payment_evidences: Object.freeze({
    id: 'int',
    property_id: 'int',
    reservation_id: 'int',
    payment_transaction_id: 'uuid',
    storage_key: 'text'
  }),
  guests: Object.freeze({
    id: 'int',
    created_property_id: 'int',
    identity_storage_key: 'text'
  }),
  identity_custody: Object.freeze({
    id: 'int',
    property_id: 'int',
    reservation_id: 'int',
    booking_id: 'bigint'
  })
});

const UUID_STRING_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateSqlAgainstSchema(
  sqlText,
  schemaMap = AUTHORITATIVE_SCHEMA_COLUMNS,
  params = null,
  maxLengthMap = AUTHORITATIVE_COLUMN_MAX_LENGTHS,
  columnTypeMap = AUTHORITATIVE_COLUMN_TYPES
) {
  const raw = String(sqlText || '').trim();
  if (!raw) return { valid: true, tables: [] };

  // Strip string literals and line comments before lexical inspection
  const stripped = raw
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/\s+/g, ' ')
    .trim();

  if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT\s+\w+|RELEASE\s+SAVEPOINT\s+\w+|ROLLBACK\s+TO\s+SAVEPOINT\s+\w+)$/i.test(stripped)) {
    return { valid: true, tables: [] };
  }

  const aliasToTable = new Map();
  const referencedTables = [];
  const cteNames = new Set();
  for (const cteMatch of stripped.matchAll(/(?:\bWITH\b|,)\s*([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(/gi)) {
    cteNames.add(cteMatch[1].toLowerCase());
  }
  for (const derivedMatch of stripped.matchAll(/\)\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s+ON\b/gi)) {
    const alias = derivedMatch[1].toLowerCase();
    if (!SQL_KEYWORDS_NOT_ALIASES.has(alias)) {
      aliasToTable.set(alias, '__cte__');
    }
  }

  function registerTable(rawTable, maybeAlias) {
    const cleanTable = String(rawTable || '').toLowerCase().replace(/^public\./, '');
    if (!cleanTable || cleanTable === 'generate_series' || cleanTable === 'unnest' || cleanTable === 'lateral') return null;
    if (cteNames.has(cleanTable)) {
      aliasToTable.set(cleanTable, '__cte__');
      if (maybeAlias) {
        const cleanAlias = String(maybeAlias).toLowerCase();
        if (cleanAlias && !SQL_KEYWORDS_NOT_ALIASES.has(cleanAlias)) {
          aliasToTable.set(cleanAlias, '__cte__');
        }
      }
      return '__cte__';
    }
    if (!schemaMap[cleanTable]) {
      throw createFixtureError(
        '42P01',
        `Undefined table "${cleanTable}" in SQL: ${raw}`,
        { pgCode: '42P01', table: cleanTable, sql: raw }
      );
    }
    referencedTables.push(cleanTable);
    aliasToTable.set(cleanTable, cleanTable);
    if (maybeAlias) {
      const cleanAlias = String(maybeAlias).toLowerCase();
      if (cleanAlias && !SQL_KEYWORDS_NOT_ALIASES.has(cleanAlias)) {
        aliasToTable.set(cleanAlias, cleanTable);
      }
    }
    return cleanTable;
  }

  function assertColumnExists(tableName, colName, contextLabel) {
    if (tableName === '__cte__') return;
    const cleanCol = String(colName || '').toLowerCase().trim();
    if (!cleanCol || cleanCol === '*' || /^\d+$/.test(cleanCol) || cleanCol.startsWith('$')) return;
    const cols = schemaMap[tableName];
    if (!cols || !cols.has(cleanCol)) {
      throw createFixtureError(
        '42703',
        `Undefined column "${tableName}.${cleanCol}" (${contextLabel}) in SQL: ${raw}`,
        { pgCode: '42703', table: tableName, column: cleanCol, sql: raw }
      );
    }
  }

  // 1. Extract table bindings from FROM / JOIN / UPDATE / DELETE FROM / INSERT INTO
  const tablePattern = /(?:^\s*UPDATE|(?<!\bDISTINCT\s)\bFROM|\b(?:JOIN|DELETE\s+FROM|INSERT\s+INTO))\s+([a-zA-Z_][a-zA-Z0-9_.]*)(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?/gi;
  for (const match of stripped.matchAll(tablePattern)) {
    const tbl = match[1];
    const alias = match[2];
    registerTable(tbl, alias);
  }

  // 2. Validate INSERT INTO <table> (<col1>, <col2>, ...) and actual bound parameter lengths
  const insertMatch = stripped.match(/^INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(([^)]+)\)/i);
  if (insertMatch) {
    const targetTable = insertMatch[1].toLowerCase().replace(/^public\./, '');
    const colList = insertMatch[2].split(',').map((c) => c.trim());
    for (const col of colList) {
      assertColumnExists(targetTable, col, 'INSERT column list');
    }

    if (Array.isArray(params) && maxLengthMap && maxLengthMap[targetTable]) {
      const valuesMatch = raw.match(/\bVALUES\s*\(([\s\S]+?)\)(?:\s+ON\s+CONFLICT|\s+RETURNING|$)/i);
      if (valuesMatch) {
        const valTokens = [];
        let current = '';
        let parenDepth = 0;
        let inQuote = false;
        const valuesBody = valuesMatch[1];
        for (let i = 0; i < valuesBody.length; i += 1) {
          const ch = valuesBody[i];
          if (ch === "'") {
            inQuote = !inQuote;
            current += ch;
          } else if (!inQuote && ch === '(') {
            parenDepth += 1;
            current += ch;
          } else if (!inQuote && ch === ')') {
            parenDepth -= 1;
            current += ch;
          } else if (!inQuote && parenDepth === 0 && ch === ',') {
            valTokens.push(current.trim());
            current = '';
          } else {
            current += ch;
          }
        }
        if (current.trim()) valTokens.push(current.trim());

        if (valTokens.length === colList.length) {
          const tableLimits = maxLengthMap[targetTable];
          for (let idx = 0; idx < colList.length; idx += 1) {
            const colLower = colList[idx].toLowerCase();
            const maxLen = tableLimits[colLower];
            if (!Number.isInteger(maxLen) || maxLen <= 0) continue;
            const expr = valTokens[idx];
            const paramPlaceholder = expr.match(/^\$(\d+)(?:::[a-zA-Z0-9_\[\]]+)?$/);
            if (paramPlaceholder) {
              const paramIndex = Number(paramPlaceholder[1]) - 1;
              const boundValue = params[paramIndex];
              if (typeof boundValue === 'string' && boundValue.length > maxLen) {
                throw createFixtureError(
                  '22001',
                  `value too long for type character varying(${maxLen}) on "${targetTable}.${colLower}" (actual length ${boundValue.length}): "${boundValue}"`,
                  {
                    pgCode: '22001',
                    table: targetTable,
                    column: colLower,
                    maxLength: maxLen,
                    actualLength: boundValue.length,
                    value: boundValue,
                    sql: raw
                  }
                );
              }
            }
          }
        }
      }
    }
  }

  // 3. Validate ON CONFLICT (<cols>) target columns for INSERT
  const conflictMatch = stripped.match(/\bON\s+CONFLICT\s*\(([^)]+)\)/i);
  if (conflictMatch && referencedTables.length > 0) {
    const targetTable = referencedTables[0];
    const tokens = conflictMatch[1].match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
    for (const tok of tokens) {
      const lowerTok = tok.toLowerCase();
      if (['lower', 'upper', 'trim', 'btrim', 'coalesce', 'cast'].includes(lowerTok)) continue;
      assertColumnExists(targetTable, lowerTok, 'ON CONFLICT column');
    }
  }

  // 4. Validate UPDATE <table> [alias] SET col1 = ..., col2 = ...
  const updateSetMatch = stripped.match(/^UPDATE\s+[a-zA-Z_][a-zA-Z0-9_.]*(?:\s+(?:AS\s+)?[a-zA-Z_][a-zA-Z0-9_]*)?\s+SET\s+([\s\S]+?)(?:\bWHERE\b|\bRETURNING\b|$)/i);
  if (updateSetMatch && referencedTables.length > 0) {
    const targetTable = referencedTables[0];
    const assignments = updateSetMatch[1].split(',');
    for (const assign of assignments) {
      const lhs = assign.split('=')[0]?.trim();
      if (lhs && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(lhs)) {
        assertColumnExists(targetTable, lhs, 'UPDATE SET');
      }
    }
  }

  // 5. Validate all qualified references: <alias_or_table>.<column>
  const strippedNoCasts = stripped.replace(/::[a-zA-Z_][a-zA-Z0-9_]*(\[\])?/g, '');
  const qualifiedPattern = /\b([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
  for (const match of strippedNoCasts.matchAll(qualifiedPattern)) {
    const prefix = match[1].toLowerCase();
    const col = match[2].toLowerCase();
    if (prefix === 'public') continue;
    const resolvedTable = aliasToTable.get(prefix);
    if (!resolvedTable) {
      throw createFixtureError(
        '42P01',
        `Unknown table or alias "${prefix}" in "${prefix}.${col}" in SQL: ${raw}`,
        { pgCode: '42P01', alias: prefix, column: col, sql: raw }
      );
    }
    assertColumnExists(resolvedTable, col, `qualified reference ${prefix}.${col}`);
  }

  // 6. Validate unqualified column references in WHERE / RETURNING / SELECT on single-table or subquery scopes
  // Also check each "(SELECT ... FROM <table> WHERE ...)" subquery scope independently
  const subqueryPattern = /\(\s*SELECT\s+([\s\S]+?)\s+FROM\s+([a-zA-Z_][a-zA-Z0-9_.]*)(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?\s+WHERE\s+([^)]+)\)/gi;
  for (const subMatch of strippedNoCasts.matchAll(subqueryPattern)) {
    const subSelectCols = subMatch[1];
    const subTable = subMatch[2].toLowerCase().replace(/^public\./, '');
    const subWhere = subMatch[4];
    if (schemaMap[subTable]) {
      const selectIdentifiers = subSelectCols.split(',').map((s) => s.trim());
      for (const sel of selectIdentifiers) {
        if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(sel) && !SQL_KEYWORDS_NOT_ALIASES.has(sel.toLowerCase())) {
          assertColumnExists(subTable, sel, `subquery SELECT on ${subTable}`);
        }
      }
      for (const lhsMatch of subWhere.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|<|>|<=|>=|<>|!=|\bIN\b|\bIS\b|\bLIKE\b)/gi)) {
        const col = lhsMatch[1].toLowerCase();
        if (!SQL_KEYWORDS_NOT_ALIASES.has(col) && !aliasToTable.has(col)) {
          assertColumnExists(subTable, col, `subquery WHERE on ${subTable}`);
        }
      }
    }
  }

  // Top-level primary table unqualified WHERE / RETURNING / SELECT check when unambiguous
  if (referencedTables.length > 0) {
    const primaryTable = referencedTables[0];
    // Remove parenthesized subqueries with their own FROM clauses before checking top-level unqualified columns
    let topLevel = strippedNoCasts;
    for (;;) {
      const subStart = topLevel.search(/\(\s*SELECT\b/i);
      if (subStart < 0) break;
      let depth = 0;
      let subEnd = -1;
      for (let i = subStart; i < topLevel.length; i += 1) {
        if (topLevel[i] === '(') depth += 1;
        else if (topLevel[i] === ')') {
          depth -= 1;
          if (depth === 0) { subEnd = i; break; }
        }
      }
      if (subEnd < 0) break;
      topLevel = topLevel.slice(0, subStart) + '()' + topLevel.slice(subEnd + 1);
    }

    const returningMatch = topLevel.match(/\bRETURNING\s+(.+)$/i);
    if (returningMatch) {
      for (const retCol of returningMatch[1].split(',')) {
        const cleanRet = retCol.trim().split(/\s+/)[0];
        if (cleanRet && !cleanRet.includes('.') && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(cleanRet)) {
          assertColumnExists(primaryTable, cleanRet, `RETURNING on ${primaryTable}`);
        }
      }
    }

    if (referencedTables.length === 1 || /^(DELETE\s+FROM|UPDATE)\b/i.test(topLevel)) {
      const whereSplit = topLevel.split(/\bWHERE\b/i);
      if (whereSplit.length > 1) {
        const whereClause = whereSplit.slice(1).join(' ').replace(/\bRETURNING\s+.+$/i, '');
        for (const m of whereClause.matchAll(/(?<![a-zA-Z0-9_.])\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|<|>|<=|>=|<>|!=|\bIN\b|\bIS\b|\bLIKE\b)/gi)) {
          const col = m[1].toLowerCase();
          if (
            !SQL_KEYWORDS_NOT_ALIASES.has(col) &&
            !['upper', 'lower', 'trim', 'btrim', 'coalesce', 'length', 'cast', 'now', 'current_date', 'day_offset'].includes(col)
          ) {
            assertColumnExists(primaryTable, col, `WHERE on ${primaryTable}`);
          }
        }
      }
    }

    if (referencedTables.length === 1 && /^SELECT\b/i.test(topLevel)) {
      const selectMatch = topLevel.match(/^SELECT\s+(?:DISTINCT\s+)?([\s\S]+?)\s+FROM\b/i);
      if (selectMatch) {
        for (const item of selectMatch[1].split(',')) {
          const expr = item.replace(/\s+AS\s+[a-zA-Z_][a-zA-Z0-9_]*$/i, '').trim();
          if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(expr) && !SQL_KEYWORDS_NOT_ALIASES.has(expr.toLowerCase())) {
            assertColumnExists(primaryTable, expr, `SELECT on ${primaryTable}`);
          }
        }
      }
    }
  }

  // 7. Validate column scalar type compatibility against parameter casts and bound values (e.g., uuid vs text[])
  if (columnTypeMap && referencedTables.length > 0) {
    const primaryTable = referencedTables[0];
    const resolveColType = (maybePrefix, colName) => {
      const cleanCol = String(colName || '').toLowerCase();
      if (maybePrefix) {
        const cleanPrefix = String(maybePrefix).toLowerCase();
        const resolved = aliasToTable.get(cleanPrefix);
        if (resolved && columnTypeMap[resolved] && columnTypeMap[resolved][cleanCol]) {
          return { table: resolved, column: cleanCol, colType: columnTypeMap[resolved][cleanCol] };
        }
        return null;
      }
      if (columnTypeMap[primaryTable] && columnTypeMap[primaryTable][cleanCol]) {
        return { table: primaryTable, column: cleanCol, colType: columnTypeMap[primaryTable][cleanCol] };
      }
      return null;
    };

    // 7a. Check `<col> = ANY($N::<cast>[])` or `<col> = ANY($N)`
    const anyComparisonPattern = /(?:([a-zA-Z_][a-zA-Z0-9_]*)\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*ANY\s*\(\s*\$(\d+)(?:::([a-zA-Z0-9_]+)(\[\])?)?\s*\)/gi;
    for (const anyMatch of stripped.matchAll(anyComparisonPattern)) {
      const info = resolveColType(anyMatch[1], anyMatch[2]);
      if (!info) continue;
      const paramIdx = Number(anyMatch[3]) - 1;
      const castType = anyMatch[4] ? anyMatch[4].toLowerCase() : null;

      if (info.colType === 'uuid') {
        if (castType && castType !== 'uuid') {
          throw createFixtureError(
            '42883',
            `operator does not exist: uuid = ${castType} on "${info.table}.${info.column}" in SQL: ${raw}`,
            {
              pgCode: '42883',
              typeMismatchCode: 'SQL_PARAMETER_TYPE_MISMATCH',
              table: info.table,
              column: info.column,
              expectedType: 'uuid[]',
              actualCast: `${castType}[]`,
              sql: raw
            }
          );
        }
        if (!castType) {
          throw createFixtureError(
            '42883',
            `UUID array comparison on "${info.table}.${info.column}" requires explicit ::uuid[] cast in SQL: ${raw}`,
            {
              pgCode: '42883',
              typeMismatchCode: 'SQL_PARAMETER_TYPE_MISMATCH',
              table: info.table,
              column: info.column,
              expectedType: 'uuid[]',
              actualCast: 'untyped',
              sql: raw
            }
          );
        }
        if (Array.isArray(params)) {
          const boundArr = params[paramIdx];
          if (!Array.isArray(boundArr)) {
            throw createFixtureError(
              '22P02',
              `Expected array parameter $${paramIdx + 1} for ANY($${paramIdx + 1}::uuid[]) on "${info.table}.${info.column}"`,
              {
                pgCode: '22P02',
                typeMismatchCode: 'SQL_PARAMETER_TYPE_MISMATCH',
                table: info.table,
                column: info.column,
                sql: raw
              }
            );
          }
          for (const elem of boundArr) {
            if (typeof elem !== 'string' || !UUID_STRING_REGEX.test(elem)) {
              throw createFixtureError(
                '22P02',
                `invalid input syntax for type uuid: "${String(elem)}" on "${info.table}.${info.column}"`,
                {
                  pgCode: '22P02',
                  typeMismatchCode: 'SQL_PARAMETER_TYPE_MISMATCH',
                  table: info.table,
                  column: info.column,
                  invalidValue: elem,
                  sql: raw
                }
              );
            }
          }
        }
      } else if (info.colType === 'int' || info.colType === 'bigint') {
        if (castType && !['int', 'int4', 'integer', 'bigint', 'int8'].includes(castType)) {
          throw createFixtureError(
            '42883',
            `operator does not exist: ${info.colType} = ${castType} on "${info.table}.${info.column}" in SQL: ${raw}`,
            {
              pgCode: '42883',
              typeMismatchCode: 'SQL_PARAMETER_TYPE_MISMATCH',
              table: info.table,
              column: info.column,
              expectedType: `${info.colType}[]`,
              actualCast: `${castType}[]`,
              sql: raw
            }
          );
        }
      }
    }

    // 7b. Check scalar `<col> = $N::<cast>`
    const scalarComparisonPattern = /(?:([a-zA-Z_][a-zA-Z0-9_]*)\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*\$(\d+)::([a-zA-Z0-9_]+)(?!\[\])/gi;
    for (const scMatch of stripped.matchAll(scalarComparisonPattern)) {
      const info = resolveColType(scMatch[1], scMatch[2]);
      if (!info) continue;
      const castType = scMatch[4].toLowerCase();
      if (info.colType === 'uuid' && castType !== 'uuid') {
        throw createFixtureError(
          '42883',
          `operator does not exist: uuid = ${castType} on "${info.table}.${info.column}" in SQL: ${raw}`,
          {
            pgCode: '42883',
            typeMismatchCode: 'SQL_PARAMETER_TYPE_MISMATCH',
            table: info.table,
            column: info.column,
            expectedType: 'uuid',
            actualCast: castType,
            sql: raw
          }
        );
      }
    }
  }

  return { valid: true, tables: referencedTables };
}

function validateIsolatedDatabaseName(dbName, label = 'database') {
  const normalized = String(dbName || '').trim();
  if (!normalized) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_MISSING',
      `Explicit isolated test ${label} name is required (refusing implicit/default connection)`
    );
  }

  const lower = normalized.toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(lower)) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_INVALID',
      `Invalid ${label} identifier "${normalized}"`
    );
  }

  if (FORBIDDEN_EXACT_DB_NAMES.has(lower)) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_FORBIDDEN',
      `Refusing to run test fixture mutations against protected ${label} "${normalized}"`
    );
  }

  for (const token of FORBIDDEN_DB_SUBSTRINGS) {
    if (lower.includes(token)) {
      throw createFixtureError(
        'FIXTURE_DB_GUARD_FORBIDDEN',
        `Refusing to run test fixture mutations against non-isolated ${label} "${normalized}" (matched "${token}")`
      );
    }
  }

  const qblMatch = OAK_QBL_DB_REGEX.exec(lower);
  if (!qblMatch) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_UNISOLATED',
      `Database "${normalized}" is not an authorized oak_qbl_* run clone (generic test/clone/ci names are not proof of ownership)`
    );
  }

  return normalized;
}

function validateIsolatedDatabaseRole(roleName, expectedRunToken = null, label = 'role') {
  const normalized = String(roleName || '').trim();
  if (!normalized) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_NO_USER',
      `Explicit run-owned database ${label} is required`
    );
  }

  const lower = normalized.toLowerCase();
  if (lower === 'postgres' || lower === 'admin' || lower === 'oak_admin' || lower === 'root') {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_FORBIDDEN_USER',
      `Refusing to run with privileged/default database ${label} "${normalized}"`
    );
  }

  const roleMatch = OAK_QBL_ROLE_REGEX.exec(lower);
  if (!roleMatch) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_UNOWNED_USER',
      `Database ${label} "${normalized}" does not match run-owned role pattern oak_qbl_<run>_r`
    );
  }

  if (expectedRunToken && roleMatch[1] !== String(expectedRunToken).toLowerCase()) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_RUN_TOKEN_MISMATCH',
      `Database ${label} "${normalized}" run token "${roleMatch[1]}" does not match database run token "${expectedRunToken}"`
    );
  }

  return normalized;
}

async function assertSafeTestDatabase(poolOrClient, options = {}) {
  if (!poolOrClient || typeof poolOrClient.query !== 'function') {
    throw createFixtureError('FIXTURE_DB_GUARD_NO_CLIENT', 'Valid database pool or client is required');
  }

  const env = options.env || process.env;
  const dbNameEnv = String(env.DB_NAME || '').trim();
  const pgDatabaseEnv = String(env.PGDATABASE || '').trim();

  if (dbNameEnv && pgDatabaseEnv && dbNameEnv.toLowerCase() !== pgDatabaseEnv.toLowerCase()) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_AMBIGUOUS_ENV',
      `Environment database mismatch: DB_NAME="${dbNameEnv}" vs PGDATABASE="${pgDatabaseEnv}"`
    );
  }

  const expectedDb = validateIsolatedDatabaseName(dbNameEnv || pgDatabaseEnv, 'env DB_NAME/PGDATABASE');
  const dbMatch = OAK_QBL_DB_REGEX.exec(expectedDb.toLowerCase());
  const expectedRunToken = dbMatch ? dbMatch[1] : null;

  const dbUserEnv = String(env.DB_USER || '').trim();
  const pgUserEnv = String(env.PGUSER || '').trim();
  if (dbUserEnv && pgUserEnv && dbUserEnv.toLowerCase() !== pgUserEnv.toLowerCase()) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_AMBIGUOUS_USER_ENV',
      `Environment user mismatch: DB_USER="${dbUserEnv}" vs PGUSER="${pgUserEnv}"`
    );
  }

  const expectedUser = validateIsolatedDatabaseRole(
    dbUserEnv || pgUserEnv,
    expectedRunToken,
    'env DB_USER/PGUSER'
  );

  const res = await poolOrClient.query(
    'SELECT current_database() AS current_database, current_user AS current_user, session_user AS session_user'
  );
  const row = res?.rows?.[0] || {};
  const currentDatabase = validateIsolatedDatabaseName(row.current_database, 'current_database()');
  const currentUserRaw = String(row.current_user || '').trim();
  if (!currentUserRaw) {
    throw createFixtureError('FIXTURE_DB_GUARD_NO_USER', 'SELECT current_user returned empty user');
  }

  if (currentDatabase.toLowerCase() !== expectedDb.toLowerCase()) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_MISMATCH',
      `Active connection current_database()="${currentDatabase}" does not match env binding "${expectedDb}"`
    );
  }

  if (currentUserRaw.toLowerCase() !== expectedUser.toLowerCase()) {
    throw createFixtureError(
      'FIXTURE_DB_GUARD_USER_MISMATCH',
      `Active connection current_user="${currentUserRaw}" does not match expected run-owned role "${expectedUser}"`
    );
  }

  const currentUser = validateIsolatedDatabaseRole(currentUserRaw, expectedRunToken, 'current_user');

  if (row.session_user !== undefined && row.session_user !== null) {
    const sessionUserRaw = String(row.session_user).trim();
    if (sessionUserRaw.toLowerCase() !== expectedUser.toLowerCase()) {
      throw createFixtureError(
        'FIXTURE_DB_GUARD_SESSION_USER_MISMATCH',
        `Active connection session_user="${sessionUserRaw}" does not match expected run-owned role "${expectedUser}"`
      );
    }
  }

  return {
    currentDatabase,
    currentUser,
    runToken: expectedRunToken
  };
}

/**
 * Pure sequence floor normalization planner (DB-free).
 * - Only allows tables in allowlist (default: PROVISIONED_SEQUENCE_TABLE_ALLOWLIST = ['public.roles']).
 * - Requires a non-empty catalog sequenceName resolved via pg_get_serial_sequence.
 * - Never lowers a sequence whose next value is already > MAX(id).
 * - Accounts for is_called (true vs false) and empty tables (maxId === null).
 */
function planSequenceFloorNormalization(input = {}) {
  const rawTable = String(input.table || '').trim().toLowerCase();
  const normalizedTable = rawTable.includes('.') ? rawTable : `public.${rawTable}`;
  const allowlist = Array.isArray(input.allowlist)
    ? input.allowlist.map((t) => String(t).trim().toLowerCase())
    : PROVISIONED_SEQUENCE_TABLE_ALLOWLIST;

  if (!allowlist.includes(normalizedTable)) {
    throw createFixtureError(
      'SEQUENCE_TABLE_NOT_ALLOWLISTED',
      `Table "${normalizedTable}" is not in the sequence provisioning allowlist [${allowlist.join(', ')}]`,
      { table: normalizedTable, allowlist }
    );
  }

  const sequenceName = String(input.sequenceName || '').trim();
  if (!sequenceName || !/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/.test(sequenceName)) {
    throw createFixtureError(
      'SEQUENCE_CATALOG_NAME_REQUIRED',
      `Valid catalog sequence name from pg_get_serial_sequence is required for "${normalizedTable}" (got "${input.sequenceName}")`,
      { table: normalizedTable, sequenceName: input.sequenceName }
    );
  }

  const incrementBy = Number(input.incrementBy ?? 1);
  if (!Number.isInteger(incrementBy) || incrementBy <= 0) {
    throw createFixtureError(
      'SEQUENCE_INCREMENT_INVALID',
      `Unsupported sequence increment_by=${input.incrementBy} for "${sequenceName}"`
    );
  }

  const minValue = Number(input.minValue ?? 1);
  if (!Number.isInteger(minValue) || minValue <= 0) {
    throw createFixtureError(
      'SEQUENCE_MIN_VALUE_INVALID',
      `Unsupported sequence min_value=${input.minValue} for "${sequenceName}"`
    );
  }

  const lastValue = Number(input.lastValue);
  if (!Number.isInteger(lastValue) || lastValue < 0) {
    throw createFixtureError(
      'SEQUENCE_LAST_VALUE_INVALID',
      `Invalid sequence last_value=${input.lastValue} for "${sequenceName}"`
    );
  }

  if (typeof input.isCalled !== 'boolean') {
    throw createFixtureError(
      'SEQUENCE_IS_CALLED_REQUIRED',
      `Boolean isCalled is required for "${sequenceName}"`
    );
  }
  const isCalled = input.isCalled;
  const hasRows = input.maxId !== null && input.maxId !== undefined && Number(input.rowCount ?? 1) > 0;
  const maxId = hasRows ? Number(input.maxId) : null;
  if (hasRows && (!Number.isInteger(maxId) || maxId <= 0)) {
    throw createFixtureError(
      'SEQUENCE_MAX_ID_INVALID',
      `Invalid MAX(id)=${input.maxId} for "${normalizedTable}"`
    );
  }

  const currentNextValue = isCalled ? lastValue + incrementBy : lastValue;
  const minSafeNextValue = hasRows ? Math.max(maxId + incrementBy, minValue) : minValue;

  if (currentNextValue >= minSafeNextValue) {
    return {
      table: normalizedTable,
      column: String(input.column || 'id'),
      sequenceName,
      rowCount: hasRows ? Number(input.rowCount ?? 1) : 0,
      maxId,
      lastValue,
      isCalled,
      incrementBy,
      minValue,
      currentNextValue,
      minSafeNextValue,
      shouldUpdate: false,
      setvalValue: null,
      setvalIsCalled: null,
      expectedNextValueAfter: currentNextValue,
      reason: hasRows ? 'ALREADY_AHEAD_OR_ALIGNED' : 'ALREADY_SAFE_EMPTY_TABLE'
    };
  }

  if (!hasRows) {
    return {
      table: normalizedTable,
      column: String(input.column || 'id'),
      sequenceName,
      rowCount: 0,
      maxId: null,
      lastValue,
      isCalled,
      incrementBy,
      minValue,
      currentNextValue,
      minSafeNextValue,
      shouldUpdate: true,
      setvalValue: minSafeNextValue,
      setvalIsCalled: false,
      expectedNextValueAfter: minSafeNextValue,
      reason: 'EMPTY_TABLE_BELOW_MIN_VALUE'
    };
  }

  return {
    table: normalizedTable,
    column: String(input.column || 'id'),
    sequenceName,
    rowCount: Number(input.rowCount ?? 1),
    maxId,
    lastValue,
    isCalled,
    incrementBy,
    minValue,
    currentNextValue,
    minSafeNextValue,
    shouldUpdate: true,
    setvalValue: maxId,
    setvalIsCalled: true,
    expectedNextValueAfter: maxId + incrementBy,
    reason: 'SEQUENCE_BEHIND_MAX_ID'
  };
}

async function readCatalogTableSequenceSnapshot(poolOrClient, tableName) {
  const normalizedTable = String(tableName || '').trim().toLowerCase();
  const catRes = await poolOrClient.query(
    'SELECT pg_get_serial_sequence($1, $2) AS seq_name',
    [normalizedTable, 'id']
  );
  const seqName = String(catRes?.rows?.[0]?.seq_name || '').trim();
  if (!seqName) {
    throw createFixtureError(
      'SEQUENCE_CATALOG_NOT_FOUND',
      `pg_get_serial_sequence returned empty sequence for "${normalizedTable}.id"`,
      { table: normalizedTable }
    );
  }

  let snapRes;
  if (normalizedTable === 'public.roles') {
    if (seqName !== 'public.roles_id_seq') {
      throw createFixtureError(
        'SEQUENCE_CATALOG_MISMATCH',
        `Unexpected catalog sequence "${seqName}" for public.roles.id`,
        { table: normalizedTable, sequenceName: seqName }
      );
    }
    snapRes = await poolOrClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM roles) AS row_count,
         (SELECT MAX(id)::bigint FROM roles) AS max_id,
         s.last_value::bigint AS last_value,
         s.is_called AS is_called,
         p.increment_by::bigint AS increment_by,
         p.min_value::bigint AS min_value
       FROM public.roles_id_seq s
       CROSS JOIN pg_sequences p
       WHERE p.schemaname = 'public' AND p.sequencename = 'roles_id_seq'`
    );
  } else if (normalizedTable === 'public.role_permissions') {
    if (seqName !== 'public.role_permissions_id_seq1') {
      throw createFixtureError(
        'SEQUENCE_CATALOG_MISMATCH',
        `Unexpected catalog sequence "${seqName}" for public.role_permissions.id`,
        { table: normalizedTable, sequenceName: seqName }
      );
    }
    snapRes = await poolOrClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM role_permissions) AS row_count,
         (SELECT MAX(id)::bigint FROM role_permissions) AS max_id,
         s.last_value::bigint AS last_value,
         s.is_called AS is_called,
         p.increment_by::bigint AS increment_by,
         p.min_value::bigint AS min_value
       FROM public.role_permissions_id_seq1 s
       CROSS JOIN pg_sequences p
       WHERE p.schemaname = 'public' AND p.sequencename = 'role_permissions_id_seq1'`
    );
  } else if (normalizedTable === 'public.users') {
    if (seqName !== 'public.users_id_seq') {
      throw createFixtureError(
        'SEQUENCE_CATALOG_MISMATCH',
        `Unexpected catalog sequence "${seqName}" for public.users.id`,
        { table: normalizedTable, sequenceName: seqName }
      );
    }
    snapRes = await poolOrClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM users) AS row_count,
         (SELECT MAX(id)::bigint FROM users) AS max_id,
         s.last_value::bigint AS last_value,
         s.is_called AS is_called,
         p.increment_by::bigint AS increment_by,
         p.min_value::bigint AS min_value
       FROM public.users_id_seq s
       CROSS JOIN pg_sequences p
       WHERE p.schemaname = 'public' AND p.sequencename = 'users_id_seq'`
    );
  } else {
    throw createFixtureError(
      'SEQUENCE_TABLE_NOT_SUPPORTED',
      `Unsupported table "${normalizedTable}" in readCatalogTableSequenceSnapshot`
    );
  }

  const row = snapRes?.rows?.[0];
  if (!row) {
    throw createFixtureError(
      'SEQUENCE_STATE_READ_FAILED',
      `Failed to read sequence state for "${normalizedTable}" (${seqName})`
    );
  }

  const rowCount = Number(row.row_count ?? 0);
  const maxId = row.max_id === null || row.max_id === undefined ? null : Number(row.max_id);
  const lastValue = Number(row.last_value);
  const isCalled = Boolean(row.is_called);
  const incrementBy = Number(row.increment_by ?? 1);
  const minValue = Number(row.min_value ?? 1);
  const nextValue = isCalled ? lastValue + incrementBy : lastValue;

  return {
    table: normalizedTable,
    column: 'id',
    sequenceName: seqName,
    rowCount,
    maxId,
    lastValue,
    isCalled,
    incrementBy,
    minValue,
    nextValue
  };
}

/**
 * Provisions allowlisted serial sequences on a fresh per-suite clone BEFORE backend/suite startup.
 * - Enforces assertSafeTestDatabase (DB/role/run-token guard).
 * - Refuses _base template or non-suite clones.
 * - Verifies zero other active connections on current_database() during provisioning.
 * - Resolves sequence names from catalog via pg_get_serial_sequence.
 * - Only modifies allowlisted tables (PROVISIONED_SEQUENCE_TABLE_ALLOWLIST = ['public.roles']) when behind MAX(id).
 * - Records read-only evidence for public.role_permissions and public.users without modifying them.
 * - Verifies post-provision next-value boundary without inserting any baseline role.
 */
async function provisionCloneSequences(poolOrClient, options = {}) {
  const guard = await assertSafeTestDatabase(poolOrClient, options);
  const dbLower = guard.currentDatabase.toLowerCase();
  if (!OAK_QBL_SUITE_CLONE_REGEX.test(dbLower)) {
    throw createFixtureError(
      'SEQUENCE_PROVISION_NOT_SUITE_CLONE',
      `Refusing to provision sequences on "${guard.currentDatabase}": only per-suite clones oak_qbl_<run>_<NN> may be provisioned (templates and non-suite DBs are forbidden)`
    );
  }

  const activityRes = await poolOrClient.query(
    `SELECT COUNT(*)::int AS other_backends
     FROM pg_stat_activity
     WHERE datname = current_database()
       AND pid <> pg_backend_pid()`
  );
  const otherBackends = Number(activityRes?.rows?.[0]?.other_backends ?? 0);
  if (otherBackends > 0) {
    throw createFixtureError(
      'SEQUENCE_PROVISION_CLONE_BUSY',
      `Refusing to provision sequences on "${guard.currentDatabase}": ${otherBackends} other backend session(s) are already connected`,
      { database: guard.currentDatabase, otherBackends }
    );
  }

  const allowlist = Array.isArray(options.allowlist)
    ? options.allowlist.map((t) => String(t).trim().toLowerCase())
    : PROVISIONED_SEQUENCE_TABLE_ALLOWLIST;

  for (const candidate of allowlist) {
    if (!PROVISIONED_SEQUENCE_TABLE_ALLOWLIST.includes(candidate)) {
      throw createFixtureError(
        'SEQUENCE_TABLE_NOT_ALLOWLISTED',
        `Requested table "${candidate}" is not in PROVISIONED_SEQUENCE_TABLE_ALLOWLIST`,
        { table: candidate, allowlist: PROVISIONED_SEQUENCE_TABLE_ALLOWLIST }
      );
    }
  }

  const provisioned = [];
  for (const tableName of allowlist) {
    const before = await readCatalogTableSequenceSnapshot(poolOrClient, tableName);
    const plan = planSequenceFloorNormalization({
      ...before,
      allowlist: PROVISIONED_SEQUENCE_TABLE_ALLOWLIST
    });

    let setvalApplied = false;
    let setvalReturned = null;
    if (plan.shouldUpdate) {
      const setRes = await poolOrClient.query(
        'SELECT setval($1::regclass, $2::bigint, $3::boolean) AS setval_result',
        [plan.sequenceName, plan.setvalValue, plan.setvalIsCalled]
      );
      setvalApplied = true;
      setvalReturned = Number(setRes?.rows?.[0]?.setval_result);
    }

    const after = await readCatalogTableSequenceSnapshot(poolOrClient, tableName);
    const boundaryOk =
      (after.maxId === null ? after.nextValue >= after.minValue : after.nextValue > after.maxId) &&
      after.nextValue >= before.nextValue &&
      after.nextValue === plan.expectedNextValueAfter &&
      after.rowCount === before.rowCount &&
      after.maxId === before.maxId;

    if (!boundaryOk) {
      throw createFixtureError(
        'SEQUENCE_PROVISION_BOUNDARY_FAILED',
        `Sequence boundary verification failed for "${tableName}" (${plan.sequenceName}): beforeNext=${before.nextValue}, afterNext=${after.nextValue}, maxId=${after.maxId}`,
        { table: tableName, before, after, plan }
      );
    }

    provisioned.push({
      table: tableName,
      column: 'id',
      sequenceName: plan.sequenceName,
      reason: plan.reason,
      modified: setvalApplied,
      setvalValue: plan.setvalValue,
      setvalIsCalled: plan.setvalIsCalled,
      setvalReturned,
      before,
      after,
      boundaryVerified: true
    });
  }

  const observedReadOnly = [];
  for (const tableName of OBSERVED_SEQUENCE_TABLES) {
    if (allowlist.includes(tableName)) continue;
    const snapshot = await readCatalogTableSequenceSnapshot(poolOrClient, tableName);
    const inSync = snapshot.maxId === null ? snapshot.nextValue >= snapshot.minValue : snapshot.nextValue > snapshot.maxId;
    if (!inSync) {
      throw createFixtureError(
        'UNALLOWLISTED_SEQUENCE_DESYNC_DETECTED',
        `Observed non-allowlisted sequence desync on "${tableName}" (${snapshot.sequenceName}): nextValue=${snapshot.nextValue} <= maxId=${snapshot.maxId}`,
        { table: tableName, snapshot }
      );
    }
    observedReadOnly.push({
      ...snapshot,
      modified: false,
      inSync: true
    });
  }

  return {
    database: guard.currentDatabase,
    role: guard.currentUser,
    runToken: guard.runToken,
    otherBackendsAtProvision: otherBackends,
    allowlist: [...allowlist],
    provisioned,
    observedReadOnly
  };
}

function validateOperationalActorRow(row, options = {}) {
  if (!row || !Number.isFinite(Number(row.id)) || Number(row.id) <= 0) {
    throw createFixtureError('ACTOR_NOT_FOUND', 'No matching user record found in database');
  }

  if (row.is_active !== true) {
    throw createFixtureError('ACTOR_INACTIVE', `User id=${row.id} is not active`);
  }

  if (!Number.isFinite(Number(row.role_id)) || Number(row.role_id) <= 0 || row.role_is_active !== true) {
    throw createFixtureError('ACTOR_ROLE_INACTIVE', `Role for user id=${row.id} is missing or inactive`);
  }

  const accountStatus = String(row.account_status || 'READY').trim().toUpperCase();
  if (accountStatus !== 'READY') {
    throw createFixtureError(
      'ACTOR_ACCOUNT_STATUS_INVALID',
      `User id=${row.id} has non-ready account_status="${accountStatus}"`
    );
  }

  if (Boolean(row.must_change_password) === true) {
    throw createFixtureError(
      'ACTOR_MUST_CHANGE_PASSWORD',
      `User id=${row.id} requires password change and cannot execute operational requests`
    );
  }

  const accessType = String(row.access_type || 'ADMIN').trim().toUpperCase();
  if (accessType === 'MOBILE_ONLY') {
    throw createFixtureError(
      'ACTOR_MOBILE_ONLY_FORBIDDEN',
      `User id=${row.id} has MOBILE_ONLY access_type and cannot access PMS endpoints`
    );
  }

  if (row.employee_id !== null && row.employee_id !== undefined) {
    const empStatus = String(row.employee_status || 'ACTIVE').trim().toUpperCase();
    if (empStatus !== 'ACTIVE' || row.employee_is_active === false) {
      throw createFixtureError(
        'ACTOR_EMPLOYEE_INACTIVE',
        `Linked employee id=${row.employee_id} for user id=${row.id} is inactive`
      );
    }
  }

  const scope = String(options.scope || 'FULL').trim().toUpperCase();
  if (scope !== 'FULL') {
    throw createFixtureError('ACTOR_SCOPE_INVALID', `Operational requests require FULL scope (got "${scope}")`);
  }

  const roleName = String(row.role_name || '').trim();
  if (options.requireSuperAdmin) {
    if (
      row.is_system_role !== true ||
      (row.role_property_id !== null && row.role_property_id !== undefined) ||
      roleName.toLowerCase() !== 'super admin'
    ) {
      throw createFixtureError(
        'ACTOR_NOT_PLATFORM_SUPER_ADMIN',
        `User id=${row.id} (role="${roleName}") is not a canonical Platform Super Admin`
      );
    }
  }

  if (options.expectedRoleName) {
    if (roleName.toLowerCase() !== String(options.expectedRoleName).trim().toLowerCase()) {
      throw createFixtureError(
        'ACTOR_ROLE_MISMATCH',
        `Expected role "${options.expectedRoleName}", got "${roleName}"`
      );
    }
  }

  if (options.requirePropertyMatch) {
    const expectedPropertyId = Number(options.propertyId);
    if (!Number.isInteger(expectedPropertyId) || expectedPropertyId <= 0) {
      throw createFixtureError('ACTOR_PROPERTY_INVALID', `Invalid target propertyId=${options.propertyId}`);
    }
    if (Number(row.property_id) !== expectedPropertyId) {
      throw createFixtureError(
        'ACTOR_PROPERTY_SCOPE_MISMATCH',
        `User id=${row.id} belongs to property_id=${row.property_id}, expected property_id=${expectedPropertyId}`
      );
    }
  }

  return {
    userId: Number(row.id),
    username: String(row.username || `user_${row.id}`),
    email: String(row.email || `user_${row.id}@fixture.invalid`),
    fullName: String(row.full_name || row.username || `User ${row.id}`),
    roleId: Number(row.role_id),
    roleName,
    propertyId: Number(row.property_id)
  };
}

function getDefaultTokenSigner(options = {}) {
  if (typeof options.signToken === 'function') {
    return options.signToken;
  }
  const { generateToken } = require('../dist/domains/auth/authService');
  return generateToken;
}

async function resolveSuperAdminActor(poolOrClient, options = {}) {
  const targetPropertyId = Number(options.propertyId);
  if (!Number.isInteger(targetPropertyId) || targetPropertyId <= 0) {
    throw createFixtureError(
      'ACTOR_PROPERTY_REQUIRED',
      `resolveSuperAdminActor requires a positive integer propertyId (got ${options.propertyId})`
    );
  }

  const res = await poolOrClient.query(
    `SELECT u.id, u.username, u.email, u.full_name, u.property_id,
            u.is_active, u.account_status, u.must_change_password, u.access_type,
            u.employee_id,
            e.status AS employee_status,
            COALESCE(e.is_active, TRUE) AS employee_is_active,
            r.id AS role_id, r.name AS role_name, r.is_active AS role_is_active,
            r.is_system_role, r.property_id AS role_property_id
     FROM users u
     JOIN roles r ON r.id = u.role_id
     LEFT JOIN hr_employees e ON e.id = u.employee_id
     WHERE LOWER(TRIM(r.name)) = 'super admin'
     ORDER BY
       (CASE WHEN u.is_active = TRUE
              AND r.is_active = TRUE
              AND r.is_system_role = TRUE
              AND r.property_id IS NULL
              AND COALESCE(u.account_status, 'READY') = 'READY'
              AND COALESCE(u.must_change_password, FALSE) = FALSE
              AND COALESCE(u.access_type, 'ADMIN') <> 'MOBILE_ONLY'
              AND (u.employee_id IS NULL OR (COALESCE(e.status, 'ACTIVE') = 'ACTIVE' AND COALESCE(e.is_active, TRUE) = TRUE))
             THEN 0 ELSE 1 END) ASC,
       (CASE WHEN u.property_id = $1 THEN 0 ELSE 1 END) ASC,
       u.id ASC`,
    [targetPropertyId]
  );

  if (!res?.rows || res.rows.length === 0) {
    throw createFixtureError(
      'SUPER_ADMIN_ACTOR_NOT_FOUND',
      'No Super Admin user exists in fixture database'
    );
  }

  let lastError = null;
  for (const candidate of res.rows) {
    try {
      const validated = validateOperationalActorRow(candidate, {
        requireSuperAdmin: true,
        scope: options.scope || 'FULL'
      });
      const signToken = getDefaultTokenSigner(options);
      const tokenPayload = {
        id: validated.userId,
        email: validated.email,
        username: validated.username,
        full_name: validated.fullName,
        role: validated.roleName,
        role_id: validated.roleId,
        property_id: targetPropertyId,
        scope: 'FULL'
      };
      const token = signToken(tokenPayload);
      if (!token || typeof token !== 'string') {
        throw createFixtureError('TOKEN_SIGN_FAILED', 'Token signer returned an empty token');
      }
      return {
        ...validated,
         user: { id: validated.userId },
        propertyId: targetPropertyId,
        scope: 'FULL',
        token,
        tokenPayload
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || createFixtureError('SUPER_ADMIN_ACTOR_INVALID', 'No eligible active Platform Super Admin found');
}

const DEFAULT_FO_PERMISSION_KEYS = [
  'reservations.view',
  'reservations.create',
  'reservations.edit',
  'folios.view',
  'folios.create',
  'folios.edit',
  'rooms.view',
  'housekeeping.view'
];

/**
 * Executes a callback inside an atomic transaction on a dedicated checked-out client (if given a Pool)
 * or inside a SAVEPOINT (if given an already-checked-out client in an active caller transaction).
 * Never executes BEGIN on a Pool directly.
 */
async function withAtomicFixtureTransaction(poolOrClient, options, workFn) {
  if (!poolOrClient) {
    throw createFixtureError('FIXTURE_TX_NO_CLIENT', 'poolOrClient is required');
  }
  const isPool = typeof poolOrClient.connect === 'function' && typeof poolOrClient.release !== 'function';
  if (isPool) {
    const client = await poolOrClient.connect();
    if (!client || typeof client.query !== 'function') {
      throw createFixtureError('FIXTURE_TX_CONNECT_INVALID', 'Pool.connect() did not return a queryable client');
    }
    try {
      await client.query('BEGIN');
      const out = await workFn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (_rollbackErr) {
        // Preserve primary error
      }
      throw err;
    } finally {
      if (typeof client.release === 'function') {
        client.release();
      }
    }
  }

  if (options && options.useCallerTransaction === true) {
    const spName = `sp_fx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    await poolOrClient.query(`SAVEPOINT ${spName}`);
    try {
      const out = await workFn(poolOrClient);
      await poolOrClient.query(`RELEASE SAVEPOINT ${spName}`);
      return out;
    } catch (err) {
      try {
        await poolOrClient.query(`ROLLBACK TO SAVEPOINT ${spName}`);
      } catch (_spErr) {
        // Preserve primary error
      }
      throw err;
    }
  }

  await poolOrClient.query('BEGIN');
  try {
    const out = await workFn(poolOrClient);
    await poolOrClient.query('COMMIT');
    return out;
  } catch (err) {
    try {
      await poolOrClient.query('ROLLBACK');
    } catch (_rbErr) {
      // Preserve primary error
    }
    throw err;
  }
}

async function triggerStepHookIfConfigured(stepName, state, options = {}) {
  if (typeof options.afterStepHook === 'function') {
    await options.afterStepHook(stepName, state);
  }
  if (options.failureInjectionStep === stepName) {
    throw createFixtureError(
      'FIXTURE_SETUP_INJECTED_FAILURE',
      `Injected setup failure at step "${stepName}"`,
      { step: stepName, state }
    );
  }
}

async function createFrontOfficeFixtureActor(poolOrClient, options = {}) {
  const propertyId = Number(options.propertyId);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    throw createFixtureError(
      'FO_FIXTURE_PROPERTY_REQUIRED',
      `createFrontOfficeFixtureActor requires a positive integer propertyId (got ${options.propertyId})`
    );
  }

  const runId = String(options.runId || `fo-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const requiredPermKeys = Array.isArray(options.permissionKeys) && options.permissionKeys.length > 0
    ? options.permissionKeys
    : DEFAULT_FO_PERMISSION_KEYS;
  const roleDescription = `Front Office fixture role ${runId}`;

  return withAtomicFixtureTransaction(poolOrClient, options, async (client) => {
    // Refuse collision with any existing role on the target property so baseline/existing roles are never activated or deleted.
    const existingRoleRes = await client.query(
      `SELECT id, name, property_id, is_system_role, is_active
       FROM roles
       WHERE property_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2))`,
      [propertyId, 'Front Office']
    );
    if (existingRoleRes?.rows && existingRoleRes.rows.length > 0) {
      const existing = existingRoleRes.rows[0];
      throw createFixtureError(
        'FO_FIXTURE_ROLE_COLLISION',
        `Role "Front Office" already exists on property_id=${propertyId} (id=${existing.id}); refusing to mutate or claim ownership of an existing role`,
        { existingRoleId: Number(existing.id), propertyId }
      );
    }

    const roleRes = await client.query(
      `INSERT INTO roles (property_id, name, description, is_system_role, is_active)
       VALUES ($1, 'Front Office', $2, FALSE, TRUE)
       RETURNING id, name, property_id, is_system_role, is_active, description`,
      [propertyId, roleDescription]
    );
    const roleRow = roleRes?.rows?.[0];
    if (!roleRow || !Number.isFinite(Number(roleRow.id))) {
      throw createFixtureError('FO_FIXTURE_ROLE_CREATE_FAILED', 'Failed to create Front Office fixture role');
    }
    if (Boolean(roleRow.is_system_role) === true || Number(roleRow.property_id) !== propertyId) {
      throw createFixtureError('FO_FIXTURE_ROLE_OWNERSHIP_INVALID', 'Inserted Front Office role does not match fixture ownership contract');
    }
    const roleId = Number(roleRow.id);

    await triggerStepHookIfConfigured('after_role', { propertyId, roleId }, options);

    const permsRes = await client.query(
      'SELECT id, key FROM permissions WHERE key = ANY($1::text[])',
      [requiredPermKeys]
    );
    const permRows = permsRes?.rows || [];
    const foundKeys = new Set(permRows.map((p) => String(p.key)));
    for (const mandatoryKey of ['reservations.view', 'reservations.edit', 'rooms.view']) {
      if (!foundKeys.has(mandatoryKey)) {
        throw createFixtureError(
          'FO_FIXTURE_PERMISSION_MISSING',
          `Required permission key "${mandatoryKey}" is missing from permissions table`
        );
      }
    }

    for (const perm of permRows) {
      await client.query(
        `INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
         VALUES ($1, $2, TRUE, $3)`,
        [roleId, Number(perm.id), `FIXTURE_${runId}`]
      );
    }

    await triggerStepHookIfConfigured('after_role_permissions', { propertyId, roleId }, options);

    const username = `fo_fixture_${runId}`.toLowerCase().slice(0, 90);
    const email = `${username}@fixture.invalid`.slice(0, 140);
    const fullName = `Front Office Fixture ${runId}`.slice(0, 140);

    const userRes = await client.query(
      `INSERT INTO users (
         property_id, role_id, username, email, password_hash, full_name,
         is_active, account_status, must_change_password, access_type, local_password_enabled
       ) VALUES ($1, $2, $3, $4, NULL, $5, TRUE, 'READY', FALSE, 'PMS_STAFF', FALSE)
       RETURNING id, username, email, full_name, property_id, is_active,
                 account_status, must_change_password, access_type, employee_id`,
      [propertyId, roleId, username, email, fullName]
    );
    const userRow = userRes?.rows?.[0];
    if (!userRow) {
      throw createFixtureError('FO_FIXTURE_USER_CREATE_FAILED', 'Failed to insert Front Office fixture user');
    }

    await triggerStepHookIfConfigured('after_user', { propertyId, roleId, userId: Number(userRow.id) }, options);

    const validated = validateOperationalActorRow(
      {
        ...userRow,
        role_id: roleId,
        role_name: 'Front Office',
        role_is_active: Boolean(roleRow.is_active),
        is_system_role: Boolean(roleRow.is_system_role),
        role_property_id: roleRow.property_id
      },
      {
        expectedRoleName: 'Front Office',
        requirePropertyMatch: true,
        propertyId,
        scope: 'FULL'
      }
    );

    const signToken = getDefaultTokenSigner(options);
    const tokenPayload = {
      id: validated.userId,
      email: validated.email,
      username: validated.username,
      full_name: validated.fullName,
      role: 'Front Office',
      role_id: validated.roleId,
      property_id: propertyId,
      scope: 'FULL'
    };
    const token = signToken(tokenPayload);
    if (!token || typeof token !== 'string') {
      throw createFixtureError('TOKEN_SIGN_FAILED', 'Token signer returned an empty Front Office token');
    }

    return {
      ...validated,
      scope: 'FULL',
      token,
      tokenPayload,
      createdUser: true,
      createdUserId: validated.userId,
      createdRole: true,
      createdRoleId: roleId,
      isSystemRole: false,
      roleDescription,
      roleOwnerRunId: runId,
      propertyId
    };
  });
}

async function cleanupFrontOfficeFixtureActor(poolOrClient, foActor) {
  if (!foActor) return;
  const propertyId = Number(foActor.propertyId || 0);
  const userId = foActor.createdUser !== false ? Number(foActor.createdUserId || foActor.userId || 0) : 0;
  const roleOwnedByRun =
    foActor.createdRole === true &&
    foActor.isSystemRole === false &&
    Number(foActor.createdRoleId) > 0 &&
    propertyId > 0;
  const roleId = roleOwnedByRun ? Number(foActor.createdRoleId) : 0;

  if (userId > 0 && propertyId > 0) {
    await poolOrClient.query('DELETE FROM user_permission_overrides WHERE user_id = $1 AND property_id = $2', [userId, propertyId]);
    await poolOrClient.query('DELETE FROM users WHERE id = $1 AND property_id = $2', [userId, propertyId]);
  }
  if (roleId > 0 && propertyId > 0) {
    const descPrefix = foActor.roleOwnerRunId
      ? `Front Office fixture role ${foActor.roleOwnerRunId}`
      : 'Front Office fixture role %';
    await poolOrClient.query(
      `DELETE FROM role_permissions
       WHERE role_id IN (
         SELECT id FROM roles
         WHERE id = $1 AND property_id = $2 AND is_system_role = FALSE AND description LIKE $3
       )`,
      [roleId, propertyId, descPrefix]
    );
    await poolOrClient.query(
      'DELETE FROM roles WHERE id = $1 AND property_id = $2 AND is_system_role = FALSE AND description LIKE $3',
      [roleId, propertyId, descPrefix]
    );
  }
}

const SELLABLE_READY_ROOM_STATUSES = new Set([
  'VACANT_CLEAN',
  'READY',
  'VACANT',
  'INSPECTED',
  'CLEAN',
  'AVAILABLE'
]);

function isSellableReadyRoomStatus(status) {
  if (typeof status !== 'string') return false;
  const normalized = status.trim().toUpperCase();
  if (!normalized) return false;
  return SELLABLE_READY_ROOM_STATUSES.has(normalized);
}

/**
 * Builds the exact idempotency_keys cache keys produced by production routes for a tracked header key.
 */
function buildTrackedIdempotencyCacheKeys(propertyId, rawHeaderKeys = []) {
  const keys = new Set();
  const propNum = Number(propertyId);
  const list = Array.isArray(rawHeaderKeys) ? rawHeaderKeys : [rawHeaderKeys];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    keys.add(trimmed);
    if (Number.isInteger(propNum) && propNum > 0) {
      const digest = crypto.createHash('sha256').update(item, 'utf8').digest('hex');
      keys.add(`leg-b1:${propNum}:${digest}`);
    }
  }
  return Array.from(keys);
}

const FIXTURE_PROPERTY_CODE_MAX_LENGTH = 6;
const FIXTURE_ROOM_NUMBER_MAX_LENGTH = 10;

/**
 * Generates a 5-character uppercase alphanumeric shortCode ([A-Z0-9]{5}) so that:
 * - propertyCode = `F${shortCode}` is always 6 chars (<= properties.property_code VARCHAR(6))
 * - roomNum = `F${shortCode}-${i}` is always 8..9 chars (<= rooms.room_number VARCHAR(10))
 */
function generateFixtureShortCode(runId = '', attempt = 0, entropy = '') {
  const cleanAlphaNum = String(runId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const runSuffix = (cleanAlphaNum.slice(-2) || 'FX').padStart(2, 'X');
  const rawEntropy =
    typeof entropy === 'string' && entropy.trim()
      ? entropy.trim()
      : crypto.randomBytes(4).toString('hex');
  const digestInput = `${runId}|${attempt}|${rawEntropy}`;
  const digestNum = crypto.createHash('sha256').update(digestInput, 'utf8').digest().readUInt32BE(0);
  const randPart = digestNum.toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '0').padStart(6, '0').slice(-3);
  return `${runSuffix}${randPart}`.slice(0, 5);
}

function generateFixturePropertyCode(runId = '', attempt = 0, entropy = '') {
  const shortCode = generateFixtureShortCode(runId, attempt, entropy);
  const propertyCode = `F${shortCode}`;
  if (propertyCode.length > FIXTURE_PROPERTY_CODE_MAX_LENGTH) {
    throw createFixtureError(
      'FIXTURE_PROPERTY_CODE_LENGTH_OVERFLOW',
      `Generated property_code "${propertyCode}" exceeds VARCHAR(${FIXTURE_PROPERTY_CODE_MAX_LENGTH})`
    );
  }
  return { shortCode, propertyCode };
}

async function createCanonicalMultiRoomFixture(poolOrClient, options = {}) {
  const runId = String(options.runId || `BC-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
  const roomCount = Number(options.roomCount ?? 3);
  const baseRate = Number(options.baseRate ?? 120000);
  const startOffset = Number(options.startOffset ?? 20);
  const endOffset = Number(options.endOffset ?? 300);
  const maxPropertyCodeAttempts = Math.min(Math.max(Number(options.maxPropertyCodeAttempts ?? 5), 1), 10);

  if (!Number.isInteger(roomCount) || roomCount < 3 || roomCount > 99) {
    throw createFixtureError(
      'ROOM_FIXTURE_INVALID_COUNT',
      'Canonical multi-room fixture requires an integer roomCount between 3 and 99'
    );
  }

  return withAtomicFixtureTransaction(poolOrClient, options, async (client) => {
    let selectedShortCode = null;
    let selectedPropertyCode = null;

    for (let attempt = 0; attempt < maxPropertyCodeAttempts; attempt += 1) {
      const customEntropy =
        typeof options.entropyGenerator === 'function'
          ? String(options.entropyGenerator(attempt) || '')
          : '';
      const candidate = generateFixturePropertyCode(runId, attempt, customEntropy);
      const existingProp = await client.query(
        'SELECT id FROM properties WHERE UPPER(TRIM(property_code)) = $1 LIMIT 1',
        [candidate.propertyCode]
      );
      if (!existingProp?.rows || existingProp.rows.length === 0) {
        selectedShortCode = candidate.shortCode;
        selectedPropertyCode = candidate.propertyCode;
        break;
      }
    }

    if (!selectedShortCode || !selectedPropertyCode) {
      throw createFixtureError(
        'FIXTURE_PROPERTY_CODE_COLLISION_EXHAUSTED',
        `Failed to allocate unique 6-char property_code within ${maxPropertyCodeAttempts} bounded attempts for runId="${runId}"`,
        { maxPropertyCodeAttempts, runId }
      );
    }

    const shortCode = selectedShortCode;
    const propertyCode = selectedPropertyCode;
    const propertyName = `Fixture Property ${runId}`.slice(0, 140);
    const roomCategoryCode = `CAT-${shortCode}`.slice(0, 16);
    const roomCategoryName = `Fixture Category ${shortCode}`.slice(0, 90);
    const roomTypeCode = `RT-${shortCode}`.slice(0, 20);
    const roomTypeName = `FixtureType ${runId}`.slice(0, 90);
    const ratePlanCode = `BAR-${shortCode}`.slice(0, 24);
    const ratePlanName = `Best Available ${shortCode}`.slice(0, 100);

    const propRes = await client.query(
      `INSERT INTO properties (name, property_code, timezone, currency, address, is_active)
       VALUES ($1, $2, 'Asia/Jakarta', 'IDR', 'Canonical multi-room test fixture', TRUE)
       RETURNING id`,
      [propertyName, propertyCode]
    );
    const propertyId = Number(propRes.rows[0].id);

    await triggerStepHookIfConfigured('after_property', { propertyId, propertyCode, shortCode }, options);

    await client.query(
      `INSERT INTO property_pricing_settings (
         property_id, tax_percent, service_charge_percent, prices_include_tax, prices_include_service
       ) VALUES ($1, 0, 0, FALSE, FALSE)
       ON CONFLICT (property_id) DO UPDATE SET
         tax_percent = 0,
         service_charge_percent = 0,
         prices_include_tax = FALSE,
         prices_include_service = FALSE`,
      [propertyId]
    );

    const catRes = await client.query(
      `INSERT INTO room_categories (property_id, code, name, is_active)
       VALUES ($1, $2, $3, TRUE)
       RETURNING id`,
      [propertyId, roomCategoryCode, roomCategoryName]
    );
    const roomCategoryId = Number(catRes.rows[0].id);

    const rtRes = await client.query(
      `INSERT INTO room_types (
         property_id, room_category_id, code, name, base_rate, capacity, is_active
       ) VALUES ($1, $2, $3, $4, $5, 2, TRUE)
       RETURNING id`,
      [propertyId, roomCategoryId, roomTypeCode, roomTypeName, baseRate]
    );
    const roomTypeId = Number(rtRes.rows[0].id);

    await triggerStepHookIfConfigured('after_room_type', { propertyId, roomCategoryId, roomTypeId }, options);

    const rpRes = await client.query(
      `INSERT INTO rate_plans (
         property_id, room_type_id, code, name, base_rate, is_active, is_archived
       ) VALUES ($1, $2, $3, $4, $5, TRUE, FALSE)
       RETURNING id`,
      [propertyId, roomTypeId, ratePlanCode, ratePlanName, baseRate]
    );
    const ratePlanId = Number(rpRes.rows[0].id);

    const roomIds = [];
    for (let i = 1; i <= roomCount; i += 1) {
      const roomNum = `F${shortCode}-${i}`;
      if (roomNum.length > FIXTURE_ROOM_NUMBER_MAX_LENGTH) {
        throw createFixtureError(
          'FIXTURE_ROOM_NUMBER_LENGTH_OVERFLOW',
          `Generated room_number "${roomNum}" exceeds VARCHAR(${FIXTURE_ROOM_NUMBER_MAX_LENGTH})`
        );
      }
      const roomInsert = await client.query(
        `INSERT INTO rooms (property_id, room_type_id, room_number, name, status, is_active)
         VALUES ($1, $2, $3, $4, 'VACANT_CLEAN', TRUE)
         RETURNING id`,
        [propertyId, roomTypeId, roomNum, roomTypeName]
      );
      roomIds.push(Number(roomInsert.rows[0].id));
    }

    await triggerStepHookIfConfigured(
      'after_rooms',
      { propertyId, roomCategoryId, roomTypeId, ratePlanId, roomIds: [...roomIds] },
      options
    );

    await client.query(
      `INSERT INTO availability_dates (room_type_id, room_type, date, total_rooms, reserved_qty)
       SELECT $1, $2, ((NOW() AT TIME ZONE 'Asia/Jakarta')::date + day_offset), $3, 0
       FROM generate_series($4::int, $5::int) AS day_offset`,
      [roomTypeId, roomTypeName, roomCount, startOffset, endOffset]
    );

    return {
      runId,
      shortCode,
      propertyCode,
      propertyId,
      roomCategoryId,
      roomTypeId,
      roomTypeName,
      ratePlanId,
      roomIds,
      roomCount,
      startOffset,
      endOffset,
      trackedIdempotencyKeys: []
    };
  });
}

async function cleanupCanonicalMultiRoomFixture(poolOrClient, roomFixture, options = {}) {
  if (!roomFixture || !roomFixture.propertyId) return;
  const propertyId = Number(roomFixture.propertyId);
  const roomTypeId = Number(roomFixture.roomTypeId || 0);
  const roomIds = Array.isArray(roomFixture.roomIds) ? roomFixture.roomIds.map(Number).filter((n) => n > 0) : [];
  const rawIdempotencyKeys = [
    ...(Array.isArray(roomFixture.trackedIdempotencyKeys) ? roomFixture.trackedIdempotencyKeys : []),
    ...(Array.isArray(options.idempotencyKeys) ? options.idempotencyKeys : [])
  ];
  const exactCacheKeys = buildTrackedIdempotencyCacheKeys(propertyId, rawIdempotencyKeys);

  return withAtomicFixtureTransaction(poolOrClient, options, async (client) => {
    await client.query(
      `DELETE FROM transaction_attachments
       WHERE property_id = $1
          OR transaction_id IN (SELECT id FROM transactions WHERE property_id = $1)`,
      [propertyId]
    );
    await client.query(
      `DELETE FROM transaction_lines
       WHERE transaction_id IN (SELECT id FROM transactions WHERE property_id = $1)`,
      [propertyId]
    );
    await client.query('DELETE FROM transactions WHERE property_id = $1', [propertyId]);
    await client.query('DELETE FROM transaction_daily_sequences WHERE property_id = $1', [propertyId]);
    await client.query('DELETE FROM identity_custody WHERE property_id = $1', [propertyId]);
    await client.query('DELETE FROM identity_document_uploads WHERE property_id = $1', [propertyId]);
    await client.query('DELETE FROM booking_create_requests WHERE property_id = $1', [propertyId]);
    if (exactCacheKeys.length > 0) {
      await client.query('DELETE FROM idempotency_keys WHERE key = ANY($1::text[])', [exactCacheKeys]);
    }
    await client.query('DELETE FROM audit_logs WHERE property_id = $1', [propertyId]);

    if (roomTypeId > 0) {
      await client.query('DELETE FROM availability_locks WHERE room_type_id = $1', [roomTypeId]);
      await client.query('DELETE FROM availability_dates WHERE room_type_id = $1', [roomTypeId]);
    }
    if (roomIds.length > 0) {
      await client.query('DELETE FROM room_operational_blocks WHERE room_id = ANY($1::int[])', [roomIds]);
      await client.query('DELETE FROM housekeeping_tasks WHERE room_id = ANY($1::int[])', [roomIds]);
      await client.query('DELETE FROM rooms WHERE id = ANY($1::int[]) AND property_id = $2', [roomIds, propertyId]);
    }
    if (Number(roomFixture.ratePlanId) > 0) {
      await client.query('DELETE FROM rate_plans WHERE id = $1 AND property_id = $2', [
        Number(roomFixture.ratePlanId),
        propertyId
      ]);
    }
    if (roomTypeId > 0) {
      await client.query('DELETE FROM room_types WHERE id = $1 AND property_id = $2', [roomTypeId, propertyId]);
    }
    if (Number(roomFixture.roomCategoryId) > 0) {
      await client.query('DELETE FROM room_categories WHERE id = $1 AND property_id = $2', [
        Number(roomFixture.roomCategoryId),
        propertyId
      ]);
    }
    await client.query('DELETE FROM property_pricing_settings WHERE property_id = $1', [propertyId]);
    await client.query('DELETE FROM properties WHERE id = $1', [propertyId]);
  });
}

function createSyntheticPngEvidenceFile(filename = 'synthetic-checkout-receipt.png') {
  const buffer = Buffer.from(SYNTHETIC_PNG_BASE64, 'base64');
  return {
    buffer,
    mimetype: 'image/png',
    originalname: filename,
    size: buffer.length
  };
}

async function settleCollectibleFolioForCheckout(pool, options = {}) {
  const reservationId = Number(options.reservationId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    throw createFixtureError('SETTLEMENT_RESERVATION_REQUIRED', `Invalid reservationId=${options.reservationId}`);
  }

  const resQuery = await pool.query(
    `SELECT r.id, r.booking_id, r.total_price, r.amount_paid, r.applied_deposit,
            r.remaining_balance, r.payment_status,
            b.property_id, COALESCE(b.payment_responsibility, 'HOTEL_COLLECT') AS payment_responsibility
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1`,
    [reservationId]
  );
  const resRow = resQuery?.rows?.[0];
  if (!resRow) {
    throw createFixtureError('SETTLEMENT_RESERVATION_NOT_FOUND', `Reservation ${reservationId} not found`);
  }

  const propertyId = Number(options.propertyId || resRow.property_id);
  const responsibility = String(resRow.payment_responsibility || 'HOTEL_COLLECT').trim().toUpperCase();

  const calculateCollectible =
    options.calculateCollectibleFn ||
    require('../dist/domains/stayCharges/stayChargesService').calculateHotelCollectibleBalance;

  const collectible = await calculateCollectible(pool, reservationId, propertyId, responsibility);
  const remainingCollectible = Math.round(Number(collectible?.hotel_collectible_remaining_balance ?? 0));

  if (remainingCollectible <= 0) {
    return {
      settled: false,
      amount: 0,
      reservationId,
      propertyId,
      collectible
    };
  }

  const createPayment =
    options.createPaymentFn ||
    require('../dist/domains/payments/paymentDomainService').createPaymentCore;

  const actor = options.actor || {};
  const correlationId =
    options.correlationId || `FX-SETTLE-${reservationId}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
  const file = createSyntheticPngEvidenceFile(`fixture-settlement-${reservationId}.png`);

  const paymentResult = await createPayment(pool, {
    propertyId,
    reservationId,
    amount: remainingCollectible,
    paymentMethod: options.paymentMethod || 'CASH',
    transactionType: 'PAYMENT',
    requireEvidence: true,
    recalculateFromFolio: true,
    file,
    evidenceType: 'CASH_RECEIPT',
    evidenceNote: 'Fixture checkout collectible settlement',
    actorUserId: actor.userId ? String(actor.userId) : null,
    actorNameSnapshot: actor.fullName || 'Fixture Super Admin',
    actorRoleSnapshot: actor.roleName || 'Super Admin',
    correlationId
  });

  const record = {
    settled: true,
    amount: remainingCollectible,
    reservationId,
    propertyId,
    paymentId: paymentResult?.payment?.id ? Number(paymentResult.payment.id) : null,
    evidenceId: paymentResult?.evidence?.id ? Number(paymentResult.evidence.id) : null,
    storageKey: paymentResult?.evidence?.storage_key || paymentResult?.evidence?.storageKey || null,
    correlationId
  };

  if (Array.isArray(options.paymentTracker)) {
    options.paymentTracker.push(record);
  } else if (options.paymentTracker && typeof options.paymentTracker === 'object') {
    if (Array.isArray(options.paymentTracker.records)) {
      options.paymentTracker.records.push(record);
    }
    if (record.storageKey && Array.isArray(options.paymentTracker.evidenceFilePaths)) {
      options.paymentTracker.evidenceFilePaths.push(record.storageKey);
    }
    if (record.evidenceId && Array.isArray(options.paymentTracker.evidenceIds)) {
      options.paymentTracker.evidenceIds.push(record.evidenceId);
    }
    if (record.paymentId && Array.isArray(options.paymentTracker.paymentTransactionIds)) {
      options.paymentTracker.paymentTransactionIds.push(record.paymentId);
    }
    if (record.correlationId && Array.isArray(options.paymentTracker.auditRecordIds)) {
      options.paymentTracker.auditRecordIds.push(record.correlationId);
    }
  }

  return record;
}

async function captureBaselineGuestFloor(poolOrClient) {
  const res = await poolOrClient.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM guests');
  return Number(res?.rows?.[0]?.max_id || 0);
}

async function captureBaselineCustodyFloor(poolOrClient) {
  const res = await poolOrClient.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM identity_custody');
  return Number(res?.rows?.[0]?.max_id || 0);
}

function ensurePositiveCheckinTrackerState(paymentTracker) {
  if (!paymentTracker || typeof paymentTracker !== 'object' || Array.isArray(paymentTracker)) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_TRACKER_REQUIRED',
      'A valid paymentTracker object is required to track positive check-in/checkout fixture artifacts'
    );
  }
  const arrayKeys = [
    'records',
    'evidenceFilePaths',
    'pendingEvidenceStorageKeys',
    'plannedEvidenceStorageKeys',
    'committedStorageKeys',
    'rolledBackReservationIds',
    'rolledBackStorageKeys',
    'evidenceIds',
    'paymentTransactionIds',
    'auditRecordIds',
    'identityStorageKeys',
    'pendingIdentityStorageKeys',
    'identityUploadIds',
    'identityDocumentRecords',
    'custodyIds',
    'custodyRecords',
    'ownedGuestIds',
    'ownedGuestNames',
    'precheckinGateReports',
    'checkoutPreparationReports'
  ];
  for (const key of arrayKeys) {
    if (!Array.isArray(paymentTracker[key])) {
      paymentTracker[key] = [];
    }
  }
  return paymentTracker;
}

function addUniqueTrackerItem(list, value) {
  if (!Array.isArray(list) || value === null || value === undefined || value === '') return;
  if (!list.includes(value)) {
    list.push(value);
  }
}

/**
 * R4 Positive Check-In Preparation Helper:
 * Satisfies all 7 authoritative pre-checkin gates on a run-owned reservation:
 * 1. Canonical PRIMARY_GUEST full_name (run-owned; never mutates baseline or reused guests).
 * 2. Canonical PRIMARY_GUEST phone (synthetic non-PII).
 * 3. Canonical PRIMARY_GUEST identity_storage_key + has_valid_identity = TRUE via persistIdentityDocument +
 *    createPendingIdentityDocumentUpload + confirmVerifiedIdentity.
 * 4. Authoritative remaining balance <= 0.01 via settleCollectibleFolioForCheckout (createPaymentCore).
 * 5. Active payment_evidences PNG via settleCollectibleFolioForCheckout.
 * 6. Active ROOM_RESERVATION identity_custody HELD via holdIdentity.
 * 7. Canonical physical room readiness (VACANT_CLEAN) + evaluatePreCheckinEligibility verification
 *    asserting all 7 flags === true and missing.length === 0.
 */
async function prepareReservationForPositiveCheckin(pool, options = {}) {
  if (options.negativeScenario === true || options.expectNegativeCheckin === true) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_HELPER_FORBIDDEN_ON_NEGATIVE_SCENARIO',
      'Refusing to run positive check-in preparation helper on a negative check-in test scenario'
    );
  }

  const reservationId = Number(options.reservationId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_RESERVATION_REQUIRED',
      `prepareReservationForPositiveCheckin requires a positive integer reservationId (got ${options.reservationId})`
    );
  }

  if (
    options.baselineMaxGuestId === undefined ||
    options.baselineMaxGuestId === null ||
    !Number.isInteger(Number(options.baselineMaxGuestId)) ||
    Number(options.baselineMaxGuestId) < 0
  ) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_GUEST_FLOOR_REQUIRED',
      'prepareReservationForPositiveCheckin requires a non-negative integer baselineMaxGuestId protection floor'
    );
  }
  const baselineMaxGuestId = Number(options.baselineMaxGuestId);
  const baselineMaxCustodyId =
    options.baselineMaxCustodyId !== undefined && options.baselineMaxCustodyId !== null
      ? Number(options.baselineMaxCustodyId)
      : 0;

  const actor = options.actor;
  const actorUserId = Number(actor?.userId || actor?.id || 0);
  if (!Number.isInteger(actorUserId) || actorUserId <= 0) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_ACTOR_REQUIRED',
      'prepareReservationForPositiveCheckin requires a valid operational actor with userId > 0'
    );
  }

  const tracker = ensurePositiveCheckinTrackerState(options.paymentTracker);
  const runPrefix = String(options.runPrefix || options.runId || 'FX-R4').trim() || 'FX-R4';
  const services = options.services || {};

  const resQuery = await pool.query(
    `SELECT r.id, r.booking_id, r.room_id, r.guest_name, r.guest_phone,
            r.status, r.stay_status,
            b.property_id
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1`,
    [reservationId]
  );
  const resRow = resQuery?.rows?.[0];
  if (!resRow) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_RESERVATION_NOT_FOUND',
      `Reservation ${reservationId} not found`
    );
  }

  const currentStatus = String(resRow.status || '').trim().toUpperCase();
  const currentStayStatus = String(resRow.stay_status || '').trim().toUpperCase();
  if (currentStatus === 'CANCELLED' || currentStayStatus === 'CANCELLED') {
    throw createFixtureError(
      'POSITIVE_CHECKIN_CANCELLED_FORBIDDEN',
      `Refusing to run positive check-in preparation on CANCELLED reservation ${reservationId}`
    );
  }

  const propertyId = Number(options.propertyId || resRow.property_id);
  if (!Number.isInteger(propertyId) || propertyId <= 0 || Number(resRow.property_id) !== propertyId) {
    throw createFixtureError(
      'POSITIVE_CHECKIN_PROPERTY_MISMATCH',
      `Reservation ${reservationId} belongs to property_id=${resRow.property_id}, expected property_id=${options.propertyId}`
    );
  }

  // 1. Inspect canonical PRIMARY_GUEST binding and enforce run-owned isolation (never mutate baseline or reused guests)
  const rgQuery = await pool.query(
    `SELECT rg.id AS reservation_guest_id, rg.guest_id,
            g.full_name, g.phone, g.identity_type, g.identity_number,
            g.identity_storage_key, g.has_valid_identity, g.created_property_id
     FROM reservation_guests rg
     JOIN guests g ON g.id = rg.guest_id
     WHERE rg.reservation_id = $1
       AND rg.role = $2
     ORDER BY rg.id ASC
     LIMIT 1`,
    [reservationId, 'PRIMARY_GUEST']
  );
  const existingRg = rgQuery?.rows?.[0] || null;

  let otherReservationCount = 0;
  if (existingRg && Number(existingRg.guest_id) > 0) {
    const otherRes = await pool.query(
      'SELECT COUNT(*)::int AS other_count FROM reservation_guests WHERE guest_id = $1 AND reservation_id <> $2',
      [Number(existingRg.guest_id), reservationId]
    );
    otherReservationCount = Number(otherRes?.rows?.[0]?.other_count || 0);
  }

  const existingIsBaseline = Boolean(existingRg && Number(existingRg.guest_id) <= baselineMaxGuestId);
  const existingWrongProperty = Boolean(existingRg && Number(existingRg.created_property_id) !== propertyId);
  const existingIsReused = Boolean(existingRg && otherReservationCount > 0);

  if (existingRg && !existingIsBaseline && !existingWrongProperty) {
    addUniqueTrackerItem(tracker.ownedGuestIds, Number(existingRg.guest_id));
    if (existingRg.full_name && String(existingRg.full_name).trim()) {
      addUniqueTrackerItem(tracker.ownedGuestNames, String(existingRg.full_name).trim());
    }
  }

  let targetGuest = null;
  let guestOwnershipDecision = 'EXISTING_RUN_OWNED_EXCLUSIVE';

  if (!existingRg || existingIsBaseline || existingWrongProperty || existingIsReused) {
    guestOwnershipDecision = !existingRg
      ? 'CREATED_MISSING_PRIMARY_GUEST'
      : existingIsBaseline
        ? 'REPLACED_BASELINE_GUEST_BINDING'
        : existingWrongProperty
          ? 'REPLACED_CROSS_PROPERTY_GUEST_BINDING'
          : 'REPLACED_REUSED_GUEST_BINDING';

    const syntheticFullName = `${runPrefix} Checkin Guest ${reservationId}`.slice(0, 120);
    const syntheticPhone = `0899${String(propertyId).padStart(2, '0')}${String(reservationId).padStart(6, '0')}`.slice(0, 20);
    const syntheticNik = `99${String(propertyId).padStart(4, '0')}${String(reservationId).padStart(10, '0')}`.slice(0, 16);

    addUniqueTrackerItem(tracker.ownedGuestNames, syntheticFullName);

    const insertedGuestRes = await pool.query(
      `INSERT INTO guests (
         full_name, normalized_name, phone, normalized_phone,
         identity_type, identity_number, normalized_identity_number,
         has_valid_identity, created_property_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8)
       RETURNING id, full_name, phone, identity_number, identity_storage_key, has_valid_identity, created_property_id`,
      [
        syntheticFullName,
        syntheticFullName.toLowerCase(),
        syntheticPhone,
        syntheticPhone,
        'KTP',
        syntheticNik,
        syntheticNik,
        propertyId
      ]
    );
    const insertedGuest = insertedGuestRes?.rows?.[0];
    if (!insertedGuest || Number(insertedGuest.id) <= baselineMaxGuestId) {
      throw createFixtureError(
        'POSITIVE_CHECKIN_GUEST_CREATE_INVALID',
        `Inserted run-owned guest id=${insertedGuest?.id} is not above baselineMaxGuestId=${baselineMaxGuestId}`
      );
    }

    // Record run-owned guest ownership BEFORE binding or mutating identity documents
    addUniqueTrackerItem(tracker.ownedGuestIds, Number(insertedGuest.id));
    addUniqueTrackerItem(tracker.ownedGuestNames, String(insertedGuest.full_name).trim());

    if (existingRg && Number(existingRg.reservation_guest_id) > 0) {
      await pool.query(
        `UPDATE reservation_guests
         SET guest_id = $1,
             relation_source = $2,
             is_legacy_inferred = FALSE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3 AND reservation_id = $4`,
        [Number(insertedGuest.id), 'CANONICAL_CREATE', Number(existingRg.reservation_guest_id), reservationId]
      );
    } else {
      await pool.query(
        `INSERT INTO reservation_guests (
           reservation_id, guest_id, role, is_staying, identity_verified, relation_source, is_legacy_inferred
         ) VALUES ($1, $2, $3, TRUE, FALSE, $4, FALSE)`,
        [reservationId, Number(insertedGuest.id), 'PRIMARY_GUEST', 'CANONICAL_CREATE']
      );
    }
    targetGuest = insertedGuest;
  } else {
    targetGuest = {
      id: Number(existingRg.guest_id),
      full_name: existingRg.full_name,
      phone: existingRg.phone,
      identity_number: existingRg.identity_number,
      identity_storage_key: existingRg.identity_storage_key,
      has_valid_identity: existingRg.has_valid_identity,
      created_property_id: existingRg.created_property_id
    };
  }

  if (Number(targetGuest.id) <= baselineMaxGuestId) {
    throw createFixtureError(
      'BASELINE_GUEST_MUTATION_FORBIDDEN',
      `Refusing to mutate baseline guest id=${targetGuest.id} (baselineMaxGuestId=${baselineMaxGuestId})`
    );
  }

  // Record ownership before identity upload/confirmation
  addUniqueTrackerItem(tracker.ownedGuestIds, Number(targetGuest.id));
  if (targetGuest.full_name && String(targetGuest.full_name).trim()) {
    addUniqueTrackerItem(tracker.ownedGuestNames, String(targetGuest.full_name).trim());
  }

  // 2. Canonical Identity Document (identity_storage_key + has_valid_identity = TRUE)
  const persistIdentityDocumentFn =
    services.persistIdentityDocumentFn ||
    require('../dist/domains/identity/identityDocumentStorageService').persistIdentityDocument;
  const createPendingIdentityDocumentUploadFn =
    services.createPendingIdentityDocumentUploadFn ||
    require('../dist/domains/identity/identityDocumentUploadService').createPendingIdentityDocumentUpload;
  const confirmVerifiedIdentityFn =
    services.confirmVerifiedIdentityFn ||
    require('../dist/domains/identity/identityDocumentUploadService').confirmVerifiedIdentity;

  const cleanName =
    (typeof targetGuest.full_name === 'string' && targetGuest.full_name.trim()) ||
    `${runPrefix} Checkin Guest ${reservationId}`;
  const cleanPhone =
    (typeof targetGuest.phone === 'string' && targetGuest.phone.trim()) ||
    `0899${String(propertyId).padStart(2, '0')}${String(reservationId).padStart(6, '0')}`;
  const existingDigitsNik = String(targetGuest.identity_number || '').replace(/\D/g, '');
  const cleanNik =
    existingDigitsNik.length === 16
      ? existingDigitsNik
      : `99${String(propertyId).padStart(4, '0')}${String(targetGuest.id).padStart(10, '0')}`.slice(0, 16);

  addUniqueTrackerItem(tracker.ownedGuestNames, cleanName);

  let identityStorageKey =
    typeof targetGuest.identity_storage_key === 'string' && targetGuest.identity_storage_key.trim()
      ? targetGuest.identity_storage_key.trim()
      : null;
  let documentUploadId = null;

  if (!identityStorageKey || targetGuest.has_valid_identity !== true) {
    const pngFile = createSyntheticPngEvidenceFile(`fixture-identity-guest-${targetGuest.id}.png`);
    const persistResult = await persistIdentityDocumentFn({
      propertyId,
      buffer: pngFile.buffer,
      mimeType: pngFile.mimetype,
      originalFilename: pngFile.originalname
    });
    identityStorageKey = String(persistResult.storageKey || '').trim();
    if (!identityStorageKey) {
      throw createFixtureError(
        'POSITIVE_CHECKIN_IDENTITY_STORAGE_KEY_MISSING',
        `persistIdentityDocument returned empty storageKey for guest ${targetGuest.id}`
      );
    }

    // Track storage key immediately upon persistence before DB receipt/confirmation
    addUniqueTrackerItem(tracker.identityStorageKeys, identityStorageKey);
    tracker.identityDocumentRecords.push({
      reservationId,
      guestId: Number(targetGuest.id),
      propertyId,
      storageKey: identityStorageKey,
      documentUploadId: null
    });

    const pendingUpload = await createPendingIdentityDocumentUploadFn(pool, {
      propertyId,
      uploadedByUserId: actorUserId,
      persistResult
    });
    documentUploadId = String(pendingUpload?.documentUploadId || '').trim();
    if (!documentUploadId) {
      throw createFixtureError(
        'POSITIVE_CHECKIN_IDENTITY_UPLOAD_ID_MISSING',
        `createPendingIdentityDocumentUpload returned empty documentUploadId for guest ${targetGuest.id}`
      );
    }
    addUniqueTrackerItem(tracker.identityUploadIds, documentUploadId);
    const lastDocRec = tracker.identityDocumentRecords[tracker.identityDocumentRecords.length - 1];
    if (lastDocRec && lastDocRec.storageKey === identityStorageKey) {
      lastDocRec.documentUploadId = documentUploadId;
    }

    await confirmVerifiedIdentityFn(pool, {
      document_upload_id: documentUploadId,
      property_id: propertyId,
      actor_user_id: actorUserId,
      is_platform_super_admin: true,
      guest_id: Number(targetGuest.id),
      name: cleanName,
      phone: cleanPhone,
      nik: cleanNik,
      identity_type: 'KTP',
      context: 'CRM_EDIT'
    });
  } else {
    addUniqueTrackerItem(tracker.identityStorageKeys, identityStorageKey);
  }

  await triggerStepHookIfConfigured(
    'after_identity_document',
    { reservationId, propertyId, guestId: Number(targetGuest.id), identityStorageKey, documentUploadId },
    options
  );

  // 3. Authoritative Payment & Payment Evidence
  const settleFn = services.settleCollectibleFolioForCheckoutFn || settleCollectibleFolioForCheckout;
  const settlement = await settleFn(pool, {
    reservationId,
    propertyId,
    actor,
    paymentTracker: tracker
  });

  await triggerStepHookIfConfigured(
    'after_settlement',
    { reservationId, propertyId, guestId: Number(targetGuest.id), settlement },
    options
  );

  // 4. Guarantee via production holdIdentity (scope: ROOM_RESERVATION)
  const holdIdentityFn =
    services.holdIdentityFn ||
    require('../dist/domains/identity/identityCustodyService').holdIdentity;

  const existingCustodyRes = await pool.query(
    `SELECT id, property_id, reservation_id, status, scope
     FROM identity_custody
     WHERE property_id = $1
       AND reservation_id = $2
       AND status = $3
     ORDER BY id DESC`,
    [propertyId, reservationId, 'HELD']
  );
  const existingHeldRoomCustody = (existingCustodyRes?.rows || []).find(
    (r) => String(r.scope || 'ROOM_RESERVATION').trim().toUpperCase() === 'ROOM_RESERVATION'
  );

  let custodyId = null;
  if (existingHeldRoomCustody) {
    if (Number(existingHeldRoomCustody.id) <= baselineMaxCustodyId) {
      throw createFixtureError(
        'BASELINE_CUSTODY_MUTATION_FORBIDDEN',
        `Refusing to use or mutate baseline identity_custody id=${existingHeldRoomCustody.id} (baselineMaxCustodyId=${baselineMaxCustodyId})`
      );
    }
    custodyId = Number(existingHeldRoomCustody.id);
    addUniqueTrackerItem(tracker.custodyIds, custodyId);
  } else {
    const holderName = `Synthetic Holder ${runPrefix}-${reservationId}`.slice(0, 100);
    const maskedDocNum = `SYNTH-KTP-${String(reservationId).padStart(6, '0')}`;
    const custodyActor = {
      userId: String(actorUserId),
      name: String(actor.fullName || actor.name || 'Fixture Super Admin'),
      role: String(actor.roleName || actor.role || 'Super Admin')
    };
    const held = await holdIdentityFn(pool, {
      propertyId,
      reservationId,
      documentType: 'KTP',
      documentHolderName: holderName,
      documentNumberMasked: maskedDocNum,
      holdNote: 'Fixture positive check-in guarantee',
      scope: 'ROOM_RESERVATION',
      actor: custodyActor
    });
    if (!held || !Number.isInteger(Number(held.id)) || Number(held.id) <= baselineMaxCustodyId) {
      throw createFixtureError(
        'POSITIVE_CHECKIN_CUSTODY_INVALID',
        `holdIdentity returned invalid or baseline custody id=${held?.id} (baselineMaxCustodyId=${baselineMaxCustodyId})`
      );
    }
    if (
      String(held.status || '').toUpperCase() !== 'HELD' ||
      String(held.scope || 'ROOM_RESERVATION').toUpperCase() !== 'ROOM_RESERVATION' ||
      Number(held.property_id) !== propertyId ||
      Number(held.reservation_id) !== reservationId
    ) {
      throw createFixtureError(
        'POSITIVE_CHECKIN_CUSTODY_CONTRACT_MISMATCH',
        `holdIdentity result did not match expected HELD ROOM_RESERVATION contract for reservation ${reservationId}`
      );
    }
    custodyId = Number(held.id);
    addUniqueTrackerItem(tracker.custodyIds, custodyId);
    tracker.custodyRecords.push({
      custodyId,
      reservationId,
      propertyId,
      scope: 'ROOM_RESERVATION',
      status: 'HELD'
    });
  }

  await triggerStepHookIfConfigured(
    'after_hold_identity',
    { reservationId, propertyId, guestId: Number(targetGuest.id), custodyId },
    options
  );

  // 5. Canonical Room Readiness
  const roomId = Number(resRow.room_id || 0);
  if (roomId > 0 && currentStatus !== 'CHECKED_IN' && currentStayStatus !== 'IN_HOUSE') {
    const roomQuery = await pool.query(
      'SELECT id, status, property_id FROM rooms WHERE id = $1 AND property_id = $2',
      [roomId, propertyId]
    );
    const roomRow = roomQuery?.rows?.[0];
    if (roomRow && !isSellableReadyRoomStatus(roomRow.status)) {
      await pool.query(
        'UPDATE rooms SET status = $1 WHERE id = $2 AND property_id = $3',
        ['VACANT_CLEAN', roomId, propertyId]
      );
    }
  }

  // 6. Authoritative 7-Gate Pre-Checkin Eligibility Evaluation
  const evaluatePreCheckinEligibilityFn =
    services.evaluatePreCheckinEligibilityFn ||
    require('../dist/domains/checkin/checkinGateService').evaluatePreCheckinEligibility;

  const eligibility = await evaluatePreCheckinEligibilityFn(pool, propertyId, reservationId);
  const gates = {
    guest_name_ok: Boolean(eligibility?.guest_name_ok === true),
    guest_phone_ok: Boolean(eligibility?.guest_phone_ok === true),
    identity_ok: Boolean(eligibility?.identity_ok === true),
    payment_ok: Boolean(eligibility?.payment_ok === true),
    payment_evidence_ok: Boolean(eligibility?.payment_evidence_ok === true),
    guarantee_ok: Boolean(eligibility?.guarantee_ok === true),
    room_ready_ok: Boolean(eligibility?.room_ready_ok === true)
  };
  const missingCodes = Array.isArray(eligibility?.missing)
    ? eligibility.missing.map((m) => String(m?.code || m))
    : ['MISSING_ARRAY_INVALID'];
  const allSevenFlagsTrue = Object.values(gates).every((flag) => flag === true);
  const isEligible = Boolean(eligibility?.eligible === true) && allSevenFlagsTrue && missingCodes.length === 0;

  const gateReport = {
    reservationId,
    propertyId,
    guestId: Number(targetGuest.id),
    guestOwnershipDecision,
    custodyId,
    eligible: isEligible,
    gates,
    missingCodes
  };
  tracker.precheckinGateReports.push(gateReport);

  if (!isEligible) {
    throw createFixtureError(
      'PRECHECKIN_SEVEN_GATES_NOT_SATISFIED',
      `Reservation ${reservationId} failed pre-checkin 7-gate verification: eligible=${Boolean(eligibility?.eligible)}, gates=${JSON.stringify(gates)}, missing=[${missingCodes.join(', ')}]`,
      { gateReport }
    );
  }

  if (!options.silent) console.log(`[R4_PRECHECKIN_GATE_OK] ${JSON.stringify(gateReport)}`);
  return gateReport;
}

/**
 * R4 Positive Checkout Preparation Helper:
 * 1. Returns any HELD ROOM_RESERVATION identity_custody for (propertyId, reservationId) via production
 *    returnIdentity and verifies status === 'RETURNED' (never deletes custody rows to bypass checkout gate,
 *    and never touches baseline custody rows with id <= baselineMaxCustodyId).
 * 2. Settles any remaining folio collectible balance (such as charges added by extend) via
 *    settleCollectibleFolioForCheckout.
 */
async function prepareReservationForPositiveCheckout(pool, options = {}) {
  if (options.negativeScenario === true) {
    throw createFixtureError(
      'POSITIVE_CHECKOUT_HELPER_FORBIDDEN_ON_NEGATIVE_SCENARIO',
      'Refusing to run positive checkout preparation helper on a negative checkout test scenario'
    );
  }

  const reservationId = Number(options.reservationId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    throw createFixtureError(
      'POSITIVE_CHECKOUT_RESERVATION_REQUIRED',
      `prepareReservationForPositiveCheckout requires a positive integer reservationId (got ${options.reservationId})`
    );
  }

  const baselineMaxCustodyId =
    options.baselineMaxCustodyId !== undefined && options.baselineMaxCustodyId !== null
      ? Number(options.baselineMaxCustodyId)
      : 0;
  if (!Number.isInteger(baselineMaxCustodyId) || baselineMaxCustodyId < 0) {
    throw createFixtureError(
      'POSITIVE_CHECKOUT_CUSTODY_FLOOR_INVALID',
      `Invalid baselineMaxCustodyId=${options.baselineMaxCustodyId}`
    );
  }

  const actor = options.actor;
  const actorUserId = Number(actor?.userId || actor?.id || 0);
  if (!Number.isInteger(actorUserId) || actorUserId <= 0) {
    throw createFixtureError(
      'POSITIVE_CHECKOUT_ACTOR_REQUIRED',
      'prepareReservationForPositiveCheckout requires a valid operational actor with userId > 0'
    );
  }

  const tracker = ensurePositiveCheckinTrackerState(options.paymentTracker);
  const services = options.services || {};

  const resQuery = await pool.query(
    `SELECT r.id, r.booking_id, r.status, r.stay_status, b.property_id
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1`,
    [reservationId]
  );
  const resRow = resQuery?.rows?.[0];
  if (!resRow) {
    throw createFixtureError(
      'POSITIVE_CHECKOUT_RESERVATION_NOT_FOUND',
      `Reservation ${reservationId} not found`
    );
  }

  const propertyId = Number(options.propertyId || resRow.property_id);
  if (!Number.isInteger(propertyId) || propertyId <= 0 || Number(resRow.property_id) !== propertyId) {
    throw createFixtureError(
      'POSITIVE_CHECKOUT_PROPERTY_MISMATCH',
      `Reservation ${reservationId} belongs to property_id=${resRow.property_id}, expected property_id=${options.propertyId}`
    );
  }

  const returnIdentityFn =
    services.returnIdentityFn ||
    require('../dist/domains/identity/identityCustodyService').returnIdentity;

  const heldQuery = await pool.query(
    `SELECT id, property_id, reservation_id, status, scope
     FROM identity_custody
     WHERE property_id = $1
       AND reservation_id = $2
       AND status = $3
     ORDER BY id ASC`,
    [propertyId, reservationId, 'HELD']
  );

  const heldRoomCustodyRows = (heldQuery?.rows || []).filter(
    (r) => String(r.scope || 'ROOM_RESERVATION').trim().toUpperCase() === 'ROOM_RESERVATION'
  );

  const returnedCustodyIds = [];
  const custodyActor = {
    userId: String(actorUserId),
    name: String(actor.fullName || actor.name || 'Fixture Super Admin'),
    role: String(actor.roleName || actor.role || 'Super Admin')
  };

  for (const row of heldRoomCustodyRows) {
    const cid = Number(row.id);
    if (cid <= baselineMaxCustodyId) {
      throw createFixtureError(
        'BASELINE_CUSTODY_MUTATION_FORBIDDEN',
        `Refusing to return baseline identity_custody id=${cid} (baselineMaxCustodyId=${baselineMaxCustodyId})`
      );
    }
    const returned = await returnIdentityFn(pool, {
      propertyId,
      custodyId: cid,
      returnNote: 'Fixture positive checkout identity return',
      actor: custodyActor
    });
    if (!returned || Number(returned.id) !== cid || String(returned.status || '').toUpperCase() !== 'RETURNED') {
      throw createFixtureError(
        'POSITIVE_CHECKOUT_CUSTODY_RETURN_FAILED',
        `returnIdentity did not transition custody id=${cid} to RETURNED (got status=${returned?.status})`
      );
    }
    addUniqueTrackerItem(tracker.custodyIds, cid);
    returnedCustodyIds.push(cid);
    for (const rec of tracker.custodyRecords) {
      if (Number(rec.custodyId) === cid) {
        rec.status = 'RETURNED';
      }
    }
  }

  const settleFn = services.settleCollectibleFolioForCheckoutFn || settleCollectibleFolioForCheckout;
  const settlement = await settleFn(pool, {
    reservationId,
    propertyId,
    actor,
    paymentTracker: tracker
  });

  const checkoutReport = {
    reservationId,
    propertyId,
    returnedCustodyIds,
    settlement: {
      settled: Boolean(settlement?.settled),
      amount: Number(settlement?.amount || 0)
    }
  };
  tracker.checkoutPreparationReports.push(checkoutReport);
  if (!options.silent) console.log(`[R4_CHECKOUT_PREP_OK] ${JSON.stringify(checkoutReport)}`);
  return checkoutReport;
}


function collectTrackerStorageKeys(tracker, targetSet, filterReservationIdSet = null) {
  if (!tracker) return;
  const hasResFilter = filterReservationIdSet instanceof Set && filterReservationIdSet.size > 0;
  if (tracker instanceof Set) {
    for (const item of tracker) {
      if (typeof item === 'string' && item.trim()) targetSet.add(item.trim());
    }
    return;
  }
  if (Array.isArray(tracker)) {
    for (const item of tracker) {
      if (typeof item === 'string' && item.trim()) {
        targetSet.add(item.trim());
      } else if (item && item.storageKey) {
        if (hasResFilter && Number.isInteger(Number(item.reservationId)) && Number(item.reservationId) > 0) {
          if (!filterReservationIdSet.has(Number(item.reservationId))) continue;
        }
        targetSet.add(String(item.storageKey));
      }
    }
    return;
  }
  if (typeof tracker === 'object') {
    const excludedByOtherReservation = new Set();
    if (hasResFilter && Array.isArray(tracker.records)) {
      for (const r of tracker.records) {
        if (r && r.storageKey && Number.isInteger(Number(r.reservationId)) && Number(r.reservationId) > 0) {
          if (filterReservationIdSet.has(Number(r.reservationId))) {
            targetSet.add(String(r.storageKey));
          } else {
            excludedByOtherReservation.add(String(r.storageKey));
          }
        } else if (r && r.storageKey) {
          targetSet.add(String(r.storageKey));
        }
      }
    } else if (Array.isArray(tracker.records)) {
      for (const r of tracker.records) {
        if (r && r.storageKey) targetSet.add(String(r.storageKey));
      }
    }
    if (Array.isArray(tracker.pendingEvidenceStorageKeys)) {
      for (const p of tracker.pendingEvidenceStorageKeys) {
        if (p && !excludedByOtherReservation.has(String(p))) targetSet.add(String(p));
      }
    }
    if (Array.isArray(tracker.evidenceFilePaths)) {
      for (const p of tracker.evidenceFilePaths) {
        if (p && !excludedByOtherReservation.has(String(p))) targetSet.add(String(p));
      }
      if (hasResFilter && Array.isArray(tracker.identityDocumentRecords)) {
        for (const rec of tracker.identityDocumentRecords) {
          if (rec && rec.storageKey && Number.isInteger(Number(rec.reservationId)) && Number(rec.reservationId) > 0) {
            if (filterReservationIdSet.has(Number(rec.reservationId))) {
              targetSet.add(String(rec.storageKey));
            } else {
              excludedByOtherReservation.add(String(rec.storageKey));
            }
          } else if (rec && rec.storageKey) {
            targetSet.add(String(rec.storageKey));
          }
        }
      } else if (Array.isArray(tracker.identityDocumentRecords)) {
        for (const rec of tracker.identityDocumentRecords) {
          if (rec && rec.storageKey) targetSet.add(String(rec.storageKey));
        }
      }
      if (Array.isArray(tracker.pendingIdentityStorageKeys)) {
        for (const p of tracker.pendingIdentityStorageKeys) {
          if (p && !excludedByOtherReservation.has(String(p))) targetSet.add(String(p));
        }
      }
      if (Array.isArray(tracker.identityStorageKeys)) {
        for (const p of tracker.identityStorageKeys) {
          if (p && !excludedByOtherReservation.has(String(p))) targetSet.add(String(p));
        }
      }
    } else if (Array.isArray(tracker.identityStorageKeys) || Array.isArray(tracker.identityDocumentRecords)) {
      if (Array.isArray(tracker.identityDocumentRecords)) {
        for (const rec of tracker.identityDocumentRecords) {
          if (rec && rec.storageKey) targetSet.add(String(rec.storageKey));
        }
      }
      if (Array.isArray(tracker.identityStorageKeys)) {
        for (const p of tracker.identityStorageKeys) {
          if (p) targetSet.add(String(p));
        }
      }
      if (Array.isArray(tracker.pendingIdentityStorageKeys)) {
        for (const p of tracker.pendingIdentityStorageKeys) {
          if (p) targetSet.add(String(p));
        }
      }
    }
  }
}

function pruneTrackerStorageKeys(tracker, deletedKeys = [], failedKeys = []) {
  if (!tracker) return;
  const deletedSet = new Set(deletedKeys.map(String));
  if (Array.isArray(tracker)) {
    for (let i = tracker.length - 1; i >= 0; i -= 1) {
      const item = tracker[i];
      if (typeof item === 'string' && deletedSet.has(item.trim())) {
        tracker.splice(i, 1);
      } else if (item && item.storageKey && deletedSet.has(String(item.storageKey))) {
        item.storageKey = null;
      }
    }
    return;
  }
  if (typeof tracker === 'object') {
    if (Array.isArray(tracker.evidenceFilePaths)) {
      tracker.evidenceFilePaths = tracker.evidenceFilePaths.filter(
        (k) => !deletedSet.has(String(k))
      );
    }
    if (Array.isArray(tracker.pendingEvidenceStorageKeys)) {
      tracker.pendingEvidenceStorageKeys = tracker.pendingEvidenceStorageKeys.filter(
        (k) => !deletedSet.has(String(k)) || failedKeys.includes(String(k))
      );
    }
    if (Array.isArray(tracker.plannedEvidenceStorageKeys)) {
      tracker.plannedEvidenceStorageKeys = tracker.plannedEvidenceStorageKeys.filter(
        (k) => !deletedSet.has(String(k)) || failedKeys.includes(String(k))
      );
    }
    if (Array.isArray(tracker.committedStorageKeys)) {
      tracker.committedStorageKeys = tracker.committedStorageKeys.filter(
        (k) => !deletedSet.has(String(k)) || failedKeys.includes(String(k))
      );
    }
    if (Array.isArray(tracker.identityStorageKeys)) {
      tracker.identityStorageKeys = tracker.identityStorageKeys.filter(
        (k) => !deletedSet.has(String(k))
      );
    }
    if (Array.isArray(tracker.pendingIdentityStorageKeys)) {
      tracker.pendingIdentityStorageKeys = tracker.pendingIdentityStorageKeys.filter(
        (k) => !deletedSet.has(String(k)) || failedKeys.includes(String(k))
      );
    }
    if (Array.isArray(tracker.identityDocumentRecords)) {
      for (const rec of tracker.identityDocumentRecords) {
        if (rec && rec.storageKey && deletedSet.has(String(rec.storageKey))) {
          rec.storageKey = null;
        }
      }
    }
    if (Array.isArray(tracker.records)) {
      for (const rec of tracker.records) {
        if (rec && rec.storageKey && deletedSet.has(String(rec.storageKey))) {
          rec.storageKey = null;
        }
      }
    }
    return;
  }
}

/**
 * Promotes planned storage keys into `committedStorageKeys` ONLY after the SQL cleanup transaction has COMMITted.
 */
function markPlannedStorageKeysCommitted(paymentTracker, storageKeys = [], reservationIds = []) {
  const cleanKeys = Array.from(
    new Set(
      (Array.isArray(storageKeys) ? storageKeys : storageKeys instanceof Set ? Array.from(storageKeys) : [])
        .map((k) => String(k || '').trim())
        .filter(Boolean)
    )
  );
  const cleanResIds = new Set(
    (Array.isArray(reservationIds) ? reservationIds : [])
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0)
  );
  if (paymentTracker && typeof paymentTracker === 'object' && !Array.isArray(paymentTracker)) {
    const existingCommitted = Array.isArray(paymentTracker.committedStorageKeys)
      ? paymentTracker.committedStorageKeys
      : [];
    paymentTracker.committedStorageKeys = Array.from(new Set([...existingCommitted, ...cleanKeys]));
    const cleanSet = new Set(cleanKeys);
    if (Array.isArray(paymentTracker.plannedEvidenceStorageKeys)) {
      paymentTracker.plannedEvidenceStorageKeys = paymentTracker.plannedEvidenceStorageKeys.filter(
        (k) => !cleanSet.has(String(k))
      );
    }
    if (Array.isArray(paymentTracker.rolledBackStorageKeys)) {
      paymentTracker.rolledBackStorageKeys = paymentTracker.rolledBackStorageKeys.filter(
        (k) => !cleanSet.has(String(k))
      );
    }
    if (cleanResIds.size > 0 && Array.isArray(paymentTracker.rolledBackReservationIds)) {
      paymentTracker.rolledBackReservationIds = paymentTracker.rolledBackReservationIds.filter(
        (id) => !cleanResIds.has(Number(id))
      );
    }
  }
  return cleanKeys;
}

/**
 * Records that a SQL cleanup transaction rolled back so associated files are preserved on disk
 * and never unlinked by subsequent `finally` cleanup.
 */
function recordCleanupRollback(paymentTracker, reservationIds = [], storageKeys = []) {
  if (!paymentTracker || typeof paymentTracker !== 'object' || Array.isArray(paymentTracker)) {
    return;
  }
  const cleanResIds = Array.from(
    new Set(
      (Array.isArray(reservationIds) ? reservationIds : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    )
  );
  const resSet = cleanResIds.length > 0 ? new Set(cleanResIds) : null;
  const rolledBackKeys = new Set(
    (Array.isArray(storageKeys) ? storageKeys : [])
      .map((k) => String(k || '').trim())
      .filter(Boolean)
  );
  if (Array.isArray(paymentTracker.plannedEvidenceStorageKeys)) {
    for (const k of paymentTracker.plannedEvidenceStorageKeys) {
      if (k) rolledBackKeys.add(String(k));
    }
  }
  if (resSet) {
    collectTrackerStorageKeys(paymentTracker, rolledBackKeys, resSet);
  }
  const existingRbRes = Array.isArray(paymentTracker.rolledBackReservationIds)
    ? paymentTracker.rolledBackReservationIds
    : [];
  paymentTracker.rolledBackReservationIds = Array.from(new Set([...existingRbRes, ...cleanResIds]));

  const existingRbKeys = Array.isArray(paymentTracker.rolledBackStorageKeys)
    ? paymentTracker.rolledBackStorageKeys
    : [];
  paymentTracker.rolledBackStorageKeys = Array.from(new Set([...existingRbKeys, ...rolledBackKeys]));

  if (Array.isArray(paymentTracker.plannedEvidenceStorageKeys)) {
    paymentTracker.plannedEvidenceStorageKeys = paymentTracker.plannedEvidenceStorageKeys.filter(
      (k) => !rolledBackKeys.has(String(k))
    );
  }
  if (Array.isArray(paymentTracker.committedStorageKeys)) {
    paymentTracker.committedStorageKeys = paymentTracker.committedStorageKeys.filter(
      (k) => !rolledBackKeys.has(String(k))
    );
  }
}

/**
 * Plans run-owned evidence file storage keys BEFORE payment_evidences rows are deleted in SQL.
 * Does NOT delete files from disk and does NOT mark keys as committed; physical deletion must run only after DB COMMIT succeeds.
 */
async function planTrackedEvidenceFileDeletion(poolOrClient, reservationIds = [], paymentTracker = null, options = {}) {
  const cleanResIds = Array.isArray(reservationIds)
    ? reservationIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
    : [];
  const filterResSet = cleanResIds.length > 0 ? new Set(cleanResIds) : null;

  const storageKeys = new Set();
  collectTrackerStorageKeys(paymentTracker, storageKeys, filterResSet);
  collectTrackerStorageKeys(options.evidenceFilePaths, storageKeys, filterResSet);

  const hasQueryableClient = poolOrClient && typeof poolOrClient.query === 'function';

  if (hasQueryableClient && cleanResIds.length > 0) {
    const evRes = await poolOrClient.query(
      'SELECT storage_key FROM payment_evidences WHERE reservation_id = ANY($1::int[]) AND storage_key IS NOT NULL',
      [cleanResIds]
    );
    for (const row of evRes?.rows || []) {
      if (row.storage_key) {
        storageKeys.add(String(row.storage_key));
      }
    }
  }

  const plannedKeys = Array.from(storageKeys);
  if (paymentTracker && typeof paymentTracker === 'object' && !Array.isArray(paymentTracker)) {
    const existingPlanned = Array.isArray(paymentTracker.plannedEvidenceStorageKeys)
      ? paymentTracker.plannedEvidenceStorageKeys
      : [];
    paymentTracker.plannedEvidenceStorageKeys = Array.from(new Set([...existingPlanned, ...plannedKeys]));
    const existingPending = Array.isArray(paymentTracker.pendingEvidenceStorageKeys)
      ? paymentTracker.pendingEvidenceStorageKeys
      : [];
    paymentTracker.pendingEvidenceStorageKeys = Array.from(new Set([...existingPending, ...plannedKeys]));
    if (!Array.isArray(paymentTracker.committedStorageKeys)) {
      paymentTracker.committedStorageKeys = [];
    }
  }
  return plannedKeys;
}

/**
 * Executes physical deletion of committed run-owned evidence files AFTER DB COMMIT has succeeded.
 * - When given a tracker object directly, ONLY deletes keys in `tracker.committedStorageKeys` (never uncommitted or rolled-back keys).
 * - If any deletion fails, reports retryableStorageKeys on the thrown error without hiding the failure.
 */
async function executeTrackedEvidenceFileDeletion(storageKeysOrTracker, options = {}) {
  const storageKeys = new Set();
  const isTrackerObject =
    storageKeysOrTracker &&
    typeof storageKeysOrTracker === 'object' &&
    !Array.isArray(storageKeysOrTracker) &&
    !(storageKeysOrTracker instanceof Set);

  const trackerRef = isTrackerObject
    ? storageKeysOrTracker
    : options.paymentTracker && typeof options.paymentTracker === 'object' && !Array.isArray(options.paymentTracker)
      ? options.paymentTracker
      : null;

  const rolledBackSet = new Set(
    trackerRef && Array.isArray(trackerRef.rolledBackStorageKeys)
      ? trackerRef.rolledBackStorageKeys.map(String)
      : []
  );
  if (trackerRef && Array.isArray(trackerRef.rolledBackReservationIds) && trackerRef.rolledBackReservationIds.length > 0) {
    const rbResSet = new Set(trackerRef.rolledBackReservationIds.map(Number).filter((id) => id > 0));
    collectTrackerStorageKeys(trackerRef, rolledBackSet, rbResSet);
  }

  if (isTrackerObject) {
    const committedList = Array.isArray(storageKeysOrTracker.committedStorageKeys)
      ? storageKeysOrTracker.committedStorageKeys
      : [];
    for (const k of committedList) {
      if (k && String(k).trim() && !rolledBackSet.has(String(k).trim())) {
        storageKeys.add(String(k).trim());
      }
    }
  } else {
    collectTrackerStorageKeys(storageKeysOrTracker, storageKeys);
    if (!options.committedConfirmed && rolledBackSet.size > 0) {
      for (const rbKey of rolledBackSet) {
        storageKeys.delete(rbKey);
      }
    }
  }
  collectTrackerStorageKeys(options.evidenceFilePaths, storageKeys);

  if (storageKeys.size === 0) return [];

  const deleteFile =
    options.deleteEvidenceFileFn ||
    require('../dist/domains/payments/evidenceStorageService').deleteEvidenceFile;

  const deletedKeys = [];
  const failedKeys = [];
  let firstError = null;

  for (const key of storageKeys) {
    try {
      if (String(key).startsWith('identity-documents/')) {
        const deleteIdentityDoc =
          options.deleteIdentityDocumentFn ||
          (options.services && options.services.deleteIdentityDocumentFn) ||
          require('../dist/domains/identity/identityDocumentStorageService').deleteIdentityDocument;
        const ok = await deleteIdentityDoc(key);
        if (ok === false) {
          throw createFixtureError(
            'IDENTITY_DOCUMENT_DELETE_FALSE',
            `deleteIdentityDocument returned false for "${key}"`
          );
        }
      } else {
        await deleteFile(key);
      }
      deletedKeys.push(key);
    } catch (err) {
      failedKeys.push(key);
      if (!firstError) firstError = err;
    }
  }

  pruneTrackerStorageKeys(storageKeysOrTracker, deletedKeys, failedKeys);
  if (options.paymentTracker && options.paymentTracker !== storageKeysOrTracker) {
    pruneTrackerStorageKeys(options.paymentTracker, deletedKeys, failedKeys);
  }

  if (failedKeys.length > 0) {
    throw createFixtureError(
      'EVIDENCE_FILE_CLEANUP_FAILED',
      `Post-commit evidence file deletion failed for ${failedKeys.length} run-owned key(s) [${failedKeys.join(', ')}]: ${firstError.message}`,
      {
        retryableStorageKeys: failedKeys,
        deletedStorageKeys: deletedKeys,
        cause: firstError
      }
    );
  }

  return deletedKeys;
}

/**
 * Cleans up:
 * 1. All keys in `paymentTracker.committedStorageKeys` (whose SQL cleanup transaction COMMITted).
 * 2. Optionally (`options.verifyOrphansWithDb === true`), any run-owned orphan files created during a mid-setup failure
 *    before any DB row was committed, ONLY after verifying via SQL that zero references exist in `payment_evidences`,
 *    `identity_document_uploads`, and `guests`, AND the key does not belong to a rolled-back cleanup transaction.
 *    If DB verification fails, preserves the file and throws the verification error.
 */
async function cleanupCommittedAndOrphanTrackedFiles(poolOrClient, paymentTracker, options = {}) {
  if (!paymentTracker) return [];
  if (Array.isArray(paymentTracker) || paymentTracker instanceof Set) {
    if (options.committedConfirmed === true) {
      return executeTrackedEvidenceFileDeletion(paymentTracker, options);
    }
    return [];
  }

  const rolledBackSet = new Set(
    Array.isArray(paymentTracker.rolledBackStorageKeys)
      ? paymentTracker.rolledBackStorageKeys.map(String)
      : []
  );
  if (Array.isArray(paymentTracker.rolledBackReservationIds) && paymentTracker.rolledBackReservationIds.length > 0) {
    const rbResSet = new Set(paymentTracker.rolledBackReservationIds.map(Number).filter((id) => id > 0));
    collectTrackerStorageKeys(paymentTracker, rolledBackSet, rbResSet);
  }

  const allDeleted = [];
  const committedResult = await executeTrackedEvidenceFileDeletion(paymentTracker, options);
  allDeleted.push(...committedResult);

  if (options.verifyOrphansWithDb === true) {
    const candidateOrphans = new Set();
    collectTrackerStorageKeys(paymentTracker, candidateOrphans);
    for (const rbKey of rolledBackSet) {
      candidateOrphans.delete(rbKey);
    }
    for (const delKey of allDeleted) {
      candidateOrphans.delete(delKey);
    }

    if (candidateOrphans.size > 0) {
      if (!poolOrClient || typeof poolOrClient.query !== 'function') {
        throw createFixtureError(
          'ORPHAN_FILE_DB_VERIFICATION_REQUIRED',
          'Cannot verify orphan storage keys without an active database client/pool'
        );
      }
      const keyArray = Array.from(candidateOrphans);
      const peRes = await poolOrClient.query(
        'SELECT storage_key FROM payment_evidences WHERE storage_key = ANY($1::text[])',
        [keyArray]
      );
      const iduRes = await poolOrClient.query(
        'SELECT storage_key FROM identity_document_uploads WHERE storage_key = ANY($1::text[])',
        [keyArray]
      );
      const gRes = await poolOrClient.query(
        'SELECT identity_storage_key AS storage_key FROM guests WHERE identity_storage_key = ANY($1::text[])',
        [keyArray]
      );

      const liveDbKeys = new Set([
        ...(peRes?.rows || []).map((r) => String(r.storage_key || '')).filter(Boolean),
        ...(iduRes?.rows || []).map((r) => String(r.storage_key || '')).filter(Boolean),
        ...(gRes?.rows || []).map((r) => String(r.storage_key || '')).filter(Boolean)
      ]);

      const verifiedOrphanKeys = keyArray.filter((k) => !liveDbKeys.has(k) && !rolledBackSet.has(k));
      if (verifiedOrphanKeys.length > 0) {
        markPlannedStorageKeysCommitted(paymentTracker, verifiedOrphanKeys);
        const orphanDeleted = await executeTrackedEvidenceFileDeletion(verifiedOrphanKeys, {
          ...options,
          paymentTracker,
          committedConfirmed: true
        });
        allDeleted.push(...orphanDeleted);
      }
    }
  }

  return allDeleted;
}

/**
 * Post-commit evidence file deletion helper.
 * - When called with a tracker object (no DB client), ONLY deletes `tracker.committedStorageKeys`.
 * - Never unlinks uncommitted or rolled-back keys.
 */
async function deleteTrackedEvidenceFiles(poolOrClientOrTracker, reservationIds = [], paymentTracker = [], options = {}) {
  const hasQueryableClient =
    poolOrClientOrTracker && typeof poolOrClientOrTracker.query === 'function';

  if (!hasQueryableClient) {
    return executeTrackedEvidenceFileDeletion(poolOrClientOrTracker, options);
  }

  const cleanResIds = Array.isArray(reservationIds)
    ? reservationIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
    : [];

  if (cleanResIds.length === 0) {
    return cleanupCommittedAndOrphanTrackedFiles(poolOrClientOrTracker, paymentTracker, options);
  }

  const planned = await planTrackedEvidenceFileDeletion(
    poolOrClientOrTracker,
    cleanResIds,
    paymentTracker,
    options
  );
  if (options.committedConfirmed === true) {
    markPlannedStorageKeysCommitted(paymentTracker, planned, cleanResIds);
    return executeTrackedEvidenceFileDeletion(planned, {
      ...options,
      paymentTracker,
      committedConfirmed: true
    });
  }
  return [];
}

/**
 * Deletes only guest rows proven to be created and owned by the current test run.
 * - baselineMaxGuestId is a mandatory protection floor (guests with id <= floor are NEVER deleted),
 *   NOT proof of ownership.
 * - Requires an explicit run-owned guest tracker (ownedGuestIds / guestTracker) AND run identity match
 *   (exact prefix match on full_name or exact tracked reservation guest_name), plus zero remaining DB references.
 */
async function cleanupOwnedGuestRows(poolOrClient, candidateGuestIdsOrOptions, maybeOptions = {}) {
  const isSecondArgOptionsObject =
    candidateGuestIdsOrOptions &&
    !Array.isArray(candidateGuestIdsOrOptions) &&
    typeof candidateGuestIdsOrOptions === 'object';
  const options = isSecondArgOptionsObject ? candidateGuestIdsOrOptions : (maybeOptions || {});
  const rawCandidateIds = isSecondArgOptionsObject
    ? (options.candidateGuestIds || [])
    : (candidateGuestIdsOrOptions || []);

  const uniqueCandidateIds = Array.from(
    new Set(rawCandidateIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
  );
  if (uniqueCandidateIds.length === 0) return [];

  if (
    options.baselineMaxGuestId === undefined ||
    options.baselineMaxGuestId === null ||
    !Number.isInteger(Number(options.baselineMaxGuestId)) ||
    Number(options.baselineMaxGuestId) < 0
  ) {
    throw createFixtureError(
      'GUEST_CLEANUP_FLOOR_REQUIRED',
      'cleanupOwnedGuestRows requires a non-negative integer baselineMaxGuestId floor'
    );
  }
  const baselineMaxGuestId = Number(options.baselineMaxGuestId);

  const protectedGuestIds = new Set(
    (options.protectedGuestIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
  );

  // Collect explicit run-owned guest IDs from ownedGuestIds or guestTracker
  const trackerObj = options.guestTracker && typeof options.guestTracker === 'object' ? options.guestTracker : null;
  const rawOwnedIds = [
    ...(Array.isArray(options.ownedGuestIds) ? options.ownedGuestIds : options.ownedGuestIds instanceof Set ? Array.from(options.ownedGuestIds) : []),
    ...(trackerObj && Array.isArray(trackerObj.ownedGuestIds) ? trackerObj.ownedGuestIds : trackerObj && trackerObj.ownedGuestIds instanceof Set ? Array.from(trackerObj.ownedGuestIds) : [])
  ];
  const explicitOwnedIds = new Set(
    rawOwnedIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
  );

  // Without an explicit run-owned guest tracker, refuse to delete any candidate guest rows
  if (explicitOwnedIds.size === 0) {
    return [];
  }

  const namePrefixes = [
    ...(options.ownedGuestNamePrefixes || []),
    ...(options.ownedNamePrefixes || []),
    ...(trackerObj && Array.isArray(trackerObj.ownedGuestNamePrefixes) ? trackerObj.ownedGuestNamePrefixes : [])
  ]
    .map((p) => String(p || '').trim())
    .filter(Boolean);

  const exactOwnedNames = new Set(
    [
      ...(options.ownedGuestNames || []),
      ...(trackerObj && Array.isArray(trackerObj.ownedGuestNames) ? trackerObj.ownedGuestNames : trackerObj && trackerObj.ownedGuestNames instanceof Set ? Array.from(trackerObj.ownedGuestNames) : [])
    ]
      .map((n) => String(n || '').trim())
      .filter(Boolean)
  );

  // Enforce both baseline protection floor (id > baselineMaxGuestId) AND explicit tracker membership
  const eligibleFilterIds = uniqueCandidateIds.filter((id) => {
    if (protectedGuestIds.has(id)) return false;
    if (id <= baselineMaxGuestId) return false;
    if (!explicitOwnedIds.has(id)) return false;
    return true;
  });

  if (eligibleFilterIds.length === 0) return [];

  const guestsRes = await poolOrClient.query(
    `SELECT g.id, g.full_name, g.created_property_id
     FROM guests g
     WHERE g.id = ANY($1::int[])
       AND NOT EXISTS (SELECT 1 FROM reservation_guests rg WHERE rg.guest_id = g.id)
       AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.guest_id = g.id)
       AND NOT EXISTS (SELECT 1 FROM housekeeping_tasks hk WHERE hk.guest_id = g.id)
       AND NOT EXISTS (SELECT 1 FROM identity_document_uploads idu WHERE idu.confirmed_guest_id = g.id)`,
    [eligibleFilterIds]
  );

  const deletableIds = [];
  for (const row of guestsRes?.rows || []) {
    const id = Number(row.id);
    if (id <= baselineMaxGuestId || protectedGuestIds.has(id) || !explicitOwnedIds.has(id)) {
      continue;
    }
    const fullName = String(row.full_name || '').trim();
    if (!fullName) continue;

    // Require strict prefix match (startsWith) or exact reservation guest_name match recorded from reservation_guests
    const matchesStrictPrefix =
      namePrefixes.length > 0 && namePrefixes.some((prefix) => fullName.startsWith(prefix));
    const matchesExactTrackedName = exactOwnedNames.has(fullName);

    if (matchesStrictPrefix || matchesExactTrackedName) {
      deletableIds.push(id);
    }
  }

  if (deletableIds.length === 0) return [];

  await poolOrClient.query('DELETE FROM guests WHERE id = ANY($1::int[])', [deletableIds]);
  return deletableIds;
}

/**
 * Cleans up reservation/booking dependency rows inside a caller-managed DB transaction.
 * IMPORTANT:
 * - Captures canonical guest ownership from reservation_guests BEFORE reservations are deleted.
 * - Plans run-owned evidence storage keys BEFORE payment_evidences are deleted, but does NOT delete
 *   files from disk before COMMIT. Call `result.flushEvidenceFiles()` AFTER `await client.query('COMMIT')`.
 */
async function cleanupReservationDependencyTree(poolOrClient, options = {}) {
  const reservationIds = Array.from(
    new Set((options.reservationIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
  );
  const bookingIds = Array.from(
    new Set((options.bookingIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
  );
  const correlationIds = Array.from(
    new Set((options.correlationIds || []).map((c) => String(c || '').trim()).filter(Boolean))
  );
  const correlationPrefixes = Array.from(
    new Set((options.correlationPrefixes || []).map((p) => String(p || '').trim()).filter(Boolean))
  );
  const requestKeys = Array.from(
    new Set((options.requestKeys || []).map((k) => String(k || '').trim()).filter(Boolean))
  );
  const exactIdempotencyKeys = buildTrackedIdempotencyCacheKeys(
    options.propertyId,
    options.idempotencyKeys || []
  );

  const trackedGuestIds = new Set(
    (options.ownedGuestIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
  );
  const candidateGuestIds = new Set([
    ...trackedGuestIds,
    ...(options.candidateGuestIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
  ]);
  const trackedGuestNames = new Set(
    (options.ownedGuestNames || []).map((n) => String(n || '').trim()).filter(Boolean)
  );
  if (options.paymentTracker && typeof options.paymentTracker === 'object') {
    for (const gid of options.paymentTracker.ownedGuestIds || []) {
      const n = Number(gid);
      if (Number.isInteger(n) && n > 0) {
        trackedGuestIds.add(n);
        candidateGuestIds.add(n);
      }
    }
    for (const gname of options.paymentTracker.ownedGuestNames || []) {
      if (gname && String(gname).trim()) {
        trackedGuestNames.add(String(gname).trim());
      }
    }
  }

  // Capture canonical guest ownership from reservation_guests BEFORE reservations are deleted
  if (reservationIds.length > 0) {
    const rgRes = await poolOrClient.query(
      `SELECT DISTINCT rg.guest_id, r.guest_name
       FROM reservation_guests rg
       JOIN reservations r ON r.id = rg.reservation_id
       WHERE rg.reservation_id = ANY($1::int[])
         AND rg.guest_id IS NOT NULL`,
      [reservationIds]
    );
    for (const row of rgRes?.rows || []) {
      const gid = Number(row.guest_id);
      if (gid > 0) {
        candidateGuestIds.add(gid);
        trackedGuestIds.add(gid);
      }
      if (row.guest_name && String(row.guest_name).trim()) {
        trackedGuestNames.add(String(row.guest_name).trim());
      }
    }
  }

  if (bookingIds.length > 0) {
    const bgRes = await poolOrClient.query(
      `SELECT DISTINCT rg.guest_id, r.guest_name
       FROM reservation_guests rg
       JOIN reservations r ON r.id = rg.reservation_id
       WHERE r.booking_id = ANY($1::bigint[])
         AND rg.guest_id IS NOT NULL`,
      [bookingIds]
    );
    for (const row of bgRes?.rows || []) {
      const gid = Number(row.guest_id);
      if (gid > 0) {
        candidateGuestIds.add(gid);
        trackedGuestIds.add(gid);
      }
      if (row.guest_name && String(row.guest_name).trim()) {
        trackedGuestNames.add(String(row.guest_name).trim());
      }
    }
  }

  // Plan evidence file deletion BEFORE deleting payment_evidences rows (do NOT delete files until after COMMIT)
  const pendingEvidenceStorageKeys = await planTrackedEvidenceFileDeletion(
    poolOrClient,
    reservationIds,
    options.paymentTracker,
    options
  );

  try {
  const paymentIds = [];
  if (reservationIds.length > 0) {
    const ptRes = await poolOrClient.query(
      'SELECT id FROM payment_transactions WHERE reservation_id = ANY($1::int[])',
      [reservationIds]
    );
    for (const row of ptRes?.rows || []) {
      if (row.id) paymentIds.push(String(row.id));
    }
    await poolOrClient.query('DELETE FROM payment_evidences WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await triggerStepHookIfConfigured('after_payment_evidences_delete', { reservationIds, pendingEvidenceStorageKeys }, options);
    await poolOrClient.query('DELETE FROM payment_allocations WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM deposit_events WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM deposits WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM identity_custody WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM payment_transactions WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM folio_entries WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM reservation_nightly_rates WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM reservation_room_moves WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query(
      `DELETE FROM housekeeping_tasks
       WHERE reservation_id = ANY($1::int[])
          OR (source_type = 'CHECKOUT_EVENT' AND source_entity_id = ANY($2::text[]))`,
      [reservationIds, reservationIds.map(String)]
    );
    await poolOrClient.query('DELETE FROM guest_receivables WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query(
      `DELETE FROM transaction_attachments
       WHERE transaction_id IN (SELECT id FROM transactions WHERE reservation_id = ANY($1::int[]))`,
      [reservationIds]
    );
    await poolOrClient.query(
      `DELETE FROM transaction_lines
       WHERE transaction_id IN (SELECT id FROM transactions WHERE reservation_id = ANY($1::int[]))`,
      [reservationIds]
    );
    await poolOrClient.query('DELETE FROM transactions WHERE reservation_id = ANY($1::int[])', [reservationIds]);
    await poolOrClient.query('DELETE FROM availability_locks WHERE reservation_id = ANY($1::int[])', [reservationIds]);
  }

  if (bookingIds.length > 0) {
    await poolOrClient.query('DELETE FROM payment_allocations WHERE booking_id = ANY($1::bigint[])', [bookingIds]);
    await poolOrClient.query(
      'DELETE FROM deposit_events WHERE deposit_id IN (SELECT id FROM deposits WHERE booking_id = ANY($1::bigint[]))',
      [bookingIds]
    );
    await poolOrClient.query('DELETE FROM deposits WHERE booking_id = ANY($1::bigint[])', [bookingIds]);
    await poolOrClient.query('DELETE FROM identity_custody WHERE booking_id = ANY($1::bigint[])', [bookingIds]);
    await poolOrClient.query('DELETE FROM payment_transactions WHERE booking_id = ANY($1::bigint[])', [bookingIds]);
    await poolOrClient.query('DELETE FROM booking_create_requests WHERE booking_id = ANY($1::bigint[])', [bookingIds]);
    await poolOrClient.query(
      `DELETE FROM transaction_attachments
       WHERE transaction_id IN (SELECT id FROM transactions WHERE booking_id = ANY($1::bigint[]))`,
      [bookingIds]
    );
    await poolOrClient.query(
      `DELETE FROM transaction_lines
       WHERE transaction_id IN (SELECT id FROM transactions WHERE booking_id = ANY($1::bigint[]))`,
      [bookingIds]
    );
    await poolOrClient.query('DELETE FROM transactions WHERE booking_id = ANY($1::bigint[])', [bookingIds]);
  }

  if (Number(options.propertyId) > 0 && requestKeys.length > 0) {
    await poolOrClient.query(
      'DELETE FROM booking_create_requests WHERE property_id = $1 AND request_key = ANY($2::text[])',
      [Number(options.propertyId), requestKeys]
    );
  }

  if (exactIdempotencyKeys.length > 0) {
    await poolOrClient.query('DELETE FROM idempotency_keys WHERE key = ANY($1::text[])', [exactIdempotencyKeys]);
  }

  if (correlationIds.length > 0) {
    await poolOrClient.query('DELETE FROM audit_logs WHERE correlation_id = ANY($1::text[])', [correlationIds]);
  }

  for (const prefix of correlationPrefixes) {
    await poolOrClient.query('DELETE FROM audit_logs WHERE correlation_id LIKE $1', [`${prefix}%`]);
  }

  if (paymentIds.length > 0) {
    await poolOrClient.query(
      `DELETE FROM audit_logs
       WHERE UPPER(COALESCE(entity, '')) IN ('PAYMENT', 'PAYMENT_TRANSACTION')
         AND record_id = ANY($1::text[])`,
      [paymentIds]
    );
  }

  if (reservationIds.length > 0) {
    await poolOrClient.query(
      `DELETE FROM audit_logs
       WHERE UPPER(COALESCE(entity, '')) = 'RESERVATION'
         AND record_id = ANY($1::text[])`,
      [reservationIds.map(String)]
    );
    await poolOrClient.query('DELETE FROM reservations WHERE id = ANY($1::int[])', [reservationIds]);
  }

  if (bookingIds.length > 0) {
    await poolOrClient.query(
      `DELETE FROM audit_logs
       WHERE UPPER(COALESCE(entity, '')) = 'BOOKING'
         AND record_id = ANY($1::text[])`,
      [bookingIds.map(String)]
    );
    await poolOrClient.query('DELETE FROM bookings WHERE id = ANY($1::bigint[])', [bookingIds]);
  }

  const baselineCustodyFloor =
    options.baselineMaxCustodyId !== undefined && options.baselineMaxCustodyId !== null
      ? Number(options.baselineMaxCustodyId)
      : 0;
  if (options.paymentTracker && Array.isArray(options.paymentTracker.custodyIds)) {
    const ownedCustodyIds = (
      reservationIds.length > 0 && Array.isArray(options.paymentTracker.custodyRecords)
        ? options.paymentTracker.custodyRecords
            .filter((rec) => rec && reservationIds.includes(Number(rec.reservationId)))
            .map((rec) => Number(rec.custodyId))
        : options.paymentTracker.custodyIds.map(Number)
    )
      .filter((id) => Number.isInteger(id) && id > baselineCustodyFloor);
    if (ownedCustodyIds.length > 0) {
      await poolOrClient.query('DELETE FROM identity_custody WHERE id = ANY($1::int[])', [ownedCustodyIds]);
    }
  }

  if (options.baselineMaxGuestId !== undefined && options.baselineMaxGuestId !== null) {
    const guestFloor = Number(options.baselineMaxGuestId);
    const eligibleOwnedGuestIds = Array.from(candidateGuestIds).filter(
      (id) => Number.isInteger(id) && id > guestFloor && trackedGuestIds.has(id)
    );
    if (eligibleOwnedGuestIds.length > 0) {
      const unrefGuestsRes = await poolOrClient.query(
        `SELECT g.id, g.identity_storage_key
         FROM guests g
         WHERE g.id = ANY($1::int[])
           AND NOT EXISTS (SELECT 1 FROM reservation_guests rg WHERE rg.guest_id = g.id)
           AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.guest_id = g.id)
           AND NOT EXISTS (SELECT 1 FROM housekeeping_tasks hk WHERE hk.guest_id = g.id)`,
        [eligibleOwnedGuestIds]
      );
      const unreferencedOwnedGuestIds = (unrefGuestsRes?.rows || [])
        .map((r) => Number(r.id))
        .filter((id) => Number.isInteger(id) && id > guestFloor);
      for (const gRow of unrefGuestsRes?.rows || []) {
        if (gRow.identity_storage_key && !pendingEvidenceStorageKeys.includes(String(gRow.identity_storage_key))) {
          pendingEvidenceStorageKeys.push(String(gRow.identity_storage_key));
        }
      }
      if (unreferencedOwnedGuestIds.length > 0) {
        const uploadRows = await poolOrClient.query(
          'SELECT id, storage_key FROM identity_document_uploads WHERE confirmed_guest_id = ANY($1::int[])',
          [unreferencedOwnedGuestIds]
        );
        for (const uRow of uploadRows?.rows || []) {
          if (uRow.storage_key && !pendingEvidenceStorageKeys.includes(String(uRow.storage_key))) {
            pendingEvidenceStorageKeys.push(String(uRow.storage_key));
          }
        }
        await poolOrClient.query(
          'DELETE FROM identity_document_uploads WHERE confirmed_guest_id = ANY($1::int[])',
          [unreferencedOwnedGuestIds]
        );
        await poolOrClient.query(
          `DELETE FROM audit_logs
           WHERE UPPER(COALESCE(entity, '')) = 'GUEST'
             AND record_id = ANY($1::text[])`,
          [unreferencedOwnedGuestIds.map(String)]
        );
      }
    }
  }

  if (options.paymentTracker && Array.isArray(options.paymentTracker.identityUploadIds)) {
    const trackedUploadIds = (
      reservationIds.length > 0 && Array.isArray(options.paymentTracker.identityDocumentRecords)
        ? options.paymentTracker.identityDocumentRecords
            .filter((rec) => rec && reservationIds.includes(Number(rec.reservationId)) && rec.documentUploadId)
            .map((rec) => String(rec.documentUploadId).trim())
        : options.paymentTracker.identityUploadIds.map((id) => String(id || '').trim())
    ).filter(Boolean);
    if (trackedUploadIds.length > 0) {
      const unconfirmedRes = await poolOrClient.query(
        'SELECT id, storage_key FROM identity_document_uploads WHERE id = ANY($1::uuid[])',
        [trackedUploadIds]
      );
      for (const uRow of unconfirmedRes?.rows || []) {
        if (uRow.storage_key && !pendingEvidenceStorageKeys.includes(String(uRow.storage_key))) {
          pendingEvidenceStorageKeys.push(String(uRow.storage_key));
        }
      }
      await poolOrClient.query(
        'DELETE FROM identity_document_uploads WHERE id = ANY($1::uuid[])',
        [trackedUploadIds]
      );
    }
  }

  if (options.paymentTracker && typeof options.paymentTracker === 'object' && !Array.isArray(options.paymentTracker)) {
    const existingPlanned = Array.isArray(options.paymentTracker.plannedEvidenceStorageKeys)
      ? options.paymentTracker.plannedEvidenceStorageKeys
      : [];
    options.paymentTracker.plannedEvidenceStorageKeys = Array.from(
      new Set([...existingPlanned, ...pendingEvidenceStorageKeys])
    );
  }

  const deletedGuestIds =
    options.baselineMaxGuestId !== undefined && options.baselineMaxGuestId !== null
      ? await cleanupOwnedGuestRows(poolOrClient, Array.from(candidateGuestIds), {
          ...options,
          ownedGuestIds: Array.from(trackedGuestIds),
          ownedGuestNames: Array.from(trackedGuestNames)
        })
      : [];

  await triggerStepHookIfConfigured('before_commit', { reservationIds, bookingIds, deletedGuestIds }, options);

  return {
    deletedReservationIds: reservationIds,
    deletedBookingIds: bookingIds,
    deletedGuestIds,
    pendingEvidenceStorageKeys,
    flushEvidenceFiles: async (flushOptions = {}) => {
      markPlannedStorageKeysCommitted(options.paymentTracker, pendingEvidenceStorageKeys, reservationIds);
      return executeTrackedEvidenceFileDeletion(pendingEvidenceStorageKeys, {
        ...options,
        ...flushOptions,
        committedConfirmed: true
      });
    }
  };
  } catch (cleanupTreeErr) {
    recordCleanupRollback(options.paymentTracker, reservationIds, pendingEvidenceStorageKeys);
    throw cleanupTreeErr;
  }
}

async function runWithManagedFixture(lifecycle) {
  if (!lifecycle || typeof lifecycle.execute !== 'function' || typeof lifecycle.cleanup !== 'function') {
    throw createFixtureError('MANAGED_FIXTURE_INVALID', 'execute and cleanup functions are required');
  }

  let primaryError = null;
  let result;
  try {
    if (typeof lifecycle.setup === 'function') {
      await lifecycle.setup();
    }
    result = await lifecycle.execute();
  } catch (err) {
    primaryError = err;
  } finally {
    try {
      await lifecycle.cleanup();
    } catch (cleanupErr) {
      if (primaryError) {
        primaryError.cleanupError = cleanupErr;
        primaryError.message = `${primaryError.message} | Cleanup also failed: ${cleanupErr.message}`;
      } else {
        primaryError = cleanupErr;
      }
    }
  }

  if (primaryError) {
    throw primaryError;
  }
  return result;
}

/**
 * Deduplicated correlation cleanup tracker (R3):
 * - Registers correlation IDs BEFORE any mutation request is sent, including expected-failure requests.
 * - Also records any response-derived correlation IDs immediately upon response receipt before assertions run.
 * - Deduplicates cleanup execution so a correlation ID is never cleaned twice without a new request,
 *   preventing double ledger decrements.
 */
function createCorrelationCleanupTracker() {
  const orderedIds = [];
  const pendingSet = new Set();
  const cleanedCounts = new Map();

  function normalizeCorrelationId(rawId) {
    if (rawId === null || rawId === undefined) return '';
    return String(rawId).trim();
  }

  function track(rawId) {
    const id = normalizeCorrelationId(rawId);
    if (!id) {
      throw createFixtureError(
        'CORRELATION_ID_REQUIRED',
        'Correlation ID must be a non-empty string before issuing a tracked mutation request'
      );
    }
    if (!orderedIds.includes(id)) {
      orderedIds.push(id);
    }
    pendingSet.add(id);
    return id;
  }

  function trackIfPresent(rawId) {
    const id = normalizeCorrelationId(rawId);
    if (!id) return null;
    if (!orderedIds.includes(id)) {
      orderedIds.push(id);
    }
    pendingSet.add(id);
    return id;
  }

  function hasPending(rawId) {
    const id = normalizeCorrelationId(rawId);
    return Boolean(id && pendingSet.has(id));
  }

  function listTracked() {
    return [...orderedIds];
  }

  function listPending() {
    return orderedIds.filter((id) => pendingSet.has(id));
  }

  function getCleanedCount(rawId) {
    const id = normalizeCorrelationId(rawId);
    return cleanedCounts.get(id) || 0;
  }

  async function cleanupOne(rawId, cleanupFn) {
    if (typeof cleanupFn !== 'function') {
      throw createFixtureError('CORRELATION_CLEANUP_FN_REQUIRED', 'cleanupFn must be a function');
    }
    const id = normalizeCorrelationId(rawId);
    if (!id || !pendingSet.has(id)) {
      return {
        correlationId: id,
        executed: false,
        skippedDeduplicated: true,
        cleanedCount: getCleanedCount(id)
      };
    }
    await cleanupFn(id);
    pendingSet.delete(id);
    const nextCount = getCleanedCount(id) + 1;
    cleanedCounts.set(id, nextCount);
    return {
      correlationId: id,
      executed: true,
      skippedDeduplicated: false,
      cleanedCount: nextCount
    };
  }

  async function cleanupRemaining(cleanupFn) {
    if (typeof cleanupFn !== 'function') {
      throw createFixtureError('CORRELATION_CLEANUP_FN_REQUIRED', 'cleanupFn must be a function');
    }
    const remaining = orderedIds.filter((id) => pendingSet.has(id)).reverse();
    const results = [];
    let firstError = null;
    for (const id of remaining) {
      try {
        const res = await cleanupOne(id, cleanupFn);
        results.push(res);
      } catch (err) {
        firstError = firstError || err;
        results.push({
          correlationId: id,
          executed: false,
          skippedDeduplicated: false,
          error: err
        });
      }
    }
    return {
      attemptedIds: remaining,
      results,
      error: firstError
    };
  }

  return {
    normalizeCorrelationId,
    track,
    trackIfPresent,
    hasPending,
    listTracked,
    listPending,
    getCleanedCount,
    cleanupOne,
    cleanupRemaining
  };
}

/**
 * Executes a mutation request while guaranteeing that:
 * 1. The normalized correlationId is registered in `tracker` BEFORE `sendRequest` executes.
 * 2. Any idempotencyKey is registered in `roomFixture.trackedIdempotencyKeys` BEFORE `sendRequest` executes.
 * 3. Any correlationId returned in the response payload/envelope is immediately registered in `tracker`
 *    BEFORE control returns to caller assertions.
 */
async function executeTrackedMutationRequest(options = {}) {
  const tracker = options.tracker;
  if (!tracker || typeof tracker.track !== 'function' || typeof tracker.trackIfPresent !== 'function') {
    throw createFixtureError(
      'CORRELATION_TRACKER_REQUIRED',
      'executeTrackedMutationRequest requires a valid correlation cleanup tracker'
    );
  }
  const sendRequest = options.sendRequest;
  if (typeof sendRequest !== 'function') {
    throw createFixtureError(
      'MUTATION_SEND_FN_REQUIRED',
      'executeTrackedMutationRequest requires a sendRequest function'
    );
  }

  const fallbackPrefix = String(options.defaultPrefix || 'BOOKING-CREATE').trim() || 'BOOKING-CREATE';
  const rawCorrelationId =
    options.correlationId !== undefined && options.correlationId !== null && String(options.correlationId).trim() !== ''
      ? String(options.correlationId).trim()
      : `${fallbackPrefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  const effectiveCorrelationId = tracker.track(rawCorrelationId);

  const idempotencyKey =
    options.idempotencyKey !== undefined && options.idempotencyKey !== null && String(options.idempotencyKey).trim() !== ''
      ? String(options.idempotencyKey).trim()
      : null;

  if (idempotencyKey && options.roomFixture && Array.isArray(options.roomFixture.trackedIdempotencyKeys)) {
    if (!options.roomFixture.trackedIdempotencyKeys.includes(idempotencyKey)) {
      options.roomFixture.trackedIdempotencyKeys.push(idempotencyKey);
    }
  }

  const response = await sendRequest({
    correlationId: effectiveCorrelationId,
    idempotencyKey
  });

  const responseCorrelationId =
    tracker.trackIfPresent(response?.correlationId) ||
    tracker.trackIfPresent(response?.json?.correlation_id) ||
    tracker.trackIfPresent(response?.json?.data?.correlation_id) ||
    effectiveCorrelationId;

  if (response?.json?.correlation_id) {
    tracker.trackIfPresent(response.json.correlation_id);
  }
  if (response?.json?.data?.correlation_id) {
    tracker.trackIfPresent(response.json.data.correlation_id);
  }

  return {
    ...response,
    correlationId: responseCorrelationId
  };
}

/**
 * Runs final suite cleanup in strict dependency order:
 * 1. Drains all remaining tracked correlations (in reverse order) BEFORE deleting fixture rooms/property.
 * 2. Runs fixture cleanup (`cleanupFixtureFn`).
 * 3. Never swallows the primary assertion error when cleanup also fails; combines both messages.
 */
async function runSuiteCleanupWithFixture(options = {}) {
  const { tracker, cleanupCorrelationFn, roomFixture, cleanupFixtureFn, mainError = null } = options;
  let cleanupError = null;

  if (tracker && typeof tracker.cleanupRemaining === 'function' && typeof cleanupCorrelationFn === 'function') {
    const remainingResult = await tracker.cleanupRemaining(cleanupCorrelationFn);
    if (remainingResult.error) {
      cleanupError = cleanupError || remainingResult.error;
    }
  }

  if (roomFixture && typeof cleanupFixtureFn === 'function') {
    try {
      await cleanupFixtureFn(roomFixture);
    } catch (fixtureErr) {
      cleanupError = cleanupError || fixtureErr;
    }
  }

  if (mainError && cleanupError) {
    mainError.cleanupError = cleanupError;
    mainError.message = `${mainError.message} | Cleanup also failed: ${cleanupError.message}`;
    throw mainError;
  }
  if (mainError || cleanupError) {
    throw mainError || cleanupError;
  }
}

/**
 * Restores a deliberately deleted (`mode: 'INSERT'`) or modified (`mode: 'UPDATE'`) `availability_dates`
 * baseline snapshot row ONLY AFTER fixture reservation contributions have been cleaned up and verified absent.
 *
 * Invariants enforced:
 * 1. Never overwrites the ledger if `cleanupFailure` or `paymentTracker.rolledBackReservationIds` is present;
 *    instead preserves the restore plan in `paymentTracker.pendingAvailabilityRestorePlans` and throws.
 * 2. Verifies that no tracked fixture reservation (`pendingRestore.reservationId` or `options.createdReservationIds`)
 *    still exists or actively occupies `(room_type_id, date)` before restoring.
 * 3. Never uses `GREATEST(0)`, clamping, or global reconciliation to hide drift:
 *    - In `INSERT` mode, if an auto-seeded row exists on `(room_type_id, date)`, its `reserved_qty` after
 *      fixture cleanup MUST already equal `pendingRestore.reserved_qty` before the auto-seeded row is
 *      replaced with the original baseline row (`id = pendingRestore.id`).
 *    - In `UPDATE` mode, the target row's `reserved_qty` after fixture cleanup MUST equal either
 *      `pendingRestore.injected_reserved_qty` (typically `total_rooms`) or `pendingRestore.reserved_qty`.
 * 4. Never mutates primary keys in-place (`SET id = ...`) and never touches rows outside the canonical
 *    `(id, room_type_id, date)` target.
 */
async function restorePendingAvailabilityBaseline(poolOrClient, pendingRestore, options = {}) {
  if (!pendingRestore || pendingRestore.restored === true) {
    return { restored: false, skipped: true };
  }

  const tracker =
    options.paymentTracker && typeof options.paymentTracker === 'object' && !Array.isArray(options.paymentTracker)
      ? ensurePositiveCheckinTrackerState(options.paymentTracker)
      : null;

  const preservePlanOnFailure = (reasonCode, message) => {
    pendingRestore.preservedReason = reasonCode;
    if (tracker) {
      if (!Array.isArray(tracker.pendingAvailabilityRestorePlans)) {
        tracker.pendingAvailabilityRestorePlans = [];
      }
      if (!tracker.pendingAvailabilityRestorePlans.includes(pendingRestore)) {
        tracker.pendingAvailabilityRestorePlans.push(pendingRestore);
      }
    }
    throw createFixtureError(reasonCode, message, { pendingRestore });
  };

  if (options.cleanupFailure) {
    pendingRestore.preservedOnCleanupFailure = true;
    preservePlanOnFailure(
      'AVAILABILITY_RESTORE_SKIPPED_DUE_TO_CLEANUP_FAILURE',
      `Refusing to restore availability_dates snapshot id=${pendingRestore.id} after reservation cleanup failure: ${options.cleanupFailure.message || options.cleanupFailure}`
    );
  }

  if (tracker && Array.isArray(tracker.rolledBackReservationIds) && tracker.rolledBackReservationIds.length > 0) {
    pendingRestore.preservedOnRollback = true;
    preservePlanOnFailure(
      'AVAILABILITY_RESTORE_SKIPPED_DUE_TO_CLEANUP_ROLLBACK',
      `Refusing to restore availability_dates snapshot id=${pendingRestore.id} because reservation cleanup rolled back for reservationIds=[${tracker.rolledBackReservationIds.join(', ')}]`
    );
  }

  const mode = String(pendingRestore.mode || '').toUpperCase();
  if (mode !== 'INSERT' && mode !== 'UPDATE') {
    throw createFixtureError(
      'AVAILABILITY_RESTORE_MODE_INVALID',
      `Invalid pendingAvailabilityRestore mode: ${pendingRestore.mode}`
    );
  }

  const snapshotId = Number(pendingRestore.id);
  const roomTypeId = Number(pendingRestore.room_type_id);
  const roomType = String(pendingRestore.room_type || '').trim();
  const dateKey =
    pendingRestore.date instanceof Date
      ? pendingRestore.date.toISOString().slice(0, 10)
      : String(pendingRestore.date || '').slice(0, 10);
  const totalRooms = Number(pendingRestore.total_rooms);
  const baselineReservedQty = Number(pendingRestore.reserved_qty ?? 0);
  const reservationId = Number(pendingRestore.reservationId || 0);

  if (
    !Number.isInteger(snapshotId) ||
    snapshotId <= 0 ||
    !Number.isInteger(roomTypeId) ||
    roomTypeId <= 0 ||
    !roomType ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ||
    !Number.isInteger(totalRooms) ||
    totalRooms <= 0 ||
    !Number.isInteger(baselineReservedQty) ||
    baselineReservedQty < 0
  ) {
    throw createFixtureError(
      'AVAILABILITY_RESTORE_SNAPSHOT_INVALID',
      `Invalid pendingAvailabilityRestore snapshot metadata: ${JSON.stringify(pendingRestore)}`
    );
  }

  const createdIdsList =
    options.createdReservationIds instanceof Set
      ? Array.from(options.createdReservationIds)
      : Array.isArray(options.createdReservationIds)
        ? options.createdReservationIds
        : [];
  const checkResIds = Array.from(
    new Set(
      [...(reservationId > 0 ? [reservationId] : []), ...createdIdsList]
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    )
  );

  if (options.requireReservationDeleted !== false && reservationId > 0 && createdIdsList.map(Number).includes(reservationId)) {
    preservePlanOnFailure(
      'AVAILABILITY_RESTORE_ACTIVE_FIXTURE_CONTRIBUTION_PRESENT',
      `Refusing to restore availability_dates snapshot id=${snapshotId} while reservation ${reservationId} is still in createdReservationIds`
    );
  }

  const hasConnect = typeof poolOrClient?.connect === 'function';
  const client = hasConnect ? await poolOrClient.connect() : poolOrClient;
  let beganTransaction = false;

  try {
    if (hasConnect) {
      await client.query('BEGIN');
      beganTransaction = true;
    }

    if (checkResIds.length > 0) {
      const activeRes = await client.query(
        `SELECT id, status, to_char(check_in::date, 'YYYY-MM-DD') AS check_in_key, to_char(check_out::date, 'YYYY-MM-DD') AS check_out_key
         FROM reservations
         WHERE id = ANY($1::int[])`,
        [checkResIds]
      );
      for (const row of activeRes?.rows || []) {
        const rowId = Number(row.id);
        const statusUpper = String(row.status || '').toUpperCase();
        const checkInKey = String(row.check_in_key || '');
        const checkOutKey = String(row.check_out_key || '');
        if (options.requireReservationDeleted !== false && rowId === reservationId) {
          preservePlanOnFailure(
            'AVAILABILITY_RESTORE_ACTIVE_FIXTURE_CONTRIBUTION_PRESENT',
            `Refusing to restore availability_dates snapshot id=${snapshotId} on (room_type_id=${roomTypeId}, date=${dateKey}) because fixture reservation ${rowId} still exists in reservations (status=${statusUpper})`
          );
        }
        if (
          (statusUpper === 'BOOKED' || statusUpper === 'CHECKED_IN') &&
          checkInKey <= dateKey &&
          dateKey < checkOutKey
        ) {
          preservePlanOnFailure(
            'AVAILABILITY_RESTORE_ACTIVE_FIXTURE_CONTRIBUTION_PRESENT',
            `Refusing to restore availability_dates snapshot id=${snapshotId} on (room_type_id=${roomTypeId}, date=${dateKey}) while fixture reservation ${rowId} actively occupies [${checkInKey}, ${checkOutKey})`
          );
        }
      }
    }

    if (mode === 'INSERT') {
      const currentRes = await client.query(
        `SELECT id, room_type, room_type_id, to_char(date::date, 'YYYY-MM-DD') AS date_key, total_rooms, reserved_qty
         FROM availability_dates
         WHERE room_type_id = $1 AND date = $2
         FOR UPDATE`,
        [roomTypeId, dateKey]
      );
      const currentRows = currentRes?.rows || [];
      if (currentRows.length > 1) {
        preservePlanOnFailure(
          'AVAILABILITY_RESTORE_DUPLICATE_CANONICAL_ROWS',
          `Found ${currentRows.length} rows in availability_dates for (room_type_id=${roomTypeId}, date=${dateKey})`
        );
      }

      if (currentRows.length === 0) {
        const idCheck = await client.query(
          'SELECT id FROM availability_dates WHERE id = $1',
          [snapshotId]
        );
        if ((idCheck?.rows || []).length > 0) {
          preservePlanOnFailure(
            'AVAILABILITY_RESTORE_ID_CONFLICT',
            `Cannot re-insert availability_dates snapshot id=${snapshotId} because that id is occupied by another row`
          );
        }
        await client.query(
          'INSERT INTO availability_dates (id, room_type, room_type_id, date, total_rooms, reserved_qty) VALUES ($1, $2, $3, $4, $5, $6)',
          [snapshotId, roomType, roomTypeId, dateKey, totalRooms, baselineReservedQty]
        );
      } else {
        const current = currentRows[0];
        const currentId = Number(current.id);
        const currentReserved = Number(current.reserved_qty);
        const currentTotal = Number(current.total_rooms);

        if (currentReserved !== baselineReservedQty || currentTotal !== totalRooms) {
          preservePlanOnFailure(
            'AVAILABILITY_RESTORE_DRIFT_DETECTED',
            `Refusing to restore availability_dates snapshot id=${snapshotId} on (room_type_id=${roomTypeId}, date=${dateKey}): post-cleanup row id=${currentId} has reserved_qty=${currentReserved}, total_rooms=${currentTotal} (expected reserved_qty=${baselineReservedQty}, total_rooms=${totalRooms})`
          );
        }

        if (currentId !== snapshotId) {
          await client.query(
            'DELETE FROM availability_dates WHERE id = $1 AND room_type_id = $2 AND date = $3',
            [currentId, roomTypeId, dateKey]
          );
          await client.query(
            'INSERT INTO availability_dates (id, room_type, room_type_id, date, total_rooms, reserved_qty) VALUES ($1, $2, $3, $4, $5, $6)',
            [snapshotId, roomType, roomTypeId, dateKey, totalRooms, baselineReservedQty]
          );
        }
      }
    } else {
      const expectedInjectedQty =
        pendingRestore.injected_reserved_qty !== undefined && pendingRestore.injected_reserved_qty !== null
          ? Number(pendingRestore.injected_reserved_qty)
          : totalRooms;
      const currentRes = await client.query(
        `SELECT id, room_type, room_type_id, to_char(date::date, 'YYYY-MM-DD') AS date_key, total_rooms, reserved_qty
         FROM availability_dates
         WHERE id = $1 AND room_type_id = $2 AND date = $3
         FOR UPDATE`,
        [snapshotId, roomTypeId, dateKey]
      );
      const currentRows = currentRes?.rows || [];
      if (currentRows.length !== 1) {
        preservePlanOnFailure(
          'AVAILABILITY_RESTORE_TARGET_MISSING',
          `Expected 1 availability_dates row for (id=${snapshotId}, room_type_id=${roomTypeId}, date=${dateKey}), found ${currentRows.length}`
        );
      }
      const current = currentRows[0];
      const currentReserved = Number(current.reserved_qty);
      if (currentReserved !== expectedInjectedQty && currentReserved !== baselineReservedQty) {
        preservePlanOnFailure(
          'AVAILABILITY_RESTORE_DRIFT_DETECTED',
          `Refusing to restore availability_dates snapshot id=${snapshotId} on (room_type_id=${roomTypeId}, date=${dateKey}): current reserved_qty=${currentReserved} matches neither injected=${expectedInjectedQty} nor baseline=${baselineReservedQty}`
        );
      }
      await client.query(
        'UPDATE availability_dates SET reserved_qty = $1 WHERE id = $2 AND room_type_id = $3 AND date = $4',
        [baselineReservedQty, snapshotId, roomTypeId, dateKey]
      );
    }

    if (beganTransaction) {
      await client.query('COMMIT');
      beganTransaction = false;
    }
    pendingRestore.restored = true;
    return { restored: true, mode, id: snapshotId, roomTypeId, date: dateKey, reservedQty: baselineReservedQty };
  } catch (err) {
    if (beganTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (_rbErr) {
        // preserve original error
      }
    }
    throw err;
  } finally {
    if (hasConnect && client && typeof client.release === 'function') {
      client.release();
    }
  }
}

module.exports = {
  FORBIDDEN_EXACT_DB_NAMES,
  OAK_QBL_DB_REGEX,
  OAK_QBL_SUITE_CLONE_REGEX,
  OAK_QBL_ROLE_REGEX,
  ISOLATED_DB_MARKER_REGEX,
  PROVISIONED_SEQUENCE_TABLE_ALLOWLIST,
  OBSERVED_SEQUENCE_TABLES,
  SYNTHETIC_PNG_BASE64,
  AUTHORITATIVE_SCHEMA_COLUMNS,
  AUTHORITATIVE_COLUMN_MAX_LENGTHS,
  AUTHORITATIVE_COLUMN_TYPES,
  UUID_STRING_REGEX,
  FIXTURE_PROPERTY_CODE_MAX_LENGTH,
  FIXTURE_ROOM_NUMBER_MAX_LENGTH,
  validateSqlAgainstSchema,
  validateIsolatedDatabaseName,
  validateIsolatedDatabaseRole,
  assertSafeTestDatabase,
  planSequenceFloorNormalization,
  provisionCloneSequences,
  validateOperationalActorRow,
  resolveSuperAdminActor,
  createFrontOfficeFixtureActor,
  cleanupFrontOfficeFixtureActor,
  isSellableReadyRoomStatus,
  buildTrackedIdempotencyCacheKeys,
  generateFixtureShortCode,
  generateFixturePropertyCode,
  createCanonicalMultiRoomFixture,
  cleanupCanonicalMultiRoomFixture,
  createSyntheticPngEvidenceFile,
  settleCollectibleFolioForCheckout,
  captureBaselineGuestFloor,
  captureBaselineCustodyFloor,
  ensurePositiveCheckinTrackerState,
  prepareReservationForPositiveCheckin,
  prepareReservationForPositiveCheckout,
  markPlannedStorageKeysCommitted,
  recordCleanupRollback,
  planTrackedEvidenceFileDeletion,
  executeTrackedEvidenceFileDeletion,
  cleanupCommittedAndOrphanTrackedFiles,
  deleteTrackedEvidenceFiles,
  cleanupOwnedGuestRows,
  cleanupReservationDependencyTree,
  restorePendingAvailabilityBaseline,
  runWithManagedFixture,
  createCorrelationCleanupTracker,
  executeTrackedMutationRequest,
  runSuiteCleanupWithFixture
};
