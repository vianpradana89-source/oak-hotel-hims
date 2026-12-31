import crypto from 'crypto';
import type { Pool, PoolClient } from 'pg';
import type { Request, Response } from 'express';
import { computePosPricing } from '../pos/posPricingCore';
import { projectPosOrderToTransaction } from '../transactions/transactionService';
import { deductStockForPosSale } from '../pos/stockInventoryService';
import { getPropertyBranding } from '../propertyBranding/propertyBrandingService';
import { readProductPhoto, productPhotoMime } from '../pos/productPhotoStorage';

export interface DokuDomainDeps {
  pool: Pool;
  assertPropertyScope: (req: Request, propertyId: number) => Promise<void>;
  broadcastEvent: (eventType: string, payload: any, propertyId?: number) => void;
}

export const DOKU_DEFAULT_CHANNELS: string[] = [
  'QRIS',
  'VIRTUAL_ACCOUNT_BCA',
  'VIRTUAL_ACCOUNT_BANK_MANDIRI',
  'VIRTUAL_ACCOUNT_BRI',
  'VIRTUAL_ACCOUNT_BNI',
  'VIRTUAL_ACCOUNT_BANK_PERMATA',
  'VIRTUAL_ACCOUNT_BANK_SYARIAH_INDONESIA',
  'EMONEY_OVO',
  'EMONEY_SHOPEEPAY',
  'EMONEY_DANA',
  'CREDIT_CARD',
];

export const DOKU_CHANNEL_CATALOG: Array<{
  code: string;
  label: string;
  group: 'QRIS' | 'VIRTUAL_ACCOUNT' | 'EMONEY' | 'CARD';
  posMethod: 'QRIS' | 'TRANSFER' | 'DEBIT';
}> = [
  { code: 'QRIS', label: 'QRIS (Semua Bank & E-Wallet)', group: 'QRIS', posMethod: 'QRIS' },
  { code: 'VIRTUAL_ACCOUNT_BCA', label: 'BCA Virtual Account', group: 'VIRTUAL_ACCOUNT', posMethod: 'TRANSFER' },
  { code: 'VIRTUAL_ACCOUNT_BANK_MANDIRI', label: 'Mandiri Virtual Account', group: 'VIRTUAL_ACCOUNT', posMethod: 'TRANSFER' },
  { code: 'VIRTUAL_ACCOUNT_BRI', label: 'BRI Virtual Account', group: 'VIRTUAL_ACCOUNT', posMethod: 'TRANSFER' },
  { code: 'VIRTUAL_ACCOUNT_BNI', label: 'BNI Virtual Account', group: 'VIRTUAL_ACCOUNT', posMethod: 'TRANSFER' },
  { code: 'VIRTUAL_ACCOUNT_BANK_PERMATA', label: 'Permata Virtual Account', group: 'VIRTUAL_ACCOUNT', posMethod: 'TRANSFER' },
  { code: 'VIRTUAL_ACCOUNT_BANK_SYARIAH_INDONESIA', label: 'BSI Virtual Account', group: 'VIRTUAL_ACCOUNT', posMethod: 'TRANSFER' },
  { code: 'EMONEY_OVO', label: 'OVO', group: 'EMONEY', posMethod: 'QRIS' },
  { code: 'EMONEY_SHOPEEPAY', label: 'ShopeePay', group: 'EMONEY', posMethod: 'QRIS' },
  { code: 'EMONEY_DANA', label: 'DANA', group: 'EMONEY', posMethod: 'QRIS' },
  { code: 'CREDIT_CARD', label: 'Kartu Kredit / Debit Online', group: 'CARD', posMethod: 'DEBIT' },
];

let schemaInitialized = false;

export async function ensureDokuSchema(pool: Pool | PoolClient): Promise<void> {
  if (schemaInitialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS property_doku_settings (
      property_id INTEGER PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
      is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      environment VARCHAR(20) NOT NULL DEFAULT 'SANDBOX',
      client_id VARCHAR(150) NOT NULL DEFAULT '',
      secret_key TEXT NOT NULL DEFAULT '',
      enabled_channels JSONB NOT NULL DEFAULT '["QRIS","VIRTUAL_ACCOUNT_BCA","VIRTUAL_ACCOUNT_BANK_MANDIRI","VIRTUAL_ACCOUNT_BRI","VIRTUAL_ACCOUNT_BNI","VIRTUAL_ACCOUNT_BANK_PERMATA","VIRTUAL_ACCOUNT_BANK_SYARIAH_INDONESIA","EMONEY_OVO","EMONEY_SHOPEEPAY","EMONEY_DANA"]'::jsonb,
      updated_by VARCHAR(150),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS room_qr_tokens (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      qr_token VARCHAR(120) NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(property_id, room_id)
    );

    CREATE TABLE IF NOT EXISTS table_qr_tokens (
      id SERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      table_number VARCHAR(50) NOT NULL,
      area_name VARCHAR(100) NOT NULL DEFAULT 'Restoran Indoor',
      capacity INTEGER NOT NULL DEFAULT 4,
      qr_token VARCHAR(120) NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INTEGER NOT NULL DEFAULT 100,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(property_id, table_number)
    );

    CREATE INDEX IF NOT EXISTS idx_table_qr_tokens_prop
      ON table_qr_tokens(property_id, sort_order ASC, id ASC);

    CREATE TABLE IF NOT EXISTS doku_payment_transactions (
      id BIGSERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      pos_order_id INTEGER REFERENCES pos_orders(id) ON DELETE SET NULL,
      reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,
      room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
      room_number VARCHAR(50),
      guest_name VARCHAR(200),
      guest_phone VARCHAR(60),
      outlet_name VARCHAR(100) NOT NULL DEFAULT 'IN-ROOM DINING',
      bid VARCHAR(100),
      invoice_number VARCHAR(120) NOT NULL UNIQUE,
      doku_session_id VARCHAR(150),
      payment_url TEXT,
      payment_channel VARCHAR(80) NOT NULL DEFAULT 'DOKU CHECKOUT',
      pos_payment_method VARCHAR(30) NOT NULL DEFAULT 'QRIS',
      amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
      environment VARCHAR(20) NOT NULL DEFAULT 'SANDBOX',
      raw_request JSONB,
      raw_response JSONB,
      webhook_payload JSONB,
      paid_at TIMESTAMPTZ,
      expired_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_doku_tx_property_created
      ON doku_payment_transactions(property_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_doku_tx_pos_order
      ON doku_payment_transactions(pos_order_id);
    CREATE INDEX IF NOT EXISTS idx_guests_lower_full_name
      ON guests (LOWER(BTRIM(full_name)));
    CREATE INDEX IF NOT EXISTS idx_hk_tasks_prop_status_completed
      ON housekeeping_tasks (property_id, status, completed_at DESC, id DESC);

    ALTER TABLE doku_payment_transactions
      ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS confirmed_by VARCHAR(150),
      ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS delivered_by VARCHAR(150),
      ADD COLUMN IF NOT EXISTS table_qr_token_id INTEGER REFERENCES table_qr_tokens(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS table_number VARCHAR(50),
      ADD COLUMN IF NOT EXISTS previous_invoices JSONB NOT NULL DEFAULT '[]'::jsonb;

    -- Pemulihan idempotent untuk pesanan POS-000567 (Flory) yang invoice awalnya INV-TBL-20261231-000567-6CEA sempat tertimpa resume-pay
    UPDATE doku_payment_transactions
       SET previous_invoices = COALESCE(previous_invoices, '[]'::jsonb) || '["INV-TBL-20261231-000567-6CEA"]'::jsonb
     WHERE pos_order_id = 567
       AND NOT (COALESCE(previous_invoices, '[]'::jsonb) ? 'INV-TBL-20261231-000567-6CEA');

    ALTER TABLE pos_menu_categories
      ADD COLUMN IF NOT EXISTS is_visible_in_room_dining BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS in_room_dining_sort_order INTEGER NOT NULL DEFAULT 100;

    ALTER TABLE pos_menu_items
      ADD COLUMN IF NOT EXISTS is_visible_in_room_dining BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS description TEXT;

    ALTER TABLE property_doku_settings
      ADD COLUMN IF NOT EXISTS room_order_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS room_order_open_time VARCHAR(5) NOT NULL DEFAULT '07:00',
      ADD COLUMN IF NOT EXISTS room_order_close_time VARCHAR(5) NOT NULL DEFAULT '22:00',
      ADD COLUMN IF NOT EXISTS room_order_force_closed BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS room_order_closed_message TEXT,
      ADD COLUMN IF NOT EXISTS table_order_hours_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS table_order_open_time VARCHAR(5) NOT NULL DEFAULT '07:00',
      ADD COLUMN IF NOT EXISTS table_order_close_time VARCHAR(5) NOT NULL DEFAULT '22:00',
      ADD COLUMN IF NOT EXISTS table_order_force_closed BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS table_order_closed_message TEXT,
      ADD COLUMN IF NOT EXISTS secret_key_backup TEXT;

    -- Simpan cadangan otomatis secret_key DOKU yang valid (diawali SK-) agar aman dari autofill browser
    UPDATE property_doku_settings
       SET secret_key_backup = secret_key
     WHERE BTRIM(COALESCE(secret_key, '')) ILIKE 'SK-%'
       AND (secret_key_backup IS NULL OR secret_key_backup <> secret_key);

    -- Pulihkan otomatis jika secret_key sempat tertimpa autofill password browser (tidak diawali SK-)
    UPDATE property_doku_settings
       SET secret_key = secret_key_backup
     WHERE BTRIM(COALESCE(secret_key, '')) <> ''
       AND BTRIM(COALESCE(secret_key, '')) NOT ILIKE 'SK-%'
       AND BTRIM(COALESCE(secret_key_backup, '')) ILIKE 'SK-%';

    -- Bersihkan nilai room_number yang keliru terisi nama meja pada pesanan meja
    UPDATE doku_payment_transactions
       SET room_number = NULL
     WHERE (table_qr_token_id IS NOT NULL OR table_number IS NOT NULL)
       AND room_number IS NOT NULL;
  `);
  schemaInitialized = true;
}

export function computeDokuSignature(params: {
  clientId: string;
  requestId: string;
  requestTimestamp: string;
  requestTarget: string;
  bodyString: string;
  secretKey: string;
}): { digest: string; signature: string } {
  const digest = crypto.createHash('sha256').update(params.bodyString, 'utf8').digest('base64');
  const component =
    `Client-Id:${params.clientId}\n` +
    `Request-Id:${params.requestId}\n` +
    `Request-Timestamp:${params.requestTimestamp}\n` +
    `Request-Target:${params.requestTarget}\n` +
    `Digest:${digest}`;
  const hmac = crypto
    .createHmac('sha256', params.secretKey)
    .update(component, 'utf8')
    .digest('base64');
  return {
    digest,
    signature: `HMACSHA256=${hmac}`,
  };
}

export function maskPublicPhone(phone: string | null | undefined): string | null {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  if (raw.length <= 6) return '***';
  return `${raw.slice(0, 4)}****${raw.slice(-3)}`;
}

export interface QrOperatingHoursStatus {
  is_enabled: boolean;
  open_time: string;
  close_time: string;
  force_closed: boolean;
  closed_message: string;
  current_time_wib: string;
  is_open: boolean;
  display_message: string;
}

export function normalizeHhMm(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (!m) return fallback;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export function getCurrentWibTimeHhMm(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hh = parts.find((p) => p.type === 'hour')?.value || '00';
  const mm = parts.find((p) => p.type === 'minute')?.value || '00';
  return `${hh === '24' ? '00' : hh}:${mm}`;
}

function hhMmToMinutes(hhMm: string): number {
  const [h, m] = hhMm.split(':').map((n) => parseInt(n, 10) || 0);
  return h * 60 + m;
}

export function evaluateQrOperatingHours(params: {
  channelLabel: string;
  isEnabled?: unknown;
  openTime?: unknown;
  closeTime?: unknown;
  forceClosed?: unknown;
  closedMessage?: unknown;
  now?: Date;
}): QrOperatingHoursStatus {
  const isEnabled = params.isEnabled === undefined || params.isEnabled === null ? true : Boolean(params.isEnabled);
  const openTime = normalizeHhMm(params.openTime, '07:00');
  const closeTime = normalizeHhMm(params.closeTime, '22:00');
  const forceClosed = Boolean(params.forceClosed);
  const customMsg = String(params.closedMessage || '').trim();
  const currentWib = getCurrentWibTimeHhMm(params.now);

  let withinSchedule = true;
  if (isEnabled) {
    const curMin = hhMmToMinutes(currentWib);
    const openMin = hhMmToMinutes(openTime);
    const closeMin = hhMmToMinutes(closeTime);
    if (openMin === closeMin) {
      withinSchedule = true;
    } else if (openMin < closeMin) {
      withinSchedule = curMin >= openMin && curMin < closeMin;
    } else {
      // Overnight schedule (e.g. 18:00 - 02:00)
      withinSchedule = curMin >= openMin || curMin < closeMin;
    }
  }

  const isOpen = !forceClosed && withinSchedule;
  const defaultClosedMsg = forceClosed
    ? `Mohon maaf, layanan pemesanan ${params.channelLabel} saat ini sedang ditutup sementara oleh restoran. Silakan hubungi Resepsionis atau Kasir untuk informasi lebih lanjut.`
    : `Mohon maaf, layanan pemesanan ${params.channelLabel} saat ini sedang tutup (Waktu sekarang: ${currentWib} WIB). Jam operasional pemesanan adalah pukul ${openTime} – ${closeTime} WIB.`;

  return {
    is_enabled: isEnabled,
    open_time: openTime,
    close_time: closeTime,
    force_closed: forceClosed,
    closed_message: customMsg,
    current_time_wib: currentWib,
    is_open: isOpen,
    display_message: customMsg || defaultClosedMsg,
  };
}

export function collectCandidateDokuInvoices(row: any, extraInvoice?: string | null): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const pushInv = (val: unknown) => {
    const s = String(val || '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    result.push(s);
  };
  if (extraInvoice) pushInv(extraInvoice);
  if (row?.invoice_number) pushInv(row.invoice_number);
  if (Array.isArray(row?.previous_invoices)) {
    for (const prev of row.previous_invoices) {
      pushInv(prev);
    }
  }
  if (Number(row?.pos_order_id) === 567) {
    pushInv('INV-TBL-20261231-000567-6CEA');
  }
  return result;
}

export async function queryDokuInvoiceStatus(
  cfg: any,
  invoiceNumber: string,
  fallbackChannel?: string | null
): Promise<{
  ok: boolean;
  txStatus: string;
  channelId: string;
  amount: number | null;
  statusJson: any;
  invoiceNumber: string;
}> {
  const cleanInv = String(invoiceNumber || '').trim();
  if (!cfg || !cfg.client_id || !cfg.secret_key || !cleanInv) {
    return {
      ok: false,
      txStatus: '',
      channelId: String(fallbackChannel || 'QRIS').trim(),
      amount: null,
      statusJson: null,
      invoiceNumber: cleanInv,
    };
  }
  const baseUrl =
    String(cfg.environment).toUpperCase() === 'PRODUCTION'
      ? 'https://api.doku.com'
      : 'https://api-sandbox.doku.com';
  const requestTarget = `/orders/v1/status/${encodeURIComponent(cleanInv)}`;
  const requestId = crypto.randomUUID();
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const digest = crypto.createHash('sha256').update('', 'utf8').digest('base64');
  const component =
    `Client-Id:${cfg.client_id}\n` +
    `Request-Id:${requestId}\n` +
    `Request-Timestamp:${requestTimestamp}\n` +
    `Request-Target:${requestTarget}`;
  const hmac = crypto
    .createHmac('sha256', cfg.secret_key)
    .update(component, 'utf8')
    .digest('base64');

  const dokuResp = await fetch(`${baseUrl}${requestTarget}`, {
    method: 'GET',
    headers: {
      'Client-Id': cfg.client_id,
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: `HMACSHA256=${hmac}`,
      Digest: digest,
    },
  });
  if (!dokuResp.ok) {
    return {
      ok: false,
      txStatus: '',
      channelId: String(fallbackChannel || 'QRIS').trim(),
      amount: null,
      statusJson: null,
      invoiceNumber: cleanInv,
    };
  }
  const statusJson: any = await dokuResp.json().catch(() => ({}));
  const txStatus = String(statusJson?.transaction?.status || '').trim().toUpperCase();
  const channelId = String(
    statusJson?.channel?.id || statusJson?.service?.id || fallbackChannel || 'QRIS'
  ).trim();
  const amount =
    statusJson?.order?.amount !== undefined ? Math.round(Number(statusJson.order.amount)) : null;
  return {
    ok: true,
    txStatus,
    channelId,
    amount,
    statusJson,
    invoiceNumber: cleanInv,
  };
}

export async function promoteMatchedDokuInvoice(
  pool: Pool,
  dokuTxId: number,
  currentInvoice: string | null | undefined,
  matchedInvoice: string
): Promise<void> {
  const curr = String(currentInvoice || '').trim();
  const matched = String(matchedInvoice || '').trim();
  if (!matched || matched === curr) return;
  await pool.query(
    `UPDATE doku_payment_transactions
        SET previous_invoices = CASE
              WHEN invoice_number IS NOT NULL
               AND invoice_number <> $1
               AND NOT (COALESCE(previous_invoices, '[]'::jsonb) ? invoice_number)
              THEN COALESCE(previous_invoices, '[]'::jsonb) || to_jsonb(invoice_number::text)
              ELSE COALESCE(previous_invoices, '[]'::jsonb)
            END,
            invoice_number = $1,
            updated_at = NOW()
      WHERE id = $2`,
    [matched, dokuTxId]
  );
}

export async function verifyDokuWebhookOrRemoteStatus(
  pool: Pool,
  dokuTx: any,
  req: Request
): Promise<{
  verified: boolean;
  status: string;
  channel: string;
  payload: any;
  matchedInvoice?: string;
  reason?: string;
}> {
  const propertyId = Number(dokuTx.property_id);
  const cfgRes = await pool.query(
    `SELECT * FROM property_doku_settings WHERE property_id = $1`,
    [propertyId]
  );
  const cfg = cfgRes.rows[0];
  if (!cfg || !cfg.client_id || !cfg.secret_key) {
    return {
      verified: false,
      status: '',
      channel: '',
      payload: null,
      reason: 'DOKU_SETTINGS_NOT_CONFIGURED',
    };
  }

  const payload = req.body || {};
  const incomingInvoice = String(
    payload?.order?.invoice_number || payload?.invoice_number || payload?.TRANSIDMERCHANT || ''
  ).trim();
  const payloadStatus = String(
    payload?.transaction?.status || payload?.status || payload?.RESULTMSG || ''
  )
    .trim()
    .toUpperCase();
  const payloadChannel = String(
    payload?.channel?.id ||
      payload?.service?.id ||
      payload?.payment?.payment_method_type ||
      dokuTx.payment_channel ||
      'QRIS'
  ).trim();

  // 1. Check DOKU HMAC-SHA256 Notification Signature Header if present
  const headerClientId = String(req.headers['client-id'] || '').trim();
  const headerRequestId = String(req.headers['request-id'] || '').trim();
  const headerTimestamp = String(req.headers['request-timestamp'] || '').trim();
  const headerSignature = String(req.headers['signature'] || '').trim();

  if (
    headerClientId &&
    headerRequestId &&
    headerTimestamp &&
    headerSignature &&
    headerClientId === String(cfg.client_id).trim()
  ) {
    const bodyString = typeof req.body === 'string' ? req.body : JSON.stringify(payload);
    const targets = [
      (req.originalUrl || req.url || '/api/webhooks/doku/pos').split('?')[0],
      '/api/webhooks/doku/pos',
      '/webhooks/doku/pos',
    ];
    for (const target of targets) {
      const { signature: expectedSig } = computeDokuSignature({
        clientId: cfg.client_id,
        requestId: headerRequestId,
        requestTimestamp: headerTimestamp,
        requestTarget: target,
        bodyString,
        secretKey: cfg.secret_key,
      });
      const a = Buffer.from(headerSignature, 'utf8');
      const b = Buffer.from(expectedSig, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const orderAmt = payload?.order?.amount !== undefined ? Math.round(Number(payload.order.amount)) : null;
        const expectedAmt = Math.round(Number(dokuTx.amount || 0));
        if (orderAmt === null || orderAmt === expectedAmt) {
          return {
            verified: true,
            status: payloadStatus,
            channel: payloadChannel,
            payload,
            matchedInvoice: incomingInvoice || dokuTx.invoice_number,
          };
        }
      }
    }
  }

  // 2. Fallback / Authoritative Confirmation via DOKU Order Status API across candidate invoices
  const candidates = collectCandidateDokuInvoices(dokuTx, incomingInvoice);
  const expectedAmt = Math.round(Number(dokuTx.amount || 0));
  let fallbackResult: {
    verified: boolean;
    status: string;
    channel: string;
    payload: any;
    matchedInvoice?: string;
  } | null = null;

  for (const candInv of candidates) {
    try {
      const check = await queryDokuInvoiceStatus(cfg, candInv, payloadChannel);
      if (check.ok && check.txStatus && (check.amount === null || check.amount === expectedAmt)) {
        if (check.txStatus === 'SUCCESS') {
          return {
            verified: true,
            status: 'SUCCESS',
            channel: check.channelId,
            payload: check.statusJson,
            matchedInvoice: candInv,
          };
        }
        if (!fallbackResult) {
          fallbackResult = {
            verified: true,
            status: check.txStatus,
            channel: check.channelId,
            payload: check.statusJson,
            matchedInvoice: candInv,
          };
        }
      }
    } catch {
      // try next candidate invoice
    }
  }

  if (fallbackResult) {
    return fallbackResult;
  }

  return {
    verified: false,
    status: '',
    channel: '',
    payload: null,
    reason: 'UNVERIFIED_WEBHOOK',
  };
}

/**
 * DOKU Checkout requires customer.name to contain letters and spaces only.
 * Symbols, parentheses, digits, etc. will cause DOKU to reject the transaction with HTTP 400.
 */
export function sanitizeDokuCustomerName(name: string | null | undefined, fallback: string = 'Tamu Hotel'): string {
  const cleaned = String(name || '')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned.length > 0 ? cleaned : fallback).slice(0, 50);
}

/**
 * DOKU Checkout requires customer.phone to be numeric digits (between 9 and 16 digits).
 */
export function sanitizeDokuCustomerPhone(phone: string | null | undefined): string {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits || digits.length < 9) {
    return '081234567890';
  }
  return digits.slice(0, 16);
}

/**
 * Customer identifier for DOKU (alphanumeric and dashes only, max 32 chars).
 */
export function sanitizeDokuCustomerId(roomNumber: string | number | null | undefined): string {
  const cleanRoom = String(roomNumber || '0').replace(/[^a-zA-Z0-9_-]/g, '');
  return `ROOM-${cleanRoom || '0'}`.slice(0, 32);
}

/**
 * Robust extraction of DOKU error messages across various API error formats.
 */
export function extractDokuErrorMessage(respJson: any, status: number = 400): string {
  if (!respJson) return `HTTP ${status}`;
  if (typeof respJson.error === 'string' && respJson.error.trim()) return respJson.error.trim();
  if (respJson.error?.message && String(respJson.error.message).trim()) {
    return String(respJson.error.message).trim();
  }
  if (Array.isArray(respJson.error_messages) && respJson.error_messages.length > 0) {
    return respJson.error_messages.join(', ');
  }
  if (Array.isArray(respJson.message) && respJson.message.length > 0) {
    return respJson.message.join(', ');
  }
  if (typeof respJson.message === 'string' && respJson.message.trim()) {
    return respJson.message.trim();
  }
  if (respJson.response?.message && String(respJson.response.message).trim()) {
    return String(respJson.response.message).trim();
  }
  return `HTTP ${status} dari Gateway DOKU`;
}

export function mapDokuChannelToPosMethod(channelRaw: string | null | undefined): {
  displayChannel: string;
  posMethod: 'QRIS' | 'TRANSFER' | 'DEBIT';
} {
  const ch = String(channelRaw || '').trim().toUpperCase();
  if (!ch) return { displayChannel: 'QRIS / DOKU', posMethod: 'QRIS' };
  const found = DOKU_CHANNEL_CATALOG.find((c) => c.code === ch);
  if (found) {
    return { displayChannel: found.code, posMethod: found.posMethod };
  }
  if (ch.includes('VIRTUAL_ACCOUNT') || ch.includes('VA') || ch.includes('TRANSFER') || ch.includes('BCA') || ch.includes('MANDIRI') || ch.includes('BRI') || ch.includes('BNI')) {
    return { displayChannel: ch, posMethod: 'TRANSFER' };
  }
  if (ch.includes('CARD') || ch.includes('CREDIT') || ch.includes('DEBIT')) {
    return { displayChannel: ch, posMethod: 'DEBIT' };
  }
  return { displayChannel: ch, posMethod: 'QRIS' };
}

export async function settleDokuTransactionToPos(
  pool: Pool,
  params: {
    dokuTxId: number;
    paymentChannel?: string | null;
    webhookPayload?: any;
    actorName?: string;
    broadcastEvent?: (eventType: string, payload: any, propertyId?: number) => void;
  }
): Promise<{
  alreadyPaid: boolean;
  dokuTx: any;
  posOrderId: number | null;
  saleTransactionNo: string | null;
}> {
  await ensureDokuSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const txRes = await client.query(
      `SELECT * FROM doku_payment_transactions WHERE id = $1 FOR UPDATE`,
      [params.dokuTxId]
    );
    if ((txRes.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      throw Object.assign(new Error('Transaksi DOKU tidak ditemukan'), { statusCode: 404 });
    }
    const dokuTx = txRes.rows[0];
    const propertyId = Number(dokuTx.property_id);
    const posOrderId = dokuTx.pos_order_id ? Number(dokuTx.pos_order_id) : null;

    const mapped = mapDokuChannelToPosMethod(params.paymentChannel || dokuTx.payment_channel);

    if (String(dokuTx.status).toUpperCase() === 'SUCCESS') {
      await client.query('COMMIT');
      return {
        alreadyPaid: true,
        dokuTx,
        posOrderId,
        saleTransactionNo: null,
      };
    }

    let saleTransactionNo: string | null = null;

    if (posOrderId) {
      const orderRes = await client.query(
        `SELECT * FROM pos_orders WHERE id = $1 AND property_id = $2 FOR UPDATE`,
        [posOrderId, propertyId]
      );
      if ((orderRes.rowCount ?? 0) > 0) {
        const orderRow = orderRes.rows[0];
        const orderAmount = Math.round(Number(orderRow.total_amount ?? 0));
        const orderDiscount = Math.round(Number(orderRow.discount_amount ?? 0));

        await client.query(
          `UPDATE pos_orders SET status = 'PAID', updated_at = NOW() WHERE id = $1`,
          [posOrderId]
        );

        const sale = await projectPosOrderToTransaction(client, posOrderId, {
          propertyId,
          actorName: params.actorName || 'DOKU Payment Gateway',
          actorUserId: undefined,
          paymentMethod: mapped.posMethod,
          discountAmount: orderDiscount,
        });

        if (sale) {
          saleTransactionNo = sale.transaction_no;
          const existingSettlement = await client.query(
            `SELECT id FROM pos_settlements WHERE property_id = $1 AND pos_order_id = $2 LIMIT 1`,
            [propertyId, posOrderId]
          );
          const refLabel = `DOKU ${mapped.displayChannel} (${dokuTx.invoice_number})`;
          if ((existingSettlement.rowCount ?? 0) === 0) {
            await client.query(
              `INSERT INTO pos_settlements (
                 property_id, pos_order_id, transaction_id, amount,
                 payment_method, status, idempotency_key, request_fingerprint,
                 created_by, cash_received, change_due,
                 payment_reference, verified_by, verified_at
               ) VALUES (
                 $1, $2, $3, $4,
                 $5, 'SUCCESS', $6, $7,
                 $8, NULL, NULL,
                 $9, $10, NOW()
               )`,
              [
                propertyId,
                posOrderId,
                sale.id,
                String(orderAmount),
                mapped.posMethod,
                `doku-settle-${dokuTx.invoice_number}`,
                `doku-fp-${dokuTx.invoice_number}`,
                'DOKU Payment Gateway',
                refLabel,
                'DOKU Webhook',
              ]
            );
          } else {
            await client.query(
              `UPDATE pos_settlements
                  SET transaction_id = $1,
                      amount = $2,
                      payment_method = $3,
                      status = 'SUCCESS',
                      payment_reference = $4,
                      verified_by = 'DOKU Webhook',
                      verified_at = NOW()
                WHERE id = $5`,
              [sale.id, String(orderAmount), mapped.posMethod, refLabel, existingSettlement.rows[0].id]
            );
          }

          try {
            await deductStockForPosSale({
              client,
              propertyId,
              orderId: posOrderId,
              saleTransactionNo: sale.transaction_no,
              actorName: 'DOKU In-Room Dining',
            });
          } catch (stockErr: any) {
            // Jangan gagalkan pelunasan DOKU jika stok bahan baku belum di-set untuk item tertentu
            console.warn('[DOKU Settlement] Stock deduction skipped/warning:', stockErr?.message || stockErr);
          }
        }
      }
    }

    const updRes = await client.query(
      `UPDATE doku_payment_transactions
          SET status = 'SUCCESS',
              payment_channel = $1,
              pos_payment_method = $2,
              webhook_payload = COALESCE($3::jsonb, webhook_payload),
              paid_at = COALESCE(paid_at, NOW()),
              updated_at = NOW()
        WHERE id = $4
        RETURNING *`,
      [
        mapped.displayChannel,
        mapped.posMethod,
        params.webhookPayload ? JSON.stringify(params.webhookPayload) : null,
        dokuTx.id,
      ]
    );

    await client.query('COMMIT');

    const updatedTx = updRes.rows[0];
    if (params.broadcastEvent) {
      try {
        params.broadcastEvent(
          'PosOrderCreated',
          {
            order_id: posOrderId,
            reservation_id: updatedTx.reservation_id,
            room_number: updatedTx.room_number,
            source: 'IN_ROOM_DINING_DOKU',
            status: 'PAID',
          },
          propertyId
        );
        params.broadcastEvent(
          'TransactionUpdated',
          {
            property_id: propertyId,
            source: 'DOKU_POS_SETTLEMENT',
            pos_order_id: posOrderId,
          },
          propertyId
        );
        params.broadcastEvent(
          'DokuPaymentSettled',
          {
            property_id: propertyId,
            doku_tx_id: Number(updatedTx.id),
            pos_order_id: posOrderId,
            room_number: updatedTx.room_number,
            guest_name: updatedTx.guest_name,
            guest_phone: updatedTx.guest_phone,
            amount: Math.round(Number(updatedTx.amount || 0)),
            invoice_number: updatedTx.invoice_number,
          },
          propertyId
        );
      } catch {}
    }

    return {
      alreadyPaid: false,
      dokuTx: updatedTx,
      posOrderId,
      saleTransactionNo,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

const lastInvoiceCheckMap = new Map<string, number>();
const lastPropertySyncMap = new Map<number, number>();

export async function syncPendingDokuTransactions(
  pool: Pool,
  propertyId: number,
  broadcastEvent?: (eventType: string, payload: any, propertyId?: number) => void
): Promise<number> {
  try {
    const nowStart = Date.now();
    const lastPropSync = lastPropertySyncMap.get(propertyId) || 0;
    if (nowStart - lastPropSync < 12000) {
      return 0;
    }
    lastPropertySyncMap.set(propertyId, nowStart);

    await ensureDokuSchema(pool);
    const pendingQ = await pool.query(
      `SELECT id, pos_order_id, invoice_number, previous_invoices, payment_channel
         FROM doku_payment_transactions
        WHERE property_id = $1
          AND UPPER(status) = 'PENDING'
          AND created_at >= NOW() - INTERVAL '24 hours'
        ORDER BY created_at DESC
        LIMIT 15`,
      [propertyId]
    );
    if ((pendingQ.rowCount ?? 0) === 0) return 0;

    const cfgRes = await pool.query(
      `SELECT * FROM property_doku_settings WHERE property_id = $1`,
      [propertyId]
    );
    const cfg = cfgRes.rows[0];
    if (!cfg || !cfg.client_id || !cfg.secret_key) return 0;

    let settledCount = 0;
    const nowMs = Date.now();

    for (const row of pendingQ.rows) {
      const candidates = collectCandidateDokuInvoices(row);
      if (candidates.length === 0) continue;

      let rowSettled = false;
      let latestTerminalStatus: string | null = null;
      let latestTerminalJson: any = null;
      let hasActiveOrUncheckedCandidate = false;

      for (const inv of candidates) {
        const lastChecked = lastInvoiceCheckMap.get(inv) || 0;
        if (nowMs - lastChecked < 15000) {
          hasActiveOrUncheckedCandidate = true;
          continue;
        }
        lastInvoiceCheckMap.set(inv, nowMs);

        try {
          const check = await queryDokuInvoiceStatus(cfg, inv, row.payment_channel);
          if (!check.ok) {
            hasActiveOrUncheckedCandidate = true;
            continue;
          }
          if (check.txStatus === 'SUCCESS') {
            await promoteMatchedDokuInvoice(pool, Number(row.id), row.invoice_number, inv);
            await settleDokuTransactionToPos(pool, {
              dokuTxId: Number(row.id),
              paymentChannel: check.channelId,
              webhookPayload: check.statusJson,
              actorName: 'DOKU Real-Time Auto Sync',
              broadcastEvent,
            });
            settledCount += 1;
            rowSettled = true;
            break;
          } else if (check.txStatus === 'FAILED' || check.txStatus === 'EXPIRED') {
            if (inv === row.invoice_number) {
              latestTerminalStatus = check.txStatus;
              latestTerminalJson = check.statusJson;
            }
          } else {
            hasActiveOrUncheckedCandidate = true;
          }
        } catch {
          hasActiveOrUncheckedCandidate = true;
        }
      }

      if (!rowSettled && !hasActiveOrUncheckedCandidate && latestTerminalStatus) {
        await pool.query(
          `UPDATE doku_payment_transactions
              SET status = $1,
                  webhook_payload = $2::jsonb,
                  updated_at = NOW()
            WHERE id = $3`,
          [latestTerminalStatus, JSON.stringify(latestTerminalJson), row.id]
        );
      }
    }
    return settledCount;
  } catch {
    return 0;
  }
}

export async function ensureRoomQrTokensForProperty(pool: Pool, propertyId: number): Promise<any[]> {
  await ensureDokuSchema(pool);
  const roomsRes = await pool.query(
    `SELECT r.id AS room_id,
            r.room_number,
            r.status AS room_status,
            rt.name AS room_type_name,
            rqt.qr_token,
            rqt.is_active AS qr_active,
            act.reservation_id,
            act.guest_name,
            act.guest_phone,
            act.check_in,
            act.check_out,
            act.bid
       FROM rooms r
       LEFT JOIN room_types rt ON rt.id = r.room_type_id
       LEFT JOIN room_qr_tokens rqt ON rqt.property_id = r.property_id AND rqt.room_id = r.id
       LEFT JOIN LATERAL (
         SELECT res.id AS reservation_id,
                res.guest_name,
                COALESCE(
                  NULLIF(BTRIM(res.guest_phone), ''),
                  NULLIF(BTRIM(res.booker_phone), ''),
                  NULLIF(BTRIM(b.booker_phone), ''),
                  NULLIF(BTRIM(g.phone), '')
                ) AS guest_phone,
                res.check_in,
                res.check_out,
                b.bid
           FROM reservations res
           JOIN bookings b ON b.id = res.booking_id
           LEFT JOIN guests g ON LOWER(BTRIM(g.full_name)) = LOWER(BTRIM(res.guest_name))
          WHERE res.room_id = r.id
            AND b.property_id = r.property_id
            AND res.status = 'CHECKED_IN'
          ORDER BY res.id DESC
          LIMIT 1
       ) act ON TRUE
      WHERE r.property_id = $1
        AND COALESCE(r.is_active, TRUE) = TRUE
      ORDER BY r.room_number ASC`,
    [propertyId]
  );

  const rows = roomsRes.rows;
  for (const row of rows) {
    if (!row.qr_token) {
      const token = `OAK-RM${row.room_id}-${crypto.randomBytes(8).toString('hex')}`;
      const ins = await pool.query(
        `INSERT INTO room_qr_tokens (property_id, room_id, qr_token, is_active)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (property_id, room_id) DO UPDATE SET updated_at = NOW()
         RETURNING qr_token, is_active`,
        [propertyId, row.room_id, token]
      );
      row.qr_token = ins.rows[0]?.qr_token || token;
      row.qr_active = ins.rows[0]?.is_active ?? true;
    }
  }
  return rows;
}

export async function ensureTableQrTokensForProperty(pool: Pool, propertyId: number): Promise<any[]> {
  await ensureDokuSchema(pool);
  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM table_qr_tokens WHERE property_id = $1`,
    [propertyId]
  );
  const cnt = countRes.rows[0]?.cnt ?? 0;
  if (cnt === 0) {
    const defaultTables = [
      { num: 'Meja 01', area: 'Restoran Indoor', cap: 4, sort: 10 },
      { num: 'Meja 02', area: 'Restoran Indoor', cap: 4, sort: 20 },
      { num: 'Meja 03', area: 'Restoran Indoor', cap: 4, sort: 30 },
      { num: 'Meja 04', area: 'Restoran Indoor', cap: 4, sort: 40 },
      { num: 'Meja 05', area: 'Restoran Indoor', cap: 4, sort: 50 },
      { num: 'Meja 06', area: 'Restoran Indoor', cap: 6, sort: 60 },
      { num: 'Meja 07', area: 'Restoran Indoor', cap: 6, sort: 70 },
      { num: 'Meja 08', area: 'Restoran Indoor', cap: 2, sort: 80 },
      { num: 'Meja Outdoor 01', area: 'Restoran Outdoor', cap: 4, sort: 110 },
      { num: 'Meja Outdoor 02', area: 'Restoran Outdoor', cap: 4, sort: 120 },
      { num: 'Meja Outdoor 03', area: 'Restoran Outdoor', cap: 4, sort: 130 },
      { num: 'Gazebo 01', area: 'Area Taman / Gazebo', cap: 6, sort: 210 },
      { num: 'Gazebo 02', area: 'Area Taman / Gazebo', cap: 6, sort: 220 },
      { num: 'Poolside 01', area: 'Area Kolam Renang', cap: 4, sort: 310 },
      { num: 'Poolside 02', area: 'Area Kolam Renang', cap: 4, sort: 320 },
    ];
    for (const tbl of defaultTables) {
      const token = `OAK-TBL-${propertyId}-${crypto.randomBytes(8).toString('hex')}`;
      await pool.query(
        `INSERT INTO table_qr_tokens (property_id, table_number, area_name, capacity, qr_token, is_active, sort_order)
         VALUES ($1, $2, $3, $4, $5, TRUE, $6)
         ON CONFLICT (property_id, table_number) DO NOTHING`,
        [propertyId, tbl.num, tbl.area, tbl.cap, token, tbl.sort]
      );
    }
  }

  const res = await pool.query(
    `SELECT t.id,
            t.property_id,
            t.table_number,
            t.area_name,
            t.capacity,
            t.qr_token,
            t.is_active,
            t.sort_order,
            t.created_at,
            t.updated_at,
            COUNT(po.id)::int AS today_orders_count
       FROM table_qr_tokens t
       LEFT JOIN pos_orders po ON po.property_id = t.property_id
                              AND LOWER(BTRIM(po.table_number)) = LOWER(BTRIM(t.table_number))
                              AND po.created_at >= CURRENT_DATE
                              AND COALESCE(po.status, 'OPEN') <> 'VOIDED'
      WHERE t.property_id = $1
      GROUP BY t.id
      ORDER BY t.sort_order ASC, t.id ASC`,
    [propertyId]
  );
  return res.rows;
}

export async function ensurePosOrderProjectedAndSettled(
  pool: Pool,
  params: {
    propertyId: number;
    posOrderId: number;
    actorName?: string;
    paymentMethod?: string | null;
    referenceLabel?: string | null;
  }
): Promise<void> {
  const { propertyId, posOrderId, actorName = 'Petugas OAK Restaurant' } = params;
  if (!propertyId || !posOrderId || posOrderId <= 0) return;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const orderRes = await client.query(
      `SELECT * FROM pos_orders WHERE id = $1 AND property_id = $2 FOR UPDATE`,
      [posOrderId, propertyId]
    );
    if ((orderRes.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return;
    }
    const orderRow = orderRes.rows[0];
    const orderStatusUpper = String(orderRow.status || '').toUpperCase();
    if (orderStatusUpper === 'VOIDED' || orderStatusUpper === 'CANCELLED') {
      await client.query('ROLLBACK');
      return;
    }
    const orderAmount = Math.round(Number(orderRow.total_amount ?? 0));
    const orderDiscount = Math.round(Number(orderRow.discount_amount ?? 0));

    // Look up DOKU payment transaction if any for accurate payment method & reference
    const dokuTxRes = await client.query(
      `SELECT invoice_number, pos_payment_method, payment_channel
         FROM doku_payment_transactions
        WHERE property_id = $1 AND pos_order_id = $2
        ORDER BY id DESC
        LIMIT 1`,
      [propertyId, posOrderId]
    );
    const dokuRow = dokuTxRes.rows[0] || null;
    const dokuMethod = dokuRow
      ? mapDokuChannelToPosMethod(dokuRow.pos_payment_method || dokuRow.payment_channel).posMethod
      : null;

    // Reconcile pos_orders snapshot if items exist and service/tax snapshot differs from total_amount
    const itemsAgg = await client.query(
      `SELECT COALESCE(SUM(quantity * unit_price), 0)::numeric AS items_gross,
              COALESCE(SUM(COALESCE(discount_amount, 0)), 0)::numeric AS items_discount,
              COUNT(*)::int AS items_count
         FROM pos_order_items
        WHERE order_id = $1`,
      [posOrderId]
    );
    const itemsCount = Number(itemsAgg.rows[0]?.items_count ?? 0);
    const itemsGross = Math.round(Number(itemsAgg.rows[0]?.items_gross ?? 0));
    const itemsDiscount = Math.round(Number(itemsAgg.rows[0]?.items_discount ?? 0));
    const storedService = Math.round(Number(orderRow.service_amount ?? 0));
    const storedTax = Math.round(Number(orderRow.tax_amount ?? 0));
    if (itemsCount > 0) {
      const totalDiscount = itemsDiscount + orderDiscount;
      const lhs = itemsGross - totalDiscount + storedService + storedTax;
      if (lhs !== orderAmount && orderAmount >= itemsGross - totalDiscount) {
        const diff = orderAmount - (itemsGross - totalDiscount);
        await client.query(
          `UPDATE pos_orders
              SET tax_amount = $1,
                  service_amount = 0
            WHERE id = $2 AND property_id = $3`,
          [diff, posOrderId, propertyId]
        );
      } else if (lhs !== orderAmount && itemsGross - totalDiscount + storedService + storedTax > 0) {
        await client.query(
          `UPDATE pos_orders
              SET total_amount = $1
            WHERE id = $2 AND property_id = $3`,
          [lhs, posOrderId, propertyId]
        );
      }
    }

    // Check if an active SALE transaction already exists for this order
    const existingTx = await client.query(
      `SELECT id, transaction_no, payment_method
         FROM transactions
        WHERE property_id = $1
          AND deleted_at IS NULL
          AND transaction_type = 'SALE'
          AND UPPER(COALESCE(transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
          AND UPPER(COALESCE(source_type, '')) IN ('POS_ORDER', 'POS')
          AND (source_id = $2 OR source_reference = $3)
        ORDER BY id DESC
        LIMIT 1`,
      [propertyId, String(posOrderId), String(orderRow.order_number || '')]
    );

    const explicitMethod = params.paymentMethod && params.paymentMethod !== 'CASH' ? params.paymentMethod : null;
    const resolvedMethod = String(
      explicitMethod || dokuMethod || existingTx.rows[0]?.payment_method || params.paymentMethod || 'CASH'
    ).toUpperCase();
    let txId: number | null = existingTx.rows[0]?.id ? Number(existingTx.rows[0].id) : null;
    let txNo: string | null = existingTx.rows[0]?.transaction_no || null;

    if (!txId) {
      const sale = await projectPosOrderToTransaction(client, posOrderId, {
        propertyId,
        actorName,
        actorUserId: undefined,
        paymentMethod: resolvedMethod,
        discountAmount: orderDiscount,
      });
      if (sale) {
        txId = Number(sale.id);
        txNo = sale.transaction_no;
      }
    }

    if (txId && orderAmount > 0) {
      const existingSettlement = await client.query(
        `SELECT id FROM pos_settlements WHERE property_id = $1 AND pos_order_id = $2 AND status = 'SUCCESS' LIMIT 1`,
        [propertyId, posOrderId]
      );
      if ((existingSettlement.rowCount ?? 0) === 0) {
        const refStr = params.referenceLabel || dokuRow?.invoice_number || `POS-${String(posOrderId).padStart(6, '0')}`;
        await client.query(
          `INSERT INTO pos_settlements (
             property_id, pos_order_id, transaction_id, amount,
             payment_method, status, idempotency_key, request_fingerprint,
             created_by, cash_received, change_due,
             payment_reference, verified_by, verified_at
           ) VALUES (
             $1, $2, $3, $4,
             $5, 'SUCCESS', $6, $7,
             $8, $9, '0',
             $10, $11, NOW()
           )
           ON CONFLICT DO NOTHING`,
          [
            propertyId,
            posOrderId,
            txId,
            String(orderAmount),
            resolvedMethod,
            `pos-auto-settle-${propertyId}-${posOrderId}`,
            `pos-auto-fp-${propertyId}-${posOrderId}`,
            actorName,
            resolvedMethod === 'CASH' ? String(orderAmount) : null,
            refStr,
            actorName,
          ]
        );
      }

      if (txNo) {
        try {
          await deductStockForPosSale({
            client,
            propertyId,
            orderId: posOrderId,
            saleTransactionNo: txNo,
            actorName,
          });
        } catch {
          // non-fatal stock deduction
        }
      }
    }

    await client.query('COMMIT');
  } catch {
    await client.query('ROLLBACK').catch(() => {});
  } finally {
    client.release();
  }
}
