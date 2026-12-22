import { Pool } from 'pg';
import { initializeDatabase as initializeV2 } from './schema_v2';
import { seedBaselineStayChargeRules } from '../domains/stayCharges/stayChargeRuleDefaults';
import { runProductMasterMp03cMigration } from './migrations/product_master_mp03c_v1';
import { runProductInventoryMp04bB1Migration } from './migrations/product_inventory_mp04b_b1_v1';
import { runProductInventoryMp04bB3Migration } from './migrations/product_inventory_mp04b_b3_v1';
import { runPosProductRecipeMigration } from './migrations/pos_product_recipe_v1';
import { runPosPurchaseOrdersMigration } from './migrations/pos_purchase_orders_v1';
import { runPosPurchaseReceiptDraftPostMigration } from './migrations/pos_purchase_receipt_draft_post_v1';
import { runPosPurchaseReceiptDraftPostV2Migration } from './migrations/pos_purchase_receipt_draft_post_v2';
import { runPosProcurementTahap1aV1Migration } from './migrations/pos_procurement_tahap1a_v1';

export async function initializeDatabase(pool: Pool) {
  // Run v2 initialization first (creates availability tables)
  await initializeV2(pool);

  // Add idempotency_keys table
  const q = `
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      request_hash VARCHAR(128) NOT NULL,
      response_body TEXT,
      response_headers TEXT,
      status_code INTEGER,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      expires_at TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payment_transactions (
      id SERIAL PRIMARY KEY,
      reservation_id INTEGER REFERENCES reservations(id),
      transaction_type VARCHAR(30) NOT NULL DEFAULT 'PAYMENT',
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      payment_method VARCHAR(30) DEFAULT 'CASH',
      reference_code VARCHAR(100),
      status VARCHAR(30) DEFAULT 'SUCCESS',
      reference_payment_id INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL,
      correction_group_id VARCHAR(100),
      reason_code VARCHAR(50),
      reason_text TEXT,
      created_by VARCHAR(100),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS folio_entries (
      id SERIAL PRIMARY KEY,
      reservation_id INTEGER REFERENCES reservations(id),
      entry_type VARCHAR(30) NOT NULL,
      description VARCHAR(200),
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      direction VARCHAR(10) NOT NULL DEFAULT 'DEBIT',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payment_evidences (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
      reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
      payment_transaction_id INTEGER NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
      evidence_type VARCHAR(50) NOT NULL,
      storage_key VARCHAR(500) NOT NULL,
      original_filename VARCHAR(255) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size_bytes BIGINT NOT NULL,
      note TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      uploaded_by_user_id VARCHAR(100),
      uploaded_by_name_snapshot VARCHAR(150),
      uploaded_by_role_snapshot VARCHAR(100),
      uploaded_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      deactivated_by_user_id VARCHAR(100),
      deactivated_by_name_snapshot VARCHAR(150),
      deactivated_by_role_snapshot VARCHAR(100),
      deactivated_at TIMESTAMP WITHOUT TIME ZONE,
      deactivation_reason TEXT,
      created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_payment_evidences_payment ON payment_evidences (payment_transaction_id);
    CREATE INDEX IF NOT EXISTS idx_payment_evidences_reservation ON payment_evidences (reservation_id);
    CREATE INDEX IF NOT EXISTS idx_payment_evidences_property ON payment_evidences (property_id);
    CREATE INDEX IF NOT EXISTS idx_payment_evidences_uploaded_at ON payment_evidences (uploaded_at);
    CREATE INDEX IF NOT EXISTS idx_payment_evidences_active ON payment_evidences (is_active);

    DO $$
    BEGIN
      ALTER TABLE properties ALTER COLUMN address DROP NOT NULL;
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END $$;

    DO $$
    BEGIN
      ALTER TABLE properties ALTER COLUMN phone DROP NOT NULL;
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END $$;

    CREATE TABLE IF NOT EXISTS property_brandings (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL UNIQUE REFERENCES properties(id) ON DELETE CASCADE,
      display_name VARCHAR(200),
      short_name VARCHAR(20),
      tagline VARCHAR(255),
      primary_color VARCHAR(20) DEFAULT '#1b4332',
      accent_color VARCHAR(20) DEFAULT '#c5a880',
      logo_url VARCHAR(500),
      compact_logo_url VARCHAR(500),
      created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_property_brandings_property ON property_brandings (property_id);

    CREATE TABLE IF NOT EXISTS housekeeping_tasks (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      room_number VARCHAR(10),
      task_type VARCHAR(30) NOT NULL DEFAULT 'ROOM_SERVICE',
      priority VARCHAR(20) DEFAULT 'MEDIUM',
      status VARCHAR(20) DEFAULT 'PENDING',
      assignee VARCHAR(100),
      notes TEXT,
      due_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS task_number VARCHAR(60);
    CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_task_number ON housekeeping_tasks (task_number);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_housekeeping_tasks_task_number ON housekeeping_tasks (task_number) WHERE task_number IS NOT NULL;

    CREATE TABLE IF NOT EXISTS maintenance_tasks (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      room_number VARCHAR(10),
      issue_type VARCHAR(30) NOT NULL DEFAULT 'GENERAL',
      priority VARCHAR(20) DEFAULT 'MEDIUM',
      status VARCHAR(20) DEFAULT 'OPEN',
      assignee VARCHAR(100),
      notes TEXT,
      due_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS room_operational_blocks (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
      room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
      block_type VARCHAR(20) NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      reason VARCHAR(255),
      maintenance_task_id INTEGER REFERENCES maintenance_tasks(id) ON DELETE SET NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
      created_by VARCHAR(100),
      created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      released_by VARCHAR(100),
      released_at TIMESTAMP WITHOUT TIME ZONE,
      CONSTRAINT chk_room_operational_blocks_dates CHECK (end_date > start_date),
      CONSTRAINT chk_room_operational_blocks_type CHECK (block_type IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')),
      CONSTRAINT chk_room_operational_blocks_status CHECK (status IN ('ACTIVE', 'RELEASED', 'CANCELLED'))
    );

    CREATE INDEX IF NOT EXISTS idx_room_operational_blocks_prop_status_dates
      ON room_operational_blocks (property_id, status, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_room_operational_blocks_room_status_dates
      ON room_operational_blocks (room_id, status, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_room_operational_blocks_room_type_dates
      ON room_operational_blocks (room_type_id, status, start_date, end_date);

    CREATE TABLE IF NOT EXISTS pos_menu_categories (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      name VARCHAR(100) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS pos_menu_items (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      category_id INTEGER REFERENCES pos_menu_categories(id),
      item_code VARCHAR(50),
      name VARCHAR(100) NOT NULL,
      description TEXT,
      price DECIMAL(12,2),
      is_active BOOLEAN DEFAULT TRUE,
      is_sellable_pos BOOLEAN NOT NULL DEFAULT TRUE,
      product_type VARCHAR(30),
      product_kind VARCHAR(30),
      base_unit VARCHAR(50),
      canonical_base_unit_code VARCHAR(20),
      barcode VARCHAR(100),
      photo_storage_key TEXT,
      track_stock BOOLEAN NOT NULL DEFAULT FALSE,
      track_inventory BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT chk_pos_menu_items_product_type
        CHECK (product_type IS NULL OR product_type IN ('RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD', 'OPERATIONAL_ITEM')),
      CONSTRAINT chk_pos_menu_items_product_kind
        CHECK (product_kind IS NULL OR product_kind IN ('STANDARD')),
      CONSTRAINT chk_pos_menu_items_base_unit_non_empty
        CHECK (base_unit IS NULL OR (LENGTH(BTRIM(base_unit)) >= 1 AND LENGTH(BTRIM(base_unit)) <= 50)),
      CONSTRAINT chk_pos_menu_items_barcode_non_empty
        CHECK (barcode IS NULL OR (LENGTH(BTRIM(barcode)) >= 1 AND LENGTH(BTRIM(barcode)) <= 100)),
      CONSTRAINT chk_pos_menu_items_price_sellable
        CHECK ((price IS NULL OR price >= 0) AND (NOT is_sellable_pos OR price IS NOT NULL))
    );

    CREATE TABLE IF NOT EXISTS pos_orders (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      reservation_id INTEGER REFERENCES reservations(id),
      order_number VARCHAR(50),
      table_number VARCHAR(20),
      guest_name VARCHAR(100),
      status VARCHAR(30) DEFAULT 'OPEN',
      total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT uq_pos_order_number_per_property UNIQUE (property_id, order_number)
    );

    CREATE TABLE IF NOT EXISTS pos_order_items (
      id SERIAL PRIMARY KEY,
      order_id INTEGER REFERENCES pos_orders(id),
      menu_item_id INTEGER REFERENCES pos_menu_items(id),
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price DECIMAL(12,2) NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS accounting_gl_accounts (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      code VARCHAR(50) NOT NULL,
      name VARCHAR(150) NOT NULL,
      account_type VARCHAR(40) NOT NULL,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT uq_accounting_gl_accounts_code_per_property UNIQUE (property_id, code)
    );

    CREATE TABLE IF NOT EXISTS accounting_journal_entries (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      entry_number VARCHAR(50),
      entry_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      description VARCHAR(200),
      source_module VARCHAR(50),
      source_ref VARCHAR(100),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT uq_journal_entries_number_per_property UNIQUE (property_id, entry_number)
    );

    CREATE TABLE IF NOT EXISTS accounting_journal_lines (
      id SERIAL PRIMARY KEY,
      journal_entry_id INTEGER REFERENCES accounting_journal_entries(id),
      account_id INTEGER REFERENCES accounting_gl_accounts(id),
      debit DECIMAL(12,2) DEFAULT 0,
      credit DECIMAL(12,2) DEFAULT 0,
      description VARCHAR(200),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS vendor_payables (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      vendor_name VARCHAR(150) NOT NULL,
      invoice_number VARCHAR(100),
      due_date TIMESTAMP,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      status VARCHAR(30) DEFAULT 'OPEN',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS guest_receivables (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      reservation_id INTEGER REFERENCES reservations(id),
      guest_name VARCHAR(150),
      total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      status VARCHAR(30) DEFAULT 'OPEN',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    -- @deprecated: Legacy unlinked guest_profiles table superseded by canonical guests & reservation_guests tables (Phase GO-LIVE-GUEST-B1)
    CREATE TABLE IF NOT EXISTS guest_profiles (
      id SERIAL PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      email VARCHAR(150),
      phone VARCHAR(50),
      id_number VARCHAR(50),
      nationality VARCHAR(80),
      birth_date DATE,
      preferences TEXT,
      loyalty_tier VARCHAR(30) DEFAULT 'REGULAR',
      notes TEXT,
      is_blacklisted BOOLEAN DEFAULT FALSE,
      privacy_flags TEXT DEFAULT '{}',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    -- Phase GO-LIVE-GUEST-B1: Canonical Guest Master table
    CREATE TABLE IF NOT EXISTS guests (
      id SERIAL PRIMARY KEY,
      full_name VARCHAR(255) NOT NULL,
      preferred_name VARCHAR(100),
      gender VARCHAR(20),
      birth_place VARCHAR(100),
      birth_date DATE,
      nationality VARCHAR(100) DEFAULT 'ID',
      phone VARCHAR(50),
      email VARCHAR(255),
      address TEXT,
      city VARCHAR(100),
      province VARCHAR(100),
      country VARCHAR(100) DEFAULT 'Indonesia',
      vip_status VARCHAR(50) NOT NULL DEFAULT 'STANDARD',
      is_blacklisted BOOLEAN NOT NULL DEFAULT FALSE,
      blacklist_reason TEXT,
      notes TEXT,
      created_property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      created_by VARCHAR(100),
      CONSTRAINT chk_guests_vip_status CHECK (vip_status IN ('STANDARD', 'VIP', 'VVIP')),
      CONSTRAINT chk_guests_gender CHECK (gender IS NULL OR gender IN ('MALE', 'FEMALE', 'OTHER'))
    );

    ALTER TABLE guests ADD COLUMN IF NOT EXISTS created_property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL;
    UPDATE guests SET created_property_id = 1 WHERE created_property_id IS NULL AND created_by = 'MIGRATION_GUEST_B1';

    CREATE INDEX IF NOT EXISTS idx_guests_phone ON guests (phone);
    CREATE INDEX IF NOT EXISTS idx_guests_email ON guests (email);
    CREATE INDEX IF NOT EXISTS idx_guests_full_name_lower ON guests (LOWER(full_name));
    CREATE INDEX IF NOT EXISTS idx_guests_created_property_id ON guests (created_property_id);

    -- Phase GO-LIVE-GUEST-B1: Reservation-Guest Relational Bridge
    CREATE TABLE IF NOT EXISTS reservation_guests (
      id SERIAL PRIMARY KEY,
      reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
      role VARCHAR(50) NOT NULL,
      relationship VARCHAR(100),
      is_staying BOOLEAN NOT NULL DEFAULT TRUE,
      identity_verified BOOLEAN NOT NULL DEFAULT FALSE,
      relation_source VARCHAR(100) NOT NULL DEFAULT 'MANUAL_ENTRY',
      is_legacy_inferred BOOLEAN NOT NULL DEFAULT FALSE,
      checked_in_at TIMESTAMP WITH TIME ZONE,
      checked_out_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT chk_reservation_guests_role CHECK (role IN ('BOOKER', 'PRIMARY_GUEST', 'ADDITIONAL_GUEST'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_single_primary_guest
      ON reservation_guests (reservation_id)
      WHERE role = 'PRIMARY_GUEST';

    CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_guest_role
      ON reservation_guests (reservation_id, guest_id, role);

    CREATE INDEX IF NOT EXISTS idx_reservation_guests_reservation_id
      ON reservation_guests (reservation_id);

    CREATE INDEX IF NOT EXISTS idx_reservation_guests_guest_id
      ON reservation_guests (guest_id);

    CREATE TABLE IF NOT EXISTS guest_profile_history (
      id SERIAL PRIMARY KEY,
      guest_id INTEGER REFERENCES guest_profiles(id),
      changed_by VARCHAR(100),
      change_type VARCHAR(50),
      old_value TEXT,
      new_value TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS hr_employees (
      id SERIAL PRIMARY KEY,
      employee_code VARCHAR(30) UNIQUE,
      full_name VARCHAR(150) NOT NULL,
      position VARCHAR(100),
      department VARCHAR(80),
      hire_date DATE,
      monthly_salary DECIMAL(12,2) DEFAULT 0,
      status VARCHAR(30) DEFAULT 'ACTIVE',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payroll_records (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER REFERENCES hr_employees(id),
      period VARCHAR(30),
      base_salary DECIMAL(12,2) DEFAULT 0,
      bonus DECIMAL(12,2) DEFAULT 0,
      deductions DECIMAL(12,2) DEFAULT 0,
      net_salary DECIMAL(12,2) DEFAULT 0,
      status VARCHAR(30) DEFAULT 'DRAFT',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      name VARCHAR(50) UNIQUE NOT NULL,
      description TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
      employee_id INTEGER REFERENCES hr_employees(id) ON DELETE RESTRICT,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
      username VARCHAR(100) NOT NULL,
      email VARCHAR(150) NOT NULL,
      password_hash VARCHAR(255),
      full_name VARCHAR(150) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      account_status VARCHAR(30) NOT NULL DEFAULT 'READY',
      must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
      activated_at TIMESTAMP WITH TIME ZONE,
      temp_password_expires_at TIMESTAMP WITH TIME ZONE,
      google_sub VARCHAR(255),
      google_email VARCHAR(150),
      google_linked_at TIMESTAMP WITH TIME ZONE,
      local_password_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      last_login_at TIMESTAMP WITH TIME ZONE,
      last_login_provider VARCHAR(20),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `;

  await pool.query(q);

  // Property Master owns the canonical currency field. Preserve the legacy
  // currency_code column for compatibility while backfilling only absent data.
  await pool.query(`
    ALTER TABLE properties ADD COLUMN IF NOT EXISTS currency VARCHAR(3);

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'properties'
          AND column_name = 'currency_code'
      ) THEN
        UPDATE properties
        SET currency = UPPER(BTRIM(currency_code))
        WHERE (currency IS NULL OR BTRIM(currency) = '')
          AND currency_code IS NOT NULL
          AND BTRIM(currency_code) <> '';
      END IF;
    END $$;

    UPDATE properties
    SET currency = 'IDR'
    WHERE currency IS NULL OR BTRIM(currency) = '';

    ALTER TABLE properties ALTER COLUMN currency SET DEFAULT 'IDR';
  `);

  // Bookings foundation: canonical booking entity required by reservation FK.
  // Idempotent CREATE TABLE + triggers. Mirrors 1d_1_bookings_schema.sql
  // production migration but lives in bootstrap for fresh-DB support.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id BIGSERIAL PRIMARY KEY,
      bid VARCHAR(32) NOT NULL,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      guest_name_snapshot VARCHAR(150) NOT NULL,
      guest_phone_snapshot VARCHAR(50) NULL,
      booking_source VARCHAR(20) NOT NULL DEFAULT 'WALKIN',
      channel VARCHAR(40) NULL,
      booking_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
      currency_code CHAR(3) NOT NULL DEFAULT 'IDR',
      legacy_booking_number VARCHAR(50) NULL,
      created_by VARCHAR(100) NULL,
      correlation_id VARCHAR(100) NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT bookings_bid_unique UNIQUE (bid),
      CONSTRAINT bookings_status_check CHECK (booking_status IN ('ACTIVE', 'CANCELLED', 'COMPLETED')),
      CONSTRAINT bookings_currency_upper_check CHECK (currency_code = upper(currency_code)),
      CONSTRAINT bookings_bid_format_check CHECK (bid ~ '^[A-Z0-9-]+$')
    );

    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_responsibility VARCHAR(20) NOT NULL DEFAULT 'HOTEL_COLLECT';
    DO $$ BEGIN
      ALTER TABLE bookings
        ADD CONSTRAINT bookings_payment_responsibility_chk
        CHECK (payment_responsibility IN ('HOTEL_COLLECT', 'OTA_COLLECT'));
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    CREATE OR REPLACE FUNCTION bookings_set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'bookings_set_updated_at') THEN
        CREATE TRIGGER bookings_set_updated_at
        BEFORE UPDATE ON bookings
        FOR EACH ROW
        EXECUTE FUNCTION bookings_set_updated_at();
      END IF;
    END $$;

    CREATE OR REPLACE FUNCTION bookings_prevent_bid_change()
    RETURNS TRIGGER AS $$
    BEGIN
      IF OLD.bid IS DISTINCT FROM NEW.bid THEN
        RAISE EXCEPTION 'booking BID is immutable: % -> %', OLD.bid, NEW.bid;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'bookings_prevent_bid_change') THEN
        CREATE TRIGGER bookings_prevent_bid_change
        BEFORE UPDATE OF bid ON bookings
        FOR EACH ROW
        EXECUTE FUNCTION bookings_prevent_bid_change();
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS bookings_property_id_idx
      ON bookings (property_id);
  `);

  // Ensure reservation columns exist for older deployments and fresh DB.
  // booking_id and stay_sequence MUST exist before NOT NULL enforcement.
  await pool.query(`
    ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS response_headers TEXT;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booking_id BIGINT NULL;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS stay_sequence SMALLINT NULL;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booking_type VARCHAR(20) DEFAULT 'WALKIN';
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'CONFIRMED';
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMP;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS checked_out_at TIMESTAMP;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS stay_status VARCHAR(30) DEFAULT 'RESERVED';
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS guest_segment VARCHAR(20) DEFAULT 'Reguler';
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS ktp_path VARCHAR(500);
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS bukti_bayar_path VARCHAR(500);
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS discount_amount DECIMAL(12,2) DEFAULT 0;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS discount_percent DECIMAL(5,2) DEFAULT 0;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS discount_reason VARCHAR(255);
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS amount_paid DECIMAL(12,2) DEFAULT 0;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS applied_deposit DECIMAL(12,2) DEFAULT 0;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS remaining_balance DECIMAL(12,2) DEFAULT 0;
  `);

  // The applied-deposit backfill below predicates on canonical financial state.
  // These definitions match their later additive migrations so fresh databases
  // have the required columns before the historical correction can run.
  await pool.query(`
    ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS is_voided BOOLEAN DEFAULT FALSE;
    ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS reversal_of_entry_id INTEGER REFERENCES folio_entries(id) ON DELETE SET NULL;
    ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'POSTED';
  `);

  // ==========================================================================
  // Financial invariant backfill: applied_deposit + amount_paid correction.
  // Wrapped in migration_marker so it runs ONCE per database, not every start.
  // On subsequent startups, the marker prevents re-execution entirely.
  // ==========================================================================
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const _depMarker = await pool.query(
    "SELECT 1 FROM schema_migrations WHERE version = 'applied_deposit_financial_correction_v1'"
  );
  if ((_depMarker.rowCount ?? 0) === 0) {
    const _depClient = await pool.connect();
    try {
      await _depClient.query('BEGIN');
      await _depClient.query("SELECT pg_advisory_xact_lock(hashtext('oak_hims_applied_deposit_backfill_lock'))");

      const _depRecheck = await _depClient.query(
        "SELECT 1 FROM schema_migrations WHERE version = 'applied_deposit_financial_correction_v1'"
      );
      if ((_depRecheck.rowCount ?? 0) === 0) {
        // Predicate alignment note:
        // All fallback guards below match stayChargesService.ts recalculateReservationFinancials exactly:
        //   Payment fallback: row existence (NOT SUM) → matches runtime hasPaymentTx.rowCount === 0
        //   Folio fallback guard: v_folio_ordinary > 0 → matches runtime folioPaid > 0
        //   Charges fallback: row existence (NOT SUM) → matches runtime chargeCount > 0
        await _depClient.query(`
          DO $$
          DECLARE
            rec RECORD;
            v_ordinary NUMERIC;
            v_applied NUMERIC;
            v_charges NUMERIC;
            v_remain NUMERIC;
            v_status TEXT;
            v_folio_ordinary NUMERIC;
            v_has_pmt_rows BOOLEAN;
            v_has_charge_rows BOOLEAN;
          BEGIN
            FOR rec IN
              WITH deposit_calc AS (
                SELECT
                  fe.reservation_id,
                  COALESCE(SUM(CASE
                    WHEN fe.direction = 'CREDIT' AND fe.entry_type = 'DEPOSIT_APPLY'
                      AND fe.status = 'POSTED' AND fe.is_voided = FALSE
                      AND fe.reversal_of_entry_id IS NULL
                    THEN fe.amount ELSE 0
                  END), 0) AS new_applied_deposit
                FROM folio_entries fe
                WHERE fe.entry_type = 'DEPOSIT_APPLY'
                GROUP BY fe.reservation_id
              )
              SELECT DISTINCT r.id AS rid, r.total_price AS tp,
                COALESCE(dc.new_applied_deposit, 0) AS ad
              FROM reservations r
              LEFT JOIN deposit_calc dc ON dc.reservation_id = r.id
              WHERE COALESCE(dc.new_applied_deposit, 0) > 0
            LOOP
              -- A. Ordinary payment from payment_transactions (authoritative source)
              SELECT COALESCE(SUM(CASE
                WHEN pt.status = 'SUCCESS' AND pt.transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
                THEN pt.amount ELSE 0
              END), 0) INTO v_ordinary
              FROM payment_transactions pt WHERE pt.reservation_id = rec.rid;

              -- B. Payment fallback: ONLY if NO payment_transactions rows exist
              --    (matches runtime hasPaymentTx check — row existence, NOT sum)
              SELECT EXISTS (
                SELECT 1 FROM payment_transactions
                WHERE reservation_id = rec.rid
                  AND transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
                LIMIT 1
              ) INTO v_has_pmt_rows;

              IF NOT v_has_pmt_rows THEN
                SELECT COALESCE(SUM(CASE WHEN fe.direction = 'CREDIT' AND fe.entry_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT') AND fe.reversal_of_entry_id IS NULL THEN fe.amount ELSE 0 END), 0)
                  - COALESCE(SUM(CASE WHEN fe.direction = 'DEBIT' AND fe.entry_type IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL') THEN fe.amount ELSE 0 END), 0)
                INTO v_folio_ordinary
                FROM folio_entries fe WHERE fe.reservation_id = rec.rid;

                IF v_folio_ordinary > 0 THEN
                  v_ordinary := v_folio_ordinary;
                END IF;
              END IF;

              -- C. Effective total charges from folio
              SELECT GREATEST(0,
                COALESCE(SUM(CASE WHEN fe.direction = 'DEBIT' AND fe.entry_type NOT IN ('PAYMENT_VOID','PAYMENT_REVERSAL','REFUND_DEBIT') THEN fe.amount ELSE 0 END), 0)
                - COALESCE(SUM(CASE WHEN fe.direction = 'CREDIT' AND (fe.reversal_of_entry_id IS NOT NULL OR fe.entry_type = 'REVERSAL' OR fe.entry_type LIKE '%_REVERSAL') THEN fe.amount ELSE 0 END), 0)
              ) INTO v_charges
              FROM folio_entries fe WHERE fe.reservation_id = rec.rid;

              -- D. Charges fallback: ONLY if NO folio charge DEBIT rows exist
              --    (matches runtime chargeCount check — row existence, NOT sum)
              SELECT EXISTS (
                SELECT 1 FROM folio_entries
                WHERE reservation_id = rec.rid
                  AND direction = 'DEBIT'
                  AND entry_type NOT IN ('PAYMENT_VOID','PAYMENT_REVERSAL','REFUND_DEBIT')
                LIMIT 1
              ) INTO v_has_charge_rows;

              IF NOT v_has_charge_rows THEN
                SELECT COALESCE(SUM(total_amount), 0) INTO v_charges
                FROM reservation_nightly_rates WHERE reservation_id = rec.rid;
                IF v_charges = 0 THEN
                  v_charges := rec.tp;
                END IF;
              END IF;

              v_applied := rec.ad;
              v_remain := GREATEST(0, v_charges - v_ordinary - v_applied);
              IF v_ordinary + v_applied <= 0 THEN v_status := 'UNPAID';
              ELSIF v_remain = 0 THEN v_status := 'PAID';
              ELSE v_status := 'PARTIAL';
              END IF;

              UPDATE reservations SET
                amount_paid = GREATEST(0, ROUND(v_ordinary)),
                applied_deposit = GREATEST(0, ROUND(v_applied)),
                remaining_balance = GREATEST(0, ROUND(v_remain)),
                payment_status = v_status
              WHERE id = rec.rid;
            END LOOP;
          END $$;
        `);

        await _depClient.query(
          "INSERT INTO schema_migrations (version) VALUES ('applied_deposit_financial_correction_v1') ON CONFLICT (version) DO NOTHING"
        );
      }

      await _depClient.query('COMMIT');
    } catch (_depErr) {
      await _depClient.query('ROLLBACK');
      throw _depErr;
    } finally {
      _depClient.release();
    }
  }

  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reservations_booking_id_fkey') THEN
        ALTER TABLE reservations
          ADD CONSTRAINT reservations_booking_id_fkey
          FOREIGN KEY (booking_id) REFERENCES bookings(id);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reservations_stay_sequence_check') THEN
        ALTER TABLE reservations
          ADD CONSTRAINT reservations_stay_sequence_check
          CHECK (stay_sequence IS NULL OR stay_sequence > 0);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS reservations_booking_id_idx
      ON reservations (booking_id);
    CREATE UNIQUE INDEX IF NOT EXISTS reservations_booking_id_stay_sequence_key
      ON reservations (booking_id, stay_sequence)
      WHERE booking_id IS NOT NULL AND stay_sequence IS NOT NULL;

    DO $$
    BEGIN
      IF (SELECT COUNT(*) FROM reservations WHERE booking_id IS NULL) > 0 THEN
        RAISE EXCEPTION 'Cannot enforce NOT NULL on reservations.booking_id because null values still exist';
      END IF;
      IF (SELECT COUNT(*) FROM reservations WHERE stay_sequence IS NULL) > 0 THEN
        RAISE EXCEPTION 'Cannot enforce NOT NULL on reservations.stay_sequence because null values still exist';
      END IF;
      ALTER TABLE reservations ALTER COLUMN booking_id SET NOT NULL;
      ALTER TABLE reservations ALTER COLUMN stay_sequence SET NOT NULL;
    END $$;
  `);

  // Housekeeping and maintenance seed data removed — property_id required
  // POS menu seed data removed — property_id required

  // POS menu property isolation (idempotent for existing DBs)
  await pool.query(`
    ALTER TABLE pos_menu_categories ADD COLUMN IF NOT EXISTS property_id INTEGER;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS property_id INTEGER;

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='pos_menu_categories' AND column_name='property_id' AND is_nullable='YES') THEN
        UPDATE pos_menu_categories pmc
        SET property_id = p.id
        FROM properties p
        WHERE pmc.property_id IS NULL
          AND (
            p.property_code = 'LWG'
            OR p.name = 'OAK Lawang'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM properties p2
            WHERE p2.id <> p.id
              AND (p2.property_code = 'LWG' OR p2.name = 'OAK Lawang')
          );
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='pos_menu_items' AND column_name='property_id' AND is_nullable='YES') THEN
        UPDATE pos_menu_items pmi
        SET property_id = p.id
        FROM properties p
        WHERE pmi.property_id IS NULL
          AND (
            p.property_code = 'LWG'
            OR p.name = 'OAK Lawang'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM properties p2
            WHERE p2.id <> p.id
              AND (p2.property_code = 'LWG' OR p2.name = 'OAK Lawang')
          );
      END IF;
    END $$;

    ALTER TABLE pos_menu_categories ALTER COLUMN property_id SET NOT NULL;
    ALTER TABLE pos_menu_items ALTER COLUMN property_id SET NOT NULL;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pmc_property') THEN
        ALTER TABLE pos_menu_categories ADD CONSTRAINT fk_pmc_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pmi_property') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT fk_pmi_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
    END $$;

    DROP INDEX IF EXISTS uq_pmc_property_name;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pmi_property_code ON pos_menu_items(property_id, item_code) WHERE item_code IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_pmc_property ON pos_menu_categories(property_id);
    CREATE INDEX IF NOT EXISTS idx_pmi_property ON pos_menu_items(property_id);

    -- Product Master Stage 1 additive schema (idempotent for existing DBs)
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS is_sellable_pos BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS product_type VARCHAR(30);
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS product_kind VARCHAR(30);
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS base_unit VARCHAR(50);
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS barcode VARCHAR(100);
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS photo_storage_key TEXT;
    ALTER TABLE pos_menu_items ALTER COLUMN price DROP NOT NULL;
    ALTER TABLE pos_menu_items ALTER COLUMN price DROP DEFAULT;

    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_pos_menu_items_product_type'
          AND (
            pg_get_constraintdef(oid) NOT LIKE '%OPERATIONAL_ITEM%'
            OR pg_get_constraintdef(oid) NOT LIKE '%MINI_ZOO%'
            OR pg_get_constraintdef(oid) NOT LIKE '%GARDEN%'
          )
      ) THEN
        ALTER TABLE pos_menu_items DROP CONSTRAINT chk_pos_menu_items_product_type;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_menu_items_product_type') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_product_type
          CHECK (product_type IS NULL OR product_type IN ('RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD', 'OPERATIONAL_ITEM', 'MINI_ZOO', 'GARDEN')) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_menu_items_product_kind') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_product_kind
          CHECK (product_kind IS NULL OR product_kind IN ('STANDARD')) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_menu_items_base_unit_non_empty') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_base_unit_non_empty
          CHECK (base_unit IS NULL OR (LENGTH(BTRIM(base_unit)) >= 1 AND LENGTH(BTRIM(base_unit)) <= 50)) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_menu_items_barcode_non_empty') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_barcode_non_empty
          CHECK (barcode IS NULL OR (LENGTH(BTRIM(barcode)) >= 1 AND LENGTH(BTRIM(barcode)) <= 100)) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_menu_items_price_sellable') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_price_sellable
          CHECK ((price IS NULL OR price >= 0) AND (NOT is_sellable_pos OR price IS NOT NULL)) NOT VALID;
      END IF;
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_pmi_property_barcode ON pos_menu_items(property_id, barcode) WHERE barcode IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_pmi_property_sellable_active ON pos_menu_items(property_id, is_active, is_sellable_pos);
    CREATE INDEX IF NOT EXISTS idx_pmi_property_product_type ON pos_menu_items(property_id, product_type);

    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS canonical_base_unit_code VARCHAR(20) NULL;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS track_stock BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS track_inventory BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE INDEX IF NOT EXISTS idx_pos_menu_items_property_track_inventory
      ON pos_menu_items(property_id, track_inventory)
      WHERE track_inventory = TRUE;

    CREATE OR REPLACE FUNCTION sync_pos_menu_items_track_stock_inventory()
    RETURNS TRIGGER AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.track_inventory IS TRUE AND NEW.track_stock IS NOT TRUE THEN
          NEW.track_stock := TRUE;
        ELSIF NEW.track_stock IS TRUE AND NEW.track_inventory IS NOT TRUE THEN
          NEW.track_inventory := TRUE;
        END IF;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.track_inventory IS DISTINCT FROM OLD.track_inventory THEN
          NEW.track_stock := NEW.track_inventory;
        ELSIF NEW.track_stock IS DISTINCT FROM OLD.track_stock THEN
          NEW.track_inventory := NEW.track_stock;
        END IF;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_sync_pos_menu_items_track_stock_inventory ON pos_menu_items;
    CREATE TRIGGER trg_sync_pos_menu_items_track_stock_inventory
    BEFORE INSERT OR UPDATE OF track_stock, track_inventory ON pos_menu_items
    FOR EACH ROW
    EXECUTE FUNCTION sync_pos_menu_items_track_stock_inventory();
    CREATE INDEX IF NOT EXISTS idx_pos_menu_items_property_track_stock
      ON pos_menu_items(property_id, track_stock)
      WHERE track_stock = TRUE;
    DO $$
    BEGIN
      ALTER TABLE pos_menu_items DROP CONSTRAINT IF EXISTS chk_pos_menu_items_canonical_base_unit;
      ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_canonical_base_unit
        CHECK (
          canonical_base_unit_code IS NULL
          OR (BTRIM(canonical_base_unit_code) <> '' AND CHAR_LENGTH(BTRIM(canonical_base_unit_code)) <= 20)
        );
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_menu_items_property_id_id ON pos_menu_items(property_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_rooms_property_id_id ON rooms(property_id, id);

    CREATE TABLE IF NOT EXISTS product_packaging_conversions (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      menu_item_id INTEGER NOT NULL,
      packaging_code VARCHAR(30) NOT NULL,
      packaging_label VARCHAR(60) NOT NULL,
      base_unit_code VARCHAR(20) NOT NULL,
      to_base_factor NUMERIC(12, 3) NOT NULL,
      is_default_purchase BOOLEAN NOT NULL DEFAULT FALSE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      idempotency_key VARCHAR(150) NOT NULL,
      create_payload_hash VARCHAR(64) NULL,
      create_payload_snapshot JSONB NULL,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );

    ALTER TABLE product_packaging_conversions
      ADD COLUMN IF NOT EXISTS create_payload_hash VARCHAR(64) NULL,
      ADD COLUMN IF NOT EXISTS create_payload_snapshot JSONB NULL;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ppc_property_menu_item' AND conrelid = 'product_packaging_conversions'::regclass) THEN
        ALTER TABLE product_packaging_conversions ADD CONSTRAINT fk_ppc_property_menu_item
          FOREIGN KEY (property_id, menu_item_id) REFERENCES pos_menu_items(property_id, id) ON DELETE CASCADE;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ppc_packaging_code_format' AND conrelid = 'product_packaging_conversions'::regclass) THEN
        ALTER TABLE product_packaging_conversions ADD CONSTRAINT chk_ppc_packaging_code_format
          CHECK (BTRIM(packaging_code) <> '' AND CHAR_LENGTH(BTRIM(packaging_code)) <= 30 AND packaging_code ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ppc_packaging_label_non_empty' AND conrelid = 'product_packaging_conversions'::regclass) THEN
        ALTER TABLE product_packaging_conversions ADD CONSTRAINT chk_ppc_packaging_label_non_empty
          CHECK (BTRIM(packaging_label) <> '' AND CHAR_LENGTH(BTRIM(packaging_label)) <= 60);
      END IF;

      ALTER TABLE product_packaging_conversions DROP CONSTRAINT IF EXISTS chk_ppc_base_unit_code_valid;
      ALTER TABLE product_packaging_conversions ADD CONSTRAINT chk_ppc_base_unit_code_valid
        CHECK (BTRIM(base_unit_code) <> '' AND CHAR_LENGTH(BTRIM(base_unit_code)) <= 20);

      ALTER TABLE product_packaging_conversions DROP CONSTRAINT IF EXISTS chk_ppc_factor_positive;
      ALTER TABLE product_packaging_conversions ADD CONSTRAINT chk_ppc_factor_positive
        CHECK (to_base_factor > 0 AND to_base_factor <= 100000.000);

      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ppc_idempotency_key_non_empty' AND conrelid = 'product_packaging_conversions'::regclass) THEN
        ALTER TABLE product_packaging_conversions ADD CONSTRAINT chk_ppc_idempotency_key_non_empty
          CHECK (BTRIM(idempotency_key) <> '' AND CHAR_LENGTH(BTRIM(idempotency_key)) <= 150);
      END IF;
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_ppc_item_packaging_code
      ON product_packaging_conversions(property_id, menu_item_id, UPPER(BTRIM(packaging_code)));
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ppc_item_packaging_label
      ON product_packaging_conversions(property_id, menu_item_id, LOWER(BTRIM(packaging_label)));
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ppc_item_idempotency_key
      ON product_packaging_conversions(property_id, menu_item_id, BTRIM(idempotency_key));
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ppc_default_purchase_per_item
      ON product_packaging_conversions(property_id, menu_item_id)
      WHERE is_default_purchase = TRUE AND is_active = TRUE;

    CREATE OR REPLACE FUNCTION trg_fn_guard_pos_menu_item_base_unit()
    RETURNS TRIGGER AS $$
    BEGIN
      -- Perubahan satuan dasar (termasuk produk dengan room_type_minibar_standard,
      -- minibar_baseline_verification, minibar_stay_event, minibar_inspection_report_line,
      -- dan stock_movements) kini diizinkan agar admin dapat mengoreksi satuan kapan saja.
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_guard_pos_menu_item_base_unit ON pos_menu_items;

    CREATE OR REPLACE FUNCTION trg_fn_guard_product_packaging_conversion()
    RETURNS TRIGGER AS $$
    DECLARE
      v_item_base_unit VARCHAR(20);
    BEGIN
      SELECT canonical_base_unit_code
        INTO v_item_base_unit
        FROM pos_menu_items
       WHERE id = NEW.menu_item_id
         AND property_id = NEW.property_id
       FOR UPDATE;

      IF TG_OP = 'UPDATE' THEN
        IF OLD.base_unit_code IS DISTINCT FROM NEW.base_unit_code AND NEW.base_unit_code IS DISTINCT FROM v_item_base_unit THEN
          RAISE EXCEPTION 'IMMUTABLE_PACKAGING_BASE_UNIT: base_unit_code pada kemasan tidak dapat diubah';
        END IF;
        IF BTRIM(OLD.idempotency_key) IS DISTINCT FROM BTRIM(NEW.idempotency_key) THEN
          RAISE EXCEPTION 'IMMUTABLE_IDEMPOTENCY_KEY: idempotency_key pada kemasan tidak dapat diubah';
        END IF;
        IF OLD.create_payload_hash IS DISTINCT FROM NEW.create_payload_hash
           OR OLD.create_payload_snapshot IS DISTINCT FROM NEW.create_payload_snapshot THEN
          RAISE EXCEPTION 'IMMUTABLE_CREATE_PAYLOAD_SNAPSHOT: snapshot penciptaan kemasan tidak dapat diubah';
        END IF;
      END IF;

      IF v_item_base_unit IS NULL AND (TG_OP = 'INSERT' OR NEW.is_active = TRUE) THEN
        RAISE EXCEPTION 'BASE_UNIT_NOT_CANONICAL: Produk wajib memiliki satuan dasar kanonik sebelum kemasan aktif disimpan';
      END IF;

      IF (TG_OP = 'INSERT' OR NEW.is_active = TRUE OR (TG_OP = 'UPDATE' AND OLD.to_base_factor IS DISTINCT FROM NEW.to_base_factor)) THEN
        IF NEW.base_unit_code IS DISTINCT FROM v_item_base_unit THEN
          RAISE EXCEPTION 'PACKAGING_BASE_UNIT_MISMATCH: Satuan dasar kemasan (%) tidak cocok dengan satuan dasar produk saat ini (%)', NEW.base_unit_code, v_item_base_unit;
        END IF;
      END IF;

      IF NEW.base_unit_code IN ('PCS', 'PORSI', 'GELAS', 'CUP', 'BOTOL', 'KALENG', 'PACK', 'BOX', 'ROLL', 'SET', 'LEMBAR') THEN
        IF MOD(NEW.to_base_factor * 1000, 1000) <> 0 THEN
          RAISE EXCEPTION 'INTEGER_UNIT_REQUIRES_WHOLE_NUMBER: Satuan hitung diskrit wajib memiliki faktor konversi bilangan bulat';
        END IF;
      END IF;

      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_guard_product_packaging_conversion ON product_packaging_conversions;
    CREATE TRIGGER trg_guard_product_packaging_conversion
      BEFORE INSERT OR UPDATE ON product_packaging_conversions
      FOR EACH ROW
      EXECUTE FUNCTION trg_fn_guard_product_packaging_conversion();

    CREATE TABLE IF NOT EXISTS stock_locations (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      code VARCHAR(40) NOT NULL,
      name VARCHAR(100) NOT NULL,
      location_type VARCHAR(30) NOT NULL,
      room_id INTEGER NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      notes TEXT NULL,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_stock_locations_property_room' AND conrelid = 'stock_locations'::regclass) THEN
        ALTER TABLE stock_locations ADD CONSTRAINT fk_stock_locations_property_room
          FOREIGN KEY (property_id, room_id) REFERENCES rooms(property_id, id) ON DELETE RESTRICT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_locations_code_format' AND conrelid = 'stock_locations'::regclass) THEN
        ALTER TABLE stock_locations ADD CONSTRAINT chk_stock_locations_code_format
          CHECK (BTRIM(code) <> '' AND CHAR_LENGTH(BTRIM(code)) <= 40 AND code ~ '^[A-Z0-9][A-Z0-9_-]{1,39}$');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_locations_name_non_empty' AND conrelid = 'stock_locations'::regclass) THEN
        ALTER TABLE stock_locations ADD CONSTRAINT chk_stock_locations_name_non_empty
          CHECK (BTRIM(name) <> '' AND CHAR_LENGTH(BTRIM(name)) <= 100);
      END IF;

      ALTER TABLE stock_locations DROP CONSTRAINT IF EXISTS chk_stock_locations_type;
      ALTER TABLE stock_locations ADD CONSTRAINT chk_stock_locations_type
        CHECK (location_type IN ('WAREHOUSE', 'KITCHEN', 'POS_OUTLET', 'HK_PANTRY', 'ROOM_MINIBAR'));

      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_locations_room_minibar_rule' AND conrelid = 'stock_locations'::regclass) THEN
        ALTER TABLE stock_locations ADD CONSTRAINT chk_stock_locations_room_minibar_rule
          CHECK ((location_type = 'ROOM_MINIBAR' AND room_id IS NOT NULL) OR (location_type <> 'ROOM_MINIBAR' AND room_id IS NULL));
      END IF;
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_locations_property_code
      ON stock_locations(property_id, UPPER(BTRIM(code)));
    CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_locations_property_name
      ON stock_locations(property_id, LOWER(BTRIM(name)));
    CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_locations_property_room_minibar
      ON stock_locations(property_id, room_id)
      WHERE location_type = 'ROOM_MINIBAR' AND room_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_stock_locations_property_type_active
      ON stock_locations(property_id, location_type, is_active);

    CREATE OR REPLACE FUNCTION trg_fn_guard_stock_location_identity()
    RETURNS TRIGGER AS $$
    BEGIN
      IF OLD.property_id IS DISTINCT FROM NEW.property_id THEN
        RAISE EXCEPTION 'IMMUTABLE_LOCATION_IDENTITY: property_id pada stock_locations tidak dapat diubah setelah dibuat';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_guard_stock_location_identity ON stock_locations;
    CREATE TRIGGER trg_guard_stock_location_identity
      BEFORE UPDATE ON stock_locations
      FOR EACH ROW
      EXECUTE FUNCTION trg_fn_guard_stock_location_identity();
    /* MP-04B Batch 1: Inventory ledger tables, projection and append-only invariants */
    CREATE TABLE IF NOT EXISTS stock_operations (
      id BIGSERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      operation_type VARCHAR(50) NOT NULL,
      operation_key VARCHAR(100) NOT NULL,
      payload_fingerprint VARCHAR(128) NOT NULL,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_stock_operations_prop_key UNIQUE (property_id, operation_key)
    );

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_stock_operations_prop_key'
          AND conrelid = 'stock_operations'::regclass
      ) THEN
        ALTER TABLE stock_operations
          ADD CONSTRAINT uq_stock_operations_prop_key UNIQUE (property_id, operation_key);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_stock_operations_property_type
      ON stock_operations(property_id, operation_type);

    CREATE TABLE IF NOT EXISTS stock_movements (
      id BIGSERIAL PRIMARY KEY,
      operation_id BIGINT NOT NULL REFERENCES stock_operations(id),
      property_id INTEGER NOT NULL REFERENCES properties(id),
      product_id INTEGER NOT NULL REFERENCES pos_menu_items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      packaging_id INTEGER REFERENCES product_packaging_conversions(id),
      packaging_code VARCHAR(30),
      packaging_label VARCHAR(60),
      quantity_delta NUMERIC(12, 3) NOT NULL,
      base_unit_code VARCHAR(20) NOT NULL,
      unit_cost NUMERIC(14, 2),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_stock_movements_property_product_location
      ON stock_movements(property_id, product_id, location_id);

    CREATE INDEX IF NOT EXISTS idx_stock_movements_operation_id
      ON stock_movements(operation_id);

    CREATE TABLE IF NOT EXISTS stock_balances (
      id BIGSERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      product_id INTEGER NOT NULL REFERENCES pos_menu_items(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      quantity NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_stock_balance_non_negative CHECK (quantity >= 0),
      CONSTRAINT uq_stock_balances_product_location UNIQUE (property_id, product_id, location_id)
    );

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_stock_balance_non_negative'
          AND conrelid = 'stock_balances'::regclass
      ) THEN
        ALTER TABLE stock_balances
          ADD CONSTRAINT chk_stock_balance_non_negative CHECK (quantity >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_stock_balances_product_location'
          AND conrelid = 'stock_balances'::regclass
      ) THEN
        ALTER TABLE stock_balances
          ADD CONSTRAINT uq_stock_balances_product_location UNIQUE (property_id, product_id, location_id);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_stock_balances_property_product
      ON stock_balances(property_id, product_id);

    CREATE TABLE IF NOT EXISTS stock_cutover_windows (
      id BIGSERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      cutover_at TIMESTAMPTZ NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_stock_cutover_prop_active UNIQUE (property_id, status)
    );

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_stock_cutover_prop_active'
          AND conrelid = 'stock_cutover_windows'::regclass
      ) THEN
        ALTER TABLE stock_cutover_windows
          ADD CONSTRAINT uq_stock_cutover_prop_active UNIQUE (property_id, status);
      END IF;
    END $$;

    CREATE OR REPLACE FUNCTION trg_fn_stock_movements_append_only()
    RETURNS TRIGGER AS $$
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'STOCK_MOVEMENTS_APPEND_ONLY: Perubahan (UPDATE) pada stock_movements dilarang';
      ELSIF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'STOCK_MOVEMENTS_APPEND_ONLY: Penghapusan (DELETE) pada stock_movements dilarang';
      ELSIF TG_OP = 'TRUNCATE' THEN
        RAISE EXCEPTION 'STOCK_MOVEMENTS_APPEND_ONLY: Pembersihan (TRUNCATE) pada stock_movements dilarang';
      END IF;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_guard_stock_movements_append_only ON stock_movements;
    CREATE TRIGGER trg_guard_stock_movements_append_only
      BEFORE UPDATE OR DELETE ON stock_movements
      FOR EACH ROW
      EXECUTE FUNCTION trg_fn_stock_movements_append_only();

    DROP TRIGGER IF EXISTS trg_guard_stock_movements_no_truncate ON stock_movements;
    CREATE TRIGGER trg_guard_stock_movements_no_truncate
      BEFORE TRUNCATE ON stock_movements
      FOR EACH STATEMENT
      EXECUTE FUNCTION trg_fn_stock_movements_append_only();

    INSERT INTO schema_migrations (version)
    VALUES ('product_inventory_mp04b_b1_v1')
    ON CONFLICT (version) DO NOTHING;

    /* MP-04B Batch 3: Purchase line bindings & receipt tracking */
    CREATE TABLE IF NOT EXISTS stock_purchase_line_bindings (
      id BIGSERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      transaction_id INTEGER NOT NULL,
      transaction_line_id INTEGER NOT NULL,
      line_type VARCHAR(30) NOT NULL DEFAULT 'STOCK',
      product_id INTEGER REFERENCES pos_menu_items(id),
      destination_location_id INTEGER REFERENCES stock_locations(id),
      packaging_id INTEGER REFERENCES product_packaging_conversions(id),
      ordered_quantity NUMERIC(12, 3) NOT NULL,
      received_quantity NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
      base_unit_code VARCHAR(20) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_purchase_line_type CHECK (line_type IN ('STOCK', 'NON_STOCK_PHYSICAL', 'SERVICE')),
      CONSTRAINT chk_purchase_line_quantities CHECK (ordered_quantity >= 0 AND received_quantity >= 0),
      CONSTRAINT uq_purchase_line_binding UNIQUE (property_id, transaction_id, transaction_line_id)
    );

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_purchase_line_binding'
          AND conrelid = 'stock_purchase_line_bindings'::regclass
      ) THEN
        ALTER TABLE stock_purchase_line_bindings
          ADD CONSTRAINT uq_purchase_line_binding UNIQUE (property_id, transaction_id, transaction_line_id);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_purchase_line_type'
          AND conrelid = 'stock_purchase_line_bindings'::regclass
      ) THEN
        ALTER TABLE stock_purchase_line_bindings
          ADD CONSTRAINT chk_purchase_line_type CHECK (line_type IN ('STOCK', 'NON_STOCK_PHYSICAL', 'SERVICE'));
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_purchase_line_quantities'
          AND conrelid = 'stock_purchase_line_bindings'::regclass
      ) THEN
        ALTER TABLE stock_purchase_line_bindings
          ADD CONSTRAINT chk_purchase_line_quantities CHECK (ordered_quantity >= 0 AND received_quantity >= 0);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_purchase_line_bindings_tx
      ON stock_purchase_line_bindings(property_id, transaction_id);

    CREATE INDEX IF NOT EXISTS idx_purchase_line_bindings_prod
      ON stock_purchase_line_bindings(property_id, product_id);

    ALTER TABLE stock_operations
      ADD COLUMN IF NOT EXISTS transaction_id BIGINT,
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS metadata JSONB;

    CREATE INDEX IF NOT EXISTS idx_stock_operations_property_tx
      ON stock_operations(property_id, transaction_id)
      WHERE transaction_id IS NOT NULL;

    INSERT INTO schema_migrations (version)
    VALUES ('product_inventory_mp04b_b3_v1')
    ON CONFLICT (version) DO NOTHING;


    -- MP-04C: Master Resep & Bill of Materials (BOM) Bahan Baku POS
    CREATE TABLE IF NOT EXISTS pos_product_uoms (
      id SERIAL PRIMARY KEY,
      property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE,
      code VARCHAR(20) NOT NULL,
      name VARCHAR(50) NOT NULL,
      category VARCHAR(30) DEFAULT 'GENERAL',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_product_uoms_prop_code
      ON pos_product_uoms (COALESCE(property_id, 0), UPPER(code));

    INSERT INTO pos_product_uoms (property_id, code, name, category)
    VALUES
      (NULL, 'GRAM', 'Gram', 'WEIGHT'),
      (NULL, 'KG', 'Kilogram', 'WEIGHT'),
      (NULL, 'ML', 'Mililiter', 'VOLUME'),
      (NULL, 'LITER', 'Liter', 'VOLUME'),
      (NULL, 'PCS', 'Pieces', 'COUNT'),
      (NULL, 'PORSI', 'Porsi', 'COUNT'),
      (NULL, 'CUP', 'Cup', 'COUNT'),
      (NULL, 'GELAS', 'Gelas', 'COUNT'),
      (NULL, 'BOTOL', 'Botol', 'COUNT'),
      (NULL, 'KALENG', 'Kaleng', 'COUNT'),
      (NULL, 'PACK', 'Pack', 'COUNT'),
      (NULL, 'BOX', 'Box', 'COUNT'),
      (NULL, 'ROLL', 'Roll', 'COUNT'),
      (NULL, 'SET', 'Set', 'COUNT'),
      (NULL, 'LEMBAR', 'Lembar', 'COUNT')
    ON CONFLICT DO NOTHING;

    ALTER TABLE pos_menu_items
      ADD COLUMN IF NOT EXISTS is_raw_material BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE INDEX IF NOT EXISTS idx_pos_menu_items_property_raw_material
      ON pos_menu_items (property_id, is_raw_material)
      WHERE is_raw_material = TRUE;

    CREATE TABLE IF NOT EXISTS pos_product_recipes (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES pos_menu_items(id) ON DELETE CASCADE,
      ingredient_product_id INTEGER NOT NULL REFERENCES pos_menu_items(id) ON DELETE RESTRICT,
      quantity NUMERIC(12, 4) NOT NULL,
      uom_id INTEGER REFERENCES pos_product_uoms(id) ON DELETE SET NULL,
      notes VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_pos_product_recipes_quantity_positive'
          AND conrelid = 'pos_product_recipes'::regclass
      ) THEN
        ALTER TABLE pos_product_recipes
          ADD CONSTRAINT chk_pos_product_recipes_quantity_positive CHECK (quantity > 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_pos_product_recipes_no_self_ref'
          AND conrelid = 'pos_product_recipes'::regclass
      ) THEN
        ALTER TABLE pos_product_recipes
          ADD CONSTRAINT chk_pos_product_recipes_no_self_ref CHECK (product_id <> ingredient_product_id);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_pos_product_recipes_prop_prod_ing'
          AND conrelid = 'pos_product_recipes'::regclass
      ) THEN
        ALTER TABLE pos_product_recipes
          ADD CONSTRAINT uq_pos_product_recipes_prop_prod_ing UNIQUE (property_id, product_id, ingredient_product_id);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_pos_product_recipes_product
      ON pos_product_recipes (property_id, product_id);

    CREATE INDEX IF NOT EXISTS idx_pos_product_recipes_ingredient
      ON pos_product_recipes (property_id, ingredient_product_id);

    CREATE OR REPLACE VIEW pos_products AS
      SELECT * FROM pos_menu_items;

    INSERT INTO schema_migrations (version)
    VALUES ('pos_product_recipe_v1')
    ON CONFLICT (version) DO NOTHING;

    -- MP-04D: Purchase Orders & Goods Receipts
    CREATE TABLE IF NOT EXISTS pos_suppliers (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      code VARCHAR(50) NOT NULL,
      name VARCHAR(150) NOT NULL,
      contact_person VARCHAR(100),
      phone VARCHAR(50),
      email VARCHAR(100),
      address TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_pos_suppliers_property_code UNIQUE (property_id, code)
    );

    CREATE INDEX IF NOT EXISTS idx_pos_suppliers_property ON pos_suppliers(property_id);
    CREATE INDEX IF NOT EXISTS idx_pos_suppliers_property_active ON pos_suppliers(property_id, is_active);

    ALTER TABLE pos_menu_items
      ADD COLUMN IF NOT EXISTS average_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_cost NUMERIC(14,2) NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS pos_purchase_orders (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      po_number VARCHAR(50) NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES pos_suppliers(id),
      order_date DATE NOT NULL DEFAULT CURRENT_DATE,
      expected_date DATE,
      status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
      notes TEXT,
      total_estimated_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      created_by VARCHAR(100),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_pos_purchase_orders_property_po UNIQUE (property_id, po_number),
      CONSTRAINT chk_pos_purchase_orders_status
        CHECK (status IN ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CANCELLED'))
    );

    CREATE INDEX IF NOT EXISTS idx_pos_purchase_orders_prop_status ON pos_purchase_orders(property_id, status);
    CREATE INDEX IF NOT EXISTS idx_pos_purchase_orders_prop_supplier ON pos_purchase_orders(property_id, supplier_id);

    CREATE TABLE IF NOT EXISTS pos_purchase_order_items (
      id SERIAL PRIMARY KEY,
      po_id INTEGER NOT NULL REFERENCES pos_purchase_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES pos_menu_items(id),
      ordered_qty NUMERIC(12,4) NOT NULL CHECK (ordered_qty > 0),
      received_qty NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
      unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
      uom_id INTEGER REFERENCES pos_product_uoms(id),
      notes VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_pos_purchase_order_items_po_prod UNIQUE (po_id, product_id)
    );

    CREATE INDEX IF NOT EXISTS idx_pos_po_items_po_id ON pos_purchase_order_items(po_id);

    CREATE TABLE IF NOT EXISTS pos_goods_receipts (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      grn_number VARCHAR(50) NOT NULL,
      po_id INTEGER REFERENCES pos_purchase_orders(id),
      supplier_id INTEGER REFERENCES pos_suppliers(id),
      location_id INTEGER REFERENCES stock_locations(id),
      receipt_date DATE NOT NULL DEFAULT CURRENT_DATE,
      invoice_no VARCHAR(100),
      received_by VARCHAR(100),
      status VARCHAR(30) NOT NULL DEFAULT 'COMPLETED',
      notes TEXT,
      idempotency_key VARCHAR(120),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_pos_goods_receipts_property_grn UNIQUE (property_id, grn_number),
      CONSTRAINT chk_pos_goods_receipts_status
        CHECK (status IN ('COMPLETED', 'CANCELLED'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_goods_receipts_idemp
      ON pos_goods_receipts(property_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_pos_goods_receipts_prop ON pos_goods_receipts(property_id);
    CREATE INDEX IF NOT EXISTS idx_pos_goods_receipts_po ON pos_goods_receipts(po_id);

    CREATE TABLE IF NOT EXISTS pos_goods_receipt_items (
      id SERIAL PRIMARY KEY,
      receipt_id INTEGER NOT NULL REFERENCES pos_goods_receipts(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES pos_menu_items(id),
      po_item_id INTEGER REFERENCES pos_purchase_order_items(id),
      received_qty NUMERIC(12,4) NOT NULL CHECK (received_qty > 0),
      unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
      subtotal NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
      uom_id INTEGER REFERENCES pos_product_uoms(id),
      location_id INTEGER NOT NULL REFERENCES stock_locations(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_pos_grn_items_receipt ON pos_goods_receipt_items(receipt_id);
    CREATE INDEX IF NOT EXISTS idx_pos_grn_items_prod ON pos_goods_receipt_items(product_id);

    INSERT INTO schema_migrations (version)
    VALUES ('pos_purchase_orders_v1')
    ON CONFLICT (version) DO NOTHING;


    CREATE OR REPLACE FUNCTION pos_menu_items_enforce_property_scope()
    RETURNS TRIGGER AS $$
    BEGIN
      IF NEW.category_id IS NOT NULL THEN
        IF (SELECT property_id FROM pos_menu_categories WHERE id = NEW.category_id) IS DISTINCT FROM NEW.property_id THEN
          RAISE EXCEPTION 'POS menu item property_id must match its category property_id';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pos_menu_items_enforce_property_scope') THEN
        CREATE TRIGGER pos_menu_items_enforce_property_scope
        BEFORE INSERT OR UPDATE OF property_id, category_id ON pos_menu_items
        FOR EACH ROW
        EXECUTE FUNCTION pos_menu_items_enforce_property_scope();
      END IF;
    END $$;
  `);

  // POS order property isolation (idempotent for existing DBs)
  // pos_orders row count MUST be zero before property_id can be backfilled.
  // If rows unexpectedly exist, abort to force manual classification.
  await pool.query(`
    DO $$
    DECLARE
      v_count BIGINT;
    BEGIN
      SELECT COUNT(*) INTO v_count FROM pos_orders;
      IF v_count > 0 THEN
        -- Only abort if column is still missing (not yet migrated)
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'pos_orders' AND column_name = 'property_id'
        ) THEN
          RAISE EXCEPTION 'pos_orders has % rows but property_id column is missing. Classify ownership before migration.', v_count;
        END IF;
      END IF;
    END $$;

    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS property_id INTEGER;

    -- Drop legacy global unique constraint if it still exists (replaced by per-property unique)
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_orders_order_number_key') THEN
        ALTER TABLE pos_orders DROP CONSTRAINT pos_orders_order_number_key;
      END IF;
    END $$;

    -- Enforce NOT NULL only after column exists (fresh DB already has it NOT NULL from CREATE TABLE)
    ALTER TABLE pos_orders ALTER COLUMN property_id SET NOT NULL;

    -- FK to properties
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pos_orders_property') THEN
        ALTER TABLE pos_orders ADD CONSTRAINT fk_pos_orders_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
    END $$;

    -- Per-property unique on order_number
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_pos_order_number_per_property') THEN
        ALTER TABLE pos_orders ADD CONSTRAINT uq_pos_order_number_per_property UNIQUE (property_id, order_number);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_pos_orders_property ON pos_orders(property_id);
    CREATE INDEX IF NOT EXISTS idx_pos_orders_property_status ON pos_orders(property_id, status);
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS location_id INTEGER REFERENCES stock_locations(id);
    CREATE INDEX IF NOT EXISTS idx_pos_orders_location_id ON pos_orders(location_id);
  `);

  // GL accounts and journal property isolation (idempotent for existing DBs)
  await pool.query(`
    -- 1. GL Accounts column & guarded historical backfill
    ALTER TABLE accounting_gl_accounts ADD COLUMN IF NOT EXISTS property_id INTEGER;

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='accounting_gl_accounts' AND column_name='property_id' AND is_nullable='YES') THEN
        UPDATE accounting_gl_accounts aga
        SET property_id = p.id
        FROM properties p
        WHERE aga.property_id IS NULL
          AND (
            p.property_code = 'LWG'
            OR p.name = 'OAK Lawang'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM properties p2
            WHERE p2.id <> p.id
              AND (p2.property_code = 'LWG' OR p2.name = 'OAK Lawang')
          );
      END IF;
    END $$;

    -- Drop legacy global unique constraint on code if present
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_gl_accounts_code_key') THEN
        ALTER TABLE accounting_gl_accounts DROP CONSTRAINT accounting_gl_accounts_code_key;
      END IF;
    END $$;

    ALTER TABLE accounting_gl_accounts ALTER COLUMN property_id SET NOT NULL;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_aga_property') THEN
        ALTER TABLE accounting_gl_accounts ADD CONSTRAINT fk_aga_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_accounting_gl_accounts_code_per_property') THEN
        ALTER TABLE accounting_gl_accounts ADD CONSTRAINT uq_accounting_gl_accounts_code_per_property UNIQUE (property_id, code);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_accounting_gl_accounts_property ON accounting_gl_accounts(property_id);

    -- 2. Journal entries column
    ALTER TABLE accounting_journal_entries ADD COLUMN IF NOT EXISTS property_id INTEGER;

    -- Drop legacy global unique constraint on entry_number if present
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_journal_entries_entry_number_key') THEN
        ALTER TABLE accounting_journal_entries DROP CONSTRAINT accounting_journal_entries_entry_number_key;
      END IF;
    END $$;

    ALTER TABLE accounting_journal_entries ALTER COLUMN property_id SET NOT NULL;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_aje_property') THEN
        ALTER TABLE accounting_journal_entries ADD CONSTRAINT fk_aje_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_journal_entries_number_per_property') THEN
        ALTER TABLE accounting_journal_entries ADD CONSTRAINT uq_journal_entries_number_per_property UNIQUE (property_id, entry_number);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_journal_entries_property ON accounting_journal_entries(property_id);
    CREATE INDEX IF NOT EXISTS idx_journal_entries_property_date ON accounting_journal_entries(property_id, entry_date);

    -- 3. Vendor payables column & indexes
    ALTER TABLE vendor_payables ADD COLUMN IF NOT EXISTS property_id INTEGER;

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='vendor_payables' AND column_name='property_id' AND is_nullable='YES') THEN
        UPDATE vendor_payables vp
        SET property_id = p.id
        FROM properties p
        WHERE vp.property_id IS NULL
          AND (
            p.property_code = 'LWG'
            OR p.name = 'OAK Lawang'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM properties p2
            WHERE p2.id <> p.id
              AND (p2.property_code = 'LWG' OR p2.name = 'OAK Lawang')
          );
      END IF;
    END $$;

    ALTER TABLE vendor_payables ALTER COLUMN property_id SET NOT NULL;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vp_property') THEN
        ALTER TABLE vendor_payables ADD CONSTRAINT fk_vp_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_vendor_payables_property ON vendor_payables(property_id);
    CREATE INDEX IF NOT EXISTS idx_vendor_payables_property_status ON vendor_payables(property_id, status);

    -- 4. Guest receivables column & indexes
    ALTER TABLE guest_receivables ADD COLUMN IF NOT EXISTS property_id INTEGER;

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='guest_receivables' AND column_name='property_id' AND is_nullable='YES') THEN
        UPDATE guest_receivables gr
        SET property_id = p.id
        FROM properties p
        WHERE gr.property_id IS NULL
          AND (
            p.property_code = 'LWG'
            OR p.name = 'OAK Lawang'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM properties p2
            WHERE p2.id <> p.id
              AND (p2.property_code = 'LWG' OR p2.name = 'OAK Lawang')
          );
      END IF;
    END $$;

    ALTER TABLE guest_receivables ALTER COLUMN property_id SET NOT NULL;

    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_gr_property') THEN
        ALTER TABLE guest_receivables ADD CONSTRAINT fk_gr_property FOREIGN KEY (property_id) REFERENCES properties(id);
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_guest_receivables_property ON guest_receivables(property_id);
    CREATE INDEX IF NOT EXISTS idx_guest_receivables_property_status ON guest_receivables(property_id, status);
  `);

  // 5. Audit logs property_id column, indexes, and permanently sealed one-time migration
  const auditMigrationClient = await pool.connect();
  try {
    await auditMigrationClient.query('BEGIN');
    await auditMigrationClient.query("SELECT pg_advisory_xact_lock(hashtext('oak_hims_schema_migrations_lock'))");

    await auditMigrationClient.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(100) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const markerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'b4b_historical_audit_backfill'"
    );
    const markerExists = (markerCheck.rowCount ?? 0) > 0;

    // Inspect pre-migration schema & data state before ensuring DDL
    const colCheck = await auditMigrationClient.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'property_id'"
    );
    const propertyColExisted = (colCheck.rowCount ?? 0) > 0;

    const fkCheck = await auditMigrationClient.query(
      "SELECT 1 FROM pg_constraint WHERE conname = 'fk_audit_logs_property'"
    );
    const fkExisted = (fkCheck.rowCount ?? 0) > 0;

    const idxCheck = await auditMigrationClient.query(
      "SELECT 1 FROM pg_class WHERE relname = 'idx_audit_logs_property_entity_record'"
    );
    const idxExisted = (idxCheck.rowCount ?? 0) > 0;

    const auditCountRes = await auditMigrationClient.query(
      "SELECT COUNT(*)::bigint AS cnt FROM audit_logs"
    );
    const totalAuditRows = BigInt(auditCountRes.rows[0]?.cnt || 0);

    // Ensure idempotent DDL: column, FK constraint, and indexes
    await auditMigrationClient.query(`
      ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS property_id INTEGER;
      ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_user_id VARCHAR(255);
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'fk_audit_logs_property'
        ) THEN
          IF EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_property_id_fkey'
          ) THEN
            ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_property_id_fkey;
          END IF;
          ALTER TABLE audit_logs ADD CONSTRAINT fk_audit_logs_property FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT;
        END IF;
      END $$;
      CREATE INDEX IF NOT EXISTS idx_audit_logs_property_entity_record ON audit_logs (property_id, entity, record_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_property_timestamp ON audit_logs (property_id, timestamp DESC);
    `);

    if (!markerExists) {
      const isAlreadyMigrated = propertyColExisted && (fkExisted || idxExisted);
      const isFreshDb = totalAuditRows === 0n;

      if (!isAlreadyMigrated && !isFreshDb) {
        // Genuine Pre-B4B Legacy DB: execute deterministic Tier A/Tier B backfill ONCE
        await auditMigrationClient.query(`
          -- Priority 1: Relational Deterministic Backfill
          UPDATE audit_logs a
          SET property_id = b.property_id
          FROM bookings b
          WHERE a.property_id IS NULL
            AND a.entity = 'BOOKING'
            AND a.record_id ~ '^[0-9]+$'
            AND b.id = a.record_id::bigint;

          UPDATE audit_logs a
          SET property_id = b.property_id
          FROM reservations r
          JOIN bookings b ON b.id = r.booking_id
          WHERE a.property_id IS NULL
            AND a.entity = 'RESERVATION'
            AND a.record_id ~ '^[0-9]+$'
            AND r.id = a.record_id::integer;

          UPDATE audit_logs a
          SET property_id = rm.property_id
          FROM rooms rm
          WHERE a.property_id IS NULL
            AND a.entity = 'ROOM'
            AND a.record_id ~ '^[0-9]+$'
            AND rm.id = a.record_id::integer;

          UPDATE audit_logs a
          SET property_id = rt.property_id
          FROM room_types rt
          WHERE a.property_id IS NULL
            AND a.entity = 'ROOM_TYPE'
            AND a.record_id ~ '^[0-9]+$'
            AND rt.id = a.record_id::integer;

          UPDATE audit_logs a
          SET property_id = rc.property_id
          FROM room_categories rc
          WHERE a.property_id IS NULL
            AND a.entity = 'ROOM_CATEGORY'
            AND a.record_id ~ '^[0-9]+$'
            AND rc.id = a.record_id::integer;

          -- Priority 2: Payload Deterministic Backfill (crash-safe regex extraction, zero JSON casting failure)
          UPDATE audit_logs a
          SET property_id = p.id
          FROM properties p
          WHERE a.property_id IS NULL
            AND a.new_value IS NOT NULL
            AND (
              COALESCE(SUBSTRING(a.new_value FROM '"property_id"[[:space:]]*:[[:space:]]*([0-9]+)'), '0')::bigint = p.id
              OR
              COALESCE(SUBSTRING(a.new_value FROM '"propertyId"[[:space:]]*:[[:space:]]*([0-9]+)'), '0')::bigint = p.id
            );
        `);
      }

      // Record sealed migration marker for b4b
      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('b4b_historical_audit_backfill')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // B4C2-B1: Dated Room Operational Blocks migration sealing
    await auditMigrationClient.query(`
      CREATE TABLE IF NOT EXISTS room_operational_blocks (
        id SERIAL PRIMARY KEY,
        property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
        room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
        block_type VARCHAR(20) NOT NULL,
        start_date DATE NOT NULL,
        end_date DATE NOT NULL,
        reason VARCHAR(255),
        maintenance_task_id INTEGER REFERENCES maintenance_tasks(id) ON DELETE SET NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        created_by VARCHAR(100),
        created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        released_by VARCHAR(100),
        released_at TIMESTAMP WITHOUT TIME ZONE,
        CONSTRAINT chk_room_operational_blocks_dates CHECK (end_date > start_date),
        CONSTRAINT chk_room_operational_blocks_type CHECK (block_type IN ('OUT_OF_ORDER', 'OUT_OF_SERVICE')),
        CONSTRAINT chk_room_operational_blocks_status CHECK (status IN ('ACTIVE', 'RELEASED', 'CANCELLED'))
      );

      CREATE INDEX IF NOT EXISTS idx_room_operational_blocks_prop_status_dates
        ON room_operational_blocks (property_id, status, start_date, end_date);
      CREATE INDEX IF NOT EXISTS idx_room_operational_blocks_room_status_dates
        ON room_operational_blocks (room_id, status, start_date, end_date);
      CREATE INDEX IF NOT EXISTS idx_room_operational_blocks_room_type_dates
        ON room_operational_blocks (room_type_id, status, start_date, end_date);

      INSERT INTO schema_migrations (version)
      VALUES ('b4c2_1_room_operational_blocks')
      ON CONFLICT (version) DO NOTHING;
    `);

    // Phase GO-LIVE-GUEST-B1: Guest Master & Reservation-Guest Relational Foundation
    const guestMarkerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'guest_b1_relational_foundation'"
    );
    const guestMarkerExists = (guestMarkerCheck.rowCount ?? 0) > 0;

    await auditMigrationClient.query(`
      CREATE TABLE IF NOT EXISTS guests (
        id SERIAL PRIMARY KEY,
        full_name VARCHAR(255) NOT NULL,
        preferred_name VARCHAR(100),
        gender VARCHAR(20),
        birth_place VARCHAR(100),
        birth_date DATE,
        nationality VARCHAR(100) DEFAULT 'ID',
        phone VARCHAR(50),
        email VARCHAR(255),
        address TEXT,
        city VARCHAR(100),
        province VARCHAR(100),
        country VARCHAR(100) DEFAULT 'Indonesia',
        vip_status VARCHAR(50) NOT NULL DEFAULT 'STANDARD',
        is_blacklisted BOOLEAN NOT NULL DEFAULT FALSE,
        blacklist_reason TEXT,
        notes TEXT,
        created_property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        created_by VARCHAR(100),
        CONSTRAINT chk_guests_vip_status CHECK (vip_status IN ('STANDARD', 'VIP', 'VVIP')),
        CONSTRAINT chk_guests_gender CHECK (gender IS NULL OR gender IN ('MALE', 'FEMALE', 'OTHER'))
      );

      ALTER TABLE guests ADD COLUMN IF NOT EXISTS created_property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL;
      UPDATE guests SET created_property_id = 1 WHERE created_property_id IS NULL AND created_by = 'MIGRATION_GUEST_B1';

      CREATE INDEX IF NOT EXISTS idx_guests_phone ON guests (phone);
      CREATE INDEX IF NOT EXISTS idx_guests_email ON guests (email);
      CREATE INDEX IF NOT EXISTS idx_guests_full_name_lower ON guests (LOWER(full_name));
      CREATE INDEX IF NOT EXISTS idx_guests_created_property_id ON guests (created_property_id);

      CREATE TABLE IF NOT EXISTS reservation_guests (
        id SERIAL PRIMARY KEY,
        reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
        guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
        role VARCHAR(50) NOT NULL,
        relationship VARCHAR(100),
        is_staying BOOLEAN NOT NULL DEFAULT TRUE,
        identity_verified BOOLEAN NOT NULL DEFAULT FALSE,
        relation_source VARCHAR(100) NOT NULL DEFAULT 'MANUAL_ENTRY',
        is_legacy_inferred BOOLEAN NOT NULL DEFAULT FALSE,
        checked_in_at TIMESTAMP WITH TIME ZONE,
        checked_out_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT chk_reservation_guests_role CHECK (role IN ('BOOKER', 'PRIMARY_GUEST', 'ADDITIONAL_GUEST'))
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_single_primary_guest
        ON reservation_guests (reservation_id)
        WHERE role = 'PRIMARY_GUEST';

      CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_guest_role
        ON reservation_guests (reservation_id, guest_id, role);

      CREATE INDEX IF NOT EXISTS idx_reservation_guests_reservation_id
        ON reservation_guests (reservation_id);

      CREATE INDEX IF NOT EXISTS idx_reservation_guests_guest_id
        ON reservation_guests (guest_id);
    `);

    if (!guestMarkerExists) {
      // Deterministic legacy migration: link existing reservations to guest master
      await auditMigrationClient.query(`
        WITH distinct_legacy_guests AS (
          SELECT
            MIN(TRIM(guest_name)) AS full_name,
            NULLIF(TRIM(guest_phone), '') AS phone
          FROM reservations
          WHERE guest_name IS NOT NULL AND TRIM(guest_name) != ''
          GROUP BY LOWER(TRIM(guest_name)), NULLIF(TRIM(guest_phone), '')
        )
        INSERT INTO guests (full_name, phone, vip_status, is_blacklisted, created_at, updated_at, created_by)
        SELECT
          full_name,
          phone,
          'STANDARD',
          false,
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP,
          'MIGRATION_GUEST_B1'
        FROM distinct_legacy_guests
        ON CONFLICT DO NOTHING;

        WITH res_mapping AS (
          SELECT
            r.id AS reservation_id,
            g.id AS guest_id,
            r.checked_in_at,
            r.checked_out_at
          FROM reservations r
          JOIN guests g ON
            LOWER(TRIM(r.guest_name)) = LOWER(TRIM(g.full_name))
            AND (
              (NULLIF(TRIM(r.guest_phone), '') IS NULL AND g.phone IS NULL)
              OR
              (NULLIF(TRIM(r.guest_phone), '') = g.phone)
            )
        )
        INSERT INTO reservation_guests (
          reservation_id,
          guest_id,
          role,
          relationship,
          is_staying,
          identity_verified,
          relation_source,
          is_legacy_inferred,
          checked_in_at,
          checked_out_at,
          created_at,
          updated_at
        )
        SELECT
          reservation_id,
          guest_id,
          'PRIMARY_GUEST',
          'SELF',
          true,
          false,
          'LEGACY_RESERVATION_SNAPSHOT',
          true,
          checked_in_at,
          checked_out_at,
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP
        FROM res_mapping
        ON CONFLICT (reservation_id, guest_id, role) DO NOTHING;

        INSERT INTO schema_migrations (version)
        VALUES ('guest_b1_relational_foundation')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 7. Payment correction, void & immutable reversal schema migration
    const paymentCorrMarkerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'payment_correction_void_schema_v1'"
    );
    if ((paymentCorrMarkerCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS reference_payment_id INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL;
        ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS correction_group_id VARCHAR(100);
        ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS reason_code VARCHAR(50);
        ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS reason_text TEXT;
        ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS created_by VARCHAR(100);

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_reservation ON payment_transactions (reservation_id);
        CREATE INDEX IF NOT EXISTS idx_payment_transactions_ref_payment ON payment_transactions (reference_payment_id);
        CREATE INDEX IF NOT EXISTS idx_payment_transactions_correction_group ON payment_transactions (correction_group_id);

        INSERT INTO schema_migrations (version)
        VALUES ('payment_correction_void_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 8. Payment evidence schema migration
    const paymentEvidenceMarkerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'payment_evidence_schema_v1'"
    );
    if ((paymentEvidenceMarkerCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS payment_evidences (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
          payment_transaction_id INTEGER NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
          evidence_type VARCHAR(50) NOT NULL,
          storage_key VARCHAR(500) NOT NULL,
          original_filename VARCHAR(255) NOT NULL,
          mime_type VARCHAR(100) NOT NULL,
          file_size_bytes BIGINT NOT NULL,
          note TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          uploaded_by_user_id VARCHAR(100),
          uploaded_by_name_snapshot VARCHAR(150),
          uploaded_by_role_snapshot VARCHAR(100),
          uploaded_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          deactivated_by_user_id VARCHAR(100),
          deactivated_by_name_snapshot VARCHAR(150),
          deactivated_by_role_snapshot VARCHAR(100),
          deactivated_at TIMESTAMP WITHOUT TIME ZONE,
          deactivation_reason TEXT,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_payment_evidences_payment ON payment_evidences (payment_transaction_id);
        CREATE INDEX IF NOT EXISTS idx_payment_evidences_reservation ON payment_evidences (reservation_id);
        CREATE INDEX IF NOT EXISTS idx_payment_evidences_property ON payment_evidences (property_id);
        CREATE INDEX IF NOT EXISTS idx_payment_evidences_uploaded_at ON payment_evidences (uploaded_at);
        CREATE INDEX IF NOT EXISTS idx_payment_evidences_active ON payment_evidences (is_active);

        INSERT INTO schema_migrations (version)
        VALUES ('payment_evidence_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 9. Housekeeping operations & checklist schema migration (HK-OPS-1)
    const hkOpsMarkerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_operations_schema_v1'"
    );
    if ((hkOpsMarkerCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- Upgrade housekeeping_tasks table
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS task_category VARCHAR(30) NOT NULL DEFAULT 'ROOM_OPERATIONS';
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS title VARCHAR(255);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS description TEXT;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS assigned_department VARCHAR(50) DEFAULT 'Housekeeping';
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS assigned_user_id INTEGER;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS assigned_user_name_snapshot VARCHAR(150);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS requested_by_user_id INTEGER;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS requested_by_name_snapshot VARCHAR(150);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS requested_by_role_snapshot VARCHAR(100);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMP WITHOUT TIME ZONE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMP WITHOUT TIME ZONE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS started_at TIMESTAMP WITHOUT TIME ZONE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP WITHOUT TIME ZONE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP WITHOUT TIME ZONE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS completion_note TEXT;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS blocked_reason TEXT;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS source_type VARCHAR(50) DEFAULT 'MANUAL';
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS source_entity_id VARCHAR(100);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS inspection_result VARCHAR(30);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS issue_type VARCHAR(50);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS issue_note TEXT;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS estimated_charge NUMERIC(12, 2);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS task_number VARCHAR(60);

        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_property_status ON housekeeping_tasks (property_id, status);
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_room ON housekeeping_tasks (room_id);
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_reservation ON housekeeping_tasks (reservation_id);
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_category ON housekeeping_tasks (task_category);
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_type ON housekeeping_tasks (task_type);
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_task_number ON housekeeping_tasks (task_number);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_housekeeping_tasks_task_number ON housekeeping_tasks (task_number) WHERE task_number IS NOT NULL;

        -- Checklist Templates
        CREATE TABLE IF NOT EXISTS checklist_templates (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          code VARCHAR(50) NOT NULL,
          name VARCHAR(150) NOT NULL,
          task_type VARCHAR(50) NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          requires_verification BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_checklist_templates_prop_code UNIQUE (property_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_checklist_templates_prop ON checklist_templates (property_id);

        -- Checklist Template Groups
        CREATE TABLE IF NOT EXISTS checklist_template_groups (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          template_id INTEGER NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
          code VARCHAR(50),
          name VARCHAR(150) NOT NULL,
          description TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_checklist_template_groups_template ON checklist_template_groups (template_id);
        CREATE INDEX IF NOT EXISTS idx_checklist_template_groups_prop ON checklist_template_groups (property_id);

        -- Checklist Template Items
        CREATE TABLE IF NOT EXISTS checklist_template_items (
          id SERIAL PRIMARY KEY,
          template_id INTEGER NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
          group_id INTEGER REFERENCES checklist_template_groups(id) ON DELETE SET NULL,
          section VARCHAR(100) NOT NULL,
          label VARCHAR(255) NOT NULL,
          description TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_required BOOLEAN NOT NULL DEFAULT TRUE,
          requires_note BOOLEAN NOT NULL DEFAULT FALSE,
          requires_photo BOOLEAN NOT NULL DEFAULT FALSE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_checklist_template_items_template ON checklist_template_items (template_id);
        CREATE INDEX IF NOT EXISTS idx_checklist_template_items_group ON checklist_template_items (group_id);

        -- Task Checklist Snapshot Items
        CREATE TABLE IF NOT EXISTS housekeeping_task_checklist_items (
          id SERIAL PRIMARY KEY,
          task_id INTEGER NOT NULL REFERENCES housekeeping_tasks(id) ON DELETE CASCADE,
          template_item_id INTEGER REFERENCES checklist_template_items(id) ON DELETE SET NULL,
          group_id INTEGER,
          source_group_id INTEGER,
          group_code VARCHAR(50),
          group_name VARCHAR(150),
          group_sort_order INTEGER NOT NULL DEFAULT 0,
          section VARCHAR(100) NOT NULL,
          label VARCHAR(255) NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_required BOOLEAN NOT NULL DEFAULT TRUE,
          requires_note BOOLEAN NOT NULL DEFAULT FALSE,
          requires_photo BOOLEAN NOT NULL DEFAULT FALSE,
          is_completed BOOLEAN NOT NULL DEFAULT FALSE,
          completed_at TIMESTAMP WITHOUT TIME ZONE,
          completed_by_name VARCHAR(150),
          note TEXT,
          photo_storage_key VARCHAR(500),
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_task_checklist_items_task ON housekeeping_task_checklist_items (task_id);

        -- Property Housekeeping Settings
        CREATE TABLE IF NOT EXISTS property_housekeeping_settings (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL UNIQUE REFERENCES properties(id) ON DELETE RESTRICT,
          require_final_inspection BOOLEAN NOT NULL DEFAULT FALSE,
          require_checkout_room_check BOOLEAN NOT NULL DEFAULT FALSE,
          allow_calendar_room_status_override BOOLEAN NOT NULL DEFAULT FALSE,
          default_cleaning_template_code VARCHAR(50) NOT NULL DEFAULT 'STANDARD_ROOM_CLEANING',
          default_checkout_template_code VARCHAR(50) NOT NULL DEFAULT 'CHECKOUT_INSPECTION',
          housekeeping_category_bulk_check_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_property_hk_settings_prop ON property_housekeeping_settings (property_id);

        INSERT INTO schema_migrations (version)
        VALUES ('housekeeping_operations_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      // Seed standard default templates and settings for all existing properties
      const propsRes = await auditMigrationClient.query('SELECT id FROM properties');
      for (const prop of propsRes.rows) {
        const propId = prop.id;

        // Settings
        await auditMigrationClient.query(`
          INSERT INTO property_housekeeping_settings (property_id, require_final_inspection, require_checkout_room_check, allow_calendar_room_status_override)
          VALUES ($1, false, false, false)
          ON CONFLICT (property_id) DO NOTHING
        `, [propId]);

        // Template 1: STANDARD_ROOM_CLEANING
        const t1Res = await auditMigrationClient.query(`
          INSERT INTO checklist_templates (property_id, code, name, task_type, is_active, requires_verification)
          VALUES ($1, 'STANDARD_ROOM_CLEANING', 'Standard Room Cleaning', 'ROOM_CLEANING', true, false)
          ON CONFLICT (property_id, code) DO UPDATE SET updated_at = NOW()
          RETURNING id
        `, [propId]);
        const t1Id = t1Res.rows[0]?.id;
        if (t1Id) {
          const count1 = await auditMigrationClient.query('SELECT COUNT(*) as c FROM checklist_template_items WHERE template_id = $1', [t1Id]);
          if (Number(count1.rows[0].c) === 0) {
            await auditMigrationClient.query(`
              INSERT INTO checklist_template_items (template_id, section, label, sort_order, is_required)
              VALUES
                ($1, 'BEDROOM', 'Sprei diganti / diperiksa', 1, true),
                ($1, 'BEDROOM', 'Bed dibuat rapi', 2, true),
                ($1, 'BEDROOM', 'Bantal diperiksa', 3, true),
                ($1, 'BEDROOM', 'Lantai dibersihkan', 4, true),
                ($1, 'BEDROOM', 'Debu furniture dibersihkan', 5, true),
                ($1, 'BATHROOM', 'Toilet dibersihkan', 6, true),
                ($1, 'BATHROOM', 'Shower dibersihkan', 7, true),
                ($1, 'BATHROOM', 'Handuk diganti / diperiksa', 8, true),
                ($1, 'BATHROOM', 'Amenities dilengkapi', 9, true),
                ($1, 'BATHROOM', 'Air panas diperiksa', 10, true),
                ($1, 'ROOM_AMENITIES', 'Air mineral tersedia', 11, true),
                ($1, 'ROOM_AMENITIES', 'Coffee / tea replenished', 12, false),
                ($1, 'ROOM_AMENITIES', 'Trash bin kosong', 13, true),
                ($1, 'ROOM_AMENITIES', 'AC diperiksa', 14, true),
                ($1, 'ROOM_AMENITIES', 'TV / remote tersedia', 15, true),
                ($1, 'FINAL_CHECK', 'Tidak ada barang tamu tertinggal', 16, true),
                ($1, 'FINAL_CHECK', 'Tidak ada kerusakan terlihat', 17, true),
                ($1, 'FINAL_CHECK', 'Kondisi kamar siap untuk tamu berikutnya', 18, true)
            `, [t1Id]);
          }
        }

        // Template 2: CHECKOUT_INSPECTION
        const t2Res = await auditMigrationClient.query(`
          INSERT INTO checklist_templates (property_id, code, name, task_type, is_active, requires_verification)
          VALUES ($1, 'CHECKOUT_INSPECTION', 'Checkout Inspection', 'CHECKOUT_ROOM_CHECK', true, false)
          ON CONFLICT (property_id, code) DO UPDATE SET updated_at = NOW()
          RETURNING id
        `, [propId]);
        const t2Id = t2Res.rows[0]?.id;
        if (t2Id) {
          const count2 = await auditMigrationClient.query('SELECT COUNT(*) as c FROM checklist_template_items WHERE template_id = $1', [t2Id]);
          if (Number(count2.rows[0].c) === 0) {
            await auditMigrationClient.query(`
              INSERT INTO checklist_template_items (template_id, section, label, sort_order, is_required)
              VALUES
                ($1, 'CHECKOUT_INSPECTION', 'Minibar checked', 1, true),
                ($1, 'CHECKOUT_INSPECTION', 'Linen / towel checked', 2, true),
                ($1, 'CHECKOUT_INSPECTION', 'Hotel inventory complete', 3, true),
                ($1, 'CHECKOUT_INSPECTION', 'No visible room damage', 4, true),
                ($1, 'CHECKOUT_INSPECTION', 'No hotel property missing', 5, true),
                ($1, 'CHECKOUT_INSPECTION', 'Guest belongings / Lost & Found checked', 6, true),
                ($1, 'CHECKOUT_INSPECTION', 'Other room condition checked', 7, false)
            `, [t2Id]);
          }
        }

        // Template 3: FINAL_INSPECTION
        const t3Res = await auditMigrationClient.query(`
          INSERT INTO checklist_templates (property_id, code, name, task_type, is_active, requires_verification)
          VALUES ($1, 'FINAL_INSPECTION', 'Supervisor Final Inspection', 'FINAL_INSPECTION', true, false)
          ON CONFLICT (property_id, code) DO UPDATE SET updated_at = NOW()
          RETURNING id
        `, [propId]);
        const t3Id = t3Res.rows[0]?.id;
        if (t3Id) {
          const count3 = await auditMigrationClient.query('SELECT COUNT(*) as c FROM checklist_template_items WHERE template_id = $1', [t3Id]);
          if (Number(count3.rows[0].c) === 0) {
            await auditMigrationClient.query(`
              INSERT INTO checklist_template_items (template_id, section, label, sort_order, is_required)
              VALUES
                ($1, 'SUPERVISOR_INSPECTION', 'Bed presentation sesuai standard', 1, true),
                ($1, 'SUPERVISOR_INSPECTION', 'Bathroom standard', 2, true),
                ($1, 'SUPERVISOR_INSPECTION', 'Amenities complete', 3, true),
                ($1, 'SUPERVISOR_INSPECTION', 'No odor', 4, true),
                ($1, 'SUPERVISOR_INSPECTION', 'AC / TV / lighting normal', 5, true),
                ($1, 'SUPERVISOR_INSPECTION', 'No visible defect', 6, true)
            `, [t3Id]);
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // MIGRATION 10: Property Modular Features & Sub-Feature Flags
    // -------------------------------------------------------------------------
    const hasFeaturesMigration = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'property_feature_flags_v1'`
    );

    if ((hasFeaturesMigration.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS property_features (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          feature_key VARCHAR(100) NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_by VARCHAR(255),
          CONSTRAINT uq_property_feature UNIQUE (property_id, feature_key)
        );
        CREATE INDEX IF NOT EXISTS idx_property_features_prop ON property_features (property_id);

        INSERT INTO schema_migrations (version)
        VALUES ('property_feature_flags_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      // Seed standard default feature flags for all existing properties
      const propsRes = await auditMigrationClient.query('SELECT id FROM properties');
      for (const prop of propsRes.rows) {
        const propId = prop.id;
        await auditMigrationClient.query(`
          INSERT INTO property_features (property_id, feature_key, enabled)
          VALUES
            ($1, 'housekeeping.enabled', TRUE),
            ($1, 'housekeeping.room_operations', TRUE),
            ($1, 'housekeeping.checkout_inspection', TRUE),
            ($1, 'housekeeping.final_inspection', TRUE),
            ($1, 'housekeeping.service_requests', TRUE),
            ($1, 'housekeeping.department_tasks', TRUE),
            ($1, 'housekeeping.public_area_cleaning', FALSE),
            ($1, 'housekeeping.recurring_cleaning', FALSE),
            ($1, 'housekeeping.laundry', FALSE),
            ($1, 'housekeeping.laundry_internal', FALSE),
            ($1, 'housekeeping.laundry_vendor', FALSE),
            ($1, 'housekeeping.guest_laundry', FALSE),
            ($1, 'housekeeping.linen_inventory', FALSE),
            ($1, 'housekeeping.amenities_inventory', FALSE),
            ($1, 'housekeeping.chemical_inventory', FALSE),
            ($1, 'housekeeping.hk_pantry_inventory', FALSE),
            ($1, 'housekeeping.lost_and_found', FALSE),
            ($1, 'housekeeping.linen', FALSE),
            ($1, 'housekeeping.amenities', FALSE),
            ($1, 'front_office.enabled', TRUE),
            ($1, 'pos.enabled', TRUE),
            ($1, 'finance.enabled', TRUE),
            ($1, 'hrd.enabled', TRUE),
            ($1, 'events_banquet.enabled', FALSE),
            ($1, 'marketing.enabled', TRUE),
            ($1, 'purchasing.enabled', FALSE),
            ($1, 'general_affair.enabled', FALSE)
          ON CONFLICT (property_id, feature_key) DO NOTHING
        `, [propId]);
      }
    }

    // -------------------------------------------------------------------------
    // MIGRATION 11: Employee Attendance Records, Settings & HK Task Archive (EMP-MOBILE-1)
    // -------------------------------------------------------------------------
    const hasAttendanceMigration = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'employee_attendance_schema_v1'`
    );

    if ((hasAttendanceMigration.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Employee Attendance Records
        CREATE TABLE IF NOT EXISTS employee_attendance_records (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          employee_id INTEGER REFERENCES hr_employees(id) ON DELETE SET NULL,
          employee_name VARCHAR(150) NOT NULL,
          department VARCHAR(80),
          attendance_date DATE NOT NULL,
          attendance_type VARCHAR(30) NOT NULL,
          server_recorded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
          latitude NUMERIC(10, 7),
          longitude NUMERIC(10, 7),
          location_accuracy_meters NUMERIC(10, 2),
          property_distance_meters NUMERIC(10, 2),
          geofence_result VARCHAR(30) NOT NULL DEFAULT 'DISABLED',
          photo_storage_key TEXT,
          source VARCHAR(30) NOT NULL DEFAULT 'MOBILE_WEB',
          status VARCHAR(30) NOT NULL DEFAULT 'ACCEPTED',
          reason TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_attendance_records_prop_date ON employee_attendance_records (property_id, attendance_date);
        CREATE INDEX IF NOT EXISTS idx_attendance_records_employee ON employee_attendance_records (employee_id);
        CREATE INDEX IF NOT EXISTS idx_attendance_records_status ON employee_attendance_records (status);

        -- 2. Property Attendance Settings
        CREATE TABLE IF NOT EXISTS property_attendance_settings (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL UNIQUE REFERENCES properties(id) ON DELETE RESTRICT,
          attendance_enabled BOOLEAN NOT NULL DEFAULT TRUE,
          require_employee_attendance BOOLEAN NOT NULL DEFAULT TRUE,
          require_checkin_photo BOOLEAN NOT NULL DEFAULT TRUE,
          require_checkout_photo BOOLEAN NOT NULL DEFAULT FALSE,
          geofence_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          geofence_latitude NUMERIC(10, 7),
          geofence_longitude NUMERIC(10, 7),
          geofence_radius_meters NUMERIC(10, 2) DEFAULT 100,
          outside_geofence_policy VARCHAR(30) NOT NULL DEFAULT 'ALLOW_WITH_REASON',
          exempt_roles JSONB DEFAULT '["Owner", "General Manager"]'::jsonb,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_property_attendance_settings_prop ON property_attendance_settings (property_id);

        -- 3. Housekeeping Tasks Archive / Correction columns
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS archived_by VARCHAR(150);
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS archive_reason TEXT;
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_archived ON housekeeping_tasks (is_archived);

        INSERT INTO schema_migrations (version)
        VALUES ('employee_attendance_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      // Seed standard attendance settings and feature flags for all existing properties
      const propsRes = await auditMigrationClient.query('SELECT id FROM properties');
      for (const prop of propsRes.rows) {
        const propId = prop.id;
        // Attendance Settings
        await auditMigrationClient.query(`
          INSERT INTO property_attendance_settings (
            property_id, attendance_enabled, require_employee_attendance,
            require_checkin_photo, require_checkout_photo, geofence_enabled,
            geofence_radius_meters, outside_geofence_policy
          )
          VALUES ($1, TRUE, TRUE, TRUE, FALSE, FALSE, 100, 'ALLOW_WITH_REASON')
          ON CONFLICT (property_id) DO NOTHING
        `, [propId]);

        // Feature flags for Employee Mobile & Attendance
        await auditMigrationClient.query(`
          INSERT INTO property_features (property_id, feature_key, enabled)
          VALUES
            ($1, 'hrd.attendance', TRUE),
            ($1, 'hrd.attendance_photo', TRUE),
            ($1, 'hrd.attendance_geofence', FALSE),
            ($1, 'employee_mobile.enabled', TRUE),
            ($1, 'employee_mobile.notifications', TRUE)
          ON CONFLICT (property_id, feature_key) DO NOTHING
        `, [propId]);
      }
    }

    // -------------------------------------------------------------------------
    // MIGRATION 12: Housekeeping Finding Types Catalog & Checklist Configuration
    // -------------------------------------------------------------------------
    const hasFindingTypesMigration = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_finding_types_schema_v1'`
    );

    if ((hasFindingTypesMigration.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS housekeeping_finding_types (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          code VARCHAR(50) NOT NULL,
          label VARCHAR(150) NOT NULL,
          description TEXT,
          severity VARCHAR(30) NOT NULL DEFAULT 'MEDIUM',
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          note_required BOOLEAN NOT NULL DEFAULT FALSE,
          photo_required BOOLEAN NOT NULL DEFAULT FALSE,
          estimated_charge_allowed BOOLEAN NOT NULL DEFAULT TRUE,
          supervisor_review_required BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_housekeeping_finding_types_prop_code UNIQUE (property_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_hk_finding_types_prop ON housekeeping_finding_types (property_id);
        CREATE INDEX IF NOT EXISTS idx_hk_finding_types_active ON housekeeping_finding_types (property_id, is_active);

        INSERT INTO schema_migrations (version)
        VALUES ('housekeeping_finding_types_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      // Seed standard default finding types for all existing properties
      const propsRes = await auditMigrationClient.query('SELECT id FROM properties');
      for (const prop of propsRes.rows) {
        const propId = prop.id;
        const findingSeeds = [
          { code: 'MINIBAR', label: 'Minibar / Konsumsi Tamu', desc: 'Item minibar terkonsumsi atau belum terisi', severity: 'LOW', sort: 1, noteReq: false, photoReq: false, chargeAllowed: true, supReview: false },
          { code: 'REMOTE_TV_HILANG', label: 'Remote TV Hilang / Rusak', desc: 'Remote TV tidak ditemukan di kamar atau rusak fisik', severity: 'MEDIUM', sort: 2, noteReq: false, photoReq: false, chargeAllowed: true, supReview: false },
          { code: 'REMOTE_AC_HILANG', label: 'Remote AC Hilang / Rusak', desc: 'Remote AC tidak ditemukan di kamar atau rusak fisik', severity: 'MEDIUM', sort: 3, noteReq: false, photoReq: false, chargeAllowed: true, supReview: false },
          { code: 'HANDUK_KURANG', label: 'Handuk Kurang / Rusak', desc: 'Handuk mandi/wajah hilang, sobek, atau noda permanen', severity: 'LOW', sort: 4, noteReq: false, photoReq: false, chargeAllowed: true, supReview: false },
          { code: 'LINEN_RUSAK', label: 'Linen / Sprei Rusak / Noda Berat', desc: 'Sprei, duvet cover, atau sarung bantal sobek/terbakar/noda darah/luntur', severity: 'MEDIUM', sort: 5, noteReq: false, photoReq: false, chargeAllowed: true, supReview: false },
          { code: 'BARANG_HILANG', label: 'Barang Hotel Hilang', desc: 'Inventaris kamar (mug, ketel, hair dryer, hanger) hilang', severity: 'HIGH', sort: 6, noteReq: true, photoReq: false, chargeAllowed: true, supReview: true },
          { code: 'KERUSAKAN_FURNITURE', label: 'Kerusakan Furniture', desc: 'Meja, kursi, lemari, ranjang patah/tergores berat', severity: 'HIGH', sort: 7, noteReq: true, photoReq: true, chargeAllowed: true, supReview: true },
          { code: 'KERUSAKAN_ELEKTRONIK', label: 'Kerusakan Elektronik', desc: 'TV, AC, Water Heater, Lampu tidak berfungsi karena kerusakan fisik', severity: 'HIGH', sort: 8, noteReq: true, photoReq: true, chargeAllowed: true, supReview: true },
          { code: 'LOST_AND_FOUND', label: 'Lost & Found (Barang Tamu Tertinggal)', desc: 'Barang milik tamu tertinggal di kamar saat checkout', severity: 'INFO', sort: 9, noteReq: true, photoReq: false, chargeAllowed: false, supReview: false },
          { code: 'LAINNYA', label: 'Lainnya / Catatan Khusus', desc: 'Temuan atau insiden khusus lainnya di kamar', severity: 'INFO', sort: 10, noteReq: true, photoReq: false, chargeAllowed: true, supReview: false }
        ];

        for (const item of findingSeeds) {
          await auditMigrationClient.query(`
            INSERT INTO housekeeping_finding_types (
              property_id, code, label, description, severity, sort_order,
              note_required, photo_required, estimated_charge_allowed, supervisor_review_required, is_active
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
            ON CONFLICT (property_id, code) DO NOTHING
          `, [
            propId, item.code, item.label, item.desc, item.severity, item.sort,
            item.noteReq, item.photoReq, item.chargeAllowed, item.supReview
          ]);
        }
      }
    }

    // -------------------------------------------------------------
    // MIGRATION 13: hrd_account_and_role_policy_schema_v1
    // -------------------------------------------------------------
    const m13Res = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'hrd_account_and_role_policy_schema_v1'"
    );
    if (m13Res.rows.length === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS hrd_role_policies (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          allow_hrd_assign_owner_role BOOLEAN NOT NULL DEFAULT FALSE,
          allow_hrd_assign_gm_role BOOLEAN NOT NULL DEFAULT FALSE,
          allow_hrd_assign_dept_manager_role BOOLEAN NOT NULL DEFAULT TRUE,
          allow_hrd_assign_accountant_role BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_hrd_role_policies_prop UNIQUE (property_id)
        );
        CREATE INDEX IF NOT EXISTS idx_hrd_role_policies_prop ON hrd_role_policies (property_id);

        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE;
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS role VARCHAR(50) DEFAULT 'Crew';
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS username VARCHAR(100);
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS email VARCHAR(150);
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS phone VARCHAR(50);
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
        CREATE INDEX IF NOT EXISTS idx_hr_employees_prop ON hr_employees (property_id);
        CREATE INDEX IF NOT EXISTS idx_hr_employees_active ON hr_employees (property_id, is_active);

        INSERT INTO schema_migrations (version)
        VALUES ('hrd_account_and_role_policy_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      // Seed default HRD role policy for all existing properties
      const propsRes = await auditMigrationClient.query('SELECT id FROM properties');
      for (const prop of propsRes.rows) {
        await auditMigrationClient.query(`
          INSERT INTO hrd_role_policies (
            property_id, allow_hrd_assign_owner_role, allow_hrd_assign_gm_role,
            allow_hrd_assign_dept_manager_role, allow_hrd_assign_accountant_role
          )
          VALUES ($1, FALSE, FALSE, TRUE, TRUE)
          ON CONFLICT (property_id) DO NOTHING
        `, [prop.id]);
      }
    }

    // Employees must always receive their property from the creating flow.
    // Drop the legacy implicit Property 1 default without rewriting rows.
    await auditMigrationClient.query(`
      ALTER TABLE hr_employees ALTER COLUMN property_id DROP DEFAULT;
    `);

    // -------------------------------------------------------------
    // MIGRATION 14: housekeeping_finding_blocking_schema_v1
    // -------------------------------------------------------------
    const m14Res = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_finding_blocking_schema_v1'"
    );
    if (m14Res.rows.length === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE housekeeping_finding_types ADD COLUMN IF NOT EXISTS block_room_ready BOOLEAN NOT NULL DEFAULT FALSE;

        CREATE TABLE IF NOT EXISTS housekeeping_task_findings (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          task_id INTEGER REFERENCES housekeeping_tasks(id) ON DELETE SET NULL,
          room_id INTEGER REFERENCES rooms(id) ON DELETE CASCADE,
          room_number VARCHAR(50),
          reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,
          finding_type_id INTEGER REFERENCES housekeeping_finding_types(id) ON DELETE SET NULL,
          finding_type_code VARCHAR(50) NOT NULL,
          finding_type_label VARCHAR(150) NOT NULL,
          severity VARCHAR(30) NOT NULL DEFAULT 'MEDIUM',
          notes TEXT,
          photo_storage_key TEXT,
          estimated_charge NUMERIC(12, 2) DEFAULT 0,
          block_room_ready BOOLEAN NOT NULL DEFAULT FALSE,
          status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
          reported_by_user_id INTEGER,
          reported_by_name VARCHAR(150),
          reported_by_role VARCHAR(100),
          reported_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          resolved_by_user_id INTEGER,
          resolved_by_name VARCHAR(150),
          resolved_by_role VARCHAR(100),
          resolved_at TIMESTAMP WITH TIME ZONE,
          resolution_note TEXT,
          verified_by_user_id INTEGER,
          verified_by_name VARCHAR(150),
          verified_by_role VARCHAR(100),
          verified_at TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_hk_task_findings_task ON housekeeping_task_findings (task_id);
        CREATE INDEX IF NOT EXISTS idx_hk_task_findings_room_status ON housekeeping_task_findings (room_id, status);
        CREATE INDEX IF NOT EXISTS idx_hk_task_findings_prop_status ON housekeeping_task_findings (property_id, status);

        UPDATE housekeeping_finding_types
        SET block_room_ready = TRUE
        WHERE code IN ('KERUSAKAN_FURNITURE', 'KERUSAKAN_ELEKTRONIK', 'AC_TIDAK_DINGIN', 'KEBOCORAN_AIR', 'KELISTRIKAN_RUSAK');

        INSERT INTO schema_migrations (version)
        VALUES ('housekeeping_finding_blocking_schema_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      // Seed blocking finding types for all properties if not already present
      const allProps = await auditMigrationClient.query('SELECT id FROM properties');
      for (const p of allProps.rows) {
        const blockingSeeds = [
          { code: 'AC_TIDAK_DINGIN', label: 'AC Tidak Dingin / Rusak', desc: 'Unit pendingin ruangan tidak dingin, bising, atau mati total', severity: 'HIGH', sort: 11, blockReady: true, noteReq: true, photoReq: false, chargeAllowed: false, supReview: true },
          { code: 'KEBOCORAN_AIR', label: 'Kebocoran Air / Pipa Rusak', desc: 'Kebocoran pipa, wastafel, toilet, atau rembesan plafon', severity: 'HIGH', sort: 12, blockReady: true, noteReq: true, photoReq: true, chargeAllowed: false, supReview: true },
          { code: 'KELISTRIKAN_RUSAK', label: 'Kelistrikan Rusak / Korsleting', desc: 'Saklar, stop kontak, atau instalasi listrik bermasalah dan berbahaya', severity: 'CRITICAL', sort: 13, blockReady: true, noteReq: true, photoReq: false, chargeAllowed: false, supReview: true }
        ];

        for (const item of blockingSeeds) {
          await auditMigrationClient.query(`
            INSERT INTO housekeeping_finding_types (
              property_id, code, label, description, severity, sort_order,
              note_required, photo_required, estimated_charge_allowed, supervisor_review_required, block_room_ready, is_active
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE)
            ON CONFLICT (property_id, code) DO UPDATE
            SET block_room_ready = EXCLUDED.block_room_ready,
                updated_at = NOW();
          `, [
            p.id, item.code, item.label, item.desc, item.severity, item.sort,
            item.noteReq, item.photoReq, item.chargeAllowed, item.supReview, item.blockReady
          ]);
        }
      }
    }

    // -------------------------------------------------------------------------
    // MIGRATION 15: Housekeeping Checklist Template Hardening (EMP-MOBILE-3C)
    // -------------------------------------------------------------------------
    const hasHkChecklistHardening = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_checklist_template_hardening_v1'`
    );

    if ((hasHkChecklistHardening.rowCount ?? 0) === 0) {
      // 1. Column additions
      await auditMigrationClient.query(`
        ALTER TABLE checklist_templates
          ADD COLUMN IF NOT EXISTS description TEXT,
          ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS is_system_template BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

        ALTER TABLE checklist_template_items
          ADD COLUMN IF NOT EXISTS description TEXT,
          ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP;

        ALTER TABLE housekeeping_tasks
          ADD COLUMN IF NOT EXISTS cleaning_note TEXT,
          ADD COLUMN IF NOT EXISTS cleaning_note_by VARCHAR(150),
          ADD COLUMN IF NOT EXISTS cleaning_note_at TIMESTAMP WITHOUT TIME ZONE;

        ALTER TABLE property_housekeeping_settings
          ADD COLUMN IF NOT EXISTS default_final_inspection_template_code VARCHAR(50) NOT NULL DEFAULT 'FINAL_INSPECTION',
          ADD COLUMN IF NOT EXISTS housekeeping_category_bulk_check_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      `);

      // 2. Mark system templates
      await auditMigrationClient.query(`
        UPDATE checklist_templates
        SET is_system_template = TRUE
        WHERE code IN ('STANDARD_ROOM_CLEANING', 'CHECKOUT_INSPECTION', 'FINAL_INSPECTION');
      `);

      // 3. Ensure all default items are active for STANDARD_ROOM_CLEANING across all properties
      await auditMigrationClient.query(`
        UPDATE checklist_template_items
        SET is_active = TRUE
        WHERE template_id IN (
          SELECT id FROM checklist_templates WHERE code = 'STANDARD_ROOM_CLEANING'
        ) AND is_archived = FALSE;
      `);

      // 4. Seed 'Isi Minibar / Kulkas' for all STANDARD_ROOM_CLEANING templates if not exists
      const stdTemplates = await auditMigrationClient.query(`
        SELECT id, property_id FROM checklist_templates WHERE code = 'STANDARD_ROOM_CLEANING'
      `);

      for (const tpl of stdTemplates.rows) {
        const itemExists = await auditMigrationClient.query(`
          SELECT 1 FROM checklist_template_items
          WHERE template_id = $1 AND (label ILIKE '%minibar%' OR label ILIKE '%kulkas%')
        `, [tpl.id]);

        if ((itemExists.rowCount ?? 0) === 0) {
          await auditMigrationClient.query(`
            INSERT INTO checklist_template_items (
              template_id, section, label, sort_order, is_required, requires_note, requires_photo, is_active
            ) VALUES ($1, 'ROOM_AMENITIES', 'Isi Minibar / Kulkas', 16, FALSE, FALSE, FALSE, TRUE)
          `, [tpl.id]);
        }
      }

      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('housekeeping_checklist_template_hardening_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration 16: Grouped Housekeeping Checklist + Drag & Drop Sync (EMP-MOBILE-3F)
    const m16Check = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_checklist_groups_v1'`
    );
    if ((m16Check.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS checklist_template_groups (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          template_id INTEGER NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
          code VARCHAR(50),
          name VARCHAR(150) NOT NULL,
          description TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_checklist_template_groups_template ON checklist_template_groups (template_id);
        CREATE INDEX IF NOT EXISTS idx_checklist_template_groups_prop ON checklist_template_groups (property_id);

        ALTER TABLE checklist_template_items ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES checklist_template_groups(id) ON DELETE SET NULL;
        ALTER TABLE checklist_template_items ADD COLUMN IF NOT EXISTS description TEXT;
        ALTER TABLE checklist_template_items ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE checklist_template_items ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP;

        ALTER TABLE housekeeping_task_checklist_items ADD COLUMN IF NOT EXISTS group_id INTEGER;
        ALTER TABLE housekeeping_task_checklist_items ADD COLUMN IF NOT EXISTS source_group_id INTEGER;
        ALTER TABLE housekeeping_task_checklist_items ADD COLUMN IF NOT EXISTS group_code VARCHAR(50);
        ALTER TABLE housekeeping_task_checklist_items ADD COLUMN IF NOT EXISTS group_name VARCHAR(150);
        ALTER TABLE housekeeping_task_checklist_items ADD COLUMN IF NOT EXISTS group_sort_order INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE housekeeping_task_checklist_items ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP;
      `);

      // Seed & structure canonical groups for standard room cleaning templates
      const stdTemplates = await auditMigrationClient.query(`
        SELECT id, property_id FROM checklist_templates WHERE code = 'STANDARD_ROOM_CLEANING'
      `);

      for (const tpl of stdTemplates.rows) {
        // Group definitions
        const groupDefs = [
          {
            code: 'KAMAR_MANDI',
            name: 'KAMAR MANDI',
            sort_order: 10,
            items: [
              { label: 'Sabun', sort_order: 10, is_required: true },
              { label: 'Sampo', sort_order: 20, is_required: true },
              { label: 'Handuk', sort_order: 30, is_required: true },
              { label: 'Toilet', sort_order: 40, is_required: true },
              { label: 'Shower', sort_order: 50, is_required: true },
              { label: 'Wastafel', sort_order: 60, is_required: true }
            ]
          },
          {
            code: 'RUANGAN_KAMAR',
            name: 'RUANGAN KAMAR',
            sort_order: 20,
            items: [
              { label: 'Kebersihan Lantai', sort_order: 10, is_required: true },
              { label: 'Kasur / Bed', sort_order: 20, is_required: true },
              { label: 'Sprei', sort_order: 30, is_required: true },
              { label: 'Bantal', sort_order: 40, is_required: true },
              { label: 'Selimut', sort_order: 50, is_required: true },
              { label: 'Furniture', sort_order: 60, is_required: true },
              { label: 'Lampu', sort_order: 70, is_required: true },
              { label: 'AC', sort_order: 80, is_required: true },
              { label: 'TV', sort_order: 90, is_required: true },
              { label: 'Remote TV', sort_order: 100, is_required: true },
              { label: 'Remote AC', sort_order: 110, is_required: true }
            ]
          },
          {
            code: 'AMENITIES',
            name: 'AMENITIES',
            sort_order: 30,
            items: [
              { label: 'Teh', sort_order: 10, is_required: false },
              { label: 'Kopi', sort_order: 20, is_required: false },
              { label: 'Gula', sort_order: 30, is_required: false },
              { label: 'Air Mineral', sort_order: 40, is_required: true },
              { label: 'Tissue', sort_order: 50, is_required: true },
              { label: 'Perlengkapan Mandi', sort_order: 60, is_required: true }
            ]
          },
          {
            code: 'MINIBAR_KULKAS',
            name: 'MINIBAR / KULKAS',
            sort_order: 40,
            items: [
              { label: 'Coca-Cola', sort_order: 10, is_required: false },
              { label: 'Sprite', sort_order: 20, is_required: false },
              { label: 'UHT', sort_order: 30, is_required: false }
            ]
          }
        ];

        const canonicalItemIds: number[] = [];
        for (const gDef of groupDefs) {
          let groupId: number;
          const gRes = await auditMigrationClient.query(
            `SELECT id FROM checklist_template_groups WHERE template_id = $1 AND code = $2`,
            [tpl.id, gDef.code]
          );

          if ((gRes.rowCount ?? 0) > 0) {
            groupId = gRes.rows[0].id;
            await auditMigrationClient.query(
              `UPDATE checklist_template_groups SET name = $1, sort_order = $2, is_active = TRUE, is_archived = FALSE WHERE id = $3`,
              [gDef.name, gDef.sort_order, groupId]
            );
          } else {
            const insG = await auditMigrationClient.query(
              `INSERT INTO checklist_template_groups (property_id, template_id, code, name, sort_order, is_active, is_archived, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, TRUE, FALSE, NOW(), NOW())
               RETURNING id`,
              [tpl.property_id, tpl.id, gDef.code, gDef.name, gDef.sort_order]
            );
            groupId = insG.rows[0].id;
          }

          // Insert or assign items
          for (const itemDef of gDef.items) {
            const itCheck = await auditMigrationClient.query(
              `SELECT id FROM checklist_template_items WHERE template_id = $1 AND (label ILIKE $2 OR label = $3)`,
              [tpl.id, `%${itemDef.label}%`, itemDef.label]
            );

            if ((itCheck.rowCount ?? 0) > 0) {
              const itemId = itCheck.rows[0].id;
              canonicalItemIds.push(itemId);
              await auditMigrationClient.query(
                `UPDATE checklist_template_items
                 SET group_id = $1, section = $2, label = $3, sort_order = $4, is_required = $5, is_active = TRUE, is_archived = FALSE, updated_at = NOW()
                 WHERE id = $6`,
                [groupId, gDef.name, itemDef.label, itemDef.sort_order, itemDef.is_required, itemId]
              );
            } else {
              const insItem = await auditMigrationClient.query(
                `INSERT INTO checklist_template_items (
                   template_id, group_id, section, label, sort_order, is_required, requires_note, requires_photo, is_active, is_archived, created_at, updated_at
                 ) VALUES ($1, $2, $3, $4, $5, $6, FALSE, FALSE, TRUE, FALSE, NOW(), NOW())
                 RETURNING id`,
                [tpl.id, groupId, gDef.name, itemDef.label, itemDef.sort_order, itemDef.is_required]
              );
              canonicalItemIds.push(insItem.rows[0].id);
            }
          }
        }

        if (canonicalItemIds.length > 0) {
          await auditMigrationClient.query(
            `UPDATE checklist_template_items
             SET is_archived = TRUE, is_active = FALSE
             WHERE template_id = $1 AND id NOT IN (${canonicalItemIds.join(',')})`,
            [tpl.id]
          );
        }
      }

      // For all other templates, create a default group if items exist without group
      const allTemplates = await auditMigrationClient.query(`SELECT id, property_id, name, code FROM checklist_templates`);
      for (const tpl of allTemplates.rows) {
        const ungroupedItems = await auditMigrationClient.query(
          `SELECT id, section, label FROM checklist_template_items WHERE template_id = $1 AND group_id IS NULL`,
          [tpl.id]
        );
        if ((ungroupedItems.rowCount ?? 0) > 0) {
          let grpRes = await auditMigrationClient.query(
            `SELECT id FROM checklist_template_groups WHERE template_id = $1 LIMIT 1`,
            [tpl.id]
          );
          let gid: number;
          if ((grpRes.rowCount ?? 0) > 0) {
            gid = grpRes.rows[0].id;
          } else {
            const ins = await auditMigrationClient.query(
              `INSERT INTO checklist_template_groups (property_id, template_id, code, name, sort_order, is_active, is_archived, created_at, updated_at)
               VALUES ($1, $2, 'PEMERIKSAAN', 'PEMERIKSAAN', 10, TRUE, FALSE, NOW(), NOW())
               RETURNING id`,
              [tpl.property_id, tpl.id]
            );
            gid = ins.rows[0].id;
          }
          await auditMigrationClient.query(
            `UPDATE checklist_template_items SET group_id = $1 WHERE template_id = $2 AND group_id IS NULL`,
            [gid, tpl.id]
          );
        }
      }

      // Backfill historical snapshot tasks group_name if missing
      await auditMigrationClient.query(`
        UPDATE housekeeping_task_checklist_items
        SET group_name = CASE
          WHEN section ILIKE '%BATHROOM%' OR section ILIKE '%MANDI%' OR label ILIKE '%sabun%' OR label ILIKE '%sampo%' OR label ILIKE '%handuk%' OR label ILIKE '%toilet%' OR label ILIKE '%shower%' OR label ILIKE '%wastafel%' THEN 'KAMAR MANDI'
          WHEN section ILIKE '%MINIBAR%' OR label ILIKE '%coca%' OR label ILIKE '%sprite%' OR label ILIKE '%uht%' OR label ILIKE '%kulkas%' THEN 'MINIBAR / KULKAS'
          WHEN section ILIKE '%AMENITIES%' OR label ILIKE '%teh%' OR label ILIKE '%kopi%' OR label ILIKE '%gula%' OR label ILIKE '%mineral%' OR label ILIKE '%tissue%' THEN 'AMENITIES'
          ELSE 'RUANGAN KAMAR'
        END,
        group_sort_order = CASE
          WHEN section ILIKE '%BATHROOM%' OR section ILIKE '%MANDI%' OR label ILIKE '%sabun%' OR label ILIKE '%sampo%' OR label ILIKE '%handuk%' OR label ILIKE '%toilet%' OR label ILIKE '%shower%' OR label ILIKE '%wastafel%' THEN 10
          WHEN section ILIKE '%MINIBAR%' OR label ILIKE '%coca%' OR label ILIKE '%sprite%' OR label ILIKE '%uht%' OR label ILIKE '%kulkas%' THEN 40
          WHEN section ILIKE '%AMENITIES%' OR label ILIKE '%teh%' OR label ILIKE '%kopi%' OR label ILIKE '%gula%' OR label ILIKE '%mineral%' OR label ILIKE '%tissue%' THEN 30
          ELSE 20
        END
        WHERE group_name IS NULL OR group_name = '';
      `);

      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('housekeeping_checklist_groups_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration 17 / Canonical Content Sync: Canonical Housekeeping Checklist Content (EMP-MOBILE-3G)
    const stdTemplates = await auditMigrationClient.query(`
      SELECT id, property_id FROM checklist_templates WHERE code = 'STANDARD_ROOM_CLEANING'
    `);

    const canonicalStructure = [
      {
        code: 'KAMAR_MANDI',
        name: 'KAMAR MANDI',
        sort_order: 10,
        items: [
          { label: 'Sabun', sort_order: 10, is_required: true, aliases: ['Sabun'] },
          { label: 'Sampo', sort_order: 20, is_required: true, aliases: ['Sampo'] },
          { label: 'Handuk', sort_order: 30, is_required: true, aliases: ['Handuk', 'Handuk diganti / diperiksa'] },
          { label: 'Toilet', sort_order: 40, is_required: true, aliases: ['Toilet', 'Toilet dibersihkan'] },
          { label: 'Shower', sort_order: 50, is_required: true, aliases: ['Shower', 'Shower dibersihkan'] },
          { label: 'Wastafel', sort_order: 60, is_required: true, aliases: ['Wastafel'] },
          { label: 'Air Panas', sort_order: 70, is_required: true, aliases: ['Air Panas', 'Air panas diperiksa'] },
          { label: 'Kebersihan Lantai Kamar Mandi', sort_order: 80, is_required: true, aliases: ['Kebersihan Lantai Kamar Mandi'] }
        ]
      },
      {
        code: 'RUANGAN_KAMAR',
        name: 'RUANGAN KAMAR',
        sort_order: 20,
        items: [
          { label: 'Kebersihan Lantai', sort_order: 10, is_required: true, aliases: ['Kebersihan Lantai'] },
          { label: 'Kasur / Bed', sort_order: 20, is_required: true, aliases: ['Kasur / Bed'] },
          { label: 'Sprei', sort_order: 30, is_required: true, aliases: ['Sprei', 'Sprei diganti / diperiksa'] },
          { label: 'Bantal', sort_order: 40, is_required: true, aliases: ['Bantal', 'Bantal diperiksa'] },
          { label: 'Selimut', sort_order: 50, is_required: true, aliases: ['Selimut'] },
          { label: 'Furniture', sort_order: 60, is_required: true, aliases: ['Furniture', 'Debu furniture dibersihkan'] },
          { label: 'Lampu', sort_order: 70, is_required: true, aliases: ['Lampu'] },
          { label: 'AC', sort_order: 80, is_required: true, aliases: ['AC', 'AC diperiksa'] },
          { label: 'TV', sort_order: 90, is_required: true, aliases: ['TV'] },
          { label: 'Remote TV', sort_order: 100, is_required: true, aliases: ['Remote TV'] },
          { label: 'Remote AC', sort_order: 110, is_required: true, aliases: ['Remote AC'] },
          { label: 'Tirai / Ventilasi', sort_order: 120, is_required: true, aliases: ['Tirai / Ventilasi'] },
          { label: 'Tempat Sampah', sort_order: 130, is_required: true, aliases: ['Tempat Sampah', 'Trash bin kosong'] }
        ]
      },
      {
        code: 'AMENITIES',
        name: 'AMENITIES',
        sort_order: 30,
        items: [
          { label: 'Teh', sort_order: 10, is_required: false, aliases: ['Teh'] },
          { label: 'Kopi', sort_order: 20, is_required: false, aliases: ['Kopi'] },
          { label: 'Gula', sort_order: 30, is_required: false, aliases: ['Gula'] },
          { label: 'Air Mineral', sort_order: 40, is_required: true, aliases: ['Air Mineral', 'Air mineral tersedia'] },
          { label: 'Tissue', sort_order: 50, is_required: true, aliases: ['Tissue'] },
          { label: 'Perlengkapan Mandi', sort_order: 60, is_required: true, aliases: ['Perlengkapan Mandi'] },
          { label: 'Hanger', sort_order: 70, is_required: false, aliases: ['Hanger'] }
        ]
      },
      {
        code: 'MINIBAR_KULKAS',
        name: 'MINIBAR / KULKAS',
        sort_order: 40,
        items: [
          { label: 'Coca-Cola', sort_order: 10, is_required: false, aliases: ['Coca-Cola'] },
          { label: 'Sprite', sort_order: 20, is_required: false, aliases: ['Sprite'] },
          { label: 'UHT', sort_order: 30, is_required: false, aliases: ['UHT'] }
        ]
      }
    ];

    for (const tpl of stdTemplates.rows) {
      const canonicalItemIds: number[] = [];
      const usedExistingIds = new Set<number>();

      for (const gDef of canonicalStructure) {
        let groupId: number;
        const gRes = await auditMigrationClient.query(
          `SELECT id FROM checklist_template_groups WHERE template_id = $1 AND code = $2`,
          [tpl.id, gDef.code]
        );
        if ((gRes.rowCount ?? 0) > 0) {
          groupId = gRes.rows[0].id;
          await auditMigrationClient.query(
            `UPDATE checklist_template_groups
             SET name = $1, sort_order = $2, is_active = TRUE, is_archived = FALSE, updated_at = NOW()
             WHERE id = $3`,
            [gDef.name, gDef.sort_order, groupId]
          );
        } else {
          const insG = await auditMigrationClient.query(
            `INSERT INTO checklist_template_groups (property_id, template_id, code, name, sort_order, is_active, is_archived, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, TRUE, FALSE, NOW(), NOW())
             RETURNING id`,
            [tpl.property_id, tpl.id, gDef.code, gDef.name, gDef.sort_order]
          );
          groupId = insG.rows[0].id;
        }

        for (const itemDef of gDef.items) {
          let existingId: number | null = null;
          for (const alias of itemDef.aliases) {
            const matchRes = await auditMigrationClient.query(
              `SELECT id FROM checklist_template_items
               WHERE template_id = $1 AND (label = $2 OR label ILIKE $3)
               ORDER BY CASE WHEN label = $2 THEN 0 ELSE 1 END, id ASC`,
              [tpl.id, alias, `%${alias}%`]
            );
            for (const row of matchRes.rows) {
              if (!usedExistingIds.has(row.id)) {
                existingId = row.id;
                break;
              }
            }
            if (existingId) break;
          }

          if (existingId) {
            usedExistingIds.add(existingId);
            canonicalItemIds.push(existingId);
            await auditMigrationClient.query(
              `UPDATE checklist_template_items
               SET group_id = $1, section = $2, label = $3, sort_order = $4, is_required = $5,
                   is_active = TRUE, is_archived = FALSE, updated_at = NOW()
               WHERE id = $6`,
              [groupId, gDef.name, itemDef.label, itemDef.sort_order, itemDef.is_required, existingId]
            );
          } else {
            const insItem = await auditMigrationClient.query(
              `INSERT INTO checklist_template_items (
                 template_id, group_id, section, label, sort_order, is_required, requires_note, requires_photo, is_active, is_archived, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, FALSE, FALSE, TRUE, FALSE, NOW(), NOW())
               RETURNING id`,
              [tpl.id, groupId, gDef.name, itemDef.label, itemDef.sort_order, itemDef.is_required]
            );
            const newId = insItem.rows[0].id;
            usedExistingIds.add(newId);
            canonicalItemIds.push(newId);
          }
        }
      }

      if (canonicalItemIds.length > 0) {
        await auditMigrationClient.query(
          `UPDATE checklist_template_items
           SET is_archived = TRUE, is_active = FALSE, updated_at = NOW()
           WHERE template_id = $1 AND id NOT IN (${canonicalItemIds.join(',')})`,
          [tpl.id]
        );
      }
    }

    await auditMigrationClient.query(`
      INSERT INTO schema_migrations (version)
      VALUES ('housekeeping_canonical_checklist_content_v1')
      ON CONFLICT (version) DO NOTHING;
    `);

    // Always ensure active system templates have active items
    await auditMigrationClient.query(`
      UPDATE checklist_template_items
      SET is_active = TRUE, is_archived = FALSE
      WHERE template_id IN (
        SELECT id FROM checklist_templates WHERE is_system_template = TRUE AND is_archived = FALSE
      ) AND is_archived = FALSE;

      UPDATE housekeeping_finding_types
      SET is_active = TRUE
      WHERE code IN ('MINIBAR', 'REMOTE_TV_HILANG', 'REMOTE_AC_HILANG', 'HANDUK_KURANG', 'LINEN_RUSAK', 'BARANG_HILANG', 'KERUSAKAN_FURNITURE', 'KERUSAKAN_ELEKTRONIK', 'LOST_AND_FOUND', 'LAINNYA', 'AC_TIDAK_DINGIN', 'KEBOCORAN_AIR', 'KELISTRIKAN_RUSAK');

      UPDATE housekeeping_finding_types
      SET estimated_charge_allowed = TRUE
      WHERE code IN ('MINIBAR', 'REMOTE_TV_HILANG', 'REMOTE_AC_HILANG', 'HANDUK_KURANG', 'LINEN_RUSAK', 'BARANG_HILANG', 'KERUSAKAN_FURNITURE', 'KERUSAKAN_ELEKTRONIK', 'LAINNYA');
    `);

    // -------------------------------------------------------------------------
    // MIGRATION 18: Rate Plan & Room Pricing Foundation (RATE-1)
    // -------------------------------------------------------------------------
    const ratePlanMigRes = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'rate_plans_and_pricing_foundation_v1'`
    );

    if (ratePlanMigRes.rows.length === 0) {
      await auditMigrationClient.query(`
        -- 1. Property Pricing Settings (Tax & Service Charge configuration)
        CREATE TABLE IF NOT EXISTS property_pricing_settings (
          property_id INTEGER PRIMARY KEY REFERENCES properties(id),
          tax_percent NUMERIC(5, 2) NOT NULL DEFAULT 10.00,
          service_charge_percent NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
          prices_include_tax BOOLEAN NOT NULL DEFAULT false,
          prices_include_service BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        -- 2. Rate Plans master table
        CREATE TABLE IF NOT EXISTS rate_plans (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id),
          room_type_id INTEGER NOT NULL REFERENCES room_types(id),
          code VARCHAR(50) NOT NULL,
          name VARCHAR(150) NOT NULL,
          description TEXT,
          base_rate BIGINT NOT NULL CHECK (base_rate >= 0),
          currency VARCHAR(10) NOT NULL DEFAULT 'IDR',
          meal_plan VARCHAR(50) NOT NULL DEFAULT 'RO',
          refundable BOOLEAN NOT NULL DEFAULT true,
          cancellation_policy TEXT,
          payment_policy TEXT,
          valid_from DATE,
          valid_until DATE,
          min_stay INTEGER NOT NULL DEFAULT 1 CHECK (min_stay >= 1),
          max_stay INTEGER CHECK (max_stay IS NULL OR max_stay >= min_stay),
          min_advance_days INTEGER DEFAULT 0 CHECK (min_advance_days >= 0),
          max_advance_days INTEGER CHECK (max_advance_days IS NULL OR max_advance_days >= min_advance_days),
          extra_person_rate BIGINT NOT NULL DEFAULT 0 CHECK (extra_person_rate >= 0),
          extra_bed_rate BIGINT NOT NULL DEFAULT 0 CHECK (extra_bed_rate >= 0),
          days_of_week INTEGER[],
          is_active BOOLEAN NOT NULL DEFAULT true,
          is_archived BOOLEAN NOT NULL DEFAULT false,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_by VARCHAR(100),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by VARCHAR(100),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE UNIQUE INDEX IF NOT EXISTS uq_rate_plans_prop_code_active
          ON rate_plans(property_id, UPPER(TRIM(code)))
          WHERE (is_archived = FALSE);

        CREATE INDEX IF NOT EXISTS idx_rate_plans_property_room_type
          ON rate_plans(property_id, room_type_id, is_active, is_archived);

        -- 3. Rate Calendar Overrides table
        CREATE TABLE IF NOT EXISTS rate_overrides (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id),
          rate_plan_id BIGINT NOT NULL REFERENCES rate_plans(id) ON DELETE CASCADE,
          start_date DATE NOT NULL,
          end_date DATE NOT NULL,
          override_rate BIGINT NOT NULL CHECK (override_rate >= 0),
          days_of_week INTEGER[],
          reason VARCHAR(255),
          is_active BOOLEAN NOT NULL DEFAULT true,
          is_archived BOOLEAN NOT NULL DEFAULT false,
          created_by VARCHAR(100),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by VARCHAR(100),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT chk_rate_overrides_date_range CHECK (end_date > start_date)
        );

        CREATE INDEX IF NOT EXISTS idx_rate_overrides_plan_dates
          ON rate_overrides(property_id, rate_plan_id, start_date, end_date, is_active, is_archived);

        -- 4. Reservation Nightly Rate Snapshots (Immutable Financial Ledger)
        CREATE TABLE IF NOT EXISTS reservation_nightly_rates (
          id BIGSERIAL PRIMARY KEY,
          reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
          property_id INTEGER NOT NULL REFERENCES properties(id),
          stay_date DATE NOT NULL,
          room_type_id INTEGER NOT NULL REFERENCES room_types(id),
          room_type_code_snapshot VARCHAR(50),
          room_type_name_snapshot VARCHAR(150),
          rate_plan_id BIGINT REFERENCES rate_plans(id),
          rate_plan_code_snapshot VARCHAR(50),
          rate_plan_name_snapshot VARCHAR(150),
          base_rate BIGINT NOT NULL,
          applied_override_rate BIGINT,
          final_room_rate BIGINT NOT NULL,
          service_amount BIGINT NOT NULL DEFAULT 0,
          tax_amount BIGINT NOT NULL DEFAULT 0,
          total_amount BIGINT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT uq_reservation_stay_date UNIQUE (reservation_id, stay_date)
        );

        CREATE INDEX IF NOT EXISTS idx_res_nightly_rates_property_stay
          ON reservation_nightly_rates(property_id, stay_date);

        -- 5. Extend reservations columns safely
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS rate_plan_id BIGINT REFERENCES rate_plans(id);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS rate_plan_code_snapshot VARCHAR(50);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS rate_plan_name_snapshot VARCHAR(150);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS subtotal_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS service_amount NUMERIC(12, 2) DEFAULT 0;

        -- 6. Seed Property Pricing Settings for all existing properties
        INSERT INTO property_pricing_settings (property_id, tax_percent, service_charge_percent, prices_include_tax, prices_include_service)
        SELECT p.id, 10.00, 0.00, false, false
        FROM properties p
        ON CONFLICT (property_id) DO NOTHING;

        -- 7. Seed baseline BAR rate plans for active room types of Property 1 (if none exist)
        INSERT INTO rate_plans (property_id, room_type_id, code, name, description, base_rate, meal_plan, refundable, is_active, is_archived, sort_order, created_by)
        SELECT
          rt.property_id,
          rt.id,
          'BAR-' || UPPER(REPLACE(COALESCE(rt.code, 'RT' || rt.id), ' ', '-')),
          COALESCE(rt.name, 'Room Type ' || rt.id) || ' - Best Available Rate',
          'Standard Best Available Rate (Room Only)',
          COALESCE(ROUND(rt.base_rate), 0)::BIGINT,
          'RO',
          TRUE,
          TRUE,
          FALSE,
          COALESCE(rt.display_order, 0),
          'SYSTEM_SEED'
        FROM room_types rt
        WHERE rt.property_id = 1 AND rt.is_active = TRUE
          AND NOT EXISTS (
            SELECT 1 FROM rate_plans rp WHERE rp.property_id = rt.property_id AND rp.room_type_id = rt.id
          );

        INSERT INTO schema_migrations (version)
        VALUES ('rate_plans_and_pricing_foundation_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // MIGRATION 19: Meal Plan Master & Rate Plan Relational Link (RATE-1C)
    const mealPlanMigrationCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'meal_plans_and_rate_plan_relational_link_v1'"
    );
    if ((mealPlanMigrationCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Meal Plans Master table
        CREATE TABLE IF NOT EXISTS meal_plans (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id),
          code VARCHAR(50) NOT NULL,
          name VARCHAR(150) NOT NULL,
          description TEXT,
          breakfast_included BOOLEAN NOT NULL DEFAULT false,
          lunch_included BOOLEAN NOT NULL DEFAULT false,
          dinner_included BOOLEAN NOT NULL DEFAULT false,
          is_active BOOLEAN NOT NULL DEFAULT true,
          is_archived BOOLEAN NOT NULL DEFAULT false,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_by VARCHAR(100),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by VARCHAR(100),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_plans_prop_code_active
          ON meal_plans(property_id, UPPER(TRIM(code)))
          WHERE (is_archived = FALSE);

        CREATE INDEX IF NOT EXISTS idx_meal_plans_prop_active_archived
          ON meal_plans(property_id, is_active, is_archived);

        -- 2. Seed baseline standard meal plans for existing properties (e.g. Property 1)
        INSERT INTO meal_plans (property_id, code, name, description, breakfast_included, lunch_included, dinner_included, is_active, is_archived, sort_order, created_by)
        SELECT p.id, 'RO', 'Room Only', 'Hanya sewa kamar tanpa makan', false, false, false, true, false, 1, 'SYSTEM_SEED'
        FROM properties p
        WHERE NOT EXISTS (SELECT 1 FROM meal_plans mp WHERE mp.property_id = p.id AND mp.code = 'RO');

        INSERT INTO meal_plans (property_id, code, name, description, breakfast_included, lunch_included, dinner_included, is_active, is_archived, sort_order, created_by)
        SELECT p.id, 'BB', 'Bed & Breakfast', 'Kamar termasuk sarapan pagi (Breakfast)', true, false, false, true, false, 2, 'SYSTEM_SEED'
        FROM properties p
        WHERE NOT EXISTS (SELECT 1 FROM meal_plans mp WHERE mp.property_id = p.id AND mp.code = 'BB');

        INSERT INTO meal_plans (property_id, code, name, description, breakfast_included, lunch_included, dinner_included, is_active, is_archived, sort_order, created_by)
        SELECT p.id, 'HB', 'Half Board', 'Kamar termasuk sarapan pagi dan makan malam', true, false, true, true, false, 3, 'SYSTEM_SEED'
        FROM properties p
        WHERE NOT EXISTS (SELECT 1 FROM meal_plans mp WHERE mp.property_id = p.id AND mp.code = 'HB');

        INSERT INTO meal_plans (property_id, code, name, description, breakfast_included, lunch_included, dinner_included, is_active, is_archived, sort_order, created_by)
        SELECT p.id, 'FB', 'Full Board', 'Kamar termasuk sarapan, makan siang, dan makan malam', true, true, true, true, false, 4, 'SYSTEM_SEED'
        FROM properties p
        WHERE NOT EXISTS (SELECT 1 FROM meal_plans mp WHERE mp.property_id = p.id AND mp.code = 'FB');

        INSERT INTO meal_plans (property_id, code, name, description, breakfast_included, lunch_included, dinner_included, is_active, is_archived, sort_order, created_by)
        SELECT p.id, 'AI', 'All Inclusive', 'Kamar termasuk semua makan, camilan, dan minuman', true, true, true, true, false, 5, 'SYSTEM_SEED'
        FROM properties p
        WHERE NOT EXISTS (SELECT 1 FROM meal_plans mp WHERE mp.property_id = p.id AND mp.code = 'AI');

        -- 3. Extend rate_plans with meal_plan_id relational foreign key
        ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS meal_plan_id BIGINT REFERENCES meal_plans(id);

        -- Backward compatibility backfill: link existing rate_plans to meal_plans
        UPDATE rate_plans rp
        SET meal_plan_id = mp.id
        FROM meal_plans mp
        WHERE rp.meal_plan_id IS NULL
          AND mp.property_id = rp.property_id
          AND UPPER(TRIM(rp.meal_plan)) = UPPER(TRIM(mp.code));

        -- 4. Extend reservation snapshots and reservations table for meal plan auditability
        ALTER TABLE reservation_nightly_rates ADD COLUMN IF NOT EXISTS meal_plan_id BIGINT REFERENCES meal_plans(id);
        ALTER TABLE reservation_nightly_rates ADD COLUMN IF NOT EXISTS meal_plan_code_snapshot VARCHAR(50);
        ALTER TABLE reservation_nightly_rates ADD COLUMN IF NOT EXISTS meal_plan_name_snapshot VARCHAR(150);

        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS meal_plan_id BIGINT REFERENCES meal_plans(id);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS meal_plan_code_snapshot VARCHAR(50);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS meal_plan_name_snapshot VARCHAR(150);

        INSERT INTO schema_migrations (version)
        VALUES ('meal_plans_and_rate_plan_relational_link_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration 20: Stay charges & Day Use / Transit foundation (STAY-CHARGE-1)
    const stayChargeMigrationRes = await auditMigrationClient.query(
      `SELECT version FROM schema_migrations WHERE version = 'stay_charge_and_day_use_foundation_v1'`
    );
    if (stayChargeMigrationRes.rowCount === 0) {
      await auditMigrationClient.query(`
        -- 1. Extend reservations table with stay_type and datetime timestamps
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS stay_type VARCHAR(20) DEFAULT 'OVERNIGHT';
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS start_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS end_at TIMESTAMP WITH TIME ZONE;

        ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_check_out_after_check_in;
        ALTER TABLE reservations ADD CONSTRAINT reservations_check_out_after_check_in CHECK ((stay_type = 'DAY_USE' AND check_out >= check_in) OR (check_out > check_in)) NOT VALID;

        CREATE INDEX IF NOT EXISTS idx_reservations_stay_type ON reservations (stay_type);
        CREATE INDEX IF NOT EXISTS idx_reservations_room_time ON reservations (room_id, start_at, end_at);

        -- 2. Extend rate_plans table with Day Use rate configuration
        ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS rate_type VARCHAR(20) NOT NULL DEFAULT 'OVERNIGHT';
        ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS duration_minutes INTEGER;
        ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS earliest_start_time VARCHAR(10);
        ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS latest_start_time VARCHAR(10);
        ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS turnaround_buffer_minutes INTEGER DEFAULT 60;
        CREATE INDEX IF NOT EXISTS idx_rate_plans_rate_type ON rate_plans (property_id, rate_type, is_active, is_archived);

        -- 3. Create stay_charge_rules table
        CREATE TABLE IF NOT EXISTS stay_charge_rules (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          charge_type VARCHAR(30) NOT NULL, -- EXTRA_BED, EXTRA_PERSON, EARLY_CHECKIN, LATE_CHECKOUT, PENALTY
          code VARCHAR(50) NOT NULL,
          name VARCHAR(150) NOT NULL,
          description TEXT,
          charge_method VARCHAR(30) NOT NULL DEFAULT 'FIXED_AMOUNT', -- FIXED_AMOUNT, PERCENTAGE_OF_NIGHTLY_RATE, FULL_NIGHT, FREE, MANUAL
          default_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
          percentage_rate NUMERIC(5, 2) DEFAULT 0,
          cutoff_time VARCHAR(10),
          taxable BOOLEAN NOT NULL DEFAULT TRUE,
          service_chargeable BOOLEAN NOT NULL DEFAULT TRUE,
          requires_note BOOLEAN NOT NULL DEFAULT FALSE,
          requires_photo BOOLEAN NOT NULL DEFAULT FALSE,
          requires_supervisor_approval BOOLEAN NOT NULL DEFAULT FALSE,
          approval_threshold NUMERIC(12, 2) DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_by VARCHAR(100),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_by VARCHAR(100),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE UNIQUE INDEX IF NOT EXISTS uq_stay_charge_rules_property_code
          ON stay_charge_rules (property_id, UPPER(TRIM(code)))
          WHERE is_archived = FALSE;

        CREATE INDEX IF NOT EXISTS idx_stay_charge_rules_property_type
          ON stay_charge_rules (property_id, charge_type, is_active, is_archived);

        -- 4. Extend folio_entries with financial & source metadata
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS property_id INTEGER REFERENCES properties(id);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS source_type VARCHAR(50);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS source_id VARCHAR(100);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS unit_price NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS quantity NUMERIC(6, 2) DEFAULT 1;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS service_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS actor_user_id VARCHAR(100);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS actor_name_snapshot VARCHAR(150);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS actor_role_snapshot VARCHAR(100);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS is_voided BOOLEAN DEFAULT FALSE;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS void_reason TEXT;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS voided_by VARCHAR(100);

        CREATE INDEX IF NOT EXISTS idx_folio_entries_res_type ON folio_entries (reservation_id, entry_type, is_voided);
        CREATE INDEX IF NOT EXISTS idx_folio_entries_prop_source ON folio_entries (property_id, source_type);

      `);
      await seedBaselineStayChargeRules(auditMigrationClient);
      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('stay_charge_and_day_use_foundation_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Existing properties may have received the migration before defaults were
    // provisioned centrally; add only missing baseline codes without edits.
    await seedBaselineStayChargeRules(auditMigrationClient);

    // Migration: stay_charge_financial_ledger_safety_v1
    const stayChargeSafetyCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'stay_charge_financial_ledger_safety_v1'`
    );
    if ((stayChargeSafetyCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Extend folio_entries with reversal & correction linkages
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS reversal_of_entry_id INTEGER REFERENCES folio_entries(id) ON DELETE SET NULL;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS correction_group_id VARCHAR(100);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS base_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'POSTED';
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS notes TEXT;

        CREATE INDEX IF NOT EXISTS idx_folio_entries_reversal_of ON folio_entries (reversal_of_entry_id);
        CREATE INDEX IF NOT EXISTS idx_folio_entries_corr_group ON folio_entries (correction_group_id);
        CREATE INDEX IF NOT EXISTS idx_folio_entries_status ON folio_entries (status);

        -- Backfill base_amount for existing entries where base_amount is 0
        UPDATE folio_entries
        SET base_amount = COALESCE(unit_price * quantity, amount)
        WHERE (base_amount IS NULL OR base_amount = 0) AND amount > 0;

        INSERT INTO schema_migrations (version)
        VALUES ('stay_charge_financial_ledger_safety_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: rate_plan_quick_booking_integration_v1
    const ratePlanQuickBookingCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'rate_plan_quick_booking_integration_v1'`
    );
    if ((ratePlanQuickBookingCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS is_manual_override BOOLEAN DEFAULT FALSE;
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS manual_override_reason TEXT;
        ALTER TABLE reservation_nightly_rates ADD COLUMN IF NOT EXISTS is_manual_override BOOLEAN DEFAULT FALSE;
        ALTER TABLE reservation_nightly_rates ADD COLUMN IF NOT EXISTS manual_override_reason TEXT;

        INSERT INTO schema_migrations (version)
        VALUES ('rate_plan_quick_booking_integration_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: booking_ux_ota_identity_gate_v1
    const bookingUxOtaIdentityCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'booking_ux_ota_identity_gate_v1'`
    );
    if ((bookingUxOtaIdentityCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS ota_sources (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          code VARCHAR(50) NOT NULL,
          name VARCHAR(100) NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (property_id, code)
        );

        CREATE INDEX IF NOT EXISTS idx_ota_sources_property ON ota_sources (property_id);
        CREATE INDEX IF NOT EXISTS idx_ota_sources_active ON ota_sources (is_active, is_archived);

        -- Add columns to guests table for CRM Identity
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_type VARCHAR(30) DEFAULT 'KTP';
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_number VARCHAR(100);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_path TEXT;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS has_valid_identity BOOLEAN DEFAULT FALSE;

        -- Add columns to bookings table
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booker_name VARCHAR(150);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booker_phone VARCHAR(50);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_channel VARCHAR(50);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS ota_source_id INTEGER REFERENCES ota_sources(id) ON DELETE SET NULL;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS referral VARCHAR(100);

        -- Add columns to reservations table
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booker_name VARCHAR(150);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booker_phone VARCHAR(50);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booking_channel VARCHAR(50);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS ota_source_id INTEGER REFERENCES ota_sources(id) ON DELETE SET NULL;
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS referral VARCHAR(100);

        -- Seed standard OTA sources for all existing properties
        INSERT INTO ota_sources (property_id, code, name, display_order)
        SELECT p.id, s.code, s.name, s.display_order
        FROM properties p
        CROSS JOIN (
          VALUES
            ('TIKET_COM', 'Tiket.com', 1),
            ('BOOKING_COM', 'Booking.com', 2),
            ('AGODA', 'Agoda', 3)
        ) AS s(code, name, display_order)
        ON CONFLICT (property_id, code) DO NOTHING;

        INSERT INTO schema_migrations (version)
        VALUES ('booking_ux_ota_identity_gate_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    const appliedBookingUxV2 = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'booking_ux_ota_channel_v2' LIMIT 1;`
    );
    if (!appliedBookingUxV2.rows.length) {
      await auditMigrationClient.query(`
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_channel VARCHAR(50);
        ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booking_channel VARCHAR(50);

        INSERT INTO schema_migrations (version)
        VALUES ('booking_ux_ota_channel_v2')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    const appliedBookingUxV3 = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'booking_ux_ota_fields_v3' LIMIT 1;`
    );
    if (!appliedBookingUxV3.rows.length) {
      await auditMigrationClient.query(`
        ALTER TABLE ota_sources ADD COLUMN IF NOT EXISTS description TEXT;
        ALTER TABLE ota_sources ADD COLUMN IF NOT EXISTS commission_rate_percent NUMERIC(5,2);

        -- Delete unreferenced TRAVELOKA seed if it has 0 bookings/reservations
        DELETE FROM ota_sources
        WHERE code = 'TRAVELOKA'
          AND id NOT IN (SELECT ota_source_id FROM bookings WHERE ota_source_id IS NOT NULL)
          AND id NOT IN (SELECT ota_source_id FROM reservations WHERE ota_source_id IS NOT NULL);

        INSERT INTO schema_migrations (version)
        VALUES ('booking_ux_ota_fields_v3')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    const appliedBookingUxV4 = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'booking_ux_property_rules_v4' LIMIT 1;`
    );
    if (!appliedBookingUxV4.rows.length) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS property_quick_booking_rules (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          channel_type VARCHAR(32) NOT NULL,
          field_key VARCHAR(64) NOT NULL,
          field_mode VARCHAR(16) NOT NULL DEFAULT 'REQUIRED',
          created_by VARCHAR(64),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by VARCHAR(64),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT uq_prop_booking_rules UNIQUE (property_id, channel_type, field_key)
        );
        CREATE INDEX IF NOT EXISTS idx_prop_booking_rules_lookup ON property_quick_booking_rules (property_id, channel_type);

        -- Seed default rules for all properties
        -- WALK-IN defaults
        INSERT INTO property_quick_booking_rules (property_id, channel_type, field_key, field_mode)
        SELECT p.id, 'WALK_IN', f.key, f.mode
        FROM properties p
        CROSS JOIN (
          VALUES
            ('booker_name', 'REQUIRED'),
            ('booker_phone', 'REQUIRED'),
            ('guest_name', 'REQUIRED'),
            ('guest_phone', 'REQUIRED'),
            ('guest_segment', 'OPTIONAL'),
            ('referral', 'OPTIONAL'),
            ('identity', 'REQUIRED'),
            ('payment_method', 'REQUIRED'),
            ('payment_amount', 'OPTIONAL'),
            ('payment_evidence', 'REQUIRED'),
            ('rate_plan', 'REQUIRED')
        ) AS f(key, mode)
        ON CONFLICT (property_id, channel_type, field_key) DO NOTHING;

        -- OTA defaults
        INSERT INTO property_quick_booking_rules (property_id, channel_type, field_key, field_mode)
        SELECT p.id, 'OTA', f.key, f.mode
        FROM properties p
        CROSS JOIN (
          VALUES
            ('booker_name', 'REQUIRED'),
            ('booker_phone', 'OPTIONAL'),
            ('guest_name', 'REQUIRED'),
            ('guest_phone', 'OPTIONAL'),
            ('guest_segment', 'OPTIONAL'),
            ('referral', 'OPTIONAL'),
            ('identity', 'OPTIONAL'),
            ('payment_method', 'OPTIONAL'),
            ('payment_amount', 'OPTIONAL'),
            ('payment_evidence', 'OPTIONAL'),
            ('rate_plan', 'REQUIRED')
        ) AS f(key, mode)
        ON CONFLICT (property_id, channel_type, field_key) DO NOTHING;

        -- Day Use Durations Master Table
        CREATE TABLE IF NOT EXISTS property_day_use_durations (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          name VARCHAR(64) NOT NULL,
          duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_archived BOOLEAN NOT NULL DEFAULT FALSE,
          created_by VARCHAR(64),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by VARCHAR(64),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT uq_prop_day_use_durations UNIQUE (property_id, duration_minutes)
        );
        CREATE INDEX IF NOT EXISTS idx_prop_day_use_durations_lookup ON property_day_use_durations (property_id, is_active, is_archived);

        -- Seed default Day Use presets
        INSERT INTO property_day_use_durations (property_id, name, duration_minutes, sort_order)
        SELECT p.id, d.name, d.mins, d.ord
        FROM properties p
        CROSS JOIN (
          VALUES
            ('3 Jam', 180, 1),
            ('4 Jam', 240, 2),
            ('6 Jam', 360, 3),
            ('8 Jam', 480, 4),
            ('12 Jam', 720, 5)
        ) AS d(name, mins, ord)
        ON CONFLICT (property_id, duration_minutes) DO NOTHING;

        INSERT INTO schema_migrations (version)
        VALUES ('booking_ux_property_rules_v4')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: stay_charge_authoritative_override_snapshot_v1
    const stayChargeSnapshotCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'stay_charge_authoritative_override_snapshot_v1'`
    );
    if ((stayChargeSnapshotCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Extend folio_entries with snapshot and override columns
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS rule_id INTEGER REFERENCES stay_charge_rules(id) ON DELETE SET NULL;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS rule_code_snapshot VARCHAR(50);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS rule_name_snapshot VARCHAR(200);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS calculation_method_snapshot VARCHAR(50);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS original_rule_amount NUMERIC(12, 2);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS is_override BOOLEAN DEFAULT FALSE;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS override_amount NUMERIC(12, 2);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS override_reason TEXT;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS override_by VARCHAR(100);
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS override_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS revenue_category VARCHAR(50) DEFAULT 'ROOM_SALES';
        ALTER TABLE folio_entries ADD COLUMN IF NOT EXISTS unit VARCHAR(30);

        CREATE INDEX IF NOT EXISTS idx_folio_entries_rule ON folio_entries (rule_id);
        CREATE INDEX IF NOT EXISTS idx_folio_entries_rev_cat ON folio_entries (revenue_category);

        INSERT INTO schema_migrations (version)
        VALUES ('stay_charge_authoritative_override_snapshot_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: crm_guest_canonicalization_v1
    const crmGuestCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'crm_guest_canonicalization_v1'`
    );
    if ((crmGuestCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Extend guests with canonical CRM fields
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS guest_code VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS normalized_name VARCHAR(255);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS normalized_phone VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS normalized_email VARCHAR(255);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS normalized_identity_number VARCHAR(100);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS preferences TEXT;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS guest_segment VARCHAR(50) DEFAULT 'Reguler';

        -- 2. Populate guest_code and normalized values for existing records
        UPDATE guests SET guest_code = 'GST-' || LPAD(id::text, 5, '0') WHERE guest_code IS NULL;
        UPDATE guests SET normalized_phone = REGEXP_REPLACE(phone, '[^0-9]', '', 'g') WHERE normalized_phone IS NULL AND phone IS NOT NULL;
        UPDATE guests SET normalized_identity_number = UPPER(REGEXP_REPLACE(identity_number, '[^0-9A-Za-z]', '', 'g')) WHERE normalized_identity_number IS NULL AND identity_number IS NOT NULL;
        UPDATE guests SET normalized_name = LOWER(TRIM(full_name)) WHERE normalized_name IS NULL AND full_name IS NOT NULL;
        UPDATE guests SET normalized_email = LOWER(TRIM(email)) WHERE normalized_email IS NULL AND email IS NOT NULL;

        -- 3. Indexes for high-performance CRM searches & duplicate detection
        CREATE INDEX IF NOT EXISTS idx_guests_normalized_phone ON guests (normalized_phone);
        CREATE INDEX IF NOT EXISTS idx_guests_normalized_identity ON guests (normalized_identity_number);
        CREATE INDEX IF NOT EXISTS idx_guests_guest_code ON guests (guest_code);
        CREATE INDEX IF NOT EXISTS idx_guests_is_archived ON guests (is_archived);
        CREATE INDEX IF NOT EXISTS idx_guests_is_active ON guests (is_active);

        INSERT INTO schema_migrations (version)
        VALUES ('crm_guest_canonicalization_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: crm_guest_ktp_details_v1
    const crmGuestKtpCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'crm_guest_ktp_details_v1'`
    );
    if ((crmGuestKtpCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Extend guests with full KTP fields
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS rt_rw VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS village_kelurahan VARCHAR(100);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS district_kecamatan VARCHAR(100);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS religion VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS marital_status VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS occupation VARCHAR(100);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS citizenship VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS valid_until VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS ktp_extracted_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS ktp_ocr_provider VARCHAR(50);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS ktp_ocr_confidence NUMERIC(4,2);

        -- 2. Indexes for search
        CREATE INDEX IF NOT EXISTS idx_guests_district_kecamatan ON guests (district_kecamatan);
        CREATE INDEX IF NOT EXISTS idx_guests_has_valid_identity ON guests (has_valid_identity);

        INSERT INTO schema_migrations (version)
        VALUES ('crm_guest_ktp_details_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: transaction_domain_foundation_v1
    const txDomainCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'transaction_domain_foundation_v1'`
    );
    if ((txDomainCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Create transaction_daily_sequences table for atomic transaction numbering
        CREATE TABLE IF NOT EXISTS transaction_daily_sequences (
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          date_key VARCHAR(8) NOT NULL, -- 'YYMMDD'
          last_seq INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (property_id, date_key)
        );

        -- 2. Create canonical transactions table
        CREATE TABLE IF NOT EXISTS transactions (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          transaction_no VARCHAR(50) NOT NULL UNIQUE,
          transaction_date DATE NOT NULL,
          transaction_time TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          transaction_type VARCHAR(20) NOT NULL, -- 'SALE', 'PURCHASE', 'EXPENSE', 'INCOME'
          source_type VARCHAR(50) NOT NULL, -- 'ROOM_CHARGE', 'DAY_USE_ROOM', 'EXTRA_BED', 'EXTRA_PERSON', 'EARLY_CHECKIN', 'LATE_CHECKOUT', 'PENALTY', 'POS', 'MANUAL_INCOME', 'MANUAL_EXPENSE', 'MANUAL_PURCHASE', 'MANUAL_SALE', 'OTHER_SALE'
          source_id VARCHAR(100),
          source_reference VARCHAR(100),
          category_code VARCHAR(50) NOT NULL,
          category_name VARCHAR(150) NOT NULL,
          department_code VARCHAR(50) NOT NULL DEFAULT 'FRONT_OFFICE',
          description TEXT NOT NULL,
          amount BIGINT NOT NULL DEFAULT 0,
          discount_amount BIGINT NOT NULL DEFAULT 0,
          service_amount BIGINT NOT NULL DEFAULT 0,
          tax_amount BIGINT NOT NULL DEFAULT 0,
          net_amount BIGINT NOT NULL DEFAULT 0,
          payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
          payment_method VARCHAR(50),
          transaction_status VARCHAR(30) NOT NULL DEFAULT 'POSTED', -- 'POSTED', 'VOIDED', 'REVERSED', 'CORRECTED'
          guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
          guest_name_snapshot VARCHAR(150),
          room_number_snapshot VARCHAR(50),
          reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,
          booking_id BIGINT REFERENCES bookings(id) ON DELETE SET NULL,
          reversal_of_transaction_id BIGINT REFERENCES transactions(id) ON DELETE SET NULL,
          correction_group_id VARCHAR(100),
          notes TEXT,
          metadata JSONB DEFAULT '{}'::jsonb,
          created_by VARCHAR(100),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_by VARCHAR(100),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE UNIQUE INDEX IF NOT EXISTS uq_transactions_prop_source
          ON transactions (property_id, source_type, source_id)
          WHERE source_id IS NOT NULL AND reversal_of_transaction_id IS NULL;

        CREATE INDEX IF NOT EXISTS idx_transactions_prop_type_date
          ON transactions (property_id, transaction_type, transaction_date DESC);

        CREATE INDEX IF NOT EXISTS idx_transactions_prop_res
          ON transactions (property_id, reservation_id);

        CREATE INDEX IF NOT EXISTS idx_transactions_prop_status
          ON transactions (property_id, transaction_status);

        CREATE INDEX IF NOT EXISTS idx_transactions_prop_cat
          ON transactions (property_id, category_code);

        CREATE INDEX IF NOT EXISTS idx_transactions_prop_dept
          ON transactions (property_id, department_code);

        INSERT INTO schema_migrations (version)
        VALUES ('transaction_domain_foundation_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: transaction_domain_attachments_v1
    const txAttCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'transaction_domain_attachments_v1'`
    );
    if ((txAttCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- Add party_name to transactions if not present
        ALTER TABLE transactions ADD COLUMN IF NOT EXISTS party_name VARCHAR(150);

        -- Create transaction_attachments table
        CREATE TABLE IF NOT EXISTS transaction_attachments (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          file_name VARCHAR(255) NOT NULL,
          original_name VARCHAR(255) NOT NULL,
          mime_type VARCHAR(100) NOT NULL,
          file_size BIGINT NOT NULL,
          storage_path VARCHAR(500) NOT NULL,
          uploaded_by VARCHAR(100),
          uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_transaction_attachments_tx
          ON transaction_attachments (property_id, transaction_id);

        INSERT INTO schema_migrations (version)
        VALUES ('transaction_domain_attachments_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 25. Transaction-2D: Canonical Suppliers, Transaction Lines, Custom Categories, Verification & Multi-Purpose Attachments
    const tx2dMarkerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'transaction_2d_operational_workflow_v1'"
    );
    if ((tx2dMarkerCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- Canonical Suppliers Master
        CREATE TABLE IF NOT EXISTS suppliers (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          name VARCHAR(255) NOT NULL,
          phone VARCHAR(50),
          bank_name VARCHAR(100),
          bank_account VARCHAR(100),
          address TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_suppliers_property ON suppliers(property_id, is_active);

        -- Transaction Line Items (Multi-line purchases, integer IDR math with decimal quantity)
        CREATE TABLE IF NOT EXISTS transaction_lines (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
          product_id BIGINT DEFAULT NULL,
          description_snapshot VARCHAR(255) NOT NULL,
          quantity NUMERIC(12, 3) NOT NULL DEFAULT 1,
          unit VARCHAR(50) NOT NULL DEFAULT 'pcs',
          unit_price BIGINT NOT NULL DEFAULT 0,
          discount_amount BIGINT NOT NULL DEFAULT 0,
          line_total BIGINT NOT NULL DEFAULT 0,
          sort_order INT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_tx_lines_transaction ON transaction_lines(transaction_id);

        -- Custom Operational Categories
        CREATE TABLE IF NOT EXISTS transaction_custom_categories (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          code VARCHAR(50) NOT NULL,
          name VARCHAR(100) NOT NULL,
          transaction_type VARCHAR(20) NOT NULL,
          department_code VARCHAR(50) NOT NULL DEFAULT 'GENERAL',
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT uq_property_category_code UNIQUE (property_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_tx_custom_cat_property ON transaction_custom_categories(property_id, transaction_type);

        -- Extend transactions table
        ALTER TABLE transactions
          ADD COLUMN IF NOT EXISTS supplier_id BIGINT REFERENCES suppliers(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS receiving_status VARCHAR(50) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS verification_status VARCHAR(50) NOT NULL DEFAULT 'UNVERIFIED',
          ADD COLUMN IF NOT EXISTS verified_by_user_id VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS verified_by_name_snapshot VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS verification_note TEXT DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS rounding_amount BIGINT NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS phone VARCHAR(50) DEFAULT NULL;

        -- Extend transaction_attachments table
        ALTER TABLE transaction_attachments
          ADD COLUMN IF NOT EXISTS attachment_purpose VARCHAR(50) NOT NULL DEFAULT 'RECEIPT';

        -- Extend payment_transactions table for non-folio transaction settlement linkage
        ALTER TABLE payment_transactions
          ADD COLUMN IF NOT EXISTS transaction_id BIGINT REFERENCES transactions(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE;

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_tx ON payment_transactions (transaction_id);

        INSERT INTO schema_migrations (version)
        VALUES ('transaction_2d_operational_workflow_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // TRANSACTION-2E: ANKA Operational Lifecycle Sheets (PROSES, SELESAI, BATAL, HAPUS) & Soft Delete Support
    const tx2eMarkerCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'transaction_2e_operational_lifecycle_sheets_v1'"
    );
    if ((tx2eMarkerCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- Soft Delete Support for transactions
        ALTER TABLE transactions
          ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS deleted_by_user_id VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS deleted_by_name_snapshot VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS delete_reason TEXT DEFAULT NULL;

        CREATE INDEX IF NOT EXISTS idx_transactions_deleted ON transactions (property_id, deleted_at);

        INSERT INTO schema_migrations (version)
        VALUES ('transaction_2e_operational_lifecycle_sheets_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Migration: transaction_reversal_index_v1
    const txRevIdxCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'transaction_reversal_index_v1'"
    );
    if ((txRevIdxCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reversal ON transactions (property_id, reversal_of_transaction_id) WHERE reversal_of_transaction_id IS NOT NULL;

        INSERT INTO schema_migrations (version)
        VALUES ('transaction_reversal_index_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // PURCHASE-2A1: Canonical purchase operational workflow status (PROSES/SELESAI).
    // BATAL remains terminal transaction_status (VOIDED/CANCELLED/REVERSED), not stored here.
    const purchase2a1Check = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'purchase_2a1_workflow_status_v1'"
    );
    if ((purchase2a1Check.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE transactions
          ADD COLUMN IF NOT EXISTS purchase_workflow_status VARCHAR(20) DEFAULT NULL;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'chk_transactions_purchase_workflow_status'
          ) THEN
            ALTER TABLE transactions
              ADD CONSTRAINT chk_transactions_purchase_workflow_status
              CHECK (
                purchase_workflow_status IS NULL
                OR purchase_workflow_status IN ('PROSES', 'SELESAI')
              );
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_transactions_purchase_workflow
          ON transactions (property_id, transaction_type, purchase_workflow_status)
          WHERE transaction_type = 'PURCHASE';

        -- Preserve historical Purchase tab placement: fully received => SELESAI, else PROSES.
        -- Only fill NULL rows; never overwrite a manually set workflow value on re-run.
        UPDATE transactions
        SET purchase_workflow_status = CASE
          WHEN UPPER(COALESCE(receiving_status, '')) IN ('DITERIMA', 'DITERIMA_LENGKAP') THEN 'SELESAI'
          ELSE 'PROSES'
        END
        WHERE transaction_type = 'PURCHASE'
          AND purchase_workflow_status IS NULL;

        INSERT INTO schema_migrations (version)
        VALUES ('purchase_2a1_workflow_status_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // EXPENSE-1B: Recipient snapshot fields + expense workflow status.
    const expense1bCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'expense_1b_recipient_snapshot_v1'"
    );
    if ((expense1bCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE transactions
          ADD COLUMN IF NOT EXISTS recipient_bank_name VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS recipient_bank_account VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS recipient_bank_holder VARCHAR(150) DEFAULT NULL;

        ALTER TABLE transactions
          ADD COLUMN IF NOT EXISTS expense_workflow_status VARCHAR(50) DEFAULT NULL;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'chk_transactions_expense_workflow_status'
          ) THEN
            ALTER TABLE transactions
              ADD CONSTRAINT chk_transactions_expense_workflow_status
              CHECK (
                expense_workflow_status IS NULL
                OR expense_workflow_status IN ('PROSES', 'SELESAI')
              );
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_transactions_expense_workflow
          ON transactions (property_id, transaction_type, expense_workflow_status)
          WHERE transaction_type = 'EXPENSE';

        -- Backfill existing EXPENSE rows based on verification state.
        -- Verified expenses -> SELESAI; all others -> PROSES.
        UPDATE transactions
        SET expense_workflow_status =
          CASE
            WHEN UPPER(COALESCE(verification_status, '')) = 'VERIFIED'
              THEN 'SELESAI'
            ELSE 'PROSES'
          END
        WHERE UPPER(transaction_type) = 'EXPENSE'
          AND expense_workflow_status IS NULL;

        INSERT INTO schema_migrations (version)
        VALUES ('expense_1b_recipient_snapshot_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // FOLIO PROPERTY ID BACKFILL & NOT NULL NORMALIZATION
    const folioPropCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'folio_entries_property_id_backfill_and_not_null_v1'"
    );
    if ((folioPropCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Idempotent historical backfill from reservations -> bookings
        UPDATE folio_entries fe
        SET property_id = b.property_id
        FROM reservations r
        JOIN bookings b ON r.booking_id = b.id
        WHERE fe.reservation_id = r.id
          AND fe.property_id IS NULL
          AND b.property_id IS NOT NULL;

        -- 2. Fallback safety backfill for any isolated rows
        UPDATE folio_entries
        SET property_id = 1
        WHERE property_id IS NULL;

        -- 3. Enforce NOT NULL on property_id
        ALTER TABLE folio_entries ALTER COLUMN property_id SET NOT NULL;

        -- 4. Ensure FK and indexes exist
        CREATE INDEX IF NOT EXISTS idx_folio_entries_property_id ON folio_entries(property_id);
        CREATE INDEX IF NOT EXISTS idx_folio_entries_prop_source ON folio_entries(property_id, source_type);

        INSERT INTO schema_migrations (version)
        VALUES ('folio_entries_property_id_backfill_and_not_null_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // HOUSEKEEPING: Category Bulk Check Setting
    const hkBulkCheckMarker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_category_bulk_check_v1'"
    );
    if ((hkBulkCheckMarker.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE property_housekeeping_settings
          ADD COLUMN IF NOT EXISTS housekeeping_category_bulk_check_enabled BOOLEAN NOT NULL DEFAULT FALSE;

        INSERT INTO schema_migrations (version)
        VALUES ('housekeeping_category_bulk_check_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ROLE PERMISSIONS: Dynamic Role Permissions Matrix
    const rolePermMarker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'role_permissions_matrix_v1'"
    );
    if ((rolePermMarker.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS role_permissions (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          role_name VARCHAR(100) NOT NULL,
          permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_by VARCHAR(150),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_role_permissions_prop_role UNIQUE (property_id, role_name)
        );
        CREATE INDEX IF NOT EXISTS idx_role_permissions_prop ON role_permissions (property_id);

        INSERT INTO schema_migrations (version)
        VALUES ('role_permissions_matrix_v1')
        ON CONFLICT (version) DO NOTHING;
      `);

      const sopRoleDefaults: Record<string, string[]> = {
        'Super Admin': [
          'Kalender', 'Transaksi', 'Pelanggan', 'Housekeeping', 'HRD', 'POS',
          'Master Kamar', 'Master Produk', 'Laporan', 'Employee Mobile', 'Pengaturan'
        ],
        'General Manager': [
          'Kalender', 'Transaksi', 'Pelanggan', 'Housekeeping', 'HRD', 'POS',
          'Master Kamar', 'Master Produk', 'Laporan', 'Employee Mobile', 'Pengaturan'
        ],
        'Front Office': [
          'Kalender', 'Transaksi', 'Pelanggan', 'POS', 'Employee Mobile'
        ],
        'Housekeeping': [
          'Housekeeping', 'Employee Mobile'
        ],
        'Accounting': [
          'Transaksi', 'Laporan'
        ],
        'POS / Resto': [
          'POS', 'Master Produk'
        ],
        'Crew': [
          'Employee Mobile'
        ]
      };

      const props = await auditMigrationClient.query('SELECT id FROM properties');
      for (const p of props.rows) {
        for (const [rName, perms] of Object.entries(sopRoleDefaults)) {
          await auditMigrationClient.query(`
            INSERT INTO role_permissions (property_id, role_name, permissions, updated_by)
            VALUES ($1, $2, $3, 'SYSTEM_INIT')
            ON CONFLICT (property_id, role_name) DO NOTHING
          `, [p.id, rName, JSON.stringify(perms)]);
        }
      }
    }

    // 26. VENDOR & SUPPLIER CANONICAL MASTER FOUNDATION (Phase 1)
    const vendorMasterMarker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'vendor_supplier_canonical_master_v1'"
    );
    if ((vendorMasterMarker.rowCount ?? 0) === 0) {
      // 1. Additive column extensions on suppliers table
      await auditMigrationClient.query(`
        ALTER TABLE suppliers
          ADD COLUMN IF NOT EXISTS code VARCHAR(50) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS legal_name VARCHAR(255) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS entity_type VARCHAR(20) NOT NULL DEFAULT 'SUPPLIER',
          ADD COLUMN IF NOT EXISTS category VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS contact_person VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS whatsapp VARCHAR(50) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS email VARCHAR(150) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS city VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS province VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS tax_id VARCHAR(50) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS bank_holder VARCHAR(150) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS payment_terms_days INTEGER DEFAULT 0,
          ADD COLUMN IF NOT EXISTS default_department_code VARCHAR(50) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
          ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS created_by VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS updated_by VARCHAR(100) DEFAULT NULL,
          ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;

        -- 2. Constraints for entity_type and status
        ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS chk_suppliers_entity_type;
        ALTER TABLE suppliers ADD CONSTRAINT chk_suppliers_entity_type
          CHECK (entity_type IN ('SUPPLIER', 'VENDOR', 'BOTH'));

        ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS chk_suppliers_status;
        ALTER TABLE suppliers ADD CONSTRAINT chk_suppliers_status
          CHECK (status IN ('ACTIVE', 'INACTIVE', 'BLACKLISTED'));

        -- 3. Synchronize status & is_active for existing legacy rows
        UPDATE suppliers
        SET status = CASE WHEN is_active = FALSE THEN 'INACTIVE' ELSE 'ACTIVE' END;

        UPDATE suppliers
        SET is_active = (status = 'ACTIVE');

        UPDATE suppliers
        SET code = 'SUP-' || LPAD(id::text, 4, '0')
        WHERE code IS NULL;
      `);

      // 4. Preflight Guard: Check for duplicate normalized names before creating unique index
      const normNameDuplicates = await auditMigrationClient.query(`
        SELECT property_id, LOWER(TRIM(name)) AS norm_name, COUNT(*) AS dup_count, ARRAY_AGG(id) AS supplier_ids
        FROM suppliers
        WHERE deleted_at IS NULL
        GROUP BY property_id, LOWER(TRIM(name))
        HAVING COUNT(*) > 1
      `);
      if ((normNameDuplicates.rowCount ?? 0) > 0) {
        const conflictDetails = normNameDuplicates.rows
          .map((r: any) => `Property ${r.property_id}: "${r.norm_name}" (${r.dup_count} data, IDs: [${(r.supplier_ids || []).join(', ')}])`)
          .join('; ');
        throw new Error(
          `[MIGRATION HALTED - VENDOR/SUPPLIER CANONICAL MASTER] Ditemukan duplikasi nama supplier sebelum pembuatan unique index uq_suppliers_property_norm_name: ${conflictDetails}. Silakan tinjau dan rapikan data duplikat secara manual tanpa menghapus riwayat audit.`
        );
      }

      // 5. Preflight Guard: Check for duplicate codes before creating unique index
      const codeDuplicates = await auditMigrationClient.query(`
        SELECT property_id, UPPER(TRIM(code)) AS norm_code, COUNT(*) AS dup_count, ARRAY_AGG(id) AS supplier_ids
        FROM suppliers
        WHERE code IS NOT NULL AND deleted_at IS NULL
        GROUP BY property_id, UPPER(TRIM(code))
        HAVING COUNT(*) > 1
      `);
      if ((codeDuplicates.rowCount ?? 0) > 0) {
        const conflictDetails = codeDuplicates.rows
          .map((r: any) => `Property ${r.property_id}: "${r.norm_code}" (${r.dup_count} data, IDs: [${(r.supplier_ids || []).join(', ')}])`)
          .join('; ');
        throw new Error(
          `[MIGRATION HALTED - VENDOR/SUPPLIER CANONICAL MASTER] Ditemukan duplikasi kode supplier sebelum pembuatan unique index uq_suppliers_property_code: ${conflictDetails}. Silakan perbaiki kode duplikat sebelum melanjutkan migration.`
        );
      }

      // 6. Indexes & Unique constraints
      await auditMigrationClient.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_property_norm_name
          ON suppliers(property_id, LOWER(TRIM(name)))
          WHERE deleted_at IS NULL;

        CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_property_code
          ON suppliers(property_id, UPPER(TRIM(code)))
          WHERE code IS NOT NULL AND deleted_at IS NULL;

        CREATE INDEX IF NOT EXISTS idx_suppliers_prop_entity ON suppliers(property_id, entity_type);
        CREATE INDEX IF NOT EXISTS idx_suppliers_prop_status ON suppliers(property_id, status);
        CREATE INDEX IF NOT EXISTS idx_suppliers_prop_code ON suppliers(property_id, code);
        CREATE INDEX IF NOT EXISTS idx_suppliers_prop_deleted ON suppliers(property_id, deleted_at);

        INSERT INTO schema_migrations (version)
        VALUES ('vendor_supplier_canonical_master_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 27. FRONT OFFICE DEPOSIT + PHYSICAL IDENTITY CUSTODY FOUNDATION
    const depositFoundationMarker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'front_office_deposit_identity_custody_v1'"
    );
    if ((depositFoundationMarker.rowCount ?? 0) === 0) {
      const legacyDepositPayments = await auditMigrationClient.query(`
        SELECT id, property_id, reservation_id, transaction_type, amount, reference_code, status
        FROM payment_transactions
        WHERE UPPER(TRIM(transaction_type)) IN ('DEPOSIT', 'DEPOSIT_REFUND')
        ORDER BY id
      `);
      if ((legacyDepositPayments.rowCount ?? 0) > 0) {
        const details = legacyDepositPayments.rows
          .map((row: any) => `payment=${row.id}, property=${row.property_id ?? 'NULL'}, reservation=${row.reservation_id ?? 'NULL'}, type=${row.transaction_type}, amount=${row.amount}, status=${row.status}`)
          .join('; ');
        throw new Error(
          `[MIGRATION HALTED - CANONICAL DEPOSIT FOUNDATION] Existing DEPOSIT/DEPOSIT_REFUND payment transactions require explicit classification before migration: ${details}`
        );
      }
      await auditMigrationClient.query(`
         CREATE TABLE IF NOT EXISTS deposits (
           id BIGSERIAL PRIMARY KEY,
           property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
           reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
           deposit_number VARCHAR(40) NOT NULL,
           original_amount BIGINT NOT NULL CHECK (original_amount > 0),
           payment_method VARCHAR(30) NOT NULL,
           status VARCHAR(20) NOT NULL DEFAULT 'RECEIVED'
             CHECK (status IN ('RECEIVED', 'PARTIALLY_USED', 'CLOSED', 'CANCELLED')),
           received_by VARCHAR(100) NOT NULL,
           received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           notes TEXT,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           -- DEPOSIT-PURPOSE-PHASE-A (canonical fresh schema, hardening #3):
           -- purpose is nullable, NO DEFAULT. New deposits MUST set it explicitly
           -- (enforced at service layer). Legacy rows stay NULL = LEGACY/UNKNOWN.
           -- Check allows NULL (legacy) or one of the two canonical purposes.
           purpose VARCHAR(30) NULL
             CHECK (purpose IS NULL OR purpose IN ('ADVANCE_PAYMENT', 'SECURITY_DEPOSIT')),
           CONSTRAINT uq_deposits_property_number UNIQUE (property_id, deposit_number),
           CONSTRAINT uq_deposits_event_identity UNIQUE (id, property_id, reservation_id)
         );

        CREATE TABLE IF NOT EXISTS deposit_events (
          id BIGSERIAL PRIMARY KEY,
          deposit_id BIGINT NOT NULL,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
          event_type VARCHAR(30) NOT NULL
            CHECK (event_type IN ('RECEIVED', 'APPLY', 'REFUND', 'REVERSAL', 'UNAPPLY')),
          amount BIGINT NOT NULL CHECK (amount > 0),
          payment_transaction_id INTEGER REFERENCES payment_transactions(id) ON DELETE RESTRICT,
          folio_entry_id INTEGER REFERENCES folio_entries(id) ON DELETE RESTRICT,
          reversal_of_event_id BIGINT REFERENCES deposit_events(id) ON DELETE RESTRICT,
          idempotency_key VARCHAR(150) NOT NULL,
          performed_by VARCHAR(100) NOT NULL,
          performed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT fk_deposit_events_deposit_ownership
            FOREIGN KEY (deposit_id, property_id, reservation_id)
            REFERENCES deposits(id, property_id, reservation_id) ON DELETE RESTRICT,
          CONSTRAINT uq_deposit_events_property_idempotency UNIQUE (property_id, idempotency_key),
          CONSTRAINT chk_deposit_event_projection CHECK (
            (event_type = 'RECEIVED' AND payment_transaction_id IS NOT NULL AND folio_entry_id IS NULL AND reversal_of_event_id IS NULL)
            OR (event_type = 'APPLY' AND payment_transaction_id IS NULL AND folio_entry_id IS NOT NULL AND reversal_of_event_id IS NULL)
            OR (event_type = 'REFUND' AND payment_transaction_id IS NOT NULL AND folio_entry_id IS NULL AND reversal_of_event_id IS NULL)
            OR (event_type = 'REVERSAL' AND payment_transaction_id IS NOT NULL AND folio_entry_id IS NULL AND reversal_of_event_id IS NOT NULL)
            OR (event_type = 'UNAPPLY' AND payment_transaction_id IS NULL AND folio_entry_id IS NOT NULL AND reversal_of_event_id IS NOT NULL)
          )
        );

        CREATE INDEX IF NOT EXISTS idx_deposits_property_reservation
          ON deposits(property_id, reservation_id);
        CREATE INDEX IF NOT EXISTS idx_deposits_property_status
          ON deposits(property_id, status);
        CREATE INDEX IF NOT EXISTS idx_deposit_events_deposit
          ON deposit_events(deposit_id, id);
        CREATE INDEX IF NOT EXISTS idx_deposit_events_reservation
          ON deposit_events(property_id, reservation_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deposit_events_payment_projection
          ON deposit_events(payment_transaction_id)
          WHERE payment_transaction_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deposit_events_folio_projection
          ON deposit_events(folio_entry_id)
          WHERE folio_entry_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deposit_events_single_reversal
          ON deposit_events(reversal_of_event_id)
          WHERE event_type = 'REVERSAL';
        -- DEPOSIT-PURPOSE-PHASE-A (hardening #3): NON-UNIQUE index for UNAPPLY
        -- target lookups (multiple partial UNAPPLY events may target the same
        -- APPLY event; per-target uniqueness is service-layer enforced).
        CREATE INDEX IF NOT EXISTS idx_deposit_events_unapply_target
          ON deposit_events(reversal_of_event_id)
          WHERE event_type = 'UNAPPLY';
        -- DEPOSIT-PURPOSE-PHASE-A (hardening #3): classification lookups.
        CREATE INDEX IF NOT EXISTS idx_deposits_purpose
          ON deposits(property_id, purpose);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deposit_refund_reference
          ON payment_transactions(property_id, reference_code)
          WHERE transaction_type = 'DEPOSIT_REFUND' AND reference_code IS NOT NULL;

        CREATE TABLE IF NOT EXISTS identity_custody (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
          document_type VARCHAR(30) NOT NULL
            CHECK (document_type IN ('KTP', 'SIM', 'PASSPORT', 'OTHER')),
          document_holder_name VARCHAR(255) NOT NULL,
          document_number_masked VARCHAR(50),
          status VARCHAR(20) NOT NULL DEFAULT 'HELD'
            CHECK (status IN ('HELD', 'RETURNED')),
          received_by VARCHAR(100) NOT NULL,
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          returned_by VARCHAR(100),
          returned_at TIMESTAMPTZ,
          storage_location VARCHAR(255),
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT chk_identity_custody_return CHECK (
            (status = 'HELD' AND returned_by IS NULL AND returned_at IS NULL)
            OR (status = 'RETURNED' AND returned_by IS NOT NULL AND returned_at IS NOT NULL)
          )
        );

        CREATE INDEX IF NOT EXISTS idx_identity_custody_reservation
          ON identity_custody(property_id, reservation_id, status);

        INSERT INTO schema_migrations(version)
        VALUES ('front_office_deposit_identity_custody_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 27b. DEPOSIT PURPOSE + UNAPPLY SCHEMA FOUNDATION (PHASE A)
    // Marker: deposit_purpose_unapply_v1
    //
    // Purpose:
    //   - deposits.purpose: nullable, NO default. New deposits MUST set it
    //     explicitly (enforced at service layer). Legacy rows remain NULL and
    //     are treated as LEGACY/UNKNOWN on read — no auto-backfill.
    //   - deposit_events.event_type: extend to include 'UNAPPLY' so the
    //     schema supports the future UNAPPLY operation (Phase B service).
    //   - chk_deposit_event_projection: add UNAPPLY branch (offsets an APPLY
    //     folio CREDIT; carries both a folio_entry_id and a
    //     reversal_of_event_id pointing at the UNAPPLY target).
    //   - NON-UNIQUE index idx_deposit_events_unapply_target on
    //     reversal_of_event_id WHERE event_type = 'UNAPPLY': multiple
    //     partial UNAPPLY events may target the same APPLY event; per-target
    //     uniqueness is enforced at service layer, not DB.
    //
    // Safety:
    //   - Additive & idempotent (ADD COLUMN IF NOT EXISTS / conditional DDL).
    //   - Single transaction + advisory lock + double-checked marker.
    //   - No UPDATE/DELETE of business data.
    const depositPurposeUnapplyMarker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'deposit_purpose_unapply_v1'"
    );
    if ((depositPurposeUnapplyMarker.rowCount ?? 0) === 0) {
      const dpClient = await auditMigrationClient;
      await dpClient.query('BEGIN');
      try {
        await dpClient.query(
          "SELECT pg_advisory_xact_lock(hashtext('oak_hims_deposit_purpose_unapply_v1_lock'))"
        );
        // Double-check marker inside the lock
        const recheck = await dpClient.query(
          "SELECT 1 FROM schema_migrations WHERE version = 'deposit_purpose_unapply_v1'"
        );
        if ((recheck.rowCount ?? 0) === 0) {
          // ── Pre-flight: verify expected current state ────────────────────
          // deposits & deposit_events must already exist (created by 27 above).
          const depTable = await dpClient.query(
            "SELECT to_regclass('public.deposits') AS t, to_regclass('public.deposit_events') AS e"
          );
          if (depTable.rows[0]?.t !== 'deposits' || depTable.rows[0]?.e !== 'deposit_events') {
            throw new Error(
              '[DEPOSIT PURPOSE/UNAPPLY MIGRATION] PRE-FLIGHT FAILED: public.deposits or public.deposit_events does not exist. ' +
              'The canonical deposit foundation (front_office_deposit_identity_custody_v1) must be applied first.'
            );
          }

          // Verify the event_type CHECK constraint is in a known shape before
          // we extend it. We only proceed if the column exists with a
          // constraint named chk_deposit_events_event_type_check (PostgreSQL
          // default naming) OR no named check exists yet (fresh table just
          // created inline). If an unexpected custom constraint is present we
          // fail rather than silently DROP/REPLACE it.
          const evTypeChecks = await dpClient.query(
            `SELECT c.conname, pg_get_constraintdef(c.oid) AS def
               FROM pg_constraint c
               JOIN pg_class t ON t.oid = c.conrelid
              WHERE t.relname = 'deposit_events'
                AND c.contype = 'c'
                AND c.conname LIKE '%event_type%'`
          );
          const evTypeCheckNames = evTypeChecks.rows.map((r: any) => r.conname);
          const hasStandardCheck = evTypeCheckNames.length === 1;
          if (!hasStandardCheck) {
            // Fail-safe: refuse to guess at an unknown constraint layout.
            throw new Error(
              '[DEPOSIT PURPOSE/UNAPPLY MIGRATION] PRE-FLIGHT FAILED: expected exactly one CHECK constraint on ' +
              'deposit_events referencing event_type, found ' + evTypeCheckNames.length +
              ' (' + evTypeCheckNames.join(', ') + '). Manual review required before re-running.'
            );
          }

          // Verify deposits.purpose does not already exist with a DEFAULT
          // (which would contradict the no-default design). If present and
          // has a default, fail. If absent, we create it.
          const purposeCol = await dpClient.query(
            `SELECT d.column_default IS NOT NULL AS has_default, d.column_default
               FROM information_schema.columns d
              WHERE d.table_schema = 'public' AND d.table_name = 'deposits' AND d.column_name = 'purpose'`
          );
          if ((purposeCol.rowCount ?? 0) === 1 && purposeCol.rows[0].has_default) {
            throw new Error(
              '[DEPOSIT PURPOSE/UNAPPLY MIGRATION] PRE-FLIGHT FAILED: deposits.purpose already exists WITH a default ' +
              '(' + purposeCol.rows[0].column_default + '). Design requires no default. Manual fix needed.'
            );
          }

          // ── 1. Add deposits.purpose (nullable, no default) ──────────────
          await dpClient.query(`
            ALTER TABLE deposits
              ADD COLUMN IF NOT EXISTS purpose VARCHAR(30) NULL
          `);
          // Enforce the purpose domain (legacy NULL stays legal; any non-null
          // value must be one of the two canonical purposes). Idempotent.
          const purposeCheck = await dpClient.query(
            `SELECT 1 FROM pg_constraint c
               JOIN pg_class t ON t.oid = c.conrelid
              WHERE t.relname = 'deposits'
                AND c.contype = 'c'
                AND c.conname = 'chk_deposits_purpose'`
          );
          if ((purposeCheck.rowCount ?? 0) === 0) {
            await dpClient.query(`
              ALTER TABLE deposits
                ADD CONSTRAINT chk_deposits_purpose
                CHECK (purpose IS NULL OR purpose IN ('ADVANCE_PAYMENT', 'SECURITY_DEPOSIT'))
            `);
          }

          // ── 2. Extend event_type CHECK constraint to include UNAPPLY ────
          await dpClient.query(`
            ALTER TABLE deposit_events
              DROP CONSTRAINT ${evTypeCheckNames[0]}
          `);
          await dpClient.query(`
            ALTER TABLE deposit_events
              ADD CONSTRAINT ${evTypeCheckNames[0]}
              CHECK (event_type IN ('RECEIVED', 'APPLY', 'REFUND', 'REVERSAL', 'UNAPPLY'))
          `);

          // ── 3. Extend projection constraint with UNAPPLY branch ─────────
          // Find the existing projection check constraint and replace it.
          const projChecks = await dpClient.query(
            `SELECT c.conname, pg_get_constraintdef(c.oid) AS def
               FROM pg_constraint c
               JOIN pg_class t ON t.oid = c.conrelid
              WHERE t.relname = 'deposit_events'
                AND c.contype = 'c'
                AND c.conname LIKE '%projection%'`
          );
          if ((projChecks.rowCount ?? 0) !== 1) {
            throw new Error(
              '[DEPOSIT PURPOSE/UNAPPLY MIGRATION] PRE-FLIGHT FAILED: expected exactly one projection CHECK ' +
              'constraint on deposit_events, found ' + (projChecks.rowCount ?? 0) + ' (' +
              projChecks.rows.map((r: any) => r.conname).join(', ') + ').'
            );
          }
          const projName = projChecks.rows[0].conname;
          await dpClient.query(`
            ALTER TABLE deposit_events
              DROP CONSTRAINT ${projName}
          `);
          await dpClient.query(`
            ALTER TABLE deposit_events
              ADD CONSTRAINT ${projName} CHECK (
                (event_type = 'RECEIVED' AND payment_transaction_id IS NOT NULL AND folio_entry_id IS NULL AND reversal_of_event_id IS NULL)
                OR (event_type = 'APPLY' AND payment_transaction_id IS NULL AND folio_entry_id IS NOT NULL AND reversal_of_event_id IS NULL)
                OR (event_type = 'REFUND' AND payment_transaction_id IS NOT NULL AND folio_entry_id IS NULL AND reversal_of_event_id IS NULL)
                OR (event_type = 'REVERSAL' AND payment_transaction_id IS NOT NULL AND folio_entry_id IS NULL AND reversal_of_event_id IS NOT NULL)
                OR (event_type = 'UNAPPLY' AND payment_transaction_id IS NULL AND folio_entry_id IS NOT NULL AND reversal_of_event_id IS NOT NULL)
              )
          `);

          // ── 4. Non-UNIQUE index for UNAPPLY target lookups ──────��──────
          // Multiple partial UNAPPLY events may target the same APPLY event.
          // Per-target uniqueness is service-layer enforced, not DB-level.
          await dpClient.query(`
            CREATE INDEX IF NOT EXISTS idx_deposit_events_unapply_target
              ON deposit_events (reversal_of_event_id)
              WHERE event_type = 'UNAPPLY'
          `);

          // ── 5. Index on deposits.purpose for classification queries ────
          await dpClient.query(`
            CREATE INDEX IF NOT EXISTS idx_deposits_purpose
              ON deposits (property_id, purpose)
          `);

          // ── 6. Verify final state before committing marker ──────────────
          const verifyPurpose = await dpClient.query(
            `SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'deposits' AND column_name = 'purpose'`
          );
          if ((verifyPurpose.rowCount ?? 0) === 0) {
            throw new Error('[DEPOSIT PURPOSE/UNAPPLY MIGRATION] POST-VERIFY FAILED: deposits.purpose missing');
          }
          const verifyEvType = await dpClient.query(
            `SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'deposit_events' AND column_name = 'event_type'`
          );
          if ((verifyEvType.rowCount ?? 0) === 0) {
            throw new Error('[DEPOSIT PURPOSE/UNAPPLY MIGRATION] POST-VERIFY FAILED: deposit_events.event_type missing');
          }
          const verifyUnapplyIdx = await dpClient.query(
            `SELECT 1 FROM pg_indexes WHERE indexname = 'idx_deposit_events_unapply_target'`
          );
          if ((verifyUnapplyIdx.rowCount ?? 0) === 0) {
            throw new Error('[DEPOSIT PURPOSE/UNAPPLY MIGRATION] POST-VERIFY FAILED: idx_deposit_events_unapply_target missing');
          }
          const verifyPurposeIdx = await dpClient.query(
            `SELECT 1 FROM pg_indexes WHERE indexname = 'idx_deposits_purpose'`
          );
          if ((verifyPurposeIdx.rowCount ?? 0) === 0) {
            throw new Error('[DEPOSIT PURPOSE/UNAPPLY MIGRATION] POST-VERIFY FAILED: idx_deposits_purpose missing');
          }
          const verifyPurposeCheck = await dpClient.query(
            `SELECT 1 FROM pg_constraint c
               JOIN pg_class t ON t.oid = c.conrelid
              WHERE t.relname = 'deposits'
                AND c.contype = 'c'
                AND c.conname = 'chk_deposits_purpose'`
          );
          if ((verifyPurposeCheck.rowCount ?? 0) === 0) {
            throw new Error('[DEPOSIT PURPOSE/UNAPPLY MIGRATION] POST-VERIFY FAILED: chk_deposits_purpose missing');
          }

          // ── 7. Write marker ─────────────────────────────────────────────
          await dpClient.query(`
            INSERT INTO schema_migrations (version)
            VALUES ('deposit_purpose_unapply_v1')
            ON CONFLICT (version) DO NOTHING;
          `);
        }
        await dpClient.query('COMMIT');
      } catch (err: any) {
        await dpClient.query('ROLLBACK').catch(() => {});
        throw new Error(
          '[DEPOSIT PURPOSE/UNAPPLY MIGRATION] ROLLED BACK: ' + (err?.message || String(err))
        );
      }
    }

    // 28. CHECKED-IN AUDITED ROOM MOVE LEDGER
    const roomMoveMarker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'checked_in_audited_room_move_v1'"
    );
    if ((roomMoveMarker.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS reservation_room_moves (
          id BIGSERIAL PRIMARY KEY,
          reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          from_room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
          to_room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
          from_room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
          to_room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
          effective_from_date DATE NOT NULL,
          moved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          moved_by_user_id INTEGER,
          moved_by VARCHAR(100) NOT NULL,
          moved_by_role VARCHAR(100),
          reason_category VARCHAR(30) NOT NULL CHECK (reason_category IN ('GUEST_REQUEST', 'MAINTENANCE', 'ROOM_ISSUE', 'UPGRADE', 'DOWNGRADE', 'OPERATIONAL', 'OTHER')),
          reason_detail TEXT NOT NULL CHECK (LENGTH(TRIM(reason_detail)) > 0),
          pricing_treatment VARCHAR(30) NOT NULL CHECK (pricing_treatment IN ('KEEP_CURRENT_RATE', 'APPLY_NEW_RATE')),
          old_rate_context JSONB NOT NULL,
          new_rate_context JSONB NOT NULL,
          correlation_id VARCHAR(150),
          idempotency_key VARCHAR(150),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT chk_room_move_distinct_rooms CHECK (from_room_id <> to_room_id)
        );
        CREATE INDEX IF NOT EXISTS idx_reservation_room_moves_reservation
          ON reservation_room_moves(reservation_id, effective_from_date, id);
        CREATE INDEX IF NOT EXISTS idx_reservation_room_moves_property
          ON reservation_room_moves(property_id, moved_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_reservation_room_moves_idempotency
          ON reservation_room_moves(property_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        INSERT INTO schema_migrations(version)
        VALUES ('checked_in_audited_room_move_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // 29. AUTH-HR-1 CANONICAL FOUNDATION: EMPLOYEES, USERS, SHIFTS, SCHEDULES, FACE ENROLLMENTS, ATTENDANCE
    const authHr1Marker = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'auth_hr1_canonical_foundation_v1'"
    );
    if ((authHr1Marker.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- Ensure roles and users tables exist
        CREATE TABLE IF NOT EXISTS roles (
          id SERIAL PRIMARY KEY,
          name VARCHAR(50) UNIQUE NOT NULL,
          description TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
          username VARCHAR(100) NOT NULL,
          email VARCHAR(150) NOT NULL,
          password_hash VARCHAR(255),
          full_name VARCHAR(150) NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        -- Add canonical employee link & lifecycle & google-ready fields to users
        ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_id INTEGER REFERENCES hr_employees(id) ON DELETE RESTRICT;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(30) NOT NULL DEFAULT 'READY';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_password_expires_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS google_email VARCHAR(150);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS google_linked_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS local_password_enabled BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_provider VARCHAR(20);

        CREATE UNIQUE INDEX IF NOT EXISTS uq_users_employee_id ON users (employee_id) WHERE employee_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_users_google_sub ON users (google_sub) WHERE google_sub IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_users_account_status ON users (account_status);
        CREATE INDEX IF NOT EXISTS idx_users_property ON users (property_id);

        -- Canonical Employee Face Enrollments
        CREATE TABLE IF NOT EXISTS employee_face_enrollments (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE RESTRICT,
          status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
          reference_photo_storage_key TEXT,
          reference_photo_hash VARCHAR(128),
          enrolled_at TIMESTAMP WITH TIME ZONE,
          enrolled_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          enrolled_by_name VARCHAR(150),
          verification_provider VARCHAR(50),
          verification_version VARCHAR(50),
          quality_status VARCHAR(30) NOT NULL DEFAULT 'NOT_EVALUATED',
          review_status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
          reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at TIMESTAMP WITH TIME ZONE,
          review_notes TEXT,
          revoked_at TIMESTAMP WITH TIME ZONE,
          revoked_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          revocation_reason TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_face_enrollments_emp ON employee_face_enrollments (employee_id);
        CREATE INDEX IF NOT EXISTS idx_face_enrollments_prop ON employee_face_enrollments (property_id);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_face_enrollments_active_employee ON employee_face_enrollments (employee_id) WHERE (status = 'ACTIVE');

        -- Work Shift Master
        CREATE TABLE IF NOT EXISTS work_shift_templates (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          code VARCHAR(20) NOT NULL,
          name VARCHAR(100) NOT NULL,
          start_time TIME NOT NULL,
          end_time TIME NOT NULL,
          crosses_midnight BOOLEAN NOT NULL DEFAULT FALSE,
          grace_before_minutes INTEGER NOT NULL DEFAULT 15,
          late_grace_minutes INTEGER NOT NULL DEFAULT 15,
          checkout_grace_minutes INTEGER NOT NULL DEFAULT 60,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_work_shift_templates_code UNIQUE (property_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_work_shift_templates_prop ON work_shift_templates (property_id);

        -- Employee Work Schedules & Audits
        CREATE TABLE IF NOT EXISTS employee_work_schedules (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE RESTRICT,
          work_date DATE NOT NULL,
          shift_template_id INTEGER REFERENCES work_shift_templates(id) ON DELETE RESTRICT,
          schedule_status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
          work_status VARCHAR(20) NOT NULL DEFAULT 'WORK',
          scheduled_start_at TIMESTAMP WITH TIME ZONE,
          scheduled_end_at TIMESTAMP WITH TIME ZONE,
          department_snapshot VARCHAR(100),
          position_snapshot VARCHAR(100),
          published_at TIMESTAMP WITH TIME ZONE,
          published_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          published_by_name VARCHAR(150),
          notes TEXT,
          created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_employee_work_schedules_emp_date UNIQUE (property_id, employee_id, work_date)
        );
        CREATE INDEX IF NOT EXISTS idx_employee_work_schedules_prop_date ON employee_work_schedules (property_id, work_date);
        CREATE INDEX IF NOT EXISTS idx_employee_work_schedules_emp ON employee_work_schedules (employee_id);

        CREATE TABLE IF NOT EXISTS employee_work_schedule_audits (
          id BIGSERIAL PRIMARY KEY,
          schedule_id INTEGER NOT NULL REFERENCES employee_work_schedules(id) ON DELETE RESTRICT,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE RESTRICT,
          action VARCHAR(30) NOT NULL,
          old_shift_template_id INTEGER,
          new_shift_template_id INTEGER,
          old_work_status VARCHAR(20),
          new_work_status VARCHAR(20),
          reason TEXT,
          changed_by_user_id INTEGER,
          changed_by_name VARCHAR(150),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_schedule_audits_schedule ON employee_work_schedule_audits (schedule_id);

        -- Ensure immutable audit invariant: schedule_id must be ON DELETE RESTRICT
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM information_schema.referential_constraints
            WHERE constraint_name = 'employee_work_schedule_audits_schedule_id_fkey'
              AND delete_rule = 'CASCADE'
          ) THEN
            ALTER TABLE employee_work_schedule_audits DROP CONSTRAINT employee_work_schedule_audits_schedule_id_fkey;
            ALTER TABLE employee_work_schedule_audits ADD CONSTRAINT employee_work_schedule_audits_schedule_id_fkey
              FOREIGN KEY (schedule_id) REFERENCES employee_work_schedules(id) ON DELETE RESTRICT;
          END IF;
        END $$;

        -- Canonical Employee Attendance Work-Cycle
        CREATE TABLE IF NOT EXISTS employee_attendance (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE RESTRICT,
          schedule_id INTEGER REFERENCES employee_work_schedules(id) ON DELETE SET NULL,
          work_date DATE NOT NULL,
          scheduled_start_snapshot TIMESTAMP WITH TIME ZONE,
          scheduled_end_snapshot TIMESTAMP WITH TIME ZONE,
          shift_code_snapshot VARCHAR(20),
          shift_name_snapshot VARCHAR(100),
          clock_in_at TIMESTAMP WITH TIME ZONE,
          clock_out_at TIMESTAMP WITH TIME ZONE,
          clock_in_photo_storage_key TEXT,
          clock_out_photo_storage_key TEXT,
          clock_in_photo_hash VARCHAR(128),
          clock_out_photo_hash VARCHAR(128),
          clock_in_face_status VARCHAR(30) NOT NULL DEFAULT 'NOT_PROCESSED',
          clock_out_face_status VARCHAR(30) NOT NULL DEFAULT 'NOT_PROCESSED',
          clock_in_liveness_status VARCHAR(30) NOT NULL DEFAULT 'NOT_PROCESSED',
          clock_out_liveness_status VARCHAR(30) NOT NULL DEFAULT 'NOT_PROCESSED',
          clock_in_location_status VARCHAR(30) DEFAULT 'NOT_EVALUATED',
          clock_out_location_status VARCHAR(30) DEFAULT 'NOT_EVALUATED',
          late_minutes INTEGER NOT NULL DEFAULT 0,
          early_leave_minutes INTEGER NOT NULL DEFAULT 0,
          overtime_minutes INTEGER NOT NULL DEFAULT 0,
          worked_minutes INTEGER NOT NULL DEFAULT 0,
          attendance_status VARCHAR(30) NOT NULL DEFAULT 'PRESENT',
          review_status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
          reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at TIMESTAMP WITH TIME ZONE,
          review_note TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_employee_attendance_emp_date UNIQUE (property_id, employee_id, work_date)
        );
        CREATE INDEX IF NOT EXISTS idx_employee_attendance_prop_date ON employee_attendance (property_id, work_date);
        CREATE INDEX IF NOT EXISTS idx_employee_attendance_emp ON employee_attendance (employee_id);
        CREATE INDEX IF NOT EXISTS idx_employee_attendance_status ON employee_attendance (attendance_status);

        -- Additive link for operational tasks
        ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS assigned_employee_id INTEGER REFERENCES hr_employees(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_housekeeping_tasks_assigned_emp ON housekeeping_tasks (assigned_employee_id);

        ALTER TABLE maintenance_tasks ADD COLUMN IF NOT EXISTS assigned_employee_id INTEGER REFERENCES hr_employees(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_maintenance_tasks_assigned_emp ON maintenance_tasks (assigned_employee_id);

        INSERT INTO schema_migrations(version)
        VALUES ('auth_hr1_canonical_foundation_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------------
    // Migration: auth_hr_access1_foundation_v1
    // HR-ACCESS-1: Department, Position, Dynamic Roles & Granular Permissions
    // ------------------------------------------------------------------------
    const access1MigrationCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'auth_hr_access1_foundation_v1'"
    );

    if ((access1MigrationCheck.rowCount ?? 0) === 0) {
      // 1. Sync sequence for roles
      await auditMigrationClient.query(`
        SELECT setval(pg_get_serial_sequence('roles', 'id'), COALESCE((SELECT MAX(id) FROM roles), 1));
      `);

      // 2. Rename existing role_permissions if it has role_name column
      await auditMigrationClient.query(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'role_permissions' AND column_name = 'role_name'
          ) THEN
            ALTER TABLE role_permissions RENAME TO legacy_role_menu_permissions;
          END IF;
        END $$;

        CREATE TABLE IF NOT EXISTS legacy_role_menu_permissions (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          role_name VARCHAR(100) NOT NULL,
          permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_by VARCHAR(150),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_legacy_role_menu_permissions_prop_role UNIQUE (property_id, role_name)
        );
      `);

      // 3. Department Master
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS hr_departments (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          code VARCHAR(20) NOT NULL,
          name VARCHAR(100) NOT NULL,
          description TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          created_by VARCHAR(255),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_by VARCHAR(255),
          CONSTRAINT uq_hr_departments_prop_code UNIQUE (property_id, code),
          CONSTRAINT uq_hr_departments_prop_name UNIQUE (property_id, name)
        );
        CREATE INDEX IF NOT EXISTS idx_hr_departments_prop ON hr_departments(property_id);
      `);

      // 4. Position Master
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS hr_positions (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          department_id INTEGER REFERENCES hr_departments(id) ON DELETE RESTRICT,
          code VARCHAR(20),
          name VARCHAR(100) NOT NULL,
          description TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          created_by VARCHAR(255),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_by VARCHAR(255),
          CONSTRAINT uq_hr_positions_prop_dept_name UNIQUE (property_id, department_id, name)
        );
        CREATE INDEX IF NOT EXISTS idx_hr_positions_prop ON hr_positions(property_id);
        CREATE INDEX IF NOT EXISTS idx_hr_positions_dept ON hr_positions(department_id);
      `);

      // 5. Alter hr_employees
      await auditMigrationClient.query(`
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES hr_departments(id) ON DELETE RESTRICT;
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS position_id INTEGER REFERENCES hr_positions(id) ON DELETE RESTRICT;
        CREATE INDEX IF NOT EXISTS idx_hr_employees_dept ON hr_employees(department_id);
        CREATE INDEX IF NOT EXISTS idx_hr_employees_pos ON hr_employees(position_id);
      `);

      // 6. Alter roles
      await auditMigrationClient.query(`
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE;
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_system_role BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS created_by VARCHAR(255);
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS updated_by VARCHAR(255);

        -- Safe property-scoped role uniqueness
        ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_name_key;
        DROP INDEX IF EXISTS roles_name_key;

        CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_system_name
          ON roles (LOWER(TRIM(name)))
          WHERE (property_id IS NULL);

        CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_property_scoped_name
          ON roles (property_id, LOWER(TRIM(name)))
          WHERE (property_id IS NOT NULL);

        UPDATE roles SET property_id = NULL, is_system_role = TRUE WHERE name IN ('Super Admin', 'General Manager', 'Front Office', 'Accounting', 'Housekeeping', 'POS / Resto', 'HRD Admin');

        INSERT INTO roles (property_id, name, description, is_system_role, is_active)
        SELECT NULL, 'HRD Admin', 'Manajemen staf HRD, absensi, akun karyawan, dan struktur organisasi', TRUE, TRUE
        WHERE NOT EXISTS (SELECT 1 FROM roles WHERE LOWER(TRIM(name)) = 'hrd admin' AND property_id IS NULL);
      `);

      // 7. Alter users
      await auditMigrationClient.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS access_type VARCHAR(30) NOT NULL DEFAULT 'PMS_STAFF';
      `);

      // 8. Permissions table
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS permissions (
          id SERIAL PRIMARY KEY,
          resource VARCHAR(100) NOT NULL,
          action VARCHAR(50) NOT NULL,
          key VARCHAR(150) NOT NULL UNIQUE,
          description TEXT,
          is_system BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_permissions_resource ON permissions(resource);
        CREATE INDEX IF NOT EXISTS idx_permissions_key ON permissions(key);
      `);

      // 9. Relational role_permissions table
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS role_permissions (
          id SERIAL PRIMARY KEY,
          role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
          permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
          granted BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          created_by VARCHAR(255),
          CONSTRAINT uq_role_permission UNIQUE (role_id, permission_id)
        );
        CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON role_permissions(role_id);
        CREATE INDEX IF NOT EXISTS idx_role_permissions_perm ON role_permissions(permission_id);
      `);

      // 10. Seed Departments & Positions
      const canonicalDepts = [
        { code: 'FO', name: 'Front Office', sort_order: 10, description: 'Layanan resepsionis, check-in, check-out, reservasi dan informasi tamu' },
        { code: 'HK', name: 'Housekeeping', sort_order: 20, description: 'Kebersihan kamar, linen, penyiapan turnover, dan public area' },
        { code: 'FA', name: 'Finance & Accounting', sort_order: 30, description: 'Pengelolaan keuangan, pembukuan, rekonsiliasi, dan audit' },
        { code: 'FB', name: 'Food & Beverage', sort_order: 40, description: 'Restoran, room service, banquet, dan dapur' },
        { code: 'EN', name: 'Engineering & Maintenance', sort_order: 50, description: 'Pemeliharaan fasilitas, kelistrikan, mekanikal, dan perbaikan gedung' },
        { code: 'MG', name: 'Management', sort_order: 60, description: 'Kepemimpinan umum dan operasional properti' },
        { code: 'HR', name: 'Human Resources / HRD', sort_order: 70, description: 'Manajemen personalia, rekrutmen, absensi, dan pengembangan staf' },
        { code: 'SC', name: 'Security', sort_order: 80, description: 'Keamanan area hotel, parkir, dan keselamatan tamu' },
        { code: 'GD', name: 'Gardening / Landscape', sort_order: 90, description: 'Perawatan taman, tanaman lanskap, dan area terbuka hijau' }
      ];

      const canonicalPositionsByDept: Record<string, string[]> = {
        FO: ['Receptionist', 'Front Office Supervisor', 'Night Auditor'],
        HK: ['Room Attendant', 'Housekeeping Supervisor'],
        FA: ['Finance Staff', 'Accountant'],
        FB: ['F&B Service Staff', 'Cook / Kitchen Staff', 'F&B Supervisor'],
        EN: ['Technician', 'Maintenance Supervisor'],
        MG: ['General Manager', 'Operations Manager'],
        HR: ['HR Officer', 'HR Manager'],
        SC: ['Security Guard', 'Security Supervisor'],
        GD: ['Gardener', 'Landscape Supervisor']
      };

      const props = await auditMigrationClient.query('SELECT id FROM properties');
      const propertyIds = props.rows.map((r: { id: number }) => r.id);

      for (const propId of propertyIds) {
        for (const dept of canonicalDepts) {
          const dRes = await auditMigrationClient.query(`
            INSERT INTO hr_departments (property_id, code, name, description, sort_order, is_active)
            VALUES ($1, $2, $3, $4, $5, TRUE)
            ON CONFLICT (property_id, code) DO UPDATE SET name = $3, sort_order = $5
            RETURNING id;
          `, [propId, dept.code, dept.name, dept.description, dept.sort_order]);

          const deptId = dRes.rows[0].id;
          const positions = canonicalPositionsByDept[dept.code] || [];
          for (let i = 0; i < positions.length; i++) {
            const posName = positions[i];
            await auditMigrationClient.query(`
              INSERT INTO hr_positions (property_id, department_id, name, sort_order, is_active)
              VALUES ($1, $2, $3, $4, TRUE)
              ON CONFLICT (property_id, department_id, name) DO NOTHING;
            `, [propId, deptId, posName, (i + 1) * 10]);
          }
        }
      }

      // 11. Seed Permissions
      const canonicalResources = [
        'reservations',
        'folios',
        'rooms',
        'housekeeping',
        'pos',
        'hrd.employees',
        'hrd.departments',
        'hrd.positions',
        'hrd.roles',
        'hrd.attendance',
        'reports',
        'settings',
        'inventory'
      ];
      const canonicalActions = ['view', 'create', 'edit', 'delete', 'approve'];

      for (const resource of canonicalResources) {
        for (const action of canonicalActions) {
          const key = `${resource}.${action}`;
          const desc = `Hak akses ${action.toUpperCase()} pada modul ${resource}`;
          await auditMigrationClient.query(`
            INSERT INTO permissions (resource, action, key, description, is_system)
            VALUES ($1, $2, $3, $4, TRUE)
            ON CONFLICT (key) DO NOTHING;
          `, [resource, action, key, desc]);
        }
      }

      // 12. Seed Role Permission Grants
      const allPermsRes = await auditMigrationClient.query('SELECT id, key FROM permissions');
      const permsMap = new Map<string, number>();
      for (const p of allPermsRes.rows) {
        permsMap.set(p.key, p.id);
      }

      const allRoles = await auditMigrationClient.query('SELECT id, name FROM roles');
      for (const role of allRoles.rows) {
        let allowedKeys: string[] = [];
        if (role.name === 'Super Admin') {
          allowedKeys = Array.from(permsMap.keys());
        } else if (role.name === 'General Manager') {
          allowedKeys = Array.from(permsMap.keys()).filter(k => !k.endsWith('.delete') || k.startsWith('reservations') || k.startsWith('folios'));
        } else if (role.name === 'Front Office') {
          allowedKeys = [
            'reservations.view', 'reservations.create', 'reservations.edit',
            'folios.view', 'folios.create', 'folios.edit',
            'rooms.view', 'housekeeping.view', 'pos.view', 'pos.create',
            'inventory.view', 'reports.view'
          ];
        } else if (role.name === 'Housekeeping') {
          allowedKeys = [
            'housekeeping.view', 'housekeeping.create', 'housekeeping.edit',
            'rooms.view', 'rooms.edit', 'inventory.view'
          ];
        } else if (role.name === 'Accounting') {
          allowedKeys = [
            'folios.view', 'folios.edit', 'folios.approve',
            'reservations.view', 'reports.view', 'reports.create', 'reports.edit',
            'inventory.view'
          ];
        } else if (role.name === 'POS / Resto') {
          allowedKeys = [
            'pos.view', 'pos.create', 'pos.edit', 'reports.view', 'inventory.view'
          ];
        } else if (role.name === 'HRD Admin') {
          allowedKeys = [
            'hrd.employees.view', 'hrd.employees.create', 'hrd.employees.edit',
            'hrd.departments.view', 'hrd.departments.create', 'hrd.departments.edit',
            'hrd.positions.view', 'hrd.positions.create', 'hrd.positions.edit',
            'hrd.roles.view',
            'hrd.attendance.view'
          ];
        }

        for (const k of allowedKeys) {
          const pId = permsMap.get(k);
          if (pId) {
            await auditMigrationClient.query(`
              INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
              VALUES ($1, $2, TRUE, 'SYSTEM_INIT')
              ON CONFLICT (role_id, permission_id) DO NOTHING;
            `, [role.id, pId]);
          }
        }
      }

      // 13. Backfill hr_employees
      const emps = await auditMigrationClient.query('SELECT id, property_id, department, position FROM hr_employees');
      for (const emp of emps.rows) {
        let deptCode = 'MG';
        const d = (emp.department || '').toLowerCase();
        if (d.includes('front') || d.includes('fo')) deptCode = 'FO';
        else if (d.includes('house') || d.includes('hk')) deptCode = 'HK';
        else if (d.includes('finance') || d.includes('account') || d.includes('fa')) deptCode = 'FA';
        else if (d.includes('beverage') || d.includes('f&b') || d.includes('resto') || d.includes('fb')) deptCode = 'FB';
        else if (d.includes('engineer') || d.includes('maintenance') || d.includes('en')) deptCode = 'EN';
        else if (d.includes('hr') || d.includes('personalia')) deptCode = 'HR';
        else if (d.includes('secur') || d.includes('sc')) deptCode = 'SC';
        else if (d.includes('garden') || d.includes('land') || d.includes('gd')) deptCode = 'GD';

        const dRow = await auditMigrationClient.query('SELECT id FROM hr_departments WHERE property_id = $1 AND code = $2', [emp.property_id || 1, deptCode]);
        const deptId = dRow.rows[0]?.id;

        let posId = null;
        const legacyPos = (emp.position || '').trim();
        // Provenance guard: Do not auto-create positions for platform role 'super admin'
        // or where legacy employee position was simply a copied bootstrap role ('front office' in FO, 'housekeeping' in HK)
        const isCopiedBootstrapRole = ['front office', 'housekeeping'].includes(legacyPos.toLowerCase()) &&
          ['front office', 'housekeeping', 'fo', 'hk'].includes((emp.department || '').toLowerCase());
        const isPlatformRole = legacyPos.toLowerCase() === 'super admin';
        if (deptId && legacyPos && !isCopiedBootstrapRole && !isPlatformRole) {
          const pRow = await auditMigrationClient.query('SELECT id FROM hr_positions WHERE property_id = $1 AND department_id = $2 AND LOWER(name) = LOWER($3)', [emp.property_id || 1, deptId, legacyPos]);
          if (pRow.rows.length > 0) {
            posId = pRow.rows[0].id;
          } else {
            const newPos = await auditMigrationClient.query(`
              INSERT INTO hr_positions (property_id, department_id, name, sort_order, is_active)
              VALUES ($1, $2, $3, 100, TRUE)
              ON CONFLICT (property_id, department_id, name) DO UPDATE SET is_active = TRUE
              RETURNING id;
            `, [emp.property_id || 1, deptId, legacyPos]);
            posId = newPos.rows[0]?.id;
          }
        }

        await auditMigrationClient.query('UPDATE hr_employees SET department_id = $1, position_id = $2 WHERE id = $3', [deptId, posId, emp.id]);
      }

      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr_access1_foundation_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // Review Patch: auth_hr_access1_review_patch_v1 (Property-scoped roles, HRD Admin permissions, safe indexes)
    const reviewPatchCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'auth_hr_access1_review_patch_v1'"
    );
    if ((reviewPatchCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_name_key;
        DROP INDEX IF EXISTS roles_name_key;

        CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_system_name
          ON roles (LOWER(TRIM(name)))
          WHERE (property_id IS NULL);

        CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_property_scoped_name
          ON roles (property_id, LOWER(TRIM(name)))
          WHERE (property_id IS NOT NULL);

        -- Ensure system roles have property_id = NULL and is_system_role = TRUE
        UPDATE roles
        SET property_id = NULL, is_system_role = TRUE
        WHERE LOWER(TRIM(name)) IN ('super admin', 'general manager', 'front office', 'accounting', 'housekeeping', 'pos / resto', 'hrd admin');

        -- Update HRD Admin role permissions to recommended catalog subset only
        DELETE FROM role_permissions
        WHERE role_id IN (SELECT id FROM roles WHERE LOWER(TRIM(name)) = 'hrd admin');

        INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
        SELECT r.id, p.id, TRUE, 'SYSTEM_INIT'
        FROM roles r
        CROSS JOIN permissions p
        WHERE LOWER(TRIM(r.name)) = 'hrd admin'
          AND p.key IN (
            'hrd.employees.view',
            'hrd.employees.create',
            'hrd.employees.edit',
            'hrd.departments.view',
            'hrd.departments.create',
            'hrd.departments.edit',
            'hrd.positions.view',
            'hrd.positions.create',
            'hrd.positions.edit',
            'hrd.roles.view',
            'hrd.attendance.view'
          )
        ON CONFLICT (role_id, permission_id) DO UPDATE SET granted = TRUE;

        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr_access1_review_patch_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------------
    // HR-ACCESS-1 SMOKE PATCH: Clean polluted positions from canonical roles
    // ------------------------------------------------------------------------
    const cleanPollutedPositionsMig = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'auth_hr_access1_clean_polluted_positions_v1'"
    );
    if (cleanPollutedPositionsMig.rows.length === 0) {
      await auditMigrationClient.query(`
        -- 1. Detach employees from provably polluted platform role 'super admin'
        UPDATE hr_employees e
        SET position_id = NULL
        FROM hr_positions p
        WHERE e.position_id = p.id
          AND LOWER(TRIM(p.name)) = 'super admin';

        -- 2. Delete provably polluted platform role 'super admin'
        DELETE FROM hr_positions
        WHERE LOWER(TRIM(name)) = 'super admin';

        -- 3. Delete unassigned bootstrap residue positions 'front office' under FO and 'housekeeping' under HK
        DELETE FROM hr_positions p
        WHERE (
          (LOWER(TRIM(p.name)) = 'front office' AND EXISTS (SELECT 1 FROM hr_departments d WHERE d.id = p.department_id AND d.code = 'FO'))
          OR
          (LOWER(TRIM(p.name)) = 'housekeeping' AND EXISTS (SELECT 1 FROM hr_departments d WHERE d.id = p.department_id AND d.code = 'HK'))
        )
        AND NOT EXISTS (
          SELECT 1 FROM hr_employees e WHERE e.position_id = p.id
        );

        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr_access1_clean_polluted_positions_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------------
    // HR-ACCESS-1 ARCHITECTURAL CORRECTION: Restore General Manager & Provenance Position Cleanup
    // ------------------------------------------------------------------------
    const provenanceCleanupMig = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'auth_hr_access1_provenance_position_cleanup_v2'"
    );
    if (provenanceCleanupMig.rows.length === 0) {
      // 1. Ensure canonical 'General Manager' position exists under Management (MG) for all properties
      await auditMigrationClient.query(`
        INSERT INTO hr_positions (property_id, department_id, name, sort_order, is_active)
        SELECT d.property_id, d.id, 'General Manager', 10, TRUE
        FROM hr_departments d
        WHERE d.code = 'MG'
        ON CONFLICT (property_id, department_id, name) DO UPDATE SET is_active = TRUE;
      `);

      // 2. Re-link any management employee whose position was 'General Manager'
      await auditMigrationClient.query(`
        UPDATE hr_employees e
        SET position_id = p.id
        FROM hr_positions p
        JOIN hr_departments d ON d.id = p.department_id
        WHERE d.code = 'MG'
          AND p.name = 'General Manager'
          AND e.property_id = p.property_id
          AND e.department_id = d.id
          AND e.position_id IS NULL
          AND LOWER(TRIM(COALESCE(e.position, ''))) = 'general manager';
      `);

      // 3. Provenance-safe cleanup of proven bootstrap pollution:
      // Super Admin is purely a platform security role, never a hotel employee position
      await auditMigrationClient.query(`
        UPDATE hr_employees e
        SET position_id = NULL
        FROM hr_positions p
        WHERE e.position_id = p.id
          AND LOWER(TRIM(p.name)) = 'super admin';

        DELETE FROM hr_positions
        WHERE LOWER(TRIM(name)) = 'super admin';
      `);

      // 4. Remove unassigned bootstrap residue for 'front office' under FO and 'housekeeping' under HK
      // ONLY if zero employees are assigned (provenance safety: ambiguous rows with assigned employees are preserved)
      await auditMigrationClient.query(`
        DELETE FROM hr_positions p
        WHERE (
          (LOWER(TRIM(p.name)) = 'front office' AND EXISTS (SELECT 1 FROM hr_departments d WHERE d.id = p.department_id AND d.code = 'FO'))
          OR
          (LOWER(TRIM(p.name)) = 'housekeeping' AND EXISTS (SELECT 1 FROM hr_departments d WHERE d.id = p.department_id AND d.code = 'HK'))
        )
        AND NOT EXISTS (
          SELECT 1 FROM hr_employees e WHERE e.position_id = p.id
        );
      `);

      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr_access1_provenance_position_cleanup_v2')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // AUTH-HR-2C: Enforce unique active master face enrollment per employee
    const faceMigRes = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'auth_hr_access1_face_enrollment_unique_active_v1'`
    );
    if (faceMigRes.rows.length === 0) {
      await auditMigrationClient.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_face_enrollments_active_employee
        ON employee_face_enrollments (employee_id)
        WHERE (status = 'ACTIVE');

        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr_access1_face_enrollment_unique_active_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // HR-SCHEDULE-1C: Add department_id to work_shift_templates for department-scoped templates
    const deptScopeMigRes = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'hr_schedule1c_dept_scoped_templates_v1'`
    );
    if (deptScopeMigRes.rows.length === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE work_shift_templates
        ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES hr_departments(id) ON DELETE SET NULL;

        CREATE INDEX IF NOT EXISTS idx_work_shift_templates_dept ON work_shift_templates (department_id);

        INSERT INTO schema_migrations (version)
        VALUES ('hr_schedule1c_dept_scoped_templates_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // HR-SCHEDULE-1C-B: Add color_key to work_shift_templates for manual soft color per template
    const colorKeyMigRes = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'hr_schedule1c_color_key_v1'`
    );
    if (colorKeyMigRes.rows.length === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE work_shift_templates
        ADD COLUMN IF NOT EXISTS color_key VARCHAR(20) DEFAULT 'soft_slate';

        INSERT INTO schema_migrations (version)
        VALUES ('hr_schedule1c_color_key_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // HR-SCHEDULE-1F: Operational/Non-Operational schedule groups, department classification,
    // department work patterns, and property holiday calendar
    const schedule1fMigRes = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'hr_schedule1f_operational_groups_v1'`
    );
    if (schedule1fMigRes.rows.length === 0) {
      await auditMigrationClient.query(`
        -- 1. Department schedule classification
        ALTER TABLE hr_departments
        ADD COLUMN IF NOT EXISTS schedule_category VARCHAR(20) DEFAULT NULL;
        -- Allowed values: 'OPERATIONAL', 'NON_OPERATIONAL', NULL (unclassified)

        -- 2. Operational Schedule Groups
        CREATE TABLE IF NOT EXISTS schedule_groups (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          name VARCHAR(100) NOT NULL,
          code VARCHAR(30) NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          display_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          created_by VARCHAR(255),
          updated_by VARCHAR(255),
          CONSTRAINT uq_schedule_groups_prop_code UNIQUE (property_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_schedule_groups_prop ON schedule_groups (property_id);

        -- 3. Group <-> Department mapping
        CREATE TABLE IF NOT EXISTS schedule_group_departments (
          group_id INTEGER NOT NULL REFERENCES schedule_groups(id) ON DELETE CASCADE,
          department_id INTEGER NOT NULL REFERENCES hr_departments(id) ON DELETE CASCADE,
          PRIMARY KEY (group_id, department_id)
        );
        CREATE INDEX IF NOT EXISTS idx_schedule_group_depts_group ON schedule_group_departments (group_id);
        CREATE INDEX IF NOT EXISTS idx_schedule_group_depts_dept ON schedule_group_departments (department_id);

        -- 4. Non-operational department work patterns (office hours)
        CREATE TABLE IF NOT EXISTS department_work_patterns (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          department_id INTEGER NOT NULL REFERENCES hr_departments(id) ON DELETE RESTRICT,
          default_start_time TIME NOT NULL DEFAULT '08:00',
          default_end_time TIME NOT NULL DEFAULT '16:00',
          crosses_midnight BOOLEAN NOT NULL DEFAULT FALSE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT uq_dept_work_patterns_dept UNIQUE (department_id)
        );
        CREATE INDEX IF NOT EXISTS idx_dept_work_patterns_prop ON department_work_patterns (property_id);

        -- 5. Property holiday calendar
        CREATE TABLE IF NOT EXISTS property_holidays (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          holiday_date DATE NOT NULL,
          name VARCHAR(200) NOT NULL,
          holiday_type VARCHAR(30) NOT NULL DEFAULT 'NATIONAL',
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          created_by VARCHAR(255),
          updated_by VARCHAR(255),
          CONSTRAINT uq_property_holidays_prop_date UNIQUE (property_id, holiday_date)
        );
        CREATE INDEX IF NOT EXISTS idx_property_holidays_prop ON property_holidays (property_id);
        CREATE INDEX IF NOT EXISTS idx_property_holidays_date ON property_holidays (holiday_date);

        INSERT INTO schema_migrations (version)
        VALUES ('hr_schedule1f_operational_groups_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // Migration: test_data_marker_v1
    // Add is_test_data marker to HR/schedule entities for safe purge.
    // ------------------------------------------------------------------
    const testDataMigrationCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'test_data_marker_v1'"
    );

    if ((testDataMigrationCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE hr_employees ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE employee_work_schedules ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE employee_work_schedule_audits ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE employee_face_enrollments ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE employee_attendance ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE employee_attendance_records ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE payroll_records ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE hr_departments ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE hr_positions ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE schedule_groups ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE property_holidays ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE work_shift_templates ADD COLUMN IF NOT EXISTS is_test_data BOOLEAN NOT NULL DEFAULT FALSE;

        CREATE INDEX IF NOT EXISTS idx_hr_employees_test_data ON hr_employees(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_users_test_data ON users(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_employee_work_schedules_test_data ON employee_work_schedules(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_employee_face_enrollments_test_data ON employee_face_enrollments(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_employee_attendance_test_data ON employee_attendance(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_employee_attendance_records_test_data ON employee_attendance_records(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_payroll_records_test_data ON payroll_records(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_hr_departments_test_data ON hr_departments(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_hr_positions_test_data ON hr_positions(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_roles_test_data ON roles(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_schedule_groups_test_data ON schedule_groups(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_property_holidays_test_data ON property_holidays(is_test_data) WHERE is_test_data = TRUE;
        CREATE INDEX IF NOT EXISTS idx_work_shift_templates_test_data ON work_shift_templates(is_test_data) WHERE is_test_data = TRUE;

        INSERT INTO schema_migrations (version)
        VALUES ('test_data_marker_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // Migration: auth_hr3b_access_control_v1
    // Canonical per-user permission overrides plus the two canonical
    // permission resources (guests, employee_mobile) that the navigation
    // exposes but the original permission seed did not cover.
    // Purely additive: no existing role grant is modified or removed.
    // ------------------------------------------------------------------
    const accessControlMigrationCheck = await auditMigrationClient.query(
      "SELECT 1 FROM schema_migrations WHERE version = 'auth_hr3b_access_control_v1'"
    );

    if ((accessControlMigrationCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS user_permission_overrides (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          resource VARCHAR(100) NOT NULL,
          action VARCHAR(20) NOT NULL,
          effect VARCHAR(10) NOT NULL,
          reason TEXT,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created_by_user_id INTEGER,
          created_by_name VARCHAR(255),
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_by_user_id INTEGER,
          updated_by_name VARCHAR(255),
          CONSTRAINT chk_user_permission_override_action CHECK (action IN ('view', 'edit', 'delete')),
          CONSTRAINT chk_user_permission_override_effect CHECK (effect IN ('ALLOW', 'DENY')),
          CONSTRAINT uq_user_permission_override UNIQUE (property_id, user_id, resource, action)
        );

        CREATE INDEX IF NOT EXISTS idx_user_permission_overrides_user
          ON user_permission_overrides (property_id, user_id);
      `);

      // Canonical permission rows for navigation resources missing from the
      // original seed. Same {resource}.{action} contract as every other row.
      const accessControlResources = ['guests', 'employee_mobile'];
      const accessControlActions = ['view', 'create', 'edit', 'delete', 'approve'];
      for (const resource of accessControlResources) {
        for (const action of accessControlActions) {
          await auditMigrationClient.query(
            `INSERT INTO permissions (resource, action, key, description, is_system)
             VALUES ($1, $2, $3, $4, TRUE)
             ON CONFLICT (key) DO NOTHING`,
            [resource, action, `${resource}.${action}`, `Hak akses ${action.toUpperCase()} pada modul ${resource}`]
          );
        }
      }

      // Grant the new resources to system roles so the existing SOP navigation
      // defaults keep resolving exactly as they did before this migration.
      const accessControlRoleGrants: Record<string, string[]> = {
        'Super Admin': [
          'guests.view', 'guests.create', 'guests.edit', 'guests.delete', 'guests.approve',
          'employee_mobile.view', 'employee_mobile.create', 'employee_mobile.edit',
          'employee_mobile.delete', 'employee_mobile.approve',
        ],
        'General Manager': [
          'guests.view', 'guests.create', 'guests.edit', 'guests.approve',
          'employee_mobile.view',
        ],
        'Front Office': [
          'guests.view', 'guests.create', 'guests.edit',
          'employee_mobile.view',
        ],
        'Housekeeping': ['employee_mobile.view'],
        'POS / Resto': ['guests.view'],
        'Accounting': ['guests.view'],
        'HRD Admin': ['employee_mobile.view'],
      };

      for (const [roleName, permissionKeys] of Object.entries(accessControlRoleGrants)) {
        for (const permissionKey of permissionKeys) {
          await auditMigrationClient.query(
            `INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
             SELECT r.id, p.id, TRUE, 'AUTH_HR3B_INIT'
             FROM roles r
             JOIN permissions p ON p.key = $2
             WHERE r.name = $1 AND r.is_system_role = TRUE AND r.property_id IS NULL
             ON CONFLICT (role_id, permission_id) DO NOTHING`,
            [roleName, permissionKey]
          );
        }
      }

      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr3b_access_control_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // AUTH-HR-2D1: attendance selfie integrity on the event log.
    // Additive only. Does not migrate or delete historical /uploads files.
    // face/liveness default NOT_PROCESSED — never claim MATCH/VERIFIED here.
    // ------------------------------------------------------------------
    const attendancePhotoIntegrityCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'auth_hr2d1_attendance_photo_integrity_v1'`
    );
    if ((attendancePhotoIntegrityCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE employee_attendance_records ADD COLUMN IF NOT EXISTS photo_hash VARCHAR(128);
        ALTER TABLE employee_attendance_records ADD COLUMN IF NOT EXISTS photo_mime_type VARCHAR(50);
        ALTER TABLE employee_attendance_records ADD COLUMN IF NOT EXISTS photo_captured_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE employee_attendance_records ADD COLUMN IF NOT EXISTS face_status VARCHAR(30) NOT NULL DEFAULT 'NOT_PROCESSED';
        ALTER TABLE employee_attendance_records ADD COLUMN IF NOT EXISTS liveness_status VARCHAR(30) NOT NULL DEFAULT 'NOT_PROCESSED';

        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr2d1_attendance_photo_integrity_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // IDENTITY-STORAGE-2: persistent private KTP metadata on guests.
    // Additive only. Does not rewrite identity_path / reservations.ktp_path.
    // ------------------------------------------------------------------
    const identityDocumentStorageCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'identity_document_persistent_storage_v1'`
    );
    if ((identityDocumentStorageCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_storage_key TEXT;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_mime_type VARCHAR(100);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_file_hash VARCHAR(128);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_original_filename VARCHAR(255);
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_uploaded_at TIMESTAMP WITH TIME ZONE;
        ALTER TABLE guests ADD COLUMN IF NOT EXISTS identity_uploaded_by INTEGER;

        CREATE INDEX IF NOT EXISTS idx_guests_identity_storage_key
          ON guests (identity_storage_key)
          WHERE identity_storage_key IS NOT NULL;

        INSERT INTO schema_migrations (version)
        VALUES ('identity_document_persistent_storage_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // IDENTITY-STORAGE-2A: server-authoritative pending upload receipts.
    // Additive only. Does not rewrite identity_path / reservations.ktp_path.
    // ------------------------------------------------------------------
    const identityUploadReceiptCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'identity_document_uploads_v1'`
    );
    if ((identityUploadReceiptCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS identity_document_uploads (
          id UUID PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          uploaded_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          storage_key TEXT NOT NULL,
          mime_type VARCHAR(100) NOT NULL,
          file_hash VARCHAR(128) NOT NULL,
          original_filename VARCHAR(255),
          status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMP WITH TIME ZONE,
          confirmed_at TIMESTAMP WITH TIME ZONE,
          confirmed_guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
          CONSTRAINT identity_document_uploads_status_chk
            CHECK (status IN ('PENDING', 'CONFIRMED', 'EXPIRED', 'FAILED')),
          CONSTRAINT uq_identity_document_uploads_storage_key UNIQUE (storage_key)
        );

        CREATE INDEX IF NOT EXISTS idx_identity_document_uploads_property_status
          ON identity_document_uploads (property_id, status);
        CREATE INDEX IF NOT EXISTS idx_identity_document_uploads_uploader
          ON identity_document_uploads (uploaded_by_user_id, created_at DESC);

        INSERT INTO schema_migrations (version)
        VALUES ('identity_document_uploads_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // AUTH-HR-2D2: published-schedule attendance gate (additive toggle).
    // Default FALSE preserves current Clock In behavior.
    // ------------------------------------------------------------------
    const attendanceScheduleGateCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'auth_hr2d2_require_published_schedule_attendance_v1'`
    );
    if ((attendanceScheduleGateCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE property_attendance_settings
          ADD COLUMN IF NOT EXISTS require_published_schedule_for_attendance
          BOOLEAN NOT NULL DEFAULT FALSE;

        INSERT INTO schema_migrations (version)
        VALUES ('auth_hr2d2_require_published_schedule_attendance_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // EMPLOYEE-MOBILE-LOGOUT-1B: manual Keluar Akun visibility toggle.
    // Default TRUE preserves current intended logout availability.
    // Does not affect CHECK_IN / CHECK_OUT / auto-logout.
    // ------------------------------------------------------------------
    const manualLogoutToggleCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'employee_mobile_manual_logout_toggle_v1'`
    );
    if ((manualLogoutToggleCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE property_attendance_settings
          ADD COLUMN IF NOT EXISTS employee_mobile_manual_logout_enabled
          BOOLEAN NOT NULL DEFAULT TRUE;

        INSERT INTO schema_migrations (version)
        VALUES ('employee_mobile_manual_logout_toggle_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // QUICK-BOOKING-GLOBAL-DISCOUNT-1: booking-level commercial discount.
    // Additive nullable/default-safe columns. Existing rows remain 0 / NULL.
    // Does not rewrite reservations, folios, or transactions.
    // ------------------------------------------------------------------
    const globalDiscountCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'booking_global_discount_v1'`
    );
    if ((globalDiscountCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS global_discount_type VARCHAR(20);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS global_discount_value NUMERIC(14,4) NOT NULL DEFAULT 0;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS global_discount_amount BIGINT NOT NULL DEFAULT 0;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS global_discount_reason VARCHAR(255);
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS global_discount_gross_before BIGINT NOT NULL DEFAULT 0;
        ALTER TABLE bookings ADD COLUMN IF NOT EXISTS global_discount_net_after BIGINT NOT NULL DEFAULT 0;

        DO $$ BEGIN
          ALTER TABLE bookings
            ADD CONSTRAINT bookings_global_discount_type_chk
            CHECK (global_discount_type IS NULL OR global_discount_type IN ('NOMINAL', 'PERCENTAGE'));
        EXCEPTION WHEN duplicate_object THEN NULL;
        END $$;

        INSERT INTO schema_migrations (version)
        VALUES ('booking_global_discount_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // RESERVATION-CONTEXT-METADATA-1: operational special requests.
    // Additive TEXT column. Existing rows remain NULL. No data rewrite.
    // ------------------------------------------------------------------
    const specialRequestsCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'reservation_special_requests_v1'`
    );
    if ((specialRequestsCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE reservations
          ADD COLUMN IF NOT EXISTS special_requests TEXT;

        INSERT INTO schema_migrations (version)
        VALUES ('reservation_special_requests_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // PURCHASE-1C: property-scoped purchase categories + HR department allocation.
    // Additive only. Legacy category_code / category_name / department_code remain.
    // ------------------------------------------------------------------
    const purchase1cCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'purchase_1c_category_department_v1'`
    );
    if ((purchase1cCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        ALTER TABLE transaction_custom_categories
          ADD COLUMN IF NOT EXISTS description TEXT,
          ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS is_system_default BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS created_by VARCHAR(100),
          ADD COLUMN IF NOT EXISTS updated_by VARCHAR(100);

        ALTER TABLE transactions
          ADD COLUMN IF NOT EXISTS purchase_category_id BIGINT REFERENCES transaction_custom_categories(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES hr_departments(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS department_name_snapshot VARCHAR(100);

        CREATE INDEX IF NOT EXISTS idx_transactions_purchase_category
          ON transactions (property_id, purchase_category_id);
        CREATE INDEX IF NOT EXISTS idx_transactions_department_id
          ON transactions (property_id, department_id);

        CREATE TABLE IF NOT EXISTS property_purchase_allowed_departments (
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          department_id INTEGER NOT NULL REFERENCES hr_departments(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (property_id, department_id)
        );

        INSERT INTO transaction_custom_categories (
          property_id, code, name, transaction_type, department_code,
          is_active, is_system_default, sort_order, created_at, updated_at
        )
        SELECT
          p.id,
          seed.code,
          seed.name,
          'PURCHASE',
          seed.department_code,
          TRUE,
          TRUE,
          seed.sort_order,
          NOW(),
          NOW()
        FROM properties p
        CROSS JOIN (
          VALUES
            ('SUPPLIES_PURCHASE', 'Pembelian Perlengkapan Kantor / FO', 'FRONT_OFFICE', 10),
            ('AMENITIES_PURCHASE', 'Pembelian Amenities & Perlengkapan Kamar', 'HOUSEKEEPING', 20),
            ('LINEN_PURCHASE', 'Pembelian Linen & Bedding', 'HOUSEKEEPING', 30),
            ('FNB_INGREDIENTS_PURCHASE', 'Pembelian Bahan Baku Makanan & Minuman', 'FNB', 40),
            ('MAINTENANCE_PARTS_PURCHASE', 'Pembelian Suku Cadang & Alat Perbaikan', 'MAINTENANCE', 50),
            ('OUTSOURCED_SERVICES', 'Jasa Pihak Ketiga / Outsourcing', 'ADMIN', 60),
            ('OTHER_PURCHASE', 'Pembelian Barang Lainnya', 'GENERAL', 70)
        ) AS seed(code, name, department_code, sort_order)
        ON CONFLICT (property_id, code) DO UPDATE
          SET is_system_default = TRUE,
              updated_at = COALESCE(transaction_custom_categories.updated_at, NOW());

        UPDATE transactions t
        SET purchase_category_id = c.id
        FROM transaction_custom_categories c
        WHERE t.transaction_type = 'PURCHASE'
          AND t.purchase_category_id IS NULL
          AND c.property_id = t.property_id
          AND c.code = t.category_code
          AND c.transaction_type = 'PURCHASE';

        INSERT INTO schema_migrations (version)
        VALUES ('purchase_1c_category_department_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // PURCHASE-1D: property-scoped purchase field policy (REQUIRED/OPTIONAL/HIDDEN).
    // Additive only. No historical rewrite. Missing rows => code defaults.
    // ------------------------------------------------------------------
    const purchase1dCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'purchase_1d_field_policy_v1'`
    );
    if ((purchase1dCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        CREATE TABLE IF NOT EXISTS property_purchase_field_rules (
          id SERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
          field_key VARCHAR(64) NOT NULL,
          field_mode VARCHAR(16) NOT NULL DEFAULT 'OPTIONAL',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_by VARCHAR(100),
          updated_by VARCHAR(100),
          CONSTRAINT uq_property_purchase_field_rules UNIQUE (property_id, field_key),
          CONSTRAINT chk_property_purchase_field_mode
            CHECK (field_mode IN ('REQUIRED', 'OPTIONAL', 'HIDDEN'))
        );
        CREATE INDEX IF NOT EXISTS idx_property_purchase_field_rules_lookup
          ON property_purchase_field_rules (property_id);

        CREATE TABLE IF NOT EXISTS property_purchase_settings (
          property_id INTEGER PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
          default_purchase_category_id BIGINT REFERENCES transaction_custom_categories(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_by VARCHAR(100),
          updated_by VARCHAR(100)
        );

        INSERT INTO schema_migrations (version)
        VALUES ('purchase_1d_field_policy_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // MULTI-BOOKING-SCOPE-1A (PHASE 1): Schema Foundation v1
    //
    // SOURCE OF TRUTH & RUNTIME EXECUTION ARCHITECTURE:
    // This runner inside schema_v3.ts is AUTHORITATIVE for application runtime.
    // backend/src/db/migrations/multi_booking_scope_1a_foundation.sql is the
    // standalone reference SQL script; both must maintain exact semantic parity.
    //
    // Establishes additive booking_id and scope columns, basic scope CHECK,
    // and backfills historical child records from reservations.booking_id.
    // ------------------------------------------------------------------
    const multiBookingScopeCheckV1 = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'multi_booking_scope_1a_foundation_v1'`
    );
    if ((multiBookingScopeCheckV1.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. payment_transactions
        ALTER TABLE payment_transactions
          ADD COLUMN IF NOT EXISTS booking_id BIGINT,
          ADD COLUMN IF NOT EXISTS scope VARCHAR(32) NOT NULL DEFAULT 'ROOM_RESERVATION';

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'chk_payment_transactions_scope'
          ) THEN
            ALTER TABLE payment_transactions
              ADD CONSTRAINT chk_payment_transactions_scope
              CHECK (scope IN ('ROOM_RESERVATION', 'BOOKING_GROUP'));
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_booking_id
          ON payment_transactions (booking_id);

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_scope
          ON payment_transactions (scope);

        -- 2. deposits
        ALTER TABLE deposits
          ADD COLUMN IF NOT EXISTS booking_id BIGINT,
          ADD COLUMN IF NOT EXISTS scope VARCHAR(32) NOT NULL DEFAULT 'ROOM_RESERVATION';

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'chk_deposits_scope'
          ) THEN
            ALTER TABLE deposits
              ADD CONSTRAINT chk_deposits_scope
              CHECK (scope IN ('ROOM_RESERVATION', 'BOOKING_GROUP'));
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_deposits_booking_id
          ON deposits (booking_id);

        CREATE INDEX IF NOT EXISTS idx_deposits_scope
          ON deposits (scope);

        -- 3. identity_custody
        ALTER TABLE identity_custody
          ADD COLUMN IF NOT EXISTS booking_id BIGINT,
          ADD COLUMN IF NOT EXISTS scope VARCHAR(32) NOT NULL DEFAULT 'ROOM_RESERVATION';

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'chk_identity_custody_scope'
          ) THEN
            ALTER TABLE identity_custody
              ADD CONSTRAINT chk_identity_custody_scope
              CHECK (scope IN ('ROOM_RESERVATION', 'BOOKING_GROUP'));
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_identity_custody_booking_id
          ON identity_custody (booking_id);

        CREATE INDEX IF NOT EXISTS idx_identity_custody_scope
          ON identity_custody (scope);

        -- 4. Idempotent Backfill: populate booking_id from reservations.booking_id
        UPDATE payment_transactions pt
        SET booking_id = r.booking_id
        FROM reservations r
        WHERE pt.reservation_id = r.id
          AND pt.booking_id IS NULL
          AND r.booking_id IS NOT NULL;

        UPDATE deposits d
        SET booking_id = r.booking_id
        FROM reservations r
        WHERE d.reservation_id = r.id
          AND d.booking_id IS NULL
          AND r.booking_id IS NOT NULL;

        UPDATE identity_custody ic
        SET booking_id = r.booking_id
        FROM reservations r
        WHERE ic.reservation_id = r.id
          AND ic.booking_id IS NULL
          AND r.booking_id IS NOT NULL;

        INSERT INTO schema_migrations (version)
        VALUES ('multi_booking_scope_1a_foundation_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // MULTI-BOOKING-SCOPE-1A (PHASE 2): Integrity & Sealing v2
    //
    // Upgrades all booking_id FKs to ON DELETE RESTRICT (dropping any legacy
    // SET NULL or non-RESTRICT constraints) and adds group ownership CHECK
    // constraints: (scope <> 'BOOKING_GROUP' OR booking_id IS NOT NULL).
    //
    // Safe for both clean environments (runs after v1) and existing dev/test
    // environments that already executed early draft variants of v1.
    // ------------------------------------------------------------------
    const multiBookingScopeCheckV2 = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'multi_booking_scope_1a_integrity_v2'`
    );
    if ((multiBookingScopeCheckV2.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. payment_transactions: Ensure RESTRICT FK & group ownership CHECK
        DO $$
        DECLARE
          fk_name TEXT;
        BEGIN
          -- Drop any legacy FK on booking_id that is not RESTRICT (confdeltype != 'r')
          FOR fk_name IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'payment_transactions'::regclass
              AND c.contype = 'f'
              AND a.attname = 'booking_id'
              AND c.confdeltype != 'r'
          LOOP
            EXECUTE 'ALTER TABLE payment_transactions DROP CONSTRAINT ' || quote_ident(fk_name);
          END LOOP;

          -- Add RESTRICT foreign key constraint if not present
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'payment_transactions'::regclass
              AND c.contype = 'f'
              AND a.attname = 'booking_id'
              AND c.confdeltype = 'r'
          ) THEN
            ALTER TABLE payment_transactions
              ADD CONSTRAINT payment_transactions_booking_id_fkey
              FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT;
          END IF;
        END $$;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'chk_payment_transactions_group_booking_id'
          ) THEN
            ALTER TABLE payment_transactions
              ADD CONSTRAINT chk_payment_transactions_group_booking_id
              CHECK (scope <> 'BOOKING_GROUP' OR booking_id IS NOT NULL);
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_booking_id
          ON payment_transactions (booking_id);

        CREATE INDEX IF NOT EXISTS idx_payment_transactions_scope
          ON payment_transactions (scope);

        -- 2. deposits: Ensure RESTRICT FK & group ownership CHECK
        DO $$
        DECLARE
          fk_name TEXT;
        BEGIN
          -- Drop any legacy FK on booking_id that is not RESTRICT (confdeltype != 'r')
          FOR fk_name IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'deposits'::regclass
              AND c.contype = 'f'
              AND a.attname = 'booking_id'
              AND c.confdeltype != 'r'
          LOOP
            EXECUTE 'ALTER TABLE deposits DROP CONSTRAINT ' || quote_ident(fk_name);
          END LOOP;

          -- Add RESTRICT foreign key constraint if not present
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'deposits'::regclass
              AND c.contype = 'f'
              AND a.attname = 'booking_id'
              AND c.confdeltype = 'r'
          ) THEN
            ALTER TABLE deposits
              ADD CONSTRAINT deposits_booking_id_fkey
              FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT;
          END IF;
        END $$;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'chk_deposits_group_booking_id'
          ) THEN
            ALTER TABLE deposits
              ADD CONSTRAINT chk_deposits_group_booking_id
              CHECK (scope <> 'BOOKING_GROUP' OR booking_id IS NOT NULL);
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_deposits_booking_id
          ON deposits (booking_id);

        CREATE INDEX IF NOT EXISTS idx_deposits_scope
          ON deposits (scope);

        -- 3. identity_custody: Ensure RESTRICT FK & group ownership CHECK
        DO $$
        DECLARE
          fk_name TEXT;
        BEGIN
          -- Drop any legacy FK on booking_id that is not RESTRICT (confdeltype != 'r')
          FOR fk_name IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'identity_custody'::regclass
              AND c.contype = 'f'
              AND a.attname = 'booking_id'
              AND c.confdeltype != 'r'
          LOOP
            EXECUTE 'ALTER TABLE identity_custody DROP CONSTRAINT ' || quote_ident(fk_name);
          END LOOP;

          -- Add RESTRICT foreign key constraint if not present
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'identity_custody'::regclass
              AND c.contype = 'f'
              AND a.attname = 'booking_id'
              AND c.confdeltype = 'r'
          ) THEN
            ALTER TABLE identity_custody
              ADD CONSTRAINT identity_custody_booking_id_fkey
              FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT;
          END IF;
        END $$;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'chk_identity_custody_group_booking_id'
          ) THEN
            ALTER TABLE identity_custody
              ADD CONSTRAINT chk_identity_custody_group_booking_id
              CHECK (scope <> 'BOOKING_GROUP' OR booking_id IS NOT NULL);
          END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS idx_identity_custody_booking_id
          ON identity_custody (booking_id);

        CREATE INDEX IF NOT EXISTS idx_identity_custody_scope
          ON identity_custody (scope);

        INSERT INTO schema_migrations (version)
        VALUES ('multi_booking_scope_1a_integrity_v2')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    // ------------------------------------------------------------------
    // MULTI-BOOKING-SCOPE-1B1: Payment Allocations Foundation v1
    //
    // Establishes canonical payment_allocations table and composite FK
    // relationships for cross-booking and cross-property DB integrity.
    // ------------------------------------------------------------------
    const multiBookingScope1BCheck = await auditMigrationClient.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'multi_booking_scope_1b_payment_allocations_v1'`
    );
    if ((multiBookingScope1BCheck.rowCount ?? 0) === 0) {
      await auditMigrationClient.query(`
        -- 1. Ensure composite unique constraints on referenced tables for composite FKs
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'uq_bookings_id_property_id'
          ) THEN
            ALTER TABLE bookings ADD CONSTRAINT uq_bookings_id_property_id UNIQUE (id, property_id);
          END IF;
        END $$;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'uq_reservations_id_booking_id'
          ) THEN
            ALTER TABLE reservations ADD CONSTRAINT uq_reservations_id_booking_id UNIQUE (id, booking_id);
          END IF;
        END $$;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'uq_payment_transactions_id_booking_property'
          ) THEN
            ALTER TABLE payment_transactions ADD CONSTRAINT uq_payment_transactions_id_booking_property UNIQUE (id, booking_id, property_id);
          END IF;
        END $$;

        -- 2. Create canonical payment_allocations table
        CREATE TABLE IF NOT EXISTS payment_allocations (
          id BIGSERIAL PRIMARY KEY,
          property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
          booking_id BIGINT NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
          reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
          payment_transaction_id INTEGER NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
          allocated_amount NUMERIC(12,2) NOT NULL,
          allocation_sequence SMALLINT NOT NULL DEFAULT 1,
          status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
          notes TEXT,
          created_by VARCHAR(100),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT chk_payment_alloc_status CHECK (status IN ('ACTIVE', 'REVERSED', 'VOIDED')),
          CONSTRAINT chk_payment_alloc_amount CHECK (allocated_amount > 0),
          CONSTRAINT uq_payment_alloc_pt_res UNIQUE (payment_transaction_id, reservation_id),
          CONSTRAINT fk_payment_alloc_booking_prop FOREIGN KEY (booking_id, property_id)
            REFERENCES bookings(id, property_id) ON DELETE RESTRICT,
          CONSTRAINT fk_payment_alloc_res_booking FOREIGN KEY (reservation_id, booking_id)
            REFERENCES reservations(id, booking_id) ON DELETE RESTRICT,
          CONSTRAINT fk_payment_alloc_pt_booking_prop FOREIGN KEY (payment_transaction_id, booking_id, property_id)
            REFERENCES payment_transactions(id, booking_id, property_id) ON DELETE RESTRICT
        );

        -- 3. Indexes for lookup and reporting performance
        CREATE INDEX IF NOT EXISTS idx_payment_alloc_res_status
          ON payment_allocations (reservation_id, status);
        CREATE INDEX IF NOT EXISTS idx_payment_alloc_booking_status
          ON payment_allocations (booking_id, status);
        CREATE INDEX IF NOT EXISTS idx_payment_alloc_pt
          ON payment_allocations (payment_transaction_id);
        CREATE INDEX IF NOT EXISTS idx_payment_alloc_property
          ON payment_allocations (property_id);

        -- 4. Record migration version
        INSERT INTO schema_migrations (version)
        VALUES ('multi_booking_scope_1b_payment_allocations_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }

    await auditMigrationClient.query('COMMIT');
  } catch (err) {
    await auditMigrationClient.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    auditMigrationClient.release();
  }

  // Ensure reservations constraint allows DAY_USE stays
  await pool.query(`
    ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_check_out_after_check_in;
    ALTER TABLE reservations ADD CONSTRAINT reservations_check_out_after_check_in CHECK ((stay_type = 'DAY_USE' AND check_out >= check_in) OR (check_out > check_in)) NOT VALID;
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS identity_number VARCHAR(100);
    ALTER TABLE reservations ADD COLUMN IF NOT EXISTS has_valid_identity BOOLEAN DEFAULT FALSE;
  `).catch((e) => console.warn('reservations identity and constraint migration warning:', e.message));

  // GL accounts & guest seeds removed — fresh DB must remain data-neutral (Rule 11)

  // Migration: fo_1b_reservation_cancelled_at_v1
  const fo1bCheck = await pool.query(
    `SELECT 1 FROM schema_migrations WHERE version = 'fo_1b_reservation_cancelled_at_v1'`
  );
  if ((fo1bCheck.rowCount ?? 0) === 0) {
    await pool.query(`
      ALTER TABLE reservations
        ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

      WITH cancel_candidates AS (
        SELECT DISTINCT ON (r.id)
          r.id AS reservation_id,
          al.timestamp AS cancel_timestamp
        FROM reservations r
        JOIN bookings b
          ON b.id = r.booking_id
        JOIN audit_logs al
          ON al.record_id = r.id::text
         AND al.property_id = b.property_id
        WHERE al.module = 'PMS'
          AND al.action = 'CANCEL'
          AND al.entity = 'RESERVATION'
          AND al.record_id IS NOT NULL
          AND al.record_id ~ '^[0-9]+$'
          AND (
            UPPER(COALESCE(r.status, '')) = 'CANCELLED'
            OR UPPER(COALESCE(r.stay_status, '')) = 'CANCELLED'
          )
        ORDER BY r.id, al.timestamp DESC
      )
      UPDATE reservations r
      SET cancelled_at = cc.cancel_timestamp
      FROM cancel_candidates cc
      WHERE r.id = cc.reservation_id
        AND r.cancelled_at IS NULL;
    `);
    await pool.query(`
      INSERT INTO schema_migrations (version)
      VALUES ('fo_1b_reservation_cancelled_at_v1')
      ON CONFLICT (version) DO NOTHING;
    `);
  }

  // Migration: complimentary_access_v1 — Atomic Complimentary Permission Foundation
  const compAccessCheck = await pool.query(
    `SELECT 1 FROM schema_migrations WHERE version = 'complimentary_access_v1'`
  );
  if ((compAccessCheck.rowCount ?? 0) === 0) {
    await pool.query(`
      INSERT INTO permissions (resource, action, key, description, is_system)
      VALUES
        ('reservations.complimentary', 'view', 'reservations.complimentary.view', 'Melihat reservasi yang mendapat perlakuan komplementer', TRUE),
        ('reservations.complimentary', 'request', 'reservations.complimentary.request', 'Meminta perubahan harga reservasi menjadi komplementer', TRUE),
        ('reservations.complimentary', 'approve', 'reservations.complimentary.approve', 'Menyetujui permintaan komplementer pada reservasi', TRUE),
        ('reservations.complimentary', 'revoke', 'reservations.complimentary.revoke', 'Membatalkan persetujuan komplementer pada reservasi', TRUE)
      ON CONFLICT (key) DO NOTHING;
    `);
    await pool.query(`
      INSERT INTO schema_migrations (version)
      VALUES ('complimentary_access_v1')
      ON CONFLICT (version) DO NOTHING;
    `);
  }

  // Migration: complimentary_flow_v1 — Reservation Complimentary Workflow Foundation
  const complimentaryFlowCheck = await pool.query(
    `SELECT 1 FROM schema_migrations WHERE version = 'complimentary_flow_v1'`
  );
  if ((complimentaryFlowCheck.rowCount ?? 0) === 0) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS reservation_complimentary_requests (
        id BIGSERIAL PRIMARY KEY,
        property_id INTEGER NOT NULL REFERENCES properties(id),
        reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
        status VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL',
        category VARCHAR(50) NOT NULL,
        reason TEXT NOT NULL,
        original_gross_amount BIGINT NOT NULL DEFAULT 0,
        pre_complimentary_payable_amount BIGINT NOT NULL DEFAULT 0,
        applied_adjustment_amount BIGINT NOT NULL DEFAULT 0,
        requestor_user_id VARCHAR(100),
        requestor_name_snapshot VARCHAR(150),
        requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        approver_user_id VARCHAR(100),
        approver_name_snapshot VARCHAR(150),
        approved_at TIMESTAMPTZ,
        rejector_user_id VARCHAR(100),
        rejector_name_snapshot VARCHAR(150),
        rejected_at TIMESTAMPTZ,
        rejection_reason TEXT,
        revoker_user_id VARCHAR(100),
        revoker_name_snapshot VARCHAR(150),
        revoked_at TIMESTAMPTZ,
        revoke_reason TEXT,
        idempotency_key VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT chk_comp_req_status CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVOKED')),
        CONSTRAINT chk_comp_req_category CHECK (category IN ('OWNER_GUEST', 'VIP', 'SERVICE_RECOVERY', 'PROMOTION', 'STAFF', 'MANAGEMENT', 'OTHER')),
        CONSTRAINT chk_comp_req_original_gross_amount CHECK (original_gross_amount >= 0),
        CONSTRAINT chk_comp_req_pre_complimentary_payable_amount CHECK (pre_complimentary_payable_amount >= 0),
        CONSTRAINT chk_comp_req_applied_adjustment_amount CHECK (applied_adjustment_amount >= 0)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_comp_req_active
        ON reservation_complimentary_requests (reservation_id)
        WHERE status IN ('PENDING_APPROVAL', 'APPROVED');

      CREATE INDEX IF NOT EXISTS idx_comp_req_property_status
        ON reservation_complimentary_requests (property_id, status);

      CREATE INDEX IF NOT EXISTS idx_comp_req_reservation
        ON reservation_complimentary_requests (reservation_id);

      CREATE UNIQUE INDEX IF NOT EXISTS uq_comp_req_idempotency_key
        ON reservation_complimentary_requests (idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      INSERT INTO schema_migrations (version)
      VALUES ('complimentary_flow_v1')
      ON CONFLICT (version) DO NOTHING;
    `);
  }

  // Migration: complimentary_flow_runtime_privileges_v1 - Grant runtime privileges to oak_app
  // Uses auditMigrationClient (same client as schema_migrations) for atomicity.
  // Pre-conditions checked via SELECT before any DDL; marker only written after successful GRANT.
  const runtimePrivsCheck = await auditMigrationClient.query(
    `SELECT 1 FROM schema_migrations WHERE version = 'complimentary_flow_runtime_privileges_v1'`
  );
  if ((runtimePrivsCheck.rowCount ?? 0) === 0) {
    // Check preconditions separately to avoid writing the marker when GRANT cannot be applied.
    const roleCheck = await auditMigrationClient.query(
      `SELECT 1 FROM pg_roles WHERE rolname = 'oak_app'`
    );
    const tableCheck = await auditMigrationClient.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'reservation_complimentary_requests'`
    );
    const seqCheck = await auditMigrationClient.query(
      `SELECT 1 FROM information_schema.sequences WHERE sequence_schema = 'public' AND sequence_name = 'reservation_complimentary_requests_id_seq'`
    );
    if ((roleCheck.rowCount ?? 0) > 0 &&
        (tableCheck.rowCount ?? 0) > 0 &&
        (seqCheck.rowCount ?? 0) > 0) {
      // Preconditions confirmed - run direct GRANT (no extra conditional).
      await auditMigrationClient.query(
        `GRANT SELECT, INSERT, UPDATE ON TABLE public.reservation_complimentary_requests TO oak_app`
      );
      await auditMigrationClient.query(
        `GRANT USAGE ON SEQUENCE public.reservation_complimentary_requests_id_seq TO oak_app`
      );
      // Marker written only after successful GRANT.
      await auditMigrationClient.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('complimentary_flow_runtime_privileges_v1')
        ON CONFLICT (version) DO NOTHING;
      `);
    }
  }

    // Migration: doc_1b_2b_documents_permission_rows_v1
  await pool.query(`
    INSERT INTO permissions (resource, action, key, description, is_system)
    VALUES
      ('documents', 'view',    'documents.view',    'Hak akses VIEW pada modul documents', TRUE),
      ('documents', 'create',  'documents.create',  'Hak akses CREATE pada modul documents', TRUE),
      ('documents', 'edit',    'documents.edit',    'Hak akses EDIT pada modul documents', TRUE),
      ('documents', 'delete',  'documents.delete',  'Hak akses DELETE pada modul documents', TRUE)
    ON CONFLICT (key) DO NOTHING;
  `);
  await pool.query(`
    INSERT INTO schema_migrations (version)
    VALUES ('doc_1b_2b_documents_permission_rows_v1')
    ON CONFLICT (version) DO NOTHING;
  `);

  // Migration: doc_quotations_v1
  const docQuotationsCheck = await pool.query(
    "SELECT 1 FROM schema_migrations WHERE version = 'doc_quotations_v1'"
  );
  if ((docQuotationsCheck.rowCount ?? 0) === 0) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS quotations (
        id BIGSERIAL PRIMARY KEY,
        property_id INT NOT NULL REFERENCES properties(id),
        quotation_number VARCHAR(50) NOT NULL,
        customer_name VARCHAR(150) NOT NULL,
        customer_email VARCHAR(150),
        customer_phone VARCHAR(50),
        customer_address TEXT,
        check_in_date DATE,
        check_out_date DATE,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        total_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
        version INT NOT NULL DEFAULT 1,
        notes TEXT,
        terms_conditions TEXT,
        created_by INT REFERENCES users(id),
        updated_by INT REFERENCES users(id),
        deleted_by INT REFERENCES users(id),
        deleted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_quotations_property_number UNIQUE (property_id, quotation_number)
      );

      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_email VARCHAR(150);
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(50);
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_address TEXT;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS check_in_date DATE;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS check_out_date DATE;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS total_amount NUMERIC(15,2) NOT NULL DEFAULT 0;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS notes TEXT;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS terms_conditions TEXT;
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id);
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS updated_by INT REFERENCES users(id);
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS deleted_by INT REFERENCES users(id);
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS quotation_revisions (
        id BIGSERIAL PRIMARY KEY,
        quotation_id BIGINT NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
        revision_number INT NOT NULL,
        revision_label VARCHAR(10) NOT NULL,
        snapshot JSONB NOT NULL,
        change_summary TEXT,
        created_by INT REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_quotation_revision UNIQUE (quotation_id, revision_number)
      );

      CREATE INDEX IF NOT EXISTS idx_quotations_property_status ON quotations (property_id, status);
      CREATE INDEX IF NOT EXISTS idx_quotations_number ON quotations (quotation_number);
      CREATE INDEX IF NOT EXISTS idx_quotations_customer ON quotations (customer_name);
      CREATE INDEX IF NOT EXISTS idx_quotation_revisions_quotation ON quotation_revisions (quotation_id, revision_number DESC);

      INSERT INTO permissions (resource, action, key, description, is_system)
      VALUES 
        ('documents', 'view',    'documents.view',    'Hak akses VIEW pada modul documents', TRUE),
        ('documents', 'create',  'documents.create',  'Hak akses CREATE pada modul documents', TRUE),
        ('documents', 'edit',    'documents.edit',    'Hak akses EDIT pada modul documents', TRUE),
        ('documents', 'delete',  'documents.delete',  'Hak akses DELETE pada modul documents', TRUE)
      ON CONFLICT (key) DO NOTHING;

      INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
      SELECT r.id, p.id, TRUE, 'MIGRATION_DOC_QUOTATIONS'
      FROM roles r
      CROSS JOIN permissions p
      WHERE r.id IN (1, 2, 5)
        AND p.key IN ('documents.view', 'documents.create', 'documents.edit', 'documents.delete')
      ON CONFLICT DO NOTHING;

      INSERT INTO schema_migrations (version)
      VALUES ('doc_quotations_v1')
      ON CONFLICT (version) DO NOTHING;
    `);
  }

  await ensureBookingCreateRequestsSchema(pool);
  await ensureInventoryTahapAR1Schema(pool);
  console.log('Schema v3: idempotency, payment, folio, housekeeping, maintenance, POS catalog, accounting basics, guest CRM, HR, and check-in/out fields ensured');
}


export async function ensureBookingCreateRequestsSchema(pool: Pool): Promise<void> {
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_bookings_id_property'
      ) THEN
        ALTER TABLE bookings
          ADD CONSTRAINT uq_bookings_id_property UNIQUE (id, property_id);
      END IF;
    END $$;

    CREATE TABLE IF NOT EXISTS booking_create_requests (
      id            BIGSERIAL    PRIMARY KEY,
      property_id   INTEGER      NOT NULL
        REFERENCES properties(id) ON DELETE RESTRICT,
      request_key   VARCHAR(200) NOT NULL
        CHECK (request_key ~ '^[a-zA-Z0-9._-]+$' AND length(request_key) >= 1),
      status        VARCHAR(20)  NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'FINAL')),
      fingerprint   CHAR(64)     NOT NULL
        CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
      fingerprint_version INTEGER NOT NULL DEFAULT 1
        CHECK (fingerprint_version > 0),
      payment_intent  JSONB      NULL,
      booking_id      BIGINT     NULL
        CHECK (booking_id IS NULL OR booking_id > 0),
      result          JSONB      NULL
        CHECK (
          status = 'PENDING'
          OR (
            result IS NOT NULL
            AND jsonb_typeof(result) = 'object'
            AND NOT (result = 'null'::jsonb)
          )
        ),
      response_status INTEGER    NULL
        CHECK (
          status = 'PENDING'
          OR (response_status IS NOT NULL AND response_status >= 200 AND response_status <= 399)
        ),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finalized_at  TIMESTAMPTZ NULL
        CHECK (status = 'PENDING' OR finalized_at IS NOT NULL),
      CONSTRAINT chk_bcr_pending_clean CHECK (
        status = 'FINAL'
        OR (booking_id IS NULL AND result IS NULL AND finalized_at IS NULL)
      ),
      CONSTRAINT chk_bcr_final_complete CHECK (
        status = 'PENDING'
        OR (booking_id IS NOT NULL AND booking_id > 0)
      ),
      CONSTRAINT uq_bcr_property_key UNIQUE (property_id, request_key),
      CONSTRAINT fk_bcr_booking_composite
        FOREIGN KEY (booking_id, property_id)
        REFERENCES bookings(id, property_id)
        ON DELETE RESTRICT
    );

    CREATE INDEX IF NOT EXISTS idx_bcr_prop_status
      ON booking_create_requests (property_id, status);

    CREATE INDEX IF NOT EXISTS idx_bcr_fp_lookup
      ON booking_create_requests (fingerprint, fingerprint_version);
  `);
}


export async function ensureInventoryTahapAR1Schema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS canonical_base_unit_code VARCHAR(20) NULL;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS track_stock BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS track_inventory BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS is_raw_material BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS average_cost NUMERIC(14,2) NOT NULL DEFAULT 0;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS last_cost NUMERIC(14,2) NOT NULL DEFAULT 0;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS is_recipe_active BOOLEAN NOT NULL DEFAULT TRUE;

    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_pos_menu_items_product_type'
          AND (
            pg_get_constraintdef(oid) NOT LIKE '%OPERATIONAL_ITEM%'
            OR pg_get_constraintdef(oid) NOT LIKE '%MINI_ZOO%'
            OR pg_get_constraintdef(oid) NOT LIKE '%GARDEN%'
          )
      ) THEN
        ALTER TABLE pos_menu_items DROP CONSTRAINT chk_pos_menu_items_product_type;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_menu_items_product_type') THEN
        ALTER TABLE pos_menu_items ADD CONSTRAINT chk_pos_menu_items_product_type
          CHECK (product_type IS NULL OR product_type IN ('RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD', 'OPERATIONAL_ITEM', 'MINI_ZOO', 'GARDEN')) NOT VALID;
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_pos_menu_items_property_track_inventory
      ON pos_menu_items(property_id, track_inventory)
      WHERE track_inventory = TRUE;

    CREATE INDEX IF NOT EXISTS idx_pos_menu_items_property_track_stock
      ON pos_menu_items(property_id, track_stock)
      WHERE track_stock = TRUE;

    CREATE OR REPLACE FUNCTION sync_pos_menu_items_track_stock_inventory()
    RETURNS TRIGGER AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.track_inventory IS TRUE AND NEW.track_stock IS NOT TRUE THEN
          NEW.track_stock := TRUE;
        ELSIF NEW.track_stock IS TRUE AND NEW.track_inventory IS NOT TRUE THEN
          NEW.track_inventory := TRUE;
        END IF;
      ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.track_inventory IS DISTINCT FROM OLD.track_inventory THEN
          NEW.track_stock := NEW.track_inventory;
        ELSIF NEW.track_stock IS DISTINCT FROM OLD.track_stock THEN
          NEW.track_inventory := NEW.track_stock;
        END IF;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_sync_pos_menu_items_track_stock_inventory ON pos_menu_items;
    CREATE TRIGGER trg_sync_pos_menu_items_track_stock_inventory
      BEFORE INSERT OR UPDATE OF track_stock, track_inventory ON pos_menu_items
      FOR EACH ROW
      EXECUTE FUNCTION sync_pos_menu_items_track_stock_inventory();
  `);

  await runProductMasterMp03cMigration(pool);
  await runProductInventoryMp04bB1Migration(pool);
  await runProductInventoryMp04bB3Migration(pool);
  await runPosProductRecipeMigration(pool);
  await runPosPurchaseOrdersMigration(pool);
  await runPosPurchaseReceiptDraftPostMigration(pool);
  await runPosPurchaseReceiptDraftPostV2Migration(pool);
  await runPosProcurementTahap1aV1Migration(pool);

  await pool.query(`
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS location_id INTEGER REFERENCES stock_locations(id);
    CREATE INDEX IF NOT EXISTS idx_pos_orders_location_id ON pos_orders(location_id);
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS storage_sublocation VARCHAR(100) NULL;
    ALTER TABLE stock_balances ADD COLUMN IF NOT EXISTS storage_sublocation VARCHAR(100) NULL;
    ALTER TABLE pos_menu_categories ADD COLUMN IF NOT EXISTS product_type VARCHAR(30) NULL;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS variants JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

    UPDATE pos_menu_items
       SET product_type = 'FINISHED_GOOD'
     WHERE product_type IS NULL;

    UPDATE pos_menu_categories pmc
       SET product_type = sub.product_type
      FROM (
        SELECT category_id, MIN(product_type) AS product_type
          FROM pos_menu_items
         WHERE category_id IS NOT NULL AND product_type IS NOT NULL
         GROUP BY category_id
        HAVING COUNT(DISTINCT product_type) = 1
      ) sub
     WHERE pmc.id = sub.category_id
       AND pmc.product_type IS NULL;

    UPDATE pos_menu_categories
       SET product_type = 'FINISHED_GOOD'
     WHERE product_type IS NULL;

    UPDATE pos_menu_items
       SET track_stock = TRUE,
           track_inventory = TRUE
     WHERE (UPPER(BTRIM(COALESCE(item_code, ''))) LIKE 'BR.RK-%'
            OR LOWER(BTRIM(COALESCE(storage_sublocation, ''))) = 'box rokok')
       AND (COALESCE(track_stock, FALSE) = FALSE OR COALESCE(track_inventory, FALSE) = FALSE);

    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_pos_menu_categories_property_name') THEN
        ALTER TABLE pos_menu_categories DROP CONSTRAINT uq_pos_menu_categories_property_name;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_menu_categories_property_id_name_key') THEN
        ALTER TABLE pos_menu_categories DROP CONSTRAINT pos_menu_categories_property_id_name_key;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_pmc_property_name') THEN
        ALTER TABLE pos_menu_categories DROP CONSTRAINT uq_pmc_property_name;
      END IF;
    END $$;
    DROP INDEX IF EXISTS uq_pmc_property_name;
    DO $$ BEGIN
      CREATE UNIQUE INDEX IF NOT EXISTS uq_pmc_property_name_type
        ON pos_menu_categories (property_id, LOWER(BTRIM(name)), COALESCE(product_type, 'FINISHED_GOOD'));
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END $$;

    -- ═══ property_pos_pricing_settings (POS Service & Tax V1) ═══
    CREATE TABLE IF NOT EXISTS property_pos_pricing_settings (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      property_id INTEGER NOT NULL,
      service_charge_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      service_charge_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00
        CHECK (service_charge_percent >= 0 AND service_charge_percent <= 100),
      tax_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      tax_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00
        CHECK (tax_percent >= 0 AND tax_percent <= 100),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_by VARCHAR(100) NULL,
      CONSTRAINT fk_pos_pricing_settings_property
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT,
      CONSTRAINT uq_pos_pricing_settings_property UNIQUE (property_id)
    );

    -- Kolom snapshot per order (NOT NULL DEFAULT — order lama otomatis 0/false)
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS service_amount DECIMAL(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS service_charge_percent_snapshot NUMERIC(5,2) NOT NULL DEFAULT 0;
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS tax_percent_snapshot NUMERIC(5,2) NOT NULL DEFAULT 0;
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS service_charge_enabled_snapshot BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS tax_enabled_snapshot BOOLEAN NOT NULL DEFAULT FALSE;

    -- CHECK constraints (idempotent — hanya apply jika belum ada)
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_orders_service_amount_nonneg') THEN
        ALTER TABLE pos_orders ADD CONSTRAINT chk_pos_orders_service_amount_nonneg CHECK (service_amount >= 0);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_orders_tax_amount_nonneg') THEN
        ALTER TABLE pos_orders ADD CONSTRAINT chk_pos_orders_tax_amount_nonneg CHECK (tax_amount >= 0);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_orders_service_percent_snapshot') THEN
        ALTER TABLE pos_orders ADD CONSTRAINT chk_pos_orders_service_percent_snapshot
          CHECK (service_charge_percent_snapshot >= 0 AND service_charge_percent_snapshot <= 100);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_orders_tax_percent_snapshot') THEN
        ALTER TABLE pos_orders ADD CONSTRAINT chk_pos_orders_tax_percent_snapshot
          CHECK (tax_percent_snapshot >= 0 AND tax_percent_snapshot <= 100);
      END IF;
    END $$;

    -- ═══ Normalize existing operational text fields to UPPERCASE (idempotent) ═══
    DO $$ BEGIN
      UPDATE guests
         SET full_name = UPPER(full_name),
             preferred_name = CASE WHEN preferred_name IS NOT NULL THEN UPPER(preferred_name) ELSE NULL END,
             birth_place = CASE WHEN birth_place IS NOT NULL THEN UPPER(birth_place) ELSE NULL END,
             city = CASE WHEN city IS NOT NULL THEN UPPER(city) ELSE NULL END,
             province = CASE WHEN province IS NOT NULL THEN UPPER(province) ELSE NULL END,
             country = CASE WHEN country IS NOT NULL THEN UPPER(country) ELSE NULL END,
             address = CASE WHEN address IS NOT NULL THEN UPPER(address) ELSE NULL END,
             religion = CASE WHEN religion IS NOT NULL THEN UPPER(religion) ELSE NULL END,
             occupation = CASE WHEN occupation IS NOT NULL THEN UPPER(occupation) ELSE NULL END,
             marital_status = CASE WHEN marital_status IS NOT NULL THEN UPPER(marital_status) ELSE NULL END,
             citizenship = CASE WHEN citizenship IS NOT NULL THEN UPPER(citizenship) ELSE NULL END,
             nationality = CASE WHEN nationality IS NOT NULL THEN UPPER(nationality) ELSE NULL END,
             notes = CASE WHEN notes IS NOT NULL THEN UPPER(notes) ELSE NULL END
       WHERE full_name IS DISTINCT FROM UPPER(full_name)
          OR birth_place IS DISTINCT FROM UPPER(birth_place)
          OR city IS DISTINCT FROM UPPER(city)
          OR address IS DISTINCT FROM UPPER(address)
          OR notes IS DISTINCT FROM UPPER(notes);
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      UPDATE reservations
         SET guest_name = CASE WHEN guest_name IS NOT NULL THEN UPPER(guest_name) ELSE NULL END,
             special_requests = CASE WHEN special_requests IS NOT NULL THEN UPPER(special_requests) ELSE NULL END
       WHERE guest_name IS DISTINCT FROM UPPER(guest_name);
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      UPDATE bookings
         SET booker_name = CASE WHEN booker_name IS NOT NULL THEN UPPER(booker_name) ELSE NULL END,
             notes = CASE WHEN notes IS NOT NULL THEN UPPER(notes) ELSE NULL END
       WHERE booker_name IS DISTINCT FROM UPPER(booker_name);
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      UPDATE pos_orders
         SET guest_name = CASE WHEN guest_name IS NOT NULL THEN UPPER(guest_name) ELSE NULL END,
             table_number = CASE WHEN table_number IS NOT NULL THEN UPPER(table_number) ELSE NULL END,
             notes = CASE WHEN notes IS NOT NULL THEN UPPER(notes) ELSE NULL END,
             discount_reason = CASE WHEN discount_reason IS NOT NULL THEN UPPER(discount_reason) ELSE NULL END
       WHERE guest_name IS DISTINCT FROM UPPER(guest_name)
          OR table_number IS DISTINCT FROM UPPER(table_number);
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      UPDATE pos_menu_items
         SET name = UPPER(name)
       WHERE name IS DISTINCT FROM UPPER(name);
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      UPDATE pos_menu_categories
         SET name = UPPER(name)
       WHERE name IS DISTINCT FROM UPPER(name);
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    -- Migration: auth_hr3b3_extended_access_actions_v1
    -- Expand user_permission_overrides CHECK constraint to support view, detail, create, edit, delete, export, import, approve
    -- and register canonical permission keys for newly exposed navigation & approval modules.
    ALTER TABLE user_permission_overrides DROP CONSTRAINT IF EXISTS chk_user_permission_override_action;
    ALTER TABLE user_permission_overrides ADD CONSTRAINT chk_user_permission_override_action
      CHECK (action IN ('view', 'detail', 'create', 'edit', 'delete', 'export', 'import', 'approve'));

    INSERT INTO permissions (resource, action, key, description, is_system)
    VALUES
      ('purchase_orders', 'view', 'purchase_orders.view', 'Hak akses VIEW pada modul purchase_orders', TRUE),
      ('purchase_orders', 'detail', 'purchase_orders.detail', 'Hak akses DETAIL pada modul purchase_orders', TRUE),
      ('purchase_orders', 'create', 'purchase_orders.create', 'Hak akses CREATE pada modul purchase_orders', TRUE),
      ('purchase_orders', 'edit', 'purchase_orders.edit', 'Hak akses EDIT pada modul purchase_orders', TRUE),
      ('purchase_orders', 'delete', 'purchase_orders.delete', 'Hak akses DELETE pada modul purchase_orders', TRUE),
      ('purchase_orders', 'approve', 'purchase_orders.approve', 'Hak akses APPROVE pada modul purchase_orders', TRUE),
      ('purchase_orders', 'export', 'purchase_orders.export', 'Hak akses EXPORT pada modul purchase_orders', TRUE),
      ('goods_receipts', 'view', 'goods_receipts.view', 'Hak akses VIEW pada modul goods_receipts', TRUE),
      ('goods_receipts', 'detail', 'goods_receipts.detail', 'Hak akses DETAIL pada modul goods_receipts', TRUE),
      ('goods_receipts', 'create', 'goods_receipts.create', 'Hak akses CREATE pada modul goods_receipts', TRUE),
      ('goods_receipts', 'edit', 'goods_receipts.edit', 'Hak akses EDIT pada modul goods_receipts', TRUE),
      ('goods_receipts', 'delete', 'goods_receipts.delete', 'Hak akses DELETE pada modul goods_receipts', TRUE),
      ('accounting', 'view', 'accounting.view', 'Hak akses VIEW pada modul accounting', TRUE),
      ('accounting', 'detail', 'accounting.detail', 'Hak akses DETAIL pada modul accounting', TRUE),
      ('accounting', 'create', 'accounting.create', 'Hak akses CREATE pada modul accounting', TRUE),
      ('accounting', 'edit', 'accounting.edit', 'Hak akses EDIT pada modul accounting', TRUE),
      ('accounting', 'delete', 'accounting.delete', 'Hak akses DELETE pada modul accounting', TRUE),
      ('accounting', 'export', 'accounting.export', 'Hak akses EXPORT pada modul accounting', TRUE),
      ('inventory', 'export', 'inventory.export', 'Hak akses EXPORT pada modul inventory', TRUE),
      ('inventory', 'import', 'inventory.import', 'Hak akses IMPORT pada modul inventory', TRUE),
      ('guests', 'export', 'guests.export', 'Hak akses EXPORT pada modul guests', TRUE),
      ('guests', 'import', 'guests.import', 'Hak akses IMPORT pada modul guests', TRUE),
      ('reports', 'export', 'reports.export', 'Hak akses EXPORT pada modul reports', TRUE),
      ('folios', 'export', 'folios.export', 'Hak akses EXPORT pada modul folios', TRUE),
      ('reservations', 'export', 'reservations.export', 'Hak akses EXPORT pada modul reservations', TRUE)
    ON CONFLICT (key) DO NOTHING;

    -- Migration: pos_complimentary_quota_v1
    -- Support monthly employee complimentary quota and audit usage ledger
    ALTER TABLE hr_employees
      ADD COLUMN IF NOT EXISTS complimentary_quota_enabled BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS complimentary_quota_limit DECIMAL(12,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS complimentary_pin VARCHAR(50) DEFAULT NULL;

    CREATE TABLE IF NOT EXISTS pos_complimentary_usages (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
      pos_order_id INTEGER NOT NULL REFERENCES pos_orders(id),
      amount DECIMAL(12,2) NOT NULL,
      category VARCHAR(50) NOT NULL,
      guest_name_or_note TEXT,
      usage_month VARCHAR(7) NOT NULL,
      status VARCHAR(30) DEFAULT 'ACTIVE',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_pos_comp_usages_prop_emp_month
      ON pos_complimentary_usages (property_id, employee_id, usage_month);

    CREATE INDEX IF NOT EXISTS idx_pos_comp_usages_order
      ON pos_complimentary_usages (pos_order_id);

    INSERT INTO schema_migrations (version)
    VALUES ('pos_complimentary_quota_v1')
    ON CONFLICT (version) DO NOTHING;

    -- Migration: hk_personnel_tracking_v1
    -- Separate Room Attendant (cleaning) and Room Inspector (readiness verification)
    ALTER TABLE rooms
      ADD COLUMN IF NOT EXISTS last_cleaned_by_name VARCHAR(150),
      ADD COLUMN IF NOT EXISTS last_cleaned_at TIMESTAMP WITHOUT TIME ZONE,
      ADD COLUMN IF NOT EXISTS last_inspected_by_name VARCHAR(150),
      ADD COLUMN IF NOT EXISTS last_inspected_at TIMESTAMP WITHOUT TIME ZONE;

    ALTER TABLE housekeeping_tasks
      ADD COLUMN IF NOT EXISTS cleaned_by_name VARCHAR(150),
      ADD COLUMN IF NOT EXISTS inspected_by_name VARCHAR(150);

    INSERT INTO schema_migrations (version)
    VALUES ('hk_personnel_tracking_v1')
    ON CONFLICT (version) DO NOTHING;

    -- Migration: transaction_attachments_persistent_storage_v1
    -- Persistent binary storage for Cloud Run stateless containers + retroactive purchase workflow sync
    ALTER TABLE IF EXISTS transaction_attachments
      ADD COLUMN IF NOT EXISTS file_data BYTEA;

    ALTER TABLE IF EXISTS accounting_manual_payables
      ADD COLUMN IF NOT EXISTS proof_data BYTEA,
      ADD COLUMN IF NOT EXISTS proof_mime_type VARCHAR(100);

    UPDATE transactions
      SET purchase_workflow_status = 'SELESAI'
    WHERE transaction_type = 'PURCHASE'
      AND verification_status = 'VERIFIED'
      AND (purchase_workflow_status IS NULL OR purchase_workflow_status = 'PROSES')
      AND deleted_at IS NULL;

    INSERT INTO schema_migrations (version)
    VALUES ('transaction_attachments_persistent_storage_v1')
    ON CONFLICT (version) DO NOTHING;

    -- Migration: pos_stock_location_edit_and_multi_store_routing_v1
    -- 1. Allow editing location_type and room_id on stock_locations (only property_id remains immutable)
    CREATE OR REPLACE FUNCTION trg_fn_guard_stock_location_identity()
    RETURNS TRIGGER AS $$
    BEGIN
      IF OLD.property_id IS DISTINCT FROM NEW.property_id THEN
        RAISE EXCEPTION 'IMMUTABLE_LOCATION_IDENTITY: property_id pada stock_locations tidak dapat diubah setelah dibuat';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    -- 2. Auto-correct RCP (Receptionis) if accidentally created as ROOM_MINIBAR
    UPDATE stock_locations
       SET location_type = 'POS_OUTLET',
           room_id = NULL,
           updated_at = NOW()
     WHERE UPPER(BTRIM(COALESCE(code, ''))) = 'RCP'
       AND location_type = 'ROOM_MINIBAR';

    -- 3. Add default_location_id to pos_menu_items and pos_menu_categories for multi-store routing (KCH, RCP, CCR)
    ALTER TABLE IF EXISTS pos_menu_items
      ADD COLUMN IF NOT EXISTS default_location_id INTEGER REFERENCES stock_locations(id) ON DELETE SET NULL;

    ALTER TABLE IF EXISTS pos_menu_categories
      ADD COLUMN IF NOT EXISTS default_location_id INTEGER REFERENCES stock_locations(id) ON DELETE SET NULL;

    CREATE INDEX IF NOT EXISTS idx_pos_menu_items_default_location
      ON pos_menu_items (property_id, default_location_id);

    -- 4. Backfill default_location_id from SKU prefix (CCR., RCP., KCH.) when unset
    UPDATE pos_menu_items pmi
       SET default_location_id = sl.id
      FROM stock_locations sl
     WHERE pmi.property_id = sl.property_id
       AND sl.is_active = TRUE
       AND pmi.default_location_id IS NULL
       AND (
         (UPPER(BTRIM(COALESCE(pmi.item_code, ''))) LIKE 'CCR.%' AND UPPER(BTRIM(COALESCE(sl.code, ''))) = 'CCR')
         OR (UPPER(BTRIM(COALESCE(pmi.item_code, ''))) LIKE 'RCP.%' AND UPPER(BTRIM(COALESCE(sl.code, ''))) = 'RCP')
         OR (UPPER(BTRIM(COALESCE(pmi.item_code, ''))) LIKE 'KCH.%' AND UPPER(BTRIM(COALESCE(sl.code, ''))) = 'KCH')
       );

    INSERT INTO schema_migrations (version)
    VALUES ('pos_stock_location_edit_and_multi_store_routing_v1')
    ON CONFLICT (version) DO NOTHING;

    -- Migration: housekeeping_minibar_hkp_workflow_v1
    -- 1. Ensure room_type_minibar_standard exists and supports item_role ('PAID_MINIBAR' | 'COMPLIMENTARY')
    CREATE TABLE IF NOT EXISTS room_type_minibar_standard (
      id            SERIAL PRIMARY KEY,
      property_id   INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
      room_type_id  INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
      menu_item_id  INTEGER NOT NULL REFERENCES pos_menu_items(id) ON DELETE RESTRICT,
      standard_qty  INTEGER NOT NULL DEFAULT 0,
      item_role     VARCHAR(30) NOT NULL DEFAULT 'PAID_MINIBAR',
      notes         TEXT,
      is_active     BOOLEAN NOT NULL DEFAULT TRUE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_room_type_minibar_standard UNIQUE (property_id, room_type_id, menu_item_id),
      CONSTRAINT ck_rt_minibar_std_qty CHECK (standard_qty >= 0)
    );

    ALTER TABLE IF EXISTS room_type_minibar_standard
      ADD COLUMN IF NOT EXISTS item_role VARCHAR(30) NOT NULL DEFAULT 'PAID_MINIBAR';

    CREATE INDEX IF NOT EXISTS idx_rt_minibar_std_property ON room_type_minibar_standard (property_id);
    CREATE INDEX IF NOT EXISTS idx_rt_minibar_std_room_type ON room_type_minibar_standard (room_type_id);

    -- 2. Add structured minibar & complimentary tracking columns to housekeeping_tasks
    ALTER TABLE IF EXISTS housekeeping_tasks
      ADD COLUMN IF NOT EXISTS minibar_items_json JSONB DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS minibar_billing_status VARCHAR(30) DEFAULT 'NONE',
      ADD COLUMN IF NOT EXISTS minibar_billing_meta JSONB DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS complimentary_restock_meta JSONB DEFAULT NULL;

    -- 3. Auto-link HKP prefix products to HKP stock location if default_location_id is unset
    UPDATE pos_menu_items pmi
       SET default_location_id = sl.id
      FROM stock_locations sl
     WHERE pmi.property_id = sl.property_id
       AND sl.is_active = TRUE
       AND pmi.default_location_id IS NULL
       AND UPPER(BTRIM(COALESCE(pmi.item_code, ''))) LIKE 'HKP.%'
       AND UPPER(BTRIM(COALESCE(sl.code, ''))) = 'HKP';

    -- 4. Auto-seed initial complimentary mineral water standard per room type if room_type_minibar_standard is empty
    INSERT INTO room_type_minibar_standard (property_id, room_type_id, menu_item_id, standard_qty, item_role, notes, is_active)
    SELECT rt.property_id, rt.id, pmi.id, 2, 'COMPLIMENTARY', 'Auto-seeded Complimentary Air Mineral Kamar (HKP)', TRUE
      FROM room_types rt
      JOIN LATERAL (
        SELECT id
          FROM pos_menu_items m
         WHERE m.property_id = rt.property_id
           AND COALESCE(m.is_deleted, FALSE) = FALSE
           AND COALESCE(m.is_active, TRUE) = TRUE
           AND (
             UPPER(COALESCE(m.name, '')) LIKE '%AIR MINERAL%'
             OR UPPER(COALESCE(m.name, '')) LIKE '%MINERAL WATER%'
             OR UPPER(COALESCE(m.name, '')) LIKE '%AQUA%'
             OR UPPER(COALESCE(m.name, '')) LIKE '%CLEO%'
           )
         ORDER BY
           CASE WHEN UPPER(COALESCE(m.item_code, '')) LIKE 'HKP.%' THEN 0 ELSE 1 END,
           m.price ASC,
           m.id ASC
         LIMIT 1
      ) pmi ON TRUE
     WHERE NOT EXISTS (
       SELECT 1 FROM room_type_minibar_standard std WHERE std.property_id = rt.property_id
     )
    ON CONFLICT (property_id, room_type_id, menu_item_id) DO NOTHING;

    INSERT INTO schema_migrations (version)
    VALUES ('housekeeping_minibar_hkp_workflow_v1')
    ON CONFLICT (version) DO NOTHING;
  `);

  // Migration: Ensure all 19 Minibar HKP products from mini_bar.xlsx exist in pos_menu_items and stock_balances (HKP, 10 PCS)
  await pool.query(`
    DO $$
    DECLARE
      v_prop_id INT;
      v_hkp_loc_id INT;
      v_minibar_cat_id INT;
      v_prod_id INT;
      v_op_id INT;
      r RECORD;
    BEGIN
      IF EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'housekeeping_minibar_hkp_seed_excel_v1') THEN
        RETURN;
      END IF;

      -- Free up item_code on soft-deleted rows so unique index never blocks active products
      UPDATE pos_menu_items
         SET item_code = LEFT(item_code || '-DEL-' || id::text, 50)
       WHERE COALESCE(is_deleted, FALSE) = TRUE
         AND item_code IS NOT NULL
         AND item_code NOT LIKE '%-DEL-%';

      FOR v_prop_id IN SELECT id FROM properties ORDER BY id ASC LOOP
        -- Ensure HKP stock location exists
        SELECT id INTO v_hkp_loc_id
          FROM stock_locations
         WHERE property_id = v_prop_id
           AND (UPPER(BTRIM(code)) = 'HKP' OR location_type = 'HK_PANTRY')
         ORDER BY CASE WHEN UPPER(BTRIM(code)) = 'HKP' THEN 0 ELSE 1 END, id ASC
         LIMIT 1;

        IF v_hkp_loc_id IS NULL THEN
          INSERT INTO stock_locations (property_id, code, name, location_type, is_active, notes)
          VALUES (v_prop_id, 'HKP', 'Husekeeping', 'HK_PANTRY', TRUE, 'Gudang Pantry Housekeeping (Minibar & Complimentary)')
          RETURNING id INTO v_hkp_loc_id;
        END IF;

        -- Ensure MINIBAR category exists
        SELECT id INTO v_minibar_cat_id
          FROM pos_menu_categories
         WHERE property_id = v_prop_id
           AND UPPER(BTRIM(name)) = 'MINIBAR'
         ORDER BY id ASC
         LIMIT 1;

        IF v_minibar_cat_id IS NULL THEN
          INSERT INTO pos_menu_categories (property_id, name, product_type)
          VALUES (v_prop_id, 'MINIBAR', 'FINISHED_GOOD')
          RETURNING id INTO v_minibar_cat_id;
        END IF;

        -- Upsert the 19 Minibar HKP items from mini_bar.xlsx
        FOR r IN
          SELECT * FROM (VALUES
            ('HKP.MN.001',  'MINERAL WATER',       5500,  10),
            ('HKP.MN.002',  'BINTANG ZERO 0.0',    11000, 10),
            ('HKP.MN.003',  'COCA COLA',           11000, 10),
            ('HKP.MN.004',  'COCA COLA ZERO',      11000, 10),
            ('HKP.MN.005',  'COLLAGENA',           18000, 10),
            ('HKP.MN.006',  'CLEVO SUSU KOTAK',    4000,  10),
            ('HKP.MN.007',  'CINCAU HIJAU',        8000,  10),
            ('HKP.MN.008',  'FANTA',               11000, 10),
            ('HKP.MN.009',  'HEMAVITON C1000',     9000,  10),
            ('HKP.MN.010',  'LIANG TEA CAP PANDA', 9000,  10),
            ('HKP.MN.011',  'LARUTAN ANAK',        9000,  10),
            ('HKP.MN.0012', 'LARUTAN ANGGUR',      10000, 10),
            ('HKP.MN.013',  'LARUTAN JERUK',       10000, 10),
            ('HKP.MN.014',  'LARUTAN JAMBU',       10000, 10),
            ('HKP.MN.015',  'MILO CALCIUM',        13000, 10),
            ('HKP.MN.016',  'POLARIS',             8000,  10),
            ('HKP.MN.017',  'SPRITE',              11000, 10),
            ('HKP.MN.018',  'TUJUH KURMA',         16000, 10),
            ('HKP.MN.019',  'YOU C1000',           14000, 10)
          ) AS t(sku, item_name, sell_price, init_qty)
        LOOP
          v_prod_id := NULL;

          -- Find existing by HKP/HK SKU or by exact name in MINIBAR/HKP context
          SELECT id INTO v_prod_id
            FROM pos_menu_items
           WHERE property_id = v_prop_id
             AND COALESCE(is_deleted, FALSE) = FALSE
             AND (
               UPPER(BTRIM(COALESCE(item_code, ''))) = r.sku
               OR UPPER(BTRIM(COALESCE(item_code, ''))) = REPLACE(r.sku, 'HKP.', 'HK.')
               OR (
                 UPPER(BTRIM(name)) = r.item_name
                 AND (
                   default_location_id = v_hkp_loc_id
                   OR UPPER(BTRIM(COALESCE(item_code, ''))) LIKE 'HK%'
                   OR UPPER(BTRIM(COALESCE(storage_sublocation, ''))) = 'MINIBAR'
                 )
               )
             )
           ORDER BY
             CASE
               WHEN UPPER(BTRIM(COALESCE(item_code, ''))) = r.sku THEN 0
               WHEN UPPER(BTRIM(COALESCE(item_code, ''))) LIKE 'HK%' THEN 1
               ELSE 2
             END,
             id ASC
           LIMIT 1;

          IF v_prod_id IS NOT NULL THEN
            -- Ensure no other row holds r.sku before updating item_code
            IF NOT EXISTS (
              SELECT 1 FROM pos_menu_items WHERE property_id = v_prop_id AND UPPER(BTRIM(COALESCE(item_code, ''))) = r.sku AND id <> v_prod_id
            ) THEN
              UPDATE pos_menu_items
                 SET item_code = r.sku,
                     name = r.item_name,
                     category_id = v_minibar_cat_id,
                     price = r.sell_price,
                     is_active = TRUE,
                     is_deleted = FALSE,
                     is_sellable_pos = TRUE,
                     product_type = 'FINISHED_GOOD',
                     track_stock = TRUE,
                     track_inventory = TRUE,
                     default_location_id = v_hkp_loc_id,
                     storage_sublocation = 'MINIBAR'
               WHERE id = v_prod_id AND property_id = v_prop_id;
            ELSE
              UPDATE pos_menu_items
                 SET name = r.item_name,
                     category_id = v_minibar_cat_id,
                     price = r.sell_price,
                     is_active = TRUE,
                     is_deleted = FALSE,
                     is_sellable_pos = TRUE,
                     product_type = 'FINISHED_GOOD',
                     track_stock = TRUE,
                     track_inventory = TRUE,
                     default_location_id = v_hkp_loc_id,
                     storage_sublocation = 'MINIBAR'
               WHERE id = v_prod_id AND property_id = v_prop_id;
            END IF;
          ELSE
            INSERT INTO pos_menu_items (
              property_id, category_id, item_code, name, price,
              is_active, is_deleted, is_sellable_pos, product_type, product_kind,
              base_unit, canonical_base_unit_code, track_stock, track_inventory,
              default_location_id, storage_sublocation, average_cost, last_cost
            ) VALUES (
              v_prop_id, v_minibar_cat_id, r.sku, r.item_name, r.sell_price,
              TRUE, FALSE, TRUE, 'FINISHED_GOOD', 'STANDARD',
              'Pcs', 'PCS', TRUE, TRUE,
              v_hkp_loc_id, 'MINIBAR', 0, 0
            )
            RETURNING id INTO v_prod_id;
          END IF;

          -- Ensure stock_balances at HKP exists with 10 PCS if missing or 0
          IF NOT EXISTS (
            SELECT 1 FROM stock_balances
             WHERE property_id = v_prop_id
               AND product_id = v_prod_id
               AND location_id = v_hkp_loc_id
               AND quantity > 0
          ) THEN
            INSERT INTO stock_operations (
              property_id, operation_type, operation_key, payload_fingerprint, notes, metadata, created_at
            ) VALUES (
              v_prop_id,
              'OPENING_BALANCE',
              'SEED-MB-HKP-P' || v_prop_id || '-I' || v_prod_id,
              'SEED-MB-HKP-P' || v_prop_id || '-I' || v_prod_id,
              'Saldo awal Minibar HKP dari import mini_bar.xlsx',
              '{"source":"EXCEL_IMPORT_SYNC"}'::jsonb,
              NOW()
            )
            ON CONFLICT (property_id, operation_key) DO UPDATE SET notes = EXCLUDED.notes
            RETURNING id INTO v_op_id;

            IF NOT EXISTS (
              SELECT 1 FROM stock_movements WHERE operation_id = v_op_id AND product_id = v_prod_id
            ) THEN
              INSERT INTO stock_movements (
                operation_id, property_id, product_id, location_id,
                quantity_delta, base_unit_code, unit_cost, created_at
              ) VALUES (
                v_op_id, v_prop_id, v_prod_id, v_hkp_loc_id,
                r.init_qty, 'PCS', 0, NOW()
              );
            END IF;

            INSERT INTO stock_balances (
              property_id, product_id, location_id, quantity, storage_sublocation, updated_at
            ) VALUES (
              v_prop_id, v_prod_id, v_hkp_loc_id, r.init_qty, 'MINIBAR', NOW()
            )
            ON CONFLICT (property_id, product_id, location_id)
            DO UPDATE SET
              quantity = GREATEST(stock_balances.quantity, EXCLUDED.quantity),
              storage_sublocation = 'MINIBAR',
              updated_at = NOW();
          ELSE
            UPDATE stock_balances
               SET storage_sublocation = COALESCE(NULLIF(BTRIM(storage_sublocation), ''), 'MINIBAR'),
                   updated_at = NOW()
             WHERE property_id = v_prop_id
               AND product_id = v_prod_id
               AND location_id = v_hkp_loc_id;
          END IF;
        END LOOP;
      END LOOP;

      INSERT INTO schema_migrations (version)
      VALUES ('housekeeping_minibar_hkp_seed_excel_v1')
      ON CONFLICT (version) DO NOTHING;
    END $$;

    ALTER TABLE IF EXISTS checklist_template_items
      ADD COLUMN IF NOT EXISTS applicable_room_type_ids JSONB DEFAULT NULL;

    ALTER TABLE IF EXISTS transactions
      ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(160) DEFAULT NULL;

    INSERT INTO permissions (resource, action, key, description, is_system)
    VALUES
      ('room_check', 'view',   'room_check.view',   'Hak akses VIEW pada Pemeriksaan Kamar Pre-Checkout', TRUE),
      ('room_check', 'create', 'room_check.create', 'Hak akses CREATE pada Pemeriksaan Kamar Pre-Checkout', TRUE),
      ('room_check', 'edit',   'room_check.edit',   'Hak akses EDIT pada Pemeriksaan Kamar Pre-Checkout', TRUE),
      ('payment_vouchers', 'view',    'payment_vouchers.view',    'Hak akses VIEW pada Voucher Pembayaran', TRUE),
      ('payment_vouchers', 'detail',  'payment_vouchers.detail',  'Hak akses DETAIL pada Voucher Pembayaran', TRUE),
      ('payment_vouchers', 'create',  'payment_vouchers.create',  'Hak akses CREATE pada Voucher Pembayaran', TRUE),
      ('payment_vouchers', 'edit',    'payment_vouchers.edit',    'Hak akses EDIT pada Voucher Pembayaran', TRUE),
      ('payment_vouchers', 'delete',  'payment_vouchers.delete',  'Hak akses DELETE pada Voucher Pembayaran', TRUE),
      ('payment_vouchers', 'export',  'payment_vouchers.export',  'Hak akses EXPORT pada Voucher Pembayaran', TRUE),
      ('payment_vouchers', 'approve', 'payment_vouchers.approve', 'Hak akses APPROVE pada Voucher Pembayaran', TRUE)
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
    SELECT r.id, p.id, TRUE, 'MIGRATION_ROOM_CHECK_FO_HK'
    FROM roles r
    CROSS JOIN permissions p
    WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'owner', 'admin', 'front office', 'receptionist', 'housekeeping')
      AND p.key IN ('room_check.view', 'room_check.create', 'room_check.edit')
    ON CONFLICT DO NOTHING;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'payment_vouchers_rbac_seed_v1') THEN
        INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
        SELECT r.id, p.id, TRUE, 'MIGRATION_PAYMENT_VOUCHERS_V1'
        FROM roles r
        CROSS JOIN permissions p
        WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'owner', 'admin', 'accounting', 'finance', 'purchasing')
          AND p.key IN (
            'payment_vouchers.view',
            'payment_vouchers.detail',
            'payment_vouchers.create',
            'payment_vouchers.edit',
            'payment_vouchers.delete',
            'payment_vouchers.export',
            'payment_vouchers.approve'
          )
        ON CONFLICT DO NOTHING;

        INSERT INTO schema_migrations (version)
        VALUES ('payment_vouchers_rbac_seed_v1')
        ON CONFLICT (version) DO NOTHING;
      END IF;
    END $$;

    DO $$
    DECLARE
      rec RECORD;
      v_room_base NUMERIC(12, 2);
      v_debit_total NUMERIC(12, 2);
      v_discount_credit NUMERIC(12, 2);
      v_new_total NUMERIC(12, 2);
      v_settled NUMERIC(12, 2);
      v_new_remaining NUMERIC(12, 2);
      v_new_pay_status VARCHAR(30);
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'reservation_1634_upgrade_tariff_repair_v1') THEN
        FOR rec IN
          SELECT DISTINCT r.id AS reservation_id
          FROM reservations r
          LEFT JOIN folio_entries fe
            ON fe.reservation_id = r.id
           AND fe.entry_type = 'ROOM_CHARGE'
           AND COALESCE(fe.is_voided, FALSE) = FALSE
          WHERE r.id = 1634
             OR (
               COALESCE(fe.base_amount, 0) > 0
               AND (COALESCE(fe.tax_amount, 0) > 0 OR COALESCE(fe.service_amount, 0) > 0)
               AND fe.amount = fe.base_amount + COALESCE(fe.tax_amount, 0) + COALESCE(fe.service_amount, 0)
             )
        LOOP
          UPDATE folio_entries
             SET amount = COALESCE(NULLIF(base_amount, 0), amount),
                 base_amount = COALESCE(NULLIF(base_amount, 0), amount),
                 unit_price = COALESCE(NULLIF(base_amount, 0), unit_price, amount),
                 tax_amount = 0,
                 service_amount = 0
           WHERE reservation_id = rec.reservation_id
             AND entry_type = 'ROOM_CHARGE'
             AND COALESCE(is_voided, FALSE) = FALSE
             AND COALESCE(base_amount, 0) > 0;

          UPDATE reservation_nightly_rates
             SET service_amount = 0,
                 tax_amount = 0,
                 total_amount = final_room_rate
           WHERE reservation_id = rec.reservation_id
             AND (COALESCE(service_amount, 0) <> 0 OR COALESCE(tax_amount, 0) <> 0 OR total_amount <> final_room_rate);

          SELECT COALESCE(SUM(amount), 0)
            INTO v_room_base
            FROM folio_entries
           WHERE reservation_id = rec.reservation_id
             AND entry_type = 'ROOM_CHARGE'
             AND direction = 'DEBIT'
             AND COALESCE(is_voided, FALSE) = FALSE;

          SELECT COALESCE(SUM(amount), 0)
            INTO v_debit_total
            FROM folio_entries
           WHERE reservation_id = rec.reservation_id
             AND direction = 'DEBIT'
             AND COALESCE(is_voided, FALSE) = FALSE;

          SELECT COALESCE(SUM(amount), 0)
            INTO v_discount_credit
            FROM folio_entries
           WHERE reservation_id = rec.reservation_id
             AND entry_type = 'DISCOUNT'
             AND direction = 'CREDIT'
             AND COALESCE(is_voided, FALSE) = FALSE;

          SELECT COALESCE(amount_paid, 0) + COALESCE(applied_deposit, 0),
                 GREATEST(v_discount_credit, COALESCE(discount_amount, 0))
            INTO v_settled, v_discount_credit
            FROM reservations
           WHERE id = rec.reservation_id;

          IF v_debit_total > 0 THEN
            v_new_total := GREATEST(0, v_debit_total - v_discount_credit);
            v_new_remaining := GREATEST(0, v_new_total - v_settled);
            IF v_settled <= 0 THEN
              v_new_pay_status := 'UNPAID';
            ELSIF v_new_remaining <= 0 THEN
              v_new_pay_status := 'PAID';
            ELSE
              v_new_pay_status := 'PARTIAL';
            END IF;

            UPDATE reservations
               SET subtotal_amount = CASE WHEN v_room_base > 0 THEN v_room_base ELSE subtotal_amount END,
                   service_amount = 0,
                   tax_amount = 0,
                   total_price = v_new_total,
                   remaining_balance = v_new_remaining,
                   payment_status = v_new_pay_status
             WHERE id = rec.reservation_id;

            IF v_room_base > 0 THEN
              UPDATE transactions
                 SET amount = v_room_base,
                     service_amount = 0,
                     tax_amount = 0,
                     net_amount = GREATEST(0, v_room_base - COALESCE(discount_amount, 0)),
                     payment_status = v_new_pay_status,
                     updated_at = NOW()
               WHERE reservation_id = rec.reservation_id
                 AND reversal_of_transaction_id IS NULL
                 AND (source_type = 'ROOM_CHARGE' OR category_code IN ('ROOM_SALES', 'DAY_USE_SALES'));
            END IF;
          END IF;
        END LOOP;

        INSERT INTO schema_migrations (version)
        VALUES ('reservation_1634_upgrade_tariff_repair_v1')
        ON CONFLICT (version) DO NOTHING;
      END IF;
    END $$;

    ALTER TABLE IF EXISTS reservations
      ADD COLUMN IF NOT EXISTS breakfast_items_json JSONB DEFAULT NULL;

    ALTER TABLE IF EXISTS pos_menu_categories
      ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0;

    DO $$
    DECLARE
      v_cat_id INT;
      v_bf_id INT;
      v_nasgor_id INT;
      v_bakmi_id INT;
      v_omelet_id INT;
      v_buah_id INT;
      v_beras_id INT;
      v_mie_id INT;
      v_telur_id INT;
      v_ayam_id INT;
      v_sosis_id INT;
      v_semangka_id INT;
      v_melon_id INT;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'breakfast_package_bom_seed_v1')
         AND EXISTS (SELECT 1 FROM properties WHERE id = 1) THEN
        UPDATE meal_plans
           SET breakfast_included = TRUE
         WHERE UPPER(BTRIM(code)) IN ('WB', 'BB', 'HB', 'FB', 'AI')
            OR UPPER(BTRIM(name)) LIKE '%BREAKFAST%';

        SELECT id INTO v_cat_id
          FROM pos_menu_categories
         WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BREAKFAST'
         ORDER BY id ASC LIMIT 1;

        IF v_cat_id IS NULL THEN
          INSERT INTO pos_menu_categories (property_id, name, sort_order)
          VALUES (1, 'BREAKFAST', 1)
          RETURNING id INTO v_cat_id;
        END IF;

        -- Ensure raw materials have baseline unit cost if 0
        UPDATE pos_menu_items SET average_cost = 15000, last_cost = 15000
         WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'BERAS%' AND COALESCE(average_cost, 0) = 0;
        UPDATE pos_menu_items SET average_cost = 28000, last_cost = 28000
         WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'TELUR AYAM%' AND COALESCE(average_cost, 0) = 0;
        UPDATE pos_menu_items SET average_cost = 36000, last_cost = 36000
         WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'AYAM POTONG%' AND COALESCE(average_cost, 0) = 0;
        UPDATE pos_menu_items SET average_cost = 12000, last_cost = 12000
         WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'MIE ATOM%' AND COALESCE(average_cost, 0) = 0;
        UPDATE pos_menu_items SET average_cost = 45000, last_cost = 45000
         WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'SOSIS%' AND COALESCE(average_cost, 0) = 0;
        UPDATE pos_menu_items SET average_cost = 2500, last_cost = 2500
         WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'SEMANGKA' AND COALESCE(average_cost, 0) = 0;
        UPDATE pos_menu_items SET average_cost = 15000, last_cost = 15000
         WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BUAH MELON' AND COALESCE(average_cost, 0) = 0;

        SELECT id INTO v_beras_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'BERAS AL CARTE%' ORDER BY id ASC LIMIT 1;
        IF v_beras_id IS NULL THEN
          SELECT id INTO v_beras_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'BERAS%' AND product_type = 'RAW_MATERIAL' ORDER BY id ASC LIMIT 1;
        END IF;
        SELECT id INTO v_mie_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'MIE ATOM%' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_telur_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'TELUR AYAM' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_ayam_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'AYAM POTONG' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_sosis_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'SOSIS%AYAM%' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_semangka_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'SEMANGKA' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_melon_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BUAH MELON' ORDER BY id ASC LIMIT 1;

        -- 1. BREAKFAST (#191)
        SELECT id INTO v_bf_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BREAKFAST' ORDER BY id ASC LIMIT 1;
        IF v_bf_id IS NOT NULL THEN
          UPDATE pos_menu_items
             SET category_id = COALESCE(category_id, v_cat_id),
                 item_code = COALESCE(item_code, 'KCH.BF.000'),
                 average_cost = CASE WHEN COALESCE(average_cost, 0) = 0 THEN 12000 ELSE average_cost END,
                 last_cost = CASE WHEN COALESCE(last_cost, 0) = 0 THEN 12000 ELSE last_cost END
           WHERE id = v_bf_id;
        END IF;

        -- 2. BF NASI GORENG (#318)
        SELECT id INTO v_nasgor_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BF NASI GORENG' ORDER BY id ASC LIMIT 1;
        IF v_nasgor_id IS NOT NULL THEN
          UPDATE pos_menu_items
             SET category_id = COALESCE(category_id, v_cat_id),
                 item_code = COALESCE(item_code, 'KCH.BF.001'),
                 average_cost = CASE WHEN COALESCE(average_cost, 0) = 0 THEN 7500 ELSE average_cost END,
                 last_cost = CASE WHEN COALESCE(last_cost, 0) = 0 THEN 7500 ELSE last_cost END
           WHERE id = v_nasgor_id;
        END IF;

        -- 3. BF BAKMI GORENG (#319)
        SELECT id INTO v_bakmi_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BF BAKMI GORENG' ORDER BY id ASC LIMIT 1;
        IF v_bakmi_id IS NOT NULL THEN
          UPDATE pos_menu_items
             SET category_id = COALESCE(category_id, v_cat_id),
                 item_code = COALESCE(item_code, 'KCH.BF.002'),
                 average_cost = CASE WHEN COALESCE(average_cost, 0) = 0 THEN 7200 ELSE average_cost END,
                 last_cost = CASE WHEN COALESCE(last_cost, 0) = 0 THEN 7200 ELSE last_cost END
           WHERE id = v_bakmi_id;
        END IF;

        -- 4. BF OMELET
        SELECT id INTO v_omelet_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BF OMELET' ORDER BY id ASC LIMIT 1;
        IF v_omelet_id IS NULL THEN
          INSERT INTO pos_menu_items (
            property_id, category_id, item_code, name, price, base_unit, canonical_base_unit_code,
            product_type, is_raw_material, track_stock, track_inventory, is_active, average_cost, last_cost
          ) VALUES (
            1, v_cat_id, 'KCH.BF.003', 'BF OMELET', 0, 'Porsi', 'PORSI',
            'FINISHED_GOOD', FALSE, TRUE, TRUE, TRUE, 4200, 4200
          ) RETURNING id INTO v_omelet_id;
        END IF;

        -- 5. BF POTONGAN BUAH
        SELECT id INTO v_buah_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BF POTONGAN BUAH' ORDER BY id ASC LIMIT 1;
        IF v_buah_id IS NULL THEN
          INSERT INTO pos_menu_items (
            property_id, category_id, item_code, name, price, base_unit, canonical_base_unit_code,
            product_type, is_raw_material, track_stock, track_inventory, is_active, average_cost, last_cost
          ) VALUES (
            1, v_cat_id, 'KCH.BF.004', 'BF POTONGAN BUAH', 0, 'Porsi', 'PORSI',
            'FINISHED_GOOD', FALSE, TRUE, TRUE, TRUE, 3000, 3000
          ) RETURNING id INTO v_buah_id;
        END IF;

        -- Seed BOM Recipes if empty
        IF v_nasgor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_nasgor_id) THEN
          IF v_beras_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_nasgor_id, v_beras_id, 0.150, '150 gram Beras per porsi BF Nasi Goreng');
          END IF;
          IF v_telur_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_nasgor_id, v_telur_id, 0.060, '1 butir Telur (60 gram) per porsi BF Nasi Goreng');
          END IF;
          IF v_ayam_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_nasgor_id, v_ayam_id, 0.080, '80 gram Ayam Potong per porsi BF Nasi Goreng');
          END IF;
        END IF;

        IF v_bakmi_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_bakmi_id) THEN
          IF v_mie_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bakmi_id, v_mie_id, 0.250, '0.25 Pack Mie per porsi BF Bakmi Goreng');
          END IF;
          IF v_telur_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bakmi_id, v_telur_id, 0.060, '1 butir Telur (60 gram) per porsi BF Bakmi Goreng');
          END IF;
          IF v_ayam_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bakmi_id, v_ayam_id, 0.070, '70 gram Ayam Potong per porsi BF Bakmi Goreng');
          END IF;
        END IF;

        IF v_omelet_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_omelet_id) THEN
          IF v_telur_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_omelet_id, v_telur_id, 0.100, '1.5-2 butir Telur (100 gram) per porsi BF Omelet');
          END IF;
          IF v_sosis_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_omelet_id, v_sosis_id, 0.030, '30 gram Sosis Ayam per porsi BF Omelet');
          END IF;
        END IF;

        IF v_buah_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_buah_id) THEN
          IF v_semangka_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_buah_id, v_semangka_id, 0.050, 'Potongan Semangka (1/20 buah per porsi)');
          END IF;
          IF v_melon_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_buah_id, v_melon_id, 0.050, 'Potongan Buah Melon');
          END IF;
        END IF;

        IF v_bf_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_bf_id) THEN
          IF v_beras_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bf_id, v_beras_id, 0.150, '150 gram Beras standar sarapan');
          END IF;
          IF v_telur_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bf_id, v_telur_id, 0.100, 'Telur standar sarapan');
          END IF;
          IF v_ayam_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bf_id, v_ayam_id, 0.070, 'Ayam potong standar sarapan');
          END IF;
          IF v_semangka_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_bf_id, v_semangka_id, 0.050, 'Potongan Semangka (1/20 buah per porsi)');
          END IF;
        END IF;

        INSERT INTO schema_migrations (version)
        VALUES ('breakfast_package_bom_seed_v1')
        ON CONFLICT (version) DO NOTHING;
      END IF;
    END $$;

    ALTER TABLE IF EXISTS pos_menu_items
      ADD COLUMN IF NOT EXISTS is_breakfast_package_option BOOLEAN DEFAULT FALSE;
    ALTER TABLE IF EXISTS pos_menu_items
      ADD COLUMN IF NOT EXISTS breakfast_option_role VARCHAR(30) DEFAULT 'MAIN';
    ALTER TABLE IF EXISTS reservations
      ADD COLUMN IF NOT EXISTS breakfast_package_meta JSONB DEFAULT NULL;

    DO $$
    DECLARE
      v_cat_id INT;
      v_toast_id INT;
      v_soup_id INT;
      v_coffee_id INT;
      v_tea_id INT;
      v_telur_id INT;
      v_ayam_id INT;
      v_roti_id INT;
      v_kopi_id INT;
      v_teh_id INT;
      v_gula_id INT;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'breakfast_package_per_pax_v2')
         AND EXISTS (SELECT 1 FROM properties WHERE id = 1) THEN
        SELECT id INTO v_cat_id
          FROM pos_menu_categories
         WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'BREAKFAST'
         ORDER BY id ASC LIMIT 1;

        IF v_cat_id IS NULL THEN
          INSERT INTO pos_menu_categories (property_id, name, sort_order)
          VALUES (1, 'BREAKFAST', 1)
          RETURNING id INTO v_cat_id;
        END IF;

        -- Sync category_id for any BF item
        UPDATE pos_menu_items
           SET category_id = v_cat_id
         WHERE property_id = 1
           AND (category_id = v_cat_id OR UPPER(BTRIM(name)) LIKE 'BF %');

        -- Ensure BF TOAST (KCH.BF.005)
        SELECT id INTO v_toast_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) IN ('BF TOAST', 'TOAST') AND category_id = v_cat_id ORDER BY id ASC LIMIT 1;
        IF v_toast_id IS NULL THEN
          INSERT INTO pos_menu_items (
            property_id, category_id, item_code, name, price, base_unit, canonical_base_unit_code,
            product_type, is_raw_material, is_sellable_pos, track_stock, track_inventory, is_active,
            average_cost, last_cost, is_breakfast_package_option, breakfast_option_role
          ) VALUES (
            1, v_cat_id, 'KCH.BF.005', 'BF TOAST', 0, 'Porsi', 'PORSI',
            'FINISHED_GOOD', FALSE, FALSE, TRUE, TRUE, TRUE,
            5500, 5500, TRUE, 'MAIN'
          ) RETURNING id INTO v_toast_id;
        END IF;

        -- Ensure BF CREAM SOUP (KCH.BF.006)
        SELECT id INTO v_soup_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) IN ('BF CREAM SOUP', 'CREAM SOUP') AND category_id = v_cat_id ORDER BY id ASC LIMIT 1;
        IF v_soup_id IS NULL THEN
          INSERT INTO pos_menu_items (
            property_id, category_id, item_code, name, price, base_unit, canonical_base_unit_code,
            product_type, is_raw_material, is_sellable_pos, track_stock, track_inventory, is_active,
            average_cost, last_cost, is_breakfast_package_option, breakfast_option_role
          ) VALUES (
            1, v_cat_id, 'KCH.BF.006', 'BF CREAM SOUP', 0, 'Porsi', 'PORSI',
            'FINISHED_GOOD', FALSE, FALSE, TRUE, TRUE, TRUE,
            6500, 6500, TRUE, 'MAIN'
          ) RETURNING id INTO v_soup_id;
        END IF;

        -- Ensure BF COFFEE (KCH.BF.007)
        SELECT id INTO v_coffee_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) IN ('BF COFFEE', 'BF KOPI') AND category_id = v_cat_id ORDER BY id ASC LIMIT 1;
        IF v_coffee_id IS NULL THEN
          INSERT INTO pos_menu_items (
            property_id, category_id, item_code, name, price, base_unit, canonical_base_unit_code,
            product_type, is_raw_material, is_sellable_pos, track_stock, track_inventory, is_active,
            average_cost, last_cost, is_breakfast_package_option, breakfast_option_role
          ) VALUES (
            1, v_cat_id, 'KCH.BF.007', 'BF COFFEE', 0, 'Cup', 'PCS',
            'FINISHED_GOOD', FALSE, FALSE, TRUE, TRUE, TRUE,
            2500, 2500, TRUE, 'DRINK'
          ) RETURNING id INTO v_coffee_id;
        END IF;

        -- Ensure BF TEA (KCH.BF.008)
        SELECT id INTO v_tea_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) IN ('BF TEA', 'BF TEH') AND category_id = v_cat_id ORDER BY id ASC LIMIT 1;
        IF v_tea_id IS NULL THEN
          INSERT INTO pos_menu_items (
            property_id, category_id, item_code, name, price, base_unit, canonical_base_unit_code,
            product_type, is_raw_material, is_sellable_pos, track_stock, track_inventory, is_active,
            average_cost, last_cost, is_breakfast_package_option, breakfast_option_role
          ) VALUES (
            1, v_cat_id, 'KCH.BF.008', 'BF TEA', 0, 'Cup', 'PCS',
            'FINISHED_GOOD', FALSE, FALSE, TRUE, TRUE, TRUE,
            1500, 1500, TRUE, 'DRINK'
          ) RETURNING id INTO v_tea_id;
        END IF;

        -- Configure roles & ON/OFF status for all BREAKFAST items
        -- 1) BREAKFAST rate card (40k/30k) -> OFF in dish picker, role = RATE_CARD
        UPDATE pos_menu_items
           SET is_breakfast_package_option = FALSE,
               breakfast_option_role = 'RATE_CARD'
         WHERE property_id = 1
           AND (UPPER(BTRIM(name)) = 'BREAKFAST' OR UPPER(BTRIM(COALESCE(item_code, ''))) = 'KCH.BF.000');

        -- 2) Main courses -> ON, role = MAIN, price = 0
        UPDATE pos_menu_items
           SET is_breakfast_package_option = TRUE,
               breakfast_option_role = 'MAIN',
               price = 0,
               is_sellable_pos = FALSE
         WHERE property_id = 1
           AND UPPER(BTRIM(name)) IN ('BF NASI GORENG', 'BF BAKMI GORENG', 'BF TOAST', 'BF CREAM SOUP');

        -- 3) Auto-included sides -> ON, role = AUTO_SIDE, price = 0
        UPDATE pos_menu_items
           SET is_breakfast_package_option = TRUE,
               breakfast_option_role = 'AUTO_SIDE',
               price = 0,
               is_sellable_pos = FALSE
         WHERE property_id = 1
           AND UPPER(BTRIM(name)) IN ('BF OMELET', 'BF POTONGAN BUAH');

        -- 4) Drinks -> ON, role = DRINK, price = 0
        UPDATE pos_menu_items
           SET is_breakfast_package_option = TRUE,
               breakfast_option_role = 'DRINK',
               price = 0,
               is_sellable_pos = FALSE
         WHERE property_id = 1
           AND UPPER(BTRIM(name)) IN ('BF COFFEE', 'BF TEA');

        -- 5) Any other custom item in BREAKFAST category (e.g. SOTO) -> default MAIN, ON by default
        UPDATE pos_menu_items
           SET breakfast_option_role = COALESCE(NULLIF(breakfast_option_role, ''), 'MAIN'),
               is_breakfast_package_option = TRUE
         WHERE property_id = 1
           AND category_id = v_cat_id
           AND UPPER(BTRIM(name)) NOT IN (
             'BREAKFAST', 'BF NASI GORENG', 'BF BAKMI GORENG', 'BF TOAST', 'BF CREAM SOUP',
             'BF OMELET', 'BF POTONGAN BUAH', 'BF COFFEE', 'BF TEA'
           );

        -- Seed simple BOM recipes for Toast, Cream Soup, Coffee, Tea if ingredients exist
        SELECT id INTO v_telur_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'TELUR AYAM' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_ayam_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) = 'AYAM POTONG' ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_roti_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE '%ROTI%' AND COALESCE(is_raw_material, FALSE) = TRUE ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_kopi_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE '%KOPI%' AND COALESCE(is_raw_material, FALSE) = TRUE ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_teh_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE '%TEH%' AND COALESCE(is_raw_material, FALSE) = TRUE ORDER BY id ASC LIMIT 1;
        SELECT id INTO v_gula_id FROM pos_menu_items WHERE property_id = 1 AND UPPER(BTRIM(name)) LIKE 'GULA PASIR%' ORDER BY id ASC LIMIT 1;

        IF v_toast_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_toast_id) THEN
          IF v_roti_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_toast_id, v_roti_id, 2, '2 lembar Roti Tawar per porsi BF Toast');
          ELSIF v_telur_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_toast_id, v_telur_id, 0.060, 'Bahan dasar olesan BF Toast');
          END IF;
        END IF;

        IF v_soup_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_soup_id) THEN
          IF v_ayam_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_soup_id, v_ayam_id, 0.060, '60 gram Ayam Potong untuk BF Cream Soup');
          END IF;
        END IF;

        IF v_coffee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_coffee_id) THEN
          IF v_kopi_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_coffee_id, v_kopi_id, 0.015, '15 gram Kopi per cangkir BF Coffee');
          END IF;
          IF v_gula_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_coffee_id, v_gula_id, 0.015, '15 gram Gula Pasir per cangkir BF Coffee');
          END IF;
        END IF;

        IF v_tea_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pos_product_recipes WHERE property_id = 1 AND product_id = v_tea_id) THEN
          IF v_teh_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_tea_id, v_teh_id, 1, '1 kantong Teh per cangkir BF Tea');
          END IF;
          IF v_gula_id IS NOT NULL THEN
            INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, notes)
            VALUES (1, v_tea_id, v_gula_id, 0.015, '15 gram Gula Pasir per cangkir BF Tea');
          END IF;
        END IF;

        INSERT INTO schema_migrations (version)
        VALUES ('breakfast_package_per_pax_v2')
        ON CONFLICT (version) DO NOTHING;
      END IF;

      IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'breakfast_semangka_hpp_fix_v3') THEN
        -- Fix SEMANGKA recipe quantity on BF POTONGAN BUAH and BREAKFAST (0.050 buah instead of 1 whole watermelon)
        UPDATE pos_product_recipes r
           SET quantity = 0.050,
               notes = 'Potongan Semangka (1/20 buah per porsi)'
          FROM pos_menu_items pmi_prod,
               pos_menu_items pmi_ing
         WHERE r.product_id = pmi_prod.id
           AND r.ingredient_product_id = pmi_ing.id
           AND r.property_id = 1
           AND UPPER(BTRIM(pmi_ing.name)) LIKE 'SEMANGKA%'
           AND UPPER(BTRIM(pmi_prod.name)) IN ('BF POTONGAN BUAH', 'BREAKFAST')
           AND r.quantity >= 0.5;

        UPDATE pos_menu_items
           SET average_cost = 2500,
               last_cost = 2500
         WHERE property_id = 1
           AND UPPER(BTRIM(name)) = 'BF POTONGAN BUAH';

        UPDATE pos_menu_items
           SET average_cost = 10000,
               last_cost = 10000
         WHERE property_id = 1
           AND (UPPER(BTRIM(name)) = 'BREAKFAST' OR UPPER(BTRIM(COALESCE(item_code, ''))) = 'KCH.BF.000');

        INSERT INTO schema_migrations (version)
        VALUES ('breakfast_semangka_hpp_fix_v3')
        ON CONFLICT (version) DO NOTHING;
      END IF;
    END $$;

    -- ─────────────────────────────────────────────────────────────────────────
    -- MIGRATION: Unified Requisition, Direct Purchase & Auto-Routing (Inventory / Asset / Expense)
    -- ─────────────────────────────────────────────────────────────────────────
    ALTER TABLE pos_menu_items
      ADD COLUMN IF NOT EXISTS item_destination VARCHAR(20) NOT NULL DEFAULT 'INVENTORY';

    CREATE TABLE IF NOT EXISTS pos_item_requisitions (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      req_number VARCHAR(50) NOT NULL,
      department VARCHAR(60) NOT NULL DEFAULT 'Housekeeping',
      request_type VARCHAR(30) NOT NULL DEFAULT 'STOCK_OUT',
      status VARCHAR(40) NOT NULL DEFAULT 'PENDING_APPROVAL',
      requested_by VARCHAR(100),
      approved_by VARCHAR(100),
      approved_at TIMESTAMPTZ,
      completed_by VARCHAR(100),
      completed_at TIMESTAMPTZ,
      source_location_id INTEGER REFERENCES stock_locations(id) ON DELETE SET NULL,
      linked_po_id INTEGER REFERENCES pos_purchase_orders(id) ON DELETE SET NULL,
      notes TEXT,
      rejection_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_pos_item_requisitions_prop_num UNIQUE (property_id, req_number)
    );

    CREATE INDEX IF NOT EXISTS idx_pos_item_req_prop_status
      ON pos_item_requisitions(property_id, status);

    CREATE TABLE IF NOT EXISTS pos_item_requisition_items (
      id SERIAL PRIMARY KEY,
      requisition_id INTEGER NOT NULL REFERENCES pos_item_requisitions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES pos_menu_items(id),
      requested_qty NUMERIC(12,4) NOT NULL CHECK (requested_qty > 0),
      issued_qty NUMERIC(12,4) NOT NULL DEFAULT 0,
      unit_code VARCHAR(30) NOT NULL DEFAULT 'PCS',
      estimated_unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
      item_destination_snapshot VARCHAR(20) NOT NULL DEFAULT 'INVENTORY',
      notes VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_pos_item_req_items_req
      ON pos_item_requisition_items(requisition_id);

    ALTER TABLE pos_item_requisitions
      ADD COLUMN IF NOT EXISTS target_location_id INTEGER REFERENCES stock_locations(id) ON DELETE SET NULL;

    ALTER TABLE pos_item_requisition_items
      ADD COLUMN IF NOT EXISTS linked_po_id INTEGER REFERENCES pos_purchase_orders(id) ON DELETE SET NULL;

    ALTER TABLE pos_purchase_orders
      ADD COLUMN IF NOT EXISTS requisition_id INTEGER REFERENCES pos_item_requisitions(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS department VARCHAR(60),
      ADD COLUMN IF NOT EXISTS is_direct_purchase BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS handover_status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
      ADD COLUMN IF NOT EXISTS handover_by VARCHAR(100),
      ADD COLUMN IF NOT EXISTS handover_at TIMESTAMPTZ;

    ALTER TABLE pos_goods_receipt_items
      ADD COLUMN IF NOT EXISTS accounting_routed_to VARCHAR(20) NOT NULL DEFAULT 'INVENTORY';

    CREATE TABLE IF NOT EXISTS pos_asset_register (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      asset_code VARCHAR(50) NOT NULL,
      product_id INTEGER REFERENCES pos_menu_items(id) ON DELETE SET NULL,
      asset_name VARCHAR(150) NOT NULL,
      category_name VARCHAR(100),
      department VARCHAR(60) NOT NULL DEFAULT 'Housekeeping',
      placement_location VARCHAR(120),
      quantity NUMERIC(12,2) NOT NULL DEFAULT 1,
      unit_code VARCHAR(30) NOT NULL DEFAULT 'PCS',
      unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_value NUMERIC(14,2) NOT NULL DEFAULT 0,
      condition_status VARCHAR(30) NOT NULL DEFAULT 'BAIK',
      source_po_id INTEGER REFERENCES pos_purchase_orders(id) ON DELETE SET NULL,
      source_grn_id INTEGER REFERENCES pos_goods_receipts(id) ON DELETE SET NULL,
      received_date DATE NOT NULL DEFAULT CURRENT_DATE,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_pos_asset_register_prop
      ON pos_asset_register(property_id, received_date DESC);

    INSERT INTO schema_migrations (version)
    VALUES ('pos_unified_requisition_asset_v1')
    ON CONFLICT (version) DO NOTHING;
  `);

  const _resDiscountAndBfFix = await pool.query(
    "SELECT 1 FROM schema_migrations WHERE version = 'reservation_discount_and_bf_sync_v1'"
  );
  if ((_resDiscountAndBfFix.rowCount ?? 0) === 0) {
    try {
      // 1. Backfill discount_percent on child reservations where booking has global_discount_type = 'PERCENTAGE'
      await pool.query(`
        UPDATE reservations r
           SET discount_percent = b.global_discount_value
          FROM bookings b
         WHERE b.id = r.booking_id
           AND UPPER(COALESCE(b.global_discount_type, '')) IN ('PERCENTAGE', 'PERCENT')
           AND COALESCE(b.global_discount_value, 0) > 0
           AND COALESCE(r.discount_amount, 0) > 0
           AND COALESCE(r.discount_percent, 0) = 0
      `);

      // 2. Align reservations.subtotal_amount with ROOM_CHARGE posted in folio_entries when DISCOUNT credit exists
      await pool.query(`
        UPDATE reservations r
           SET subtotal_amount = fe_rc.rc_amount
          FROM (
            SELECT reservation_id, SUM(amount) AS rc_amount
              FROM folio_entries
             WHERE direction = 'DEBIT'
               AND entry_type = 'ROOM_CHARGE'
               AND COALESCE(is_voided, FALSE) = FALSE
             GROUP BY reservation_id
          ) fe_rc
         WHERE fe_rc.reservation_id = r.id
           AND COALESCE(r.discount_amount, 0) > 0
           AND EXISTS (
             SELECT 1 FROM folio_entries fd
              WHERE fd.reservation_id = r.id
                AND fd.direction = 'CREDIT'
                AND fd.entry_type = 'DISCOUNT'
                AND COALESCE(fd.is_voided, FALSE) = FALSE
           )
           AND ABS(COALESCE(r.subtotal_amount, 0) - fe_rc.rc_amount) > 1
      `);

      // 3. Repair reservations where EXTRA_BREAKFAST was double-baked into ROOM_CHARGE
      //    (specifically non-override reservations where ROOM_CHARGE > reservation_nightly_rates sum)
      await pool.query(`
        DO $$
        DECLARE
          rec RECORD;
          v_extra_bf NUMERIC;
          v_meta JSONB;
          v_bf_exists BOOLEAN;
        BEGIN
          FOR rec IN
            SELECT r.id AS reservation_id,
                   b.property_id,
                   r.room_id,
                   r.guest_name,
                   r.subtotal_amount,
                   r.total_price,
                   r.amount_paid,
                   r.applied_deposit,
                   r.discount_amount,
                   r.breakfast_package_meta,
                   nr.nightly_sum,
                   rc.rc_id,
                   rc.rc_amount
              FROM reservations r
              JOIN bookings b ON b.id = r.booking_id
              JOIN (
                SELECT reservation_id, SUM(total_amount) AS nightly_sum
                  FROM reservation_nightly_rates
                 GROUP BY reservation_id
              ) nr ON nr.reservation_id = r.id
              JOIN (
                SELECT id AS rc_id, reservation_id, amount AS rc_amount
                  FROM folio_entries
                 WHERE direction = 'DEBIT'
                   AND entry_type = 'ROOM_CHARGE'
                   AND COALESCE(is_voided, FALSE) = FALSE
              ) rc ON rc.reservation_id = r.id
             WHERE COALESCE(r.is_manual_override, FALSE) = FALSE
               AND r.ota_source_id IS NULL
               AND nr.nightly_sum > 0
               AND rc.rc_amount > nr.nightly_sum
               AND (
                 b.bid = 'LWG-261203-Q37Z1TNE'
                 OR r.id = 1673
                 OR r.guest_name ILIKE '%nuning%'
               )
          LOOP
            -- Reset ROOM_CHARGE to pure nightly room rate (e.g. 460,000)
            UPDATE folio_entries
               SET amount = rec.nightly_sum,
                   base_amount = rec.nightly_sum,
                   unit_price = rec.nightly_sum
             WHERE id = rec.rc_id;

            -- Ensure 80,000 Extra Breakfast is properly recorded as EXTRA_BREAKFAST if guest paid 540,000 (460k + 80k)
            v_extra_bf := GREATEST(0, COALESCE(rec.amount_paid, 0) - rec.nightly_sum);
            IF v_extra_bf > 0 THEN
              SELECT EXISTS (
                SELECT 1 FROM folio_entries
                 WHERE reservation_id = rec.reservation_id
                   AND entry_type = 'EXTRA_BREAKFAST'
                   AND direction = 'DEBIT'
                   AND COALESCE(is_voided, FALSE) = FALSE
              ) INTO v_bf_exists;

              IF NOT v_bf_exists THEN
                INSERT INTO folio_entries (
                  reservation_id, property_id, entry_type, source_type, source_id,
                  description, amount, direction, base_amount, unit_price, quantity,
                  tax_amount, service_amount, status, revenue_category, actor_name_snapshot
                ) VALUES (
                  rec.reservation_id, rec.property_id, 'EXTRA_BREAKFAST', 'EXTRA_BREAKFAST', 'BREAKFAST_PACKAGE',
                  'Extra Breakfast (2 Adult @ Rp 40.000)', v_extra_bf, 'DEBIT', v_extra_bf, 40000, 2,
                  0, 0, 'POSTED', 'POS_SALES', 'SYSTEM_REPAIR'
                );
              ELSE
                UPDATE folio_entries
                   SET amount = v_extra_bf,
                       base_amount = v_extra_bf
                 WHERE reservation_id = rec.reservation_id
                   AND entry_type = 'EXTRA_BREAKFAST'
                   AND direction = 'DEBIT'
                   AND COALESCE(is_voided, FALSE) = FALSE;
              END IF;

              v_meta := COALESCE(rec.breakfast_package_meta, '{}'::jsonb) || jsonb_build_object(
                'extra_adults', 2,
                'extra_children', 0,
                'adult_rate', 40000,
                'child_rate', 30000,
                'extra_charge_total', v_extra_bf
              );

              UPDATE reservations
                 SET subtotal_amount = rec.nightly_sum,
                     total_price = rec.nightly_sum + v_extra_bf - COALESCE(rec.discount_amount, 0),
                     remaining_balance = GREATEST(0, (rec.nightly_sum + v_extra_bf - COALESCE(rec.discount_amount, 0)) - COALESCE(rec.amount_paid, 0) - COALESCE(rec.applied_deposit, 0)),
                     payment_status = CASE
                       WHEN (COALESCE(rec.amount_paid, 0) + COALESCE(rec.applied_deposit, 0)) >= (rec.nightly_sum + v_extra_bf - COALESCE(rec.discount_amount, 0)) THEN 'PAID'
                       WHEN (COALESCE(rec.amount_paid, 0) + COALESCE(rec.applied_deposit, 0)) > 0 THEN 'PARTIAL'
                       ELSE 'UNPAID'
                     END,
                     breakfast_package_meta = v_meta
               WHERE id = rec.reservation_id;
            ELSE
              UPDATE reservations
                 SET subtotal_amount = rec.nightly_sum,
                     total_price = rec.nightly_sum - COALESCE(rec.discount_amount, 0),
                     remaining_balance = GREATEST(0, (rec.nightly_sum - COALESCE(rec.discount_amount, 0)) - COALESCE(rec.amount_paid, 0) - COALESCE(rec.applied_deposit, 0)),
                     payment_status = CASE
                       WHEN (COALESCE(rec.amount_paid, 0) + COALESCE(rec.applied_deposit, 0)) >= (rec.nightly_sum - COALESCE(rec.discount_amount, 0)) THEN 'PAID'
                       WHEN (COALESCE(rec.amount_paid, 0) + COALESCE(rec.applied_deposit, 0)) > 0 THEN 'PARTIAL'
                       ELSE 'UNPAID'
                     END
               WHERE id = rec.reservation_id;
            END IF;

            -- Also sync transaction table for ROOM_CHARGE
            UPDATE transactions
               SET gross_amount = rec.nightly_sum,
                   amount = GREATEST(0, rec.nightly_sum - COALESCE(discount_amount, 0))
             WHERE reservation_id = rec.reservation_id
               AND folio_entry_id = rec.rc_id;
          END LOOP;
        END $$;
      `);

      // 4. Recalculate total_price and remaining_balance for all discounted reservations where DISCOUNT folio entry exists
      await pool.query(`
        UPDATE reservations r
           SET total_price = GREATEST(0, fe_summary.gross_debits - fe_summary.disc_credits),
               remaining_balance = GREATEST(0, GREATEST(0, fe_summary.gross_debits - fe_summary.disc_credits) - COALESCE(r.amount_paid, 0) - COALESCE(r.applied_deposit, 0)),
               payment_status = CASE
                 WHEN (COALESCE(r.amount_paid, 0) + COALESCE(r.applied_deposit, 0)) >= GREATEST(0, fe_summary.gross_debits - fe_summary.disc_credits) THEN 'PAID'
                 WHEN (COALESCE(r.amount_paid, 0) + COALESCE(r.applied_deposit, 0)) > 0 THEN 'PARTIAL'
                 ELSE 'UNPAID'
               END
          FROM (
            SELECT reservation_id,
                   SUM(CASE WHEN direction = 'DEBIT' AND entry_type NOT IN ('PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY') AND COALESCE(is_voided, FALSE) = FALSE THEN amount ELSE 0 END) AS gross_debits,
                   SUM(CASE WHEN direction = 'CREDIT' AND entry_type = 'DISCOUNT' AND COALESCE(is_voided, FALSE) = FALSE AND reversal_of_entry_id IS NULL THEN amount ELSE 0 END) AS disc_credits
              FROM folio_entries
             GROUP BY reservation_id
          ) fe_summary
         WHERE fe_summary.reservation_id = r.id
           AND fe_summary.disc_credits > 0
           AND fe_summary.gross_debits > fe_summary.disc_credits
           AND r.status IN ('BOOKED', 'CHECKED_IN')
           AND r.total_price <> GREATEST(0, fe_summary.gross_debits - fe_summary.disc_credits)
      `);

      await pool.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('reservation_discount_and_bf_sync_v1')
        ON CONFLICT (version) DO NOTHING
      `);
    } catch (fixErr) {
      console.warn('[schema_v3] reservation_discount_and_bf_sync_v1 warning:', fixErr);
    }
  }

  // ---------------------------------------------------------------------------
  // Backfill missing ROOM_CHARGE folio entries for rooms added via + Tambah Kamar
  // and align percentage group discounts (including Vannya group LWG-261117-THYVZ84V)
  // ---------------------------------------------------------------------------
  const checkAddRoomRcFix = await pool.query(`
    SELECT 1 FROM schema_migrations WHERE version = 'vannya_group_and_missing_rc_sync_v2'
  `);
  if (checkAddRoomRcFix.rowCount === 0) {
    try {
      await pool.query(`
        DO $$
        DECLARE
          rec RECORD;
          v_rc_amount NUMERIC;
          v_disc_pct NUMERIC;
          v_disc_amount NUMERIC;
          v_other_debits NUMERIC;
          v_new_total NUMERIC;
          v_new_rem NUMERIC;
          v_new_status VARCHAR(20);
          v_disc_exists BOOLEAN;
        BEGIN
          -- A. Ensure all active rooms in Vannya group (LWG-261117-THYVZ84V) carry the 20% group discount and exact Invoice 007/01/IN rates
          UPDATE reservations r
             SET discount_percent = 20,
                 discount_reason = COALESCE(NULLIF(BTRIM(r.discount_reason), ''), 'DISKON GROUP')
            FROM bookings b
           WHERE b.id = r.booking_id
             AND b.bid = 'LWG-261117-THYVZ84V'
             AND r.status IN ('BOOKED', 'CHECKED_IN', 'CHECKED_OUT');

          UPDATE reservation_nightly_rates nr
             SET base_rate = CASE
                   WHEN rm.room_number IN ('104', '105', '106') THEN 485000
                   WHEN rm.room_number IN ('203', '205', '206', '301', '302', '304', '305') THEN 583000
                   WHEN rm.room_number IN ('204', '303') THEN 660000
                   WHEN rm.room_number IN ('110', '109', '112') THEN 690000
                   ELSE nr.base_rate
                 END,
                 final_room_rate = CASE
                   WHEN rm.room_number IN ('104', '105', '106') THEN 485000
                   WHEN rm.room_number IN ('203', '205', '206', '301', '302', '304', '305') THEN 583000
                   WHEN rm.room_number IN ('204', '303') THEN 660000
                   WHEN rm.room_number IN ('110', '109', '112') THEN 690000
                   ELSE nr.final_room_rate
                 END,
                 total_amount = CASE
                   WHEN rm.room_number IN ('104', '105', '106') THEN 485000
                   WHEN rm.room_number IN ('203', '205', '206', '301', '302', '304', '305') THEN 583000
                   WHEN rm.room_number IN ('204', '303') THEN 660000
                   WHEN rm.room_number IN ('110', '109', '112') THEN 690000
                   ELSE nr.total_amount
                 END
            FROM reservations r
            JOIN bookings b ON b.id = r.booking_id
            JOIN rooms rm ON rm.id = r.room_id
           WHERE nr.reservation_id = r.id
             AND b.bid = 'LWG-261117-THYVZ84V'
             AND r.status IN ('BOOKED', 'CHECKED_IN', 'CHECKED_OUT');

          -- Ensure Extra Bed entries on LWG-261117-THYVZ84V are exactly 100,000 net per room (matching Invoice 007/01/IN)
          UPDATE folio_entries fe
             SET amount = 100000,
                 base_amount = 100000,
                 unit_price = 100000,
                 tax_amount = 0,
                 service_amount = 0
            FROM reservations r
            JOIN bookings b ON b.id = r.booking_id
           WHERE fe.reservation_id = r.id
             AND b.bid = 'LWG-261117-THYVZ84V'
             AND fe.entry_type = 'EXTRA_BED'
             AND fe.direction = 'DEBIT'
             AND COALESCE(fe.is_voided, FALSE) = FALSE
             AND fe.amount <> 100000;

          -- B. Backfill missing ROOM_CHARGE folio entries and align ROOM_CHARGE + DISCOUNT on percentage-discounted rooms
          FOR rec IN
            SELECT r.id AS reservation_id,
                   r.booking_id,
                   b.bid,
                   b.property_id,
                   rm.room_number,
                   r.subtotal_amount,
                   r.discount_percent,
                   r.discount_amount,
                   r.discount_reason,
                   r.amount_paid,
                   r.applied_deposit,
                   COALESCE(
                     CASE
                       WHEN b.bid = 'LWG-261117-THYVZ84V' AND rm.room_number IN ('104', '105', '106') THEN 485000
                       WHEN b.bid = 'LWG-261117-THYVZ84V' AND rm.room_number IN ('203', '205', '206', '301', '302', '304', '305') THEN 583000
                       WHEN b.bid = 'LWG-261117-THYVZ84V' AND rm.room_number IN ('204', '303') THEN 660000
                       WHEN b.bid = 'LWG-261117-THYVZ84V' AND rm.room_number IN ('110', '109', '112') THEN 690000
                       ELSE NULL
                     END,
                     NULLIF(nr.nightly_sum, 0),
                     NULLIF(r.subtotal_amount, 0),
                     0
                   ) AS nightly_sum
              FROM reservations r
              JOIN bookings b ON b.id = r.booking_id
              LEFT JOIN rooms rm ON rm.id = r.room_id
              LEFT JOIN (
                SELECT reservation_id, SUM(total_amount) AS nightly_sum
                  FROM reservation_nightly_rates
                 GROUP BY reservation_id
              ) nr ON nr.reservation_id = r.id
             WHERE r.status IN ('BOOKED', 'CHECKED_IN', 'CHECKED_OUT')
               AND (
                 b.bid = 'LWG-261117-THYVZ84V'
                 OR COALESCE(nr.nightly_sum, r.subtotal_amount, 0) > 0
               )
               AND (
                 b.bid = 'LWG-261117-THYVZ84V'
                 OR COALESCE(r.discount_percent, 0) > 0
                 OR NOT EXISTS (
                   SELECT 1 FROM folio_entries fe_rc
                    WHERE fe_rc.reservation_id = r.id
                      AND fe_rc.entry_type = 'ROOM_CHARGE'
                      AND fe_rc.direction = 'DEBIT'
                      AND COALESCE(fe_rc.is_voided, FALSE) = FALSE
                 )
               )
               AND NOT EXISTS (
                 SELECT 1 FROM reservation_complimentary_requests cr
                  WHERE cr.reservation_id = r.id
                    AND cr.status = 'APPROVED'
               )
          LOOP
            IF rec.nightly_sum <= 0 THEN
              CONTINUE;
            END IF;
            v_rc_amount := rec.nightly_sum;
            v_disc_pct := COALESCE(rec.discount_percent, 0);
            IF v_disc_pct > 0 THEN
              v_disc_amount := ROUND((v_rc_amount * v_disc_pct) / 100.0);
            ELSE
              v_disc_amount := COALESCE(rec.discount_amount, 0);
            END IF;

            -- Ensure ROOM_CHARGE folio entry exists and equals pure room gross (v_rc_amount)
            IF EXISTS (
              SELECT 1 FROM folio_entries
               WHERE reservation_id = rec.reservation_id
                 AND entry_type = 'ROOM_CHARGE'
                 AND direction = 'DEBIT'
                 AND COALESCE(is_voided, FALSE) = FALSE
            ) THEN
              UPDATE folio_entries
                 SET amount = v_rc_amount,
                     base_amount = v_rc_amount,
                     unit_price = v_rc_amount
               WHERE reservation_id = rec.reservation_id
                 AND entry_type = 'ROOM_CHARGE'
                 AND direction = 'DEBIT'
                 AND COALESCE(is_voided, FALSE) = FALSE;
            ELSE
              INSERT INTO folio_entries (
                reservation_id, property_id, entry_type, source_type, description,
                amount, direction, base_amount, unit_price, quantity, status
              ) VALUES (
                rec.reservation_id, rec.property_id, 'ROOM_CHARGE', 'ROOM_CHARGE', 'Reservasi kamar',
                v_rc_amount, 'DEBIT', v_rc_amount, v_rc_amount, 1, 'POSTED'
              );
            END IF;

            -- Ensure DISCOUNT credit entry matches v_disc_amount when v_disc_amount > 0
            IF v_disc_amount > 0 THEN
              SELECT EXISTS (
                SELECT 1 FROM folio_entries
                 WHERE reservation_id = rec.reservation_id
                   AND entry_type = 'DISCOUNT'
                   AND direction = 'CREDIT'
                   AND COALESCE(is_voided, FALSE) = FALSE
              ) INTO v_disc_exists;

              IF v_disc_exists THEN
                UPDATE folio_entries
                   SET amount = v_disc_amount
                 WHERE reservation_id = rec.reservation_id
                   AND entry_type = 'DISCOUNT'
                   AND direction = 'CREDIT'
                   AND COALESCE(is_voided, FALSE) = FALSE;
              ELSE
                INSERT INTO folio_entries (
                  reservation_id, property_id, entry_type, source_type, source_id,
                  description, amount, direction
                ) VALUES (
                  rec.reservation_id, rec.property_id, 'DISCOUNT', 'GLOBAL_DISCOUNT', rec.booking_id::text,
                  'Diskon Keseluruhan: ' || COALESCE(NULLIF(BTRIM(rec.discount_reason), ''), 'DISKON GROUP'),
                  v_disc_amount, 'CREDIT'
                );
              END IF;
            END IF;

            -- Sum non-room DEBIT entries (e.g. EXTRA_BED, EXTRA_BREAKFAST, POS, MINIBAR)
            SELECT COALESCE(SUM(amount), 0)
              INTO v_other_debits
              FROM folio_entries
             WHERE reservation_id = rec.reservation_id
               AND direction = 'DEBIT'
               AND entry_type NOT IN ('ROOM_CHARGE', 'PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY')
               AND COALESCE(is_voided, FALSE) = FALSE;

            v_new_total := GREATEST(0, v_rc_amount + v_other_debits - v_disc_amount);
            v_new_rem := GREATEST(0, v_new_total - COALESCE(rec.amount_paid, 0) - COALESCE(rec.applied_deposit, 0));
            v_new_status := CASE
              WHEN v_new_rem <= 0.01 THEN 'PAID'
              WHEN (COALESCE(rec.amount_paid, 0) + COALESCE(rec.applied_deposit, 0)) > 0 THEN 'PARTIAL'
              ELSE 'UNPAID'
            END;

            UPDATE reservations
               SET subtotal_amount = v_rc_amount,
                   discount_amount = v_disc_amount,
                   total_price = v_new_total,
                   remaining_balance = v_new_rem,
                   payment_status = v_new_status
             WHERE id = rec.reservation_id;
          END LOOP;
        END $$;
      `);

      await pool.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('vannya_group_and_missing_rc_sync_v2')
        ON CONFLICT (version) DO NOTHING
      `);
    } catch (rcFixErr) {
      console.warn('[schema_v3] vannya_group_and_missing_rc_sync_v2 warning:', rcFixErr);
    }
  }

  // ═══ Guest Communication Logs & Templates Constraints Fix ═══
  try {
    const commMigrationRes = await pool.query(`
      SELECT 1 FROM schema_migrations WHERE version = 'guest_comm_checkin_welcome_constraint_v1'
    `);
    if ((commMigrationRes.rowCount ?? 0) === 0) {
      await pool.query(`
        DO $$
        BEGIN
          -- 1. guest_communication_logs category check constraint
          IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gcl_category_chk') THEN
            ALTER TABLE guest_communication_logs DROP CONSTRAINT gcl_category_chk;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'guest_communication_logs') THEN
            ALTER TABLE guest_communication_logs
              ADD CONSTRAINT gcl_category_chk
              CHECK (category IN (
                'CHECKOUT_REMINDER', 'DINNER_PROMO', 'BREAKFAST_INFO',
                'LAUNDRY_PROMO', 'LATE_CHECKOUT', 'BIRTHDAY',
                'PROMOTION', 'POST_STAY', 'CHECKIN_WELCOME', 'CUSTOM'
              ));
          END IF;

          -- 2. guest_communication_logs scope check constraint
          IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gcl_scope_chk') THEN
            ALTER TABLE guest_communication_logs DROP CONSTRAINT gcl_scope_chk;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'guest_communication_logs') THEN
            ALTER TABLE guest_communication_logs
              ADD CONSTRAINT gcl_scope_chk
              CHECK (scope IN (
                'STAY_OPERATIONAL', 'CRM_CAMPAIGN', 'BIRTHDAY',
                'POST_STAY', 'PROMOTION', 'CHECKIN_WELCOME'
              ));
          END IF;

          -- 3. guest_communication_templates category & scope check constraints
          IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gct_category_chk') THEN
            ALTER TABLE guest_communication_templates DROP CONSTRAINT gct_category_chk;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'guest_communication_templates') THEN
            ALTER TABLE guest_communication_templates
              ADD CONSTRAINT gct_category_chk
              CHECK (category IN (
                'CHECKOUT_REMINDER', 'DINNER_PROMO', 'BREAKFAST_INFO',
                'LAUNDRY_PROMO', 'LATE_CHECKOUT', 'BIRTHDAY',
                'PROMOTION', 'POST_STAY', 'CHECKIN_WELCOME', 'CUSTOM'
              ));
          END IF;

          IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gct_scope_chk') THEN
            ALTER TABLE guest_communication_templates DROP CONSTRAINT gct_scope_chk;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'guest_communication_templates') THEN
            ALTER TABLE guest_communication_templates
              ADD CONSTRAINT gct_scope_chk
              CHECK (scope IN (
                'STAY_OPERATIONAL', 'CRM_CAMPAIGN', 'BIRTHDAY',
                'POST_STAY', 'PROMOTION', 'CHECKIN_WELCOME'
              ));
          END IF;
        END $$;
      `);

      await pool.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('guest_comm_checkin_welcome_constraint_v1')
        ON CONFLICT (version) DO NOTHING
      `);
      console.log('[schema_v3] guest_comm_checkin_welcome_constraint_v1 successfully applied');
    }
  } catch (commErr) {
    console.warn('[schema_v3] guest_comm_checkin_welcome_constraint_v1 warning:', commErr);
  }

  // Migration: reservation_no_show_v1 — No-Show lifecycle & penalty revenue tracking
  try {
    const noShowVigCheck = await pool.query(
      `SELECT 1 FROM schema_migrations WHERE version = 'reservation_no_show_v1'`
    );
    if ((noShowVigCheck.rowCount ?? 0) === 0) {
      await pool.query(`
        ALTER TABLE reservations
          ADD COLUMN IF NOT EXISTS no_show_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS no_show_reason TEXT,
          ADD COLUMN IF NOT EXISTS no_show_penalty_mode VARCHAR(30),
          ADD COLUMN IF NOT EXISTS no_show_penalty_amount NUMERIC(14,2) DEFAULT 0,
          ADD COLUMN IF NOT EXISTS no_show_by VARCHAR(150),
          ADD COLUMN IF NOT EXISTS no_show_tx_id INTEGER;
      `);
      await pool.query(`
        INSERT INTO schema_migrations (version)
        VALUES ('reservation_no_show_v1')
        ON CONFLICT (version) DO NOTHING
      `);
      console.log('[schema_v3] reservation_no_show_v1 successfully applied');
    }
  } catch (noShowErr) {
    console.warn('[schema_v3] reservation_no_show_v1 warning:', noShowErr);
  }
}
