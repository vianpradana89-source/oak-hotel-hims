import type { Pool, PoolClient } from 'pg';
import { recalculateReservationFinancials } from '../stayCharges/stayChargesService';
import type {
  DuplicateCandidate,
  DuplicateCandidateCluster,
  DuplicateCheckInput,
  DuplicateCheckResult,
  Guest,
  GuestCrmSummary,
  GuestCreateInput,
  GuestLoyaltyLedgerEntry,
  GuestMergeInput,
  GuestMergeResult,
  GuestPosMinibarHistoryItem,
  GuestRole,
  GuestUpdateInput,
  GuestWithStats,
  LoyaltyCalculationPeriod,
  LoyaltyTierCode,
  MatchClassification,
  PropertyLoyaltySettings,
  PropertyLoyaltyTierConfig,
  ReservationGuest,
  ReservationGuestCreateInput,
  ReservationGuestUpdateInput,
  VipStatus
} from './guestTypes';

export const DEFAULT_TIERS_CONFIG: PropertyLoyaltyTierConfig[] = [
  { code: 'BRONZE', name: 'Bronze', min_spend: 0, discount_pct: 0 },
  { code: 'SILVER', name: 'Silver', min_spend: 500000, discount_pct: 2 },
  { code: 'GOLD', name: 'Gold', min_spend: 2500000, discount_pct: 5 },
  { code: 'PLATINUM', name: 'Platinum', min_spend: 5000000, discount_pct: 25 },
];

export const DEFAULT_WA_BIRTHDAY_MESSAGE =
  'Selamat ulang tahun {nama}! 🎉 Ada hadiah spesial dari {toko} untuk Anda.';
export const DEFAULT_WA_FOLLOWUP_MESSAGE =
  'Halo {nama}, apa kabar? Kami dari {toko} merindukan kunjungan Anda sejak {terakhir}. Dapatkan promo spesial untuk kunjungan berikutnya!';
export const DEFAULT_WA_DATABASE_MESSAGE =
  'Halo {nama}, terima kasih telah menjadi pelanggan setia {toko}. Hubungi kami untuk reservasi kamar atau promo terbaru!';
export const DEFAULT_WA_OTA_REVIEW_MESSAGE =
  'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang melalui {nama_ota}! 🙏😊\n\nJika berkenan, bantu kami untuk terus bertumbuh dengan memberikan ulasan positif Kakak di {nama_ota} yuk. Masukan dari Kak {nama} sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!';
export const DEFAULT_WA_DIRECT_REVIEW_MESSAGE =
  'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang! 🙏😊\n\nJika berkenan, bantu kami untuk terus bertumbuh dengan memberikan ulasan bintang 5 di Google Maps yuk: {google_review_link}\n\nMasukan dari Kak {nama} sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!';
export const DEFAULT_GOOGLE_REVIEW_LINK = 'https://maps.app.goo.gl/oaklawang';
export const DEFAULT_WA_CHECKIN_REMINDER_MESSAGE =
  'Halo Kak {nama}, kami menantikan kedatangan Kakak di OAK Lawang untuk reservasi #{booking_code} (Kamar: {kamar}) pada {tgl_checkin}. Jika butuh bantuan arah lokasi atau info check-in, hubungi kami ya!';
export const DEFAULT_WA_CHECKIN_WELCOME_MESSAGE =
  'Halo Kak {nama}, selamat datang di {hotel} dan selamat beristirahat di Kamar {kamar}! 😊\n\nJika Kakak membutuhkan bantuan atau keperluan tambahan selama menginap, silakan langsung balas pesan WhatsApp ini ya.\n\nUntuk pemesanan makanan & minuman, Kakak cukup scan QR Code di meja kamar atau langsung klik tautan menu berikut:\n👉 {link_menu_kamar}\n\nPesanan akan langsung kami siapkan dan diantar ke kamar Kakak. Terima kasih! 🙏';
export const DEFAULT_WA_NATAL_MESSAGE =
  'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Natal 🎄✨ Semoga damai, sukacita, dan kebahagiaan senantiasa menyertai Kakak beserta keluarga. Rayakan liburan akhir tahun bersama keluarga di {hotel} dengan promo spesial kami! Hubungi kami untuk reservasi kamar ya 😊';
export const DEFAULT_WA_LEBARAN_MESSAGE =
  'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Idul Fitri, Mohon Maaf Lahir dan Batin 🌙🙏 Semoga berkah dan kebahagiaan menyertai Kakak sekeluarga. Nikmati promo spesial libur Lebaran di {hotel}! Hubungi kami untuk info & reservasi kamar ya 😊';
export const DEFAULT_WA_NYEPI_MESSAGE =
  'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Nyepi, Tahun Baru Saka 🕉️🙏 Semoga kedamaian dan ketenteraman senantiasa menyertai Kakak sekeluarga. Dapatkan promo spesial menginap di {hotel} untuk liburan berikutnya!';
export const DEFAULT_WA_WAISAK_MESSAGE =
  'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Tri Suci Waisak ☸️🙏 Semoga semua makhluk hidup berbahagia dan damai sejahtera. Kami menantikan kunjungan Kakak berikutnya di {hotel} dengan promo spesial!';
export const DEFAULT_WA_IMLEK_MESSAGE =
  'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Tahun Baru Imlek — Gong Xi Fa Cai! 🏮✨ Semoga tahun baru membawa keberuntungan, kesehatan, dan kemakmuran bagi Kakak sekeluarga. Nikmati promo spesial Imlek di {hotel}!';

let crmTablesEnsured = false;
export async function ensureGuestCrmTables(pool: Pool | PoolClient): Promise<void> {
  if (crmTablesEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS guest_loyalty_ledger (
      id BIGSERIAL PRIMARY KEY,
      property_id INTEGER NOT NULL,
      guest_id BIGINT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
      entry_type VARCHAR(30) NOT NULL CHECK (entry_type IN ('BONUS', 'REDEEM', 'ADJUSTMENT')),
      points INTEGER NOT NULL,
      description TEXT NOT NULL,
      reference_no VARCHAR(100),
      created_by VARCHAR(120),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_guest_loyalty_ledger_prop_guest
      ON guest_loyalty_ledger(property_id, guest_id);

    CREATE TABLE IF NOT EXISTS property_loyalty_settings (
      property_id INTEGER PRIMARY KEY,
      points_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      spend_per_point NUMERIC(14,2) NOT NULL DEFAULT 10000,
      points_earned_per_unit INTEGER NOT NULL DEFAULT 1,
      points_per_visit INTEGER NOT NULL DEFAULT 1,
      point_value_idr NUMERIC(14,2) NOT NULL DEFAULT 350,
      min_redeem_points INTEGER NOT NULL DEFAULT 50,
      point_expiry_months INTEGER NOT NULL DEFAULT 12,
      silver_point_threshold INTEGER NOT NULL DEFAULT 1000,
      gold_point_threshold INTEGER NOT NULL DEFAULT 2000,
      platinum_point_threshold INTEGER NOT NULL DEFAULT 5000,
      tier_calculation_period VARCHAR(30) NOT NULL DEFAULT 'CUMULATIVE',
      tiers_config JSONB NOT NULL DEFAULT '[]'::jsonb,
      wa_birthday_message TEXT NOT NULL DEFAULT 'Selamat ulang tahun {nama}! 🎉 Ada hadiah spesial dari {toko} untuk Anda.',
      wa_followup_message TEXT NOT NULL DEFAULT 'Halo {nama}, apa kabar? Kami dari {toko} merindukan kunjungan Anda sejak {terakhir}. Dapatkan promo spesial untuk kunjungan berikutnya!',
      wa_database_message TEXT NOT NULL DEFAULT 'Halo {nama}, terima kasih telah menjadi pelanggan setia {toko}. Hubungi kami untuk reservasi kamar atau promo terbaru!',
      followup_threshold_days INTEGER NOT NULL DEFAULT 90,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_ota_review_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang melalui {nama_ota}! 🙏😊\n\nJika berkenan, bantu kami untuk terus bertumbuh dengan memberikan ulasan positif Kakak di {nama_ota} yuk. Masukan dari Kak {nama} sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_direct_review_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, terima kasih banyak ya sudah menginap di OAK Lawang! 🙏😊\n\nJika berkenan, bantu kami untuk terus bertumbuh dengan memberikan ulasan bintang 5 di Google Maps yuk: {google_review_link}\n\nMasukan dari Kak {nama} sangat berarti bagi kami. Terima kasih banyak, sehat selalu ya Kak!';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS google_review_link TEXT NOT NULL DEFAULT 'https://maps.app.goo.gl/oaklawang';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_checkin_reminder_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, kami menantikan kedatangan Kakak di OAK Lawang untuk reservasi #{booking_code} (Kamar: {kamar}) pada {tgl_checkin}. Jika butuh bantuan arah lokasi atau info check-in, hubungi kami ya!';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_gateway_provider VARCHAR(50) NOT NULL DEFAULT 'FONNTE';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_gateway_token TEXT NOT NULL DEFAULT '';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_auto_checkout_review_enabled BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_auto_checkin_welcome_enabled BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_checkin_welcome_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, selamat datang di {hotel} dan selamat beristirahat di Kamar {kamar}! 😊\n\nJika Kakak membutuhkan bantuan atau keperluan tambahan selama menginap, silakan langsung balas pesan WhatsApp ini ya.\n\nUntuk pemesanan makanan & minuman, Kakak cukup scan QR Code di meja kamar atau langsung klik tautan menu berikut:\n👉 {link_menu_kamar}\n\nPesanan akan langsung kami siapkan dan diantar ke kamar Kakak. Terima kasih! 🙏';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_natal_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Natal 🎄✨ Semoga damai, sukacita, dan kebahagiaan senantiasa menyertai Kakak beserta keluarga. Rayakan liburan akhir tahun bersama keluarga di {hotel} dengan promo spesial kami! Hubungi kami untuk reservasi kamar ya 😊';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_lebaran_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Idul Fitri, Mohon Maaf Lahir dan Batin 🌙🙏 Semoga berkah dan kebahagiaan menyertai Kakak sekeluarga. Nikmati promo spesial libur Lebaran di {hotel}! Hubungi kami untuk info & reservasi kamar ya 😊';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_nyepi_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Nyepi, Tahun Baru Saka 🕉️🙏 Semoga kedamaian dan ketenteraman senantiasa menyertai Kakak sekeluarga. Dapatkan promo spesial menginap di {hotel} untuk liburan berikutnya!';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_waisak_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Hari Raya Tri Suci Waisak ☸️🙏 Semoga semua makhluk hidup berbahagia dan damai sejahtera. Kami menantikan kunjungan Kakak berikutnya di {hotel} dengan promo spesial!';
    ALTER TABLE property_loyalty_settings ADD COLUMN IF NOT EXISTS wa_imlek_message TEXT NOT NULL DEFAULT 'Halo Kak {nama}, Keluarga Besar {hotel} mengucapkan Selamat Tahun Baru Imlek — Gong Xi Fa Cai! 🏮✨ Semoga tahun baru membawa keberuntungan, kesehatan, dan kemakmuran bagi Kakak sekeluarga. Nikmati promo spesial Imlek di {hotel}!';

    UPDATE guests g
    SET city = COALESCE(NULLIF(BTRIM(g.city), ''), r.name),
        province = COALESCE(NULLIF(BTRIM(g.province), ''), p.name)
    FROM regencies r
    LEFT JOIN provinces p ON p.bps_code = r.province_bps_code
    WHERE g.ktp_regency_id = r.id
      AND (NULLIF(BTRIM(g.city), '') IS NULL OR NULLIF(BTRIM(g.province), '') IS NULL);

    CREATE INDEX IF NOT EXISTS idx_reservation_guests_guest_res
      ON reservation_guests(guest_id, reservation_id);
    CREATE INDEX IF NOT EXISTS idx_reservation_guests_res_guest
      ON reservation_guests(reservation_id, guest_id);
    CREATE INDEX IF NOT EXISTS idx_guests_created_prop_updated
      ON guests(created_property_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_transactions_prop_sale_active
      ON transactions(property_id, transaction_type)
      WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_transactions_prop_guest_id
      ON transactions(property_id, guest_id);
  `);
  crmTablesEnsured = true;
}

export async function getPropertyLoyaltySettings(
  pool: Pool | PoolClient,
  propertyId: number
): Promise<PropertyLoyaltySettings> {
  await ensureGuestCrmTables(pool);
  const res = await pool.query(
    `SELECT * FROM property_loyalty_settings WHERE property_id = $1`,
    [propertyId]
  );
  if ((res.rowCount ?? 0) === 0) {
    return {
      property_id: propertyId,
      points_enabled: true,
      spend_per_point: 10000,
      points_earned_per_unit: 1,
      points_per_visit: 1,
      point_value_idr: 350,
      min_redeem_points: 50,
      point_expiry_months: 12,
      silver_point_threshold: 1000,
      gold_point_threshold: 2000,
      platinum_point_threshold: 5000,
      tier_calculation_period: 'CUMULATIVE',
      tiers_config: DEFAULT_TIERS_CONFIG,
      wa_birthday_message: DEFAULT_WA_BIRTHDAY_MESSAGE,
      wa_followup_message: DEFAULT_WA_FOLLOWUP_MESSAGE,
      wa_database_message: DEFAULT_WA_DATABASE_MESSAGE,
      wa_ota_review_message: DEFAULT_WA_OTA_REVIEW_MESSAGE,
      wa_direct_review_message: DEFAULT_WA_DIRECT_REVIEW_MESSAGE,
      google_review_link: DEFAULT_GOOGLE_REVIEW_LINK,
      wa_checkin_reminder_message: DEFAULT_WA_CHECKIN_REMINDER_MESSAGE,
      wa_gateway_provider: 'FONNTE',
      wa_gateway_token: '',
      wa_auto_checkout_review_enabled: false,
      wa_auto_checkin_welcome_enabled: false,
      wa_checkin_welcome_message: DEFAULT_WA_CHECKIN_WELCOME_MESSAGE,
      wa_natal_message: DEFAULT_WA_NATAL_MESSAGE,
      wa_lebaran_message: DEFAULT_WA_LEBARAN_MESSAGE,
      wa_nyepi_message: DEFAULT_WA_NYEPI_MESSAGE,
      wa_waisak_message: DEFAULT_WA_WAISAK_MESSAGE,
      wa_imlek_message: DEFAULT_WA_IMLEK_MESSAGE,
      followup_threshold_days: 90,
    };
  }
  const row = res.rows[0];
  const parsedTiers = Array.isArray(row.tiers_config) && row.tiers_config.length > 0
    ? row.tiers_config
    : DEFAULT_TIERS_CONFIG;
  return {
    property_id: Number(row.property_id),
    points_enabled: Boolean(row.points_enabled),
    spend_per_point: Math.max(1, Number(row.spend_per_point || 10000)),
    points_earned_per_unit: Math.max(0, Number(row.points_earned_per_unit ?? 1)),
    points_per_visit: Math.max(0, Number(row.points_per_visit ?? 1)),
    point_value_idr: Math.max(1, Number(row.point_value_idr || 350)),
    min_redeem_points: Math.max(1, Number(row.min_redeem_points || 50)),
    point_expiry_months: Math.max(1, Number(row.point_expiry_months || 12)),
    silver_point_threshold: Math.max(0, Number(row.silver_point_threshold ?? 1000)),
    gold_point_threshold: Math.max(0, Number(row.gold_point_threshold ?? 2000)),
    platinum_point_threshold: Math.max(0, Number(row.platinum_point_threshold ?? 5000)),
    tier_calculation_period: (['CUMULATIVE', 'MONTHLY', 'QUARTERLY', 'YEARLY'].includes(row.tier_calculation_period)
      ? row.tier_calculation_period
      : 'CUMULATIVE') as LoyaltyCalculationPeriod,
    tiers_config: parsedTiers,
    wa_birthday_message: String(row.wa_birthday_message || DEFAULT_WA_BIRTHDAY_MESSAGE),
    wa_followup_message: String(row.wa_followup_message || DEFAULT_WA_FOLLOWUP_MESSAGE),
    wa_database_message: String(row.wa_database_message || DEFAULT_WA_DATABASE_MESSAGE),
    wa_ota_review_message: String(row.wa_ota_review_message || DEFAULT_WA_OTA_REVIEW_MESSAGE),
    wa_direct_review_message: String(row.wa_direct_review_message || DEFAULT_WA_DIRECT_REVIEW_MESSAGE),
    google_review_link: String(row.google_review_link || DEFAULT_GOOGLE_REVIEW_LINK),
    wa_checkin_reminder_message: String(row.wa_checkin_reminder_message || DEFAULT_WA_CHECKIN_REMINDER_MESSAGE),
    wa_gateway_provider: row.wa_gateway_provider === 'META_API' ? 'META_API' : 'FONNTE',
    wa_gateway_token: String(row.wa_gateway_token || ''),
    wa_auto_checkout_review_enabled: Boolean(row.wa_auto_checkout_review_enabled),
    wa_auto_checkin_welcome_enabled: Boolean(row.wa_auto_checkin_welcome_enabled),
    wa_checkin_welcome_message: String(row.wa_checkin_welcome_message || DEFAULT_WA_CHECKIN_WELCOME_MESSAGE),
    wa_natal_message: String(row.wa_natal_message || DEFAULT_WA_NATAL_MESSAGE),
    wa_lebaran_message: String(row.wa_lebaran_message || DEFAULT_WA_LEBARAN_MESSAGE),
    wa_nyepi_message: String(row.wa_nyepi_message || DEFAULT_WA_NYEPI_MESSAGE),
    wa_waisak_message: String(row.wa_waisak_message || DEFAULT_WA_WAISAK_MESSAGE),
    wa_imlek_message: String(row.wa_imlek_message || DEFAULT_WA_IMLEK_MESSAGE),
    followup_threshold_days: Math.max(1, Number(row.followup_threshold_days || 90)),
    updated_at: row.updated_at,
  };
}

export async function updatePropertyLoyaltySettings(
  pool: Pool,
  propertyId: number,
  input: Partial<PropertyLoyaltySettings>,
  correlationId?: string,
  actorUserId?: number | null
): Promise<PropertyLoyaltySettings> {
  await assertPropertyExists(pool, propertyId);
  const current = await getPropertyLoyaltySettings(pool, propertyId);

  const next: PropertyLoyaltySettings = {
    property_id: propertyId,
    points_enabled: input.points_enabled !== undefined ? Boolean(input.points_enabled) : current.points_enabled,
    spend_per_point: input.spend_per_point !== undefined ? Math.max(1, Number(input.spend_per_point)) : current.spend_per_point,
    points_earned_per_unit: input.points_earned_per_unit !== undefined ? Math.max(0, Math.round(Number(input.points_earned_per_unit))) : current.points_earned_per_unit,
    points_per_visit: input.points_per_visit !== undefined ? Math.max(0, Math.round(Number(input.points_per_visit))) : current.points_per_visit,
    point_value_idr: input.point_value_idr !== undefined ? Math.max(1, Number(input.point_value_idr)) : current.point_value_idr,
    min_redeem_points: input.min_redeem_points !== undefined ? Math.max(1, Math.round(Number(input.min_redeem_points))) : current.min_redeem_points,
    point_expiry_months: input.point_expiry_months !== undefined ? Math.max(1, Math.round(Number(input.point_expiry_months))) : current.point_expiry_months,
    silver_point_threshold: input.silver_point_threshold !== undefined ? Math.max(0, Math.round(Number(input.silver_point_threshold))) : current.silver_point_threshold,
    gold_point_threshold: input.gold_point_threshold !== undefined ? Math.max(0, Math.round(Number(input.gold_point_threshold))) : current.gold_point_threshold,
    platinum_point_threshold: input.platinum_point_threshold !== undefined ? Math.max(0, Math.round(Number(input.platinum_point_threshold))) : current.platinum_point_threshold,
    tier_calculation_period: (input.tier_calculation_period && ['CUMULATIVE', 'MONTHLY', 'QUARTERLY', 'YEARLY'].includes(input.tier_calculation_period)
      ? input.tier_calculation_period
      : current.tier_calculation_period) as LoyaltyCalculationPeriod,
    tiers_config: Array.isArray(input.tiers_config) && input.tiers_config.length > 0
      ? input.tiers_config.map((t) => ({
          code: (['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'].includes(String(t.code).toUpperCase()) ? String(t.code).toUpperCase() : 'BRONZE') as LoyaltyTierCode,
          name: String(t.name || t.code || 'Bronze').trim(),
          min_spend: Math.max(0, Number(t.min_spend || 0)),
          discount_pct: Math.max(0, Math.min(100, Number(t.discount_pct || 0))),
        }))
      : current.tiers_config,
    wa_birthday_message: input.wa_birthday_message !== undefined ? String(input.wa_birthday_message) : current.wa_birthday_message,
    wa_followup_message: input.wa_followup_message !== undefined ? String(input.wa_followup_message) : current.wa_followup_message,
    wa_database_message: input.wa_database_message !== undefined ? String(input.wa_database_message) : current.wa_database_message,
    wa_ota_review_message: input.wa_ota_review_message !== undefined ? String(input.wa_ota_review_message) : (current.wa_ota_review_message || DEFAULT_WA_OTA_REVIEW_MESSAGE),
    wa_direct_review_message: input.wa_direct_review_message !== undefined ? String(input.wa_direct_review_message) : (current.wa_direct_review_message || DEFAULT_WA_DIRECT_REVIEW_MESSAGE),
    google_review_link: input.google_review_link !== undefined ? String(input.google_review_link) : (current.google_review_link || DEFAULT_GOOGLE_REVIEW_LINK),
    wa_checkin_reminder_message: input.wa_checkin_reminder_message !== undefined ? String(input.wa_checkin_reminder_message) : (current.wa_checkin_reminder_message || DEFAULT_WA_CHECKIN_REMINDER_MESSAGE),
    wa_gateway_provider: input.wa_gateway_provider === 'META_API' ? 'META_API' : 'FONNTE',
    wa_gateway_token: input.wa_gateway_token !== undefined ? String(input.wa_gateway_token).trim() : (current.wa_gateway_token || ''),
    wa_auto_checkout_review_enabled: input.wa_auto_checkout_review_enabled !== undefined ? Boolean(input.wa_auto_checkout_review_enabled) : Boolean(current.wa_auto_checkout_review_enabled),
    wa_auto_checkin_welcome_enabled: input.wa_auto_checkin_welcome_enabled !== undefined ? Boolean(input.wa_auto_checkin_welcome_enabled) : Boolean(current.wa_auto_checkin_welcome_enabled),
    wa_checkin_welcome_message: input.wa_checkin_welcome_message !== undefined ? String(input.wa_checkin_welcome_message) : (current.wa_checkin_welcome_message || DEFAULT_WA_CHECKIN_WELCOME_MESSAGE),
    wa_natal_message: input.wa_natal_message !== undefined ? String(input.wa_natal_message) : (current.wa_natal_message || DEFAULT_WA_NATAL_MESSAGE),
    wa_lebaran_message: input.wa_lebaran_message !== undefined ? String(input.wa_lebaran_message) : (current.wa_lebaran_message || DEFAULT_WA_LEBARAN_MESSAGE),
    wa_nyepi_message: input.wa_nyepi_message !== undefined ? String(input.wa_nyepi_message) : (current.wa_nyepi_message || DEFAULT_WA_NYEPI_MESSAGE),
    wa_waisak_message: input.wa_waisak_message !== undefined ? String(input.wa_waisak_message) : (current.wa_waisak_message || DEFAULT_WA_WAISAK_MESSAGE),
    wa_imlek_message: input.wa_imlek_message !== undefined ? String(input.wa_imlek_message) : (current.wa_imlek_message || DEFAULT_WA_IMLEK_MESSAGE),
    followup_threshold_days: input.followup_threshold_days !== undefined ? Math.max(1, Math.round(Number(input.followup_threshold_days))) : current.followup_threshold_days,
  };

  await pool.query(
    `INSERT INTO property_loyalty_settings (
       property_id, points_enabled, spend_per_point, points_earned_per_unit, points_per_visit,
       point_value_idr, min_redeem_points, point_expiry_months,
       silver_point_threshold, gold_point_threshold, platinum_point_threshold,
       tier_calculation_period, tiers_config,
       wa_birthday_message, wa_followup_message, wa_database_message,
       wa_ota_review_message, wa_direct_review_message, google_review_link,
       wa_checkin_reminder_message, wa_gateway_provider, wa_gateway_token, wa_auto_checkout_review_enabled,
       wa_auto_checkin_welcome_enabled, wa_checkin_welcome_message,
       wa_natal_message, wa_lebaran_message, wa_nyepi_message, wa_waisak_message, wa_imlek_message,
       followup_threshold_days, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8,
       $9, $10, $11,
       $12, $13::jsonb,
       $14, $15, $16,
       $17, $18, $19,
       $20, $21, $22, $23,
       $24, $25,
       $26, $27, $28, $29, $30,
       $31, CURRENT_TIMESTAMP
     )
     ON CONFLICT (property_id) DO UPDATE SET
       points_enabled = EXCLUDED.points_enabled,
       spend_per_point = EXCLUDED.spend_per_point,
       points_earned_per_unit = EXCLUDED.points_earned_per_unit,
       points_per_visit = EXCLUDED.points_per_visit,
       point_value_idr = EXCLUDED.point_value_idr,
       min_redeem_points = EXCLUDED.min_redeem_points,
       point_expiry_months = EXCLUDED.point_expiry_months,
       silver_point_threshold = EXCLUDED.silver_point_threshold,
       gold_point_threshold = EXCLUDED.gold_point_threshold,
       platinum_point_threshold = EXCLUDED.platinum_point_threshold,
       tier_calculation_period = EXCLUDED.tier_calculation_period,
       tiers_config = EXCLUDED.tiers_config,
       wa_birthday_message = EXCLUDED.wa_birthday_message,
       wa_followup_message = EXCLUDED.wa_followup_message,
       wa_database_message = EXCLUDED.wa_database_message,
       wa_ota_review_message = EXCLUDED.wa_ota_review_message,
       wa_direct_review_message = EXCLUDED.wa_direct_review_message,
       google_review_link = EXCLUDED.google_review_link,
       wa_checkin_reminder_message = EXCLUDED.wa_checkin_reminder_message,
       wa_gateway_provider = EXCLUDED.wa_gateway_provider,
       wa_gateway_token = EXCLUDED.wa_gateway_token,
       wa_auto_checkout_review_enabled = EXCLUDED.wa_auto_checkout_review_enabled,
       wa_auto_checkin_welcome_enabled = EXCLUDED.wa_auto_checkin_welcome_enabled,
       wa_checkin_welcome_message = EXCLUDED.wa_checkin_welcome_message,
       wa_natal_message = EXCLUDED.wa_natal_message,
       wa_lebaran_message = EXCLUDED.wa_lebaran_message,
       wa_nyepi_message = EXCLUDED.wa_nyepi_message,
       wa_waisak_message = EXCLUDED.wa_waisak_message,
       wa_imlek_message = EXCLUDED.wa_imlek_message,
       followup_threshold_days = EXCLUDED.followup_threshold_days,
       updated_at = CURRENT_TIMESTAMP`,
    [
      propertyId,
      next.points_enabled,
      next.spend_per_point,
      next.points_earned_per_unit,
      next.points_per_visit,
      next.point_value_idr,
      next.min_redeem_points,
      next.point_expiry_months,
      next.silver_point_threshold,
      next.gold_point_threshold,
      next.platinum_point_threshold,
      next.tier_calculation_period,
      JSON.stringify(next.tiers_config),
      next.wa_birthday_message,
      next.wa_followup_message,
      next.wa_database_message,
      next.wa_ota_review_message,
      next.wa_direct_review_message,
      next.google_review_link,
      next.wa_checkin_reminder_message,
      next.wa_gateway_provider,
      next.wa_gateway_token,
      next.wa_auto_checkout_review_enabled,
      next.wa_auto_checkin_welcome_enabled,
      next.wa_checkin_welcome_message,
      next.wa_natal_message,
      next.wa_lebaran_message,
      next.wa_nyepi_message,
      next.wa_waisak_message,
      next.wa_imlek_message,
      next.followup_threshold_days,
    ]
  );

  await writeGuestAudit(pool, {
    action: 'GUEST_LOYALTY',
    entity: 'GUEST',
    recordId: propertyId,
    newValue: next,
    propertyId,
    correlationId,
    actorUserId,
  });

  await syncGuestLoyaltyVipTiers(pool, propertyId, correlationId, actorUserId).catch(() => {});

  return getPropertyLoyaltySettings(pool, propertyId);
}

export function evaluateGuestLoyaltyMetrics(
  totalSpend: number,
  paidVisits: number,
  bonusPoints: number,
  redeemedPoints: number,
  _vipStatus: VipStatus,
  settings: PropertyLoyaltySettings
): {
  earned_points: number;
  loyalty_points: number;
  point_value_idr: number;
  loyalty_tier: LoyaltyTierCode;
  loyalty_tier_name: string;
  tier_discount_pct: number;
} {
  const spendPerPoint = Math.max(1, Number(settings.spend_per_point || 10000));
  const pointsPerUnit = Math.max(0, Number(settings.points_earned_per_unit ?? 1));
  const pointsPerVisit = Math.max(0, Number(settings.points_per_visit ?? 1));

  const earnedPoints = settings.points_enabled
    ? Math.floor(totalSpend / spendPerPoint) * pointsPerUnit + paidVisits * pointsPerVisit
    : 0;
  const loyaltyPoints = Math.max(0, earnedPoints + bonusPoints - redeemedPoints);
  const pointValueIdr = Math.round(loyaltyPoints * Number(settings.point_value_idr || 350));

  const tiers = Array.isArray(settings.tiers_config) && settings.tiers_config.length > 0
    ? settings.tiers_config
    : DEFAULT_TIERS_CONFIG;
  const tierMap = new Map<LoyaltyTierCode, PropertyLoyaltyTierConfig>();
  for (const t of tiers) {
    tierMap.set(t.code, t);
  }

  const bronzeCfg = tierMap.get('BRONZE') || { code: 'BRONZE', name: 'Bronze', min_spend: 0, discount_pct: 0 };
  const silverCfg = tierMap.get('SILVER') || { code: 'SILVER', name: 'Silver', min_spend: 500000, discount_pct: 2 };
  const goldCfg = tierMap.get('GOLD') || { code: 'GOLD', name: 'Gold', min_spend: 2500000, discount_pct: 5 };
  const platCfg = tierMap.get('PLATINUM') || { code: 'PLATINUM', name: 'Platinum', min_spend: 5000000, discount_pct: 25 };

  // Strictly follow the configured Loyalty Tier min_spend thresholds from Pengaturan Loyalty Tier
  let chosenTier: PropertyLoyaltyTierConfig = bronzeCfg;
  if (platCfg.min_spend > 0 && totalSpend >= platCfg.min_spend) {
    chosenTier = platCfg;
  } else if (goldCfg.min_spend > 0 && totalSpend >= goldCfg.min_spend) {
    chosenTier = goldCfg;
  } else if (silverCfg.min_spend > 0 && totalSpend >= silverCfg.min_spend) {
    chosenTier = silverCfg;
  }

  return {
    earned_points: earnedPoints,
    loyalty_points: loyaltyPoints,
    point_value_idr: pointValueIdr,
    loyalty_tier: chosenTier.code,
    loyalty_tier_name: chosenTier.name,
    tier_discount_pct: Number(chosenTier.discount_pct || 0),
  };
}

export function httpError(statusCode: number, code: string, message: string): Error & { statusCode: number; code: string } {
  const err = new Error(message) as Error & { statusCode: number; code: string };
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

export function parsePropertyId(value: unknown, fieldName = 'property_id'): number {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} is required`);
  }
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', `${fieldName} must be a positive integer`);
  }
  return id;
}

export async function assertPropertyExists(client: PoolClient | Pool, propertyId: number): Promise<void> {
  const res = await client.query('SELECT id, is_active FROM properties WHERE id = $1', [propertyId]);
  if ((res.rowCount ?? 0) === 0) {
    throw httpError(404, 'PROPERTY_NOT_FOUND', `property ${propertyId} not found`);
  }
}

export async function assertReservationBelongsToProperty(
  client: PoolClient | Pool,
  reservationId: number,
  propertyId: number
): Promise<{ reservation: any; booking: any }> {
  const res = await client.query(
    `SELECT r.*, b.property_id as booking_property_id
     FROM reservations r
     JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1`,
    [reservationId]
  );
  if ((res.rowCount ?? 0) === 0) {
    const orphanCheck = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
    if ((orphanCheck.rowCount ?? 0) === 0) {
      throw httpError(404, 'RESERVATION_NOT_FOUND', `reservation ${reservationId} not found`);
    }
    throw httpError(409, 'INVALID_RESERVATION_LINK', `reservation ${reservationId} is not linked to a booking`);
  }
  const row = res.rows[0];
  if (Number(row.booking_property_id) !== propertyId) {
    throw httpError(403, 'PROPERTY_MISMATCH', `reservation ${reservationId} does not belong to property ${propertyId}`);
  }
  return {
    reservation: row,
    booking: { id: row.booking_id, property_id: row.booking_property_id }
  };
}

export async function assertGuestBelongsToProperty(
  client: PoolClient | Pool,
  guestId: number,
  propertyId: number
): Promise<Guest> {
  const guestRes = await client.query('SELECT * FROM guests WHERE id = $1', [guestId]);
  if ((guestRes.rowCount ?? 0) === 0) {
    throw httpError(404, 'GUEST_NOT_FOUND', `guest ${guestId} not found`);
  }
  const guest = guestRes.rows[0];

  const authRes = await client.query(
    `SELECT 1 FROM guests g
     WHERE g.id = $1
       AND (
         g.created_property_id = $2
         OR EXISTS (
           SELECT 1
           FROM reservation_guests rg
           JOIN reservations r ON rg.reservation_id = r.id
           JOIN bookings b ON r.booking_id = b.id
           WHERE rg.guest_id = g.id AND b.property_id = $2
         )
       )`,
    [guestId, propertyId]
  );

  if ((authRes.rowCount ?? 0) === 0) {
    throw httpError(403, 'PROPERTY_MISMATCH', `guest ${guestId} does not belong to property ${propertyId}`);
  }

  return guest;
}

export function normalizePhone(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (!str) return null;
  return str;
}

export function normalizeDigitsOnly(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('62') && digits.length > 8) {
    digits = '0' + digits.slice(2);
  }
  return digits || null;
}

export function normalizeIdentityNumber(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const clean = String(raw).replace(/[^0-9A-Za-z]/g, '').toUpperCase().trim();
  return clean || null;
}

export function normalizeEmail(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim().toLowerCase();
  if (!str) return null;
  return str;
}

export function normalizeVipStatus(raw: unknown): VipStatus {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 'STANDARD';
  }
  const status = String(raw).trim().toUpperCase();
  if (!['STANDARD', 'VIP', 'VVIP'].includes(status)) {
    throw httpError(400, 'VALIDATION_ERROR', `invalid vip_status: ${status}. Must be STANDARD, VIP, or VVIP`);
  }
  return status as VipStatus;
}

export function normalizeGender(raw: unknown): 'MALE' | 'FEMALE' | 'OTHER' | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const gender = String(raw).trim().toUpperCase();
  if (!['MALE', 'FEMALE', 'OTHER'].includes(gender)) {
    throw httpError(400, 'VALIDATION_ERROR', `invalid gender: ${gender}. Must be MALE, FEMALE, or OTHER`);
  }
  return gender as 'MALE' | 'FEMALE' | 'OTHER';
}

export function normalizeRole(raw: unknown): GuestRole {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw httpError(400, 'VALIDATION_ERROR', 'role is required');
  }
  const role = String(raw).trim().toUpperCase();
  if (!['BOOKER', 'PRIMARY_GUEST', 'ADDITIONAL_GUEST'].includes(role)) {
    throw httpError(400, 'VALIDATION_ERROR', `invalid role: ${role}. Must be BOOKER, PRIMARY_GUEST, or ADDITIONAL_GUEST`);
  }
  return role as GuestRole;
}

export async function writeGuestAudit(
   client: PoolClient | Pool,
   entry: {
     action: 'GUEST_CREATE' | 'GUEST_UPDATE' | 'GUEST_ARCHIVE' | 'GUEST_RESTORE' | 'GUEST_DELETE' | 'GUEST_MERGE' | 'GUEST_LOYALTY' | 'RESERVATION_GUEST_ADD' | 'RESERVATION_GUEST_UPDATE' | 'RESERVATION_GUEST_REMOVE' | 'PRIMARY_GUEST_REPLACE';
     entity: 'GUEST' | 'RESERVATION_GUEST';
     recordId: string | number;
     newValue: any;
     propertyId: number;
     correlationId?: string | null;
     actorUserId?: number | null;
   }
 ): Promise<void> {
   if (!entry.propertyId || !Number.isInteger(entry.propertyId) || entry.propertyId <= 0) {
     throw new Error('AUDIT_INTEGRITY_ERROR: property_id must not be null for guest audit');
   }
   await client.query(
     `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id, actor_user_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
     [
       'GUEST_CRM',
       entry.action,
       entry.entity,
       String(entry.recordId),
       JSON.stringify(entry.newValue),
       entry.correlationId || null,
       entry.propertyId,
       entry.actorUserId ? String(entry.actorUserId) : null
     ]
   );
 }

// ---------------------------------------------------------------------------
// Guest Master CRUD & Search
// ---------------------------------------------------------------------------

export async function searchGuests(
  pool: Pool,
  propertyId: number,
  search?: string,
  limit = 30,
  offset = 0,
  vipStatus?: string,
  includeArchived = false,
  segment?: string,
  sortBy?: string,
  religionFilter?: string
): Promise<{ guests: GuestWithStats[]; total: number }> {
  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);

  const safeLimit = Math.max(1, Math.min(limit, 2000));
  const safeOffset = Math.max(0, offset);

  const baseFilter = `
    (
      g.created_property_id = $1
      OR EXISTS (
        SELECT 1
        FROM reservation_guests rg
        JOIN reservations r ON rg.reservation_id = r.id
        JOIN bookings b ON r.booking_id = b.id
        WHERE rg.guest_id = g.id AND b.property_id = $1
      )
    )
  `;

  const conditions: string[] = [baseFilter];
  const params: any[] = [propertyId];

  if (!includeArchived) {
    conditions.push('(g.is_archived IS NULL OR g.is_archived = FALSE)');
  }

  if (search && search.trim()) {
    const term = search.trim();
    const upperTerm = term.toUpperCase();

    if (upperTerm === 'WNI') {
      conditions.push(`(
        UPPER(BTRIM(COALESCE(g.citizenship, ''))) NOT IN ('WNA', 'FOREIGN', 'ASING')
        AND UPPER(BTRIM(COALESCE(g.citizenship, ''))) IN ('', 'WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN')
        AND UPPER(BTRIM(COALESCE(g.nationality, ''))) IN ('', 'WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN')
        AND UPPER(BTRIM(COALESCE(g.country, ''))) IN ('', 'WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN')
      )`);
    } else if (upperTerm === 'WNA') {
      conditions.push(`(
        UPPER(BTRIM(COALESCE(g.citizenship, ''))) IN ('WNA', 'FOREIGN', 'ASING')
        OR (BTRIM(COALESCE(g.citizenship, '')) != '' AND UPPER(BTRIM(g.citizenship)) NOT IN ('WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN'))
        OR (BTRIM(COALESCE(g.nationality, '')) != '' AND UPPER(BTRIM(g.nationality)) NOT IN ('WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN'))
        OR (BTRIM(COALESCE(g.country, '')) != '' AND UPPER(BTRIM(g.country)) NOT IN ('WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN'))
        OR (BTRIM(COALESCE(g.phone, '')) LIKE '+%' AND BTRIM(COALESCE(g.phone, '')) NOT LIKE '+62%' AND UPPER(BTRIM(COALESCE(g.citizenship, ''))) != 'WNI')
      )`);
    } else {
      const digitsOnly = term.replace(/\D/g, '');
      const cleanNik = term.replace(/[^0-9A-Za-z]/g, '');

      params.push(`%${term}%`);
      const textPatternParam = `$${params.length}`;

      const subConditions = [
        `g.full_name ILIKE ${textPatternParam}`,
        `g.phone ILIKE ${textPatternParam}`,
        `g.email ILIKE ${textPatternParam}`,
        `g.identity_number ILIKE ${textPatternParam}`,
        `g.guest_code ILIKE ${textPatternParam}`,
        `g.city ILIKE ${textPatternParam}`,
        `g.birth_place ILIKE ${textPatternParam}`,
        `g.address ILIKE ${textPatternParam}`,
        `g.religion ILIKE ${textPatternParam}`,
        `g.citizenship ILIKE ${textPatternParam}`,
        `g.nationality ILIKE ${textPatternParam}`,
        `EXISTS (SELECT 1 FROM regencies reg_s WHERE reg_s.id = g.ktp_regency_id AND reg_s.name ILIKE ${textPatternParam})`
      ];

      // Handle "Kab. X" / "Kabupaten X" vs database "KABUPATEN X" or bare "X"
      if (/^kab(upaten)?\.?\s+/i.test(term)) {
        const coreCity = term.replace(/^kab(upaten)?\.?\s+/i, '').trim();
        if (coreCity.length >= 2) {
          params.push(`%KABUPATEN ${coreCity}%`);
          const kabParam = `$${params.length}`;
          params.push(`%${coreCity}%`);
          const coreParam = `$${params.length}`;
          subConditions.push(
            `g.city ILIKE ${kabParam}`,
            `g.birth_place ILIKE ${kabParam}`,
            `EXISTS (SELECT 1 FROM regencies reg_k WHERE reg_k.id = g.ktp_regency_id AND reg_k.name ILIKE ${kabParam})`,
            `(
              g.ktp_regency_id IS NULL
              AND (g.city ILIKE ${coreParam} OR g.birth_place ILIKE ${coreParam} OR g.address ILIKE ${coreParam})
              AND UPPER(BTRIM(COALESCE(g.city, ''))) NOT LIKE 'KOTA %'
              AND UPPER(BTRIM(COALESCE(g.birth_place, ''))) NOT LIKE 'KOTA %'
              AND NOT EXISTS (SELECT 1 FROM regencies reg_du WHERE reg_du.name ILIKE ('KOTA ' || ${coreParam}))
            )`
          );
        }
      } else if (/^kota(\s+administrasi)?\s+/i.test(term)) {
        const coreCity = term.replace(/^kota(\s+administrasi)?\s+/i, '').trim();
        if (coreCity.length >= 2) {
          params.push(`%KOTA%${coreCity}%`);
          const kotaParam = `$${params.length}`;
          params.push(`%${coreCity}%`);
          const coreParam = `$${params.length}`;
          subConditions.push(
            `g.city ILIKE ${kotaParam}`,
            `g.birth_place ILIKE ${kotaParam}`,
            `EXISTS (SELECT 1 FROM regencies reg_kt WHERE reg_kt.id = g.ktp_regency_id AND reg_kt.name ILIKE ${kotaParam})`,
            `(
              g.ktp_regency_id IS NULL
              AND (g.city ILIKE ${coreParam} OR g.birth_place ILIKE ${coreParam} OR g.address ILIKE ${coreParam})
              AND UPPER(BTRIM(COALESCE(g.city, ''))) NOT LIKE 'KAB%'
              AND UPPER(BTRIM(COALESCE(g.birth_place, ''))) NOT LIKE 'KAB%'
            )`
          );
        }
      }

      if (digitsOnly && digitsOnly.length >= 3) {
        params.push(`%${digitsOnly}%`);
        subConditions.push(`g.normalized_phone ILIKE $${params.length}`);
      }

      if (cleanNik && cleanNik.length >= 3) {
        params.push(`%${cleanNik}%`);
        subConditions.push(`g.normalized_identity_number ILIKE $${params.length}`);
      }

      conditions.push(`(${subConditions.join(' OR ')})`);
    }
  }

  if (religionFilter && religionFilter.trim()) {
    const relUpper = religionFilter.trim().toUpperCase();
    if (relUpper !== 'SEMUA' && relUpper !== 'ALL') {
      if (relUpper === 'NATAL' || relUpper === 'KRISTEN_KATOLIK') {
        conditions.push(`UPPER(BTRIM(COALESCE(g.religion, ''))) ~ '(KRISTEN|PROTESTAN|CHRISTIAN|PROTESTANT|KATOLIK|KATHOLIK|CATHOLIC)'`);
      } else if (relUpper === 'ISLAM' || relUpper === 'LEBARAN' || relUpper === 'IDUL_FITRI') {
        conditions.push(`UPPER(BTRIM(COALESCE(g.religion, ''))) ~ '(ISLAM|MUSLIM|MOSLEM|MOESLIM)'`);
      } else if (relUpper === 'KRISTEN') {
        conditions.push(`(UPPER(BTRIM(COALESCE(g.religion, ''))) ~ '(KRISTEN|PROTESTAN|CHRISTIAN|PROTESTANT)' AND UPPER(BTRIM(COALESCE(g.religion, ''))) !~ '(KATOLIK|KATHOLIK|CATHOLIC)')`);
      } else if (relUpper === 'KATOLIK') {
        conditions.push(`UPPER(BTRIM(COALESCE(g.religion, ''))) ~ '(KATOLIK|KATHOLIK|CATHOLIC)'`);
      } else if (relUpper === 'HINDU' || relUpper === 'NYEPI') {
        conditions.push(`UPPER(BTRIM(COALESCE(g.religion, ''))) ~ 'HINDU'`);
      } else if (relUpper === 'BUDDHA' || relUpper === 'BUDHA' || relUpper === 'WAISAK') {
        conditions.push(`UPPER(BTRIM(COALESCE(g.religion, ''))) ~ '(BUDDHA|BUDHA|BUDDHIST)'`);
      } else if (relUpper === 'KONGHUCU' || relUpper === 'KHONGHUCU' || relUpper === 'IMLEK') {
        conditions.push(`UPPER(BTRIM(COALESCE(g.religion, ''))) ~ '(KONGHUCU|KHONGHUCU|CONFUCIAN)'`);
      } else if (relUpper === 'LAINNYA') {
        conditions.push(`(BTRIM(COALESCE(g.religion, '')) NOT IN ('', '-', 'NULL') AND UPPER(BTRIM(COALESCE(g.religion, ''))) !~ '(ISLAM|MUSLIM|MOSLEM|MOESLIM|KRISTEN|PROTESTAN|CHRISTIAN|PROTESTANT|KATOLIK|KATHOLIK|CATHOLIC|HINDU|BUDDHA|BUDHA|BUDDHIST|KONGHUCU|KHONGHUCU|CONFUCIAN)')`);
      }
    }
  }

  if (vipStatus && ['STANDARD', 'VIP', 'VVIP'].includes(vipStatus.trim().toUpperCase())) {
    params.push(vipStatus.trim().toUpperCase());
    conditions.push(`g.vip_status = $${params.length}`);
  }

  const upperSegment = segment?.trim().toUpperCase();
  if (upperSegment === 'VIP' || upperSegment === 'VVIP') {
    params.push(upperSegment);
    conditions.push(`g.vip_status = $${params.length}`);
  } else if (upperSegment === 'REPEAT') {
    conditions.push(`
      EXISTS (
        SELECT 1 FROM reservation_guests rg_rep
        JOIN reservations r_rep ON rg_rep.reservation_id = r_rep.id
        WHERE rg_rep.guest_id = g.id
        GROUP BY rg_rep.guest_id
        HAVING COUNT(DISTINCT r_rep.id) >= 2
      )
    `);
  } else if (upperSegment === 'BARU') {
    conditions.push(`
      (
        EXISTS (
          SELECT 1 FROM reservation_guests rg_b
          JOIN reservations r_b ON rg_b.reservation_id = r_b.id
          WHERE rg_b.guest_id = g.id
          GROUP BY rg_b.guest_id
          HAVING MIN(r_b.check_in) >= CURRENT_DATE - INTERVAL '30 days'
        )
        OR (g.created_at >= CURRENT_DATE - INTERVAL '30 days')
      )
    `);
  } else if (upperSegment === 'TIDAK_AKTIF') {
    conditions.push(`
      EXISTS (
        SELECT 1 FROM reservation_guests rg_i
        JOIN reservations r_i ON rg_i.reservation_id = r_i.id
        WHERE rg_i.guest_id = g.id
        GROUP BY rg_i.guest_id
        HAVING MAX(r_i.check_out) <= CURRENT_DATE - INTERVAL '90 days'
      )
    `);
  }

  const whereClause = conditions.join(' AND ');

  const countParams = [...params];
  const [countRes, loyaltySettings] = await Promise.all([
    pool.query(
      `SELECT COUNT(DISTINCT g.id)::int as total
       FROM guests g
       WHERE ${whereClause}`,
      countParams
    ),
    getPropertyLoyaltySettings(pool, propertyId),
  ]);
  const total = countRes.rows[0]?.total || 0;

  params.push(safeLimit);
  const limitParam = `$${params.length}`;
  params.push(safeOffset);
  const offsetParam = `$${params.length}`;

  const res = await pool.query(
    `WITH target_guests AS (
       SELECT g.*
       FROM guests g
       WHERE ${whereClause}
       ORDER BY g.updated_at DESC, g.id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}
     )
     SELECT
       g.*,
       reg.name AS ktp_regency_name,
       COALESCE(reg.name, NULLIF(BTRIM(g.city), ''), NULLIF(BTRIM(g.birth_place), '')) AS resolved_city,
       COALESCE(NULLIF(BTRIM(g.province), ''), prov.name) AS resolved_province,
       COALESCE(g.guest_code, 'GST-' || LPAD(g.id::text, 5, '0')) AS guest_code,
       COALESCE(stats.visit_count, 0)::int AS visit_count,
       COALESCE(stats.paid_visit_count, 0)::int AS paid_visit_count,
       COALESCE(stats.room_nights, 0)::int AS room_nights,
       stats.first_stay,
       stats.last_stay,
       COALESCE(stats.paid_room_spend, 0)::numeric(14,2) AS room_spend,
       COALESCE(pos_stats.paid_pos_spend, 0)::numeric(14,2) AS pos_spend,
       (COALESCE(stats.paid_room_spend, 0) + COALESCE(pos_stats.paid_pos_spend, 0))::numeric(14,2) AS total_spend,
       COALESCE(loy.bonus_points, 0)::int AS bonus_points,
       COALESCE(loy.redeemed_points, 0)::int AS redeemed_points
     FROM target_guests g
     LEFT JOIN regencies reg ON reg.id = g.ktp_regency_id
     LEFT JOIN provinces prov ON prov.bps_code = reg.province_bps_code
     LEFT JOIN LATERAL (
       SELECT
         COUNT(DISTINCT r.id)::int AS visit_count,
         COUNT(
           DISTINCT CASE
             WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
               AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
               AND COALESCE(r.discount_percent, 0) < 100
               AND COALESCE(r.total_price, 0) > 0
               AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
               AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
               AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
             THEN r.id
             ELSE NULL
           END
         )::int AS paid_visit_count,
         COALESCE(SUM(GREATEST(1, r.check_out::date - r.check_in::date)), 0)::int AS room_nights,
         TO_CHAR(MIN(r.check_in), 'YYYY-MM-DD') AS first_stay,
         TO_CHAR(MAX(r.check_out), 'YYYY-MM-DD') AS last_stay,
         COALESCE(
           SUM(
             CASE
               WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                 AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
                 AND COALESCE(r.discount_percent, 0) < 100
                 AND COALESCE(r.total_price, 0) > 0
                 AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
                 AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%FREE%'
                 AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
                 AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
                 AND NOT EXISTS (
                   SELECT 1 FROM reservation_complimentary_requests rcr
                   WHERE rcr.reservation_id = r.id
                     AND rcr.property_id = b.property_id
                     AND UPPER(COALESCE(rcr.status, '')) IN ('APPROVED', 'APPLIED', 'ACTIVE', 'COMPLETED')
                 )
                 AND NOT (
                   EXISTS (
                     SELECT 1 FROM transactions t_v
                     WHERE t_v.property_id = b.property_id
                       AND (t_v.reservation_id = r.id OR (t_v.reservation_id IS NULL AND t_v.booking_id = b.id))
                       AND t_v.transaction_type = 'SALE'
                       AND t_v.deleted_at IS NULL
                   )
                   AND NOT EXISTS (
                     SELECT 1 FROM transactions t_l
                     WHERE t_l.property_id = b.property_id
                       AND (t_l.reservation_id = r.id OR (t_l.reservation_id IS NULL AND t_l.booking_id = b.id))
                       AND t_l.transaction_type = 'SALE'
                       AND t_l.deleted_at IS NULL
                       AND UPPER(COALESCE(t_l.transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
                   )
                 )
               THEN GREATEST(
                 0,
                 COALESCE(r.total_price, 0) - COALESCE((
                   SELECT SUM(fe_pm.amount)
                   FROM folio_entries fe_pm
                   WHERE fe_pm.reservation_id = r.id
                     AND fe_pm.property_id = b.property_id
                     AND fe_pm.direction = 'DEBIT'
                     AND COALESCE(fe_pm.is_voided, FALSE) = FALSE
                     AND (
                       UPPER(COALESCE(fe_pm.source_type, '')) IN ('POS_ORDER', 'POS', 'MINIBAR')
                       OR UPPER(COALESCE(fe_pm.entry_type, '')) IN ('POS_CHARGE', 'MINIBAR')
                       OR UPPER(COALESCE(fe_pm.revenue_category, '')) IN ('POS_SALES', 'FNB_SALES', 'MINIBAR_SALES')
                     )
                     AND NOT EXISTS (
                       SELECT 1 FROM folio_entries fe_rev
                       WHERE fe_rev.reversal_of_entry_id = fe_pm.id
                         AND fe_rev.direction = 'CREDIT'
                     )
                 ), 0)
               )
               ELSE 0
             END
           ),
           0
         )::numeric(14,2) AS paid_room_spend,
         COALESCE(
           SUM(
             CASE
               WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                 AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
                 AND COALESCE(r.discount_percent, 0) < 100
                 AND COALESCE(r.total_price, 0) > 0
                 AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
                 AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
                 AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
               THEN GREATEST(1, r.check_out::date - r.check_in::date)
               ELSE 0
             END
           ),
           0
         )::int AS paid_room_nights
       FROM reservation_guests rg
       JOIN reservations r ON rg.reservation_id = r.id
       JOIN bookings b ON r.booking_id = b.id
       WHERE rg.guest_id = g.id
         AND b.property_id = $1
         AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
         AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
         AND COALESCE(b.booking_status, '') != 'CANCELLED'
     ) stats ON true
     LEFT JOIN LATERAL (
       SELECT
         COALESCE(SUM(t.net_amount), 0)::numeric(14,2) AS paid_pos_spend
       FROM transactions t
       WHERE t.property_id = $1
         AND t.transaction_type = 'SALE'
         AND t.deleted_at IS NULL
         AND UPPER(COALESCE(t.transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
         AND (
           t.guest_id = g.id
           OR (
             t.reservation_id IS NOT NULL
             AND t.reservation_id IN (
               SELECT rg_t.reservation_id
               FROM reservation_guests rg_t
               JOIN reservations r_t ON r_t.id = rg_t.reservation_id
               JOIN bookings b_t ON b_t.id = r_t.booking_id
               WHERE rg_t.guest_id = g.id
                 AND b_t.property_id = $1
                 AND UPPER(COALESCE(r_t.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
                 AND UPPER(COALESCE(r_t.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
                 AND COALESCE(b_t.booking_status, '') != 'CANCELLED'
             )
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM transactions t_rev
           WHERE t_rev.property_id = t.property_id
             AND t_rev.reversal_of_transaction_id = t.id
             AND t_rev.deleted_at IS NULL
         )
         AND (
           UPPER(COALESCE(t.source_type, '')) IN ('POS', 'POS_ORDER', 'MINIBAR')
           OR UPPER(COALESCE(t.category_code, '')) IN ('POS_SALES', 'FNB_SALES', 'MINIBAR_SALES')
           OR UPPER(COALESCE(t.category_code, '')) LIKE '%POS%'
           OR UPPER(COALESCE(t.category_code, '')) LIKE '%FNB%'
         )
         AND COALESCE(t.net_amount, 0) > 0
         AND UPPER(COALESCE(t.payment_method, '')) NOT LIKE '%COMP%'
         AND UPPER(COALESCE(t.payment_status, '')) NOT LIKE '%COMP%'
         AND UPPER(COALESCE(t.payment_status, '')) = 'PAID'
     ) pos_stats ON true
     LEFT JOIN LATERAL (
       SELECT
         COALESCE(SUM(CASE WHEN gll.points > 0 THEN gll.points ELSE 0 END), 0)::int AS bonus_points,
         COALESCE(SUM(CASE WHEN gll.points < 0 THEN ABS(gll.points) ELSE 0 END), 0)::int AS redeemed_points
       FROM guest_loyalty_ledger gll
       WHERE gll.property_id = $1 AND gll.guest_id = g.id
     ) loy ON true
     ORDER BY g.updated_at DESC, g.id DESC`,
    params
  );

  return {
    guests: res.rows.map((r) => {
      const roomSpend = Number(r.room_spend || 0);
      const posSpend = Number(r.pos_spend || 0);
      const totalSpend = Number(r.total_spend || 0);
      const paidVisits = Number(r.paid_visit_count || 0);
      const bonusPoints = Number(r.bonus_points || 0);
      const redeemedPoints = Number(r.redeemed_points || 0);
      const metrics = evaluateGuestLoyaltyMetrics(
        totalSpend,
        paidVisits,
        bonusPoints,
        redeemedPoints,
        r.vip_status || 'STANDARD',
        loyaltySettings
      );
      const resolvedCity = resolveGuestCityLabel(r);
      const resolvedCitizenship = classifyGuestCitizenship(r);
      const normReligion = classifyGuestReligion(r.religion);
      return {
        ...r,
        city: resolvedCity || r.city || null,
        province: r.resolved_province || r.province || null,
        religion: normReligion ? normReligion.toUpperCase() : (r.religion || null),
        citizenship: resolvedCitizenship,
        room_spend: roomSpend,
        pos_spend: posSpend,
        total_spend: totalSpend,
        earned_points: metrics.earned_points,
        bonus_points: bonusPoints,
        redeemed_points: redeemedPoints,
        loyalty_points: metrics.loyalty_points,
        point_value_idr: metrics.point_value_idr,
        loyalty_tier: metrics.loyalty_tier,
        loyalty_tier_name: metrics.loyalty_tier_name,
        tier_discount_pct: metrics.tier_discount_pct,
      };
    }),
    total
  };
}

export async function checkGuestDuplicates(
  pool: Pool,
  input: DuplicateCheckInput
): Promise<DuplicateCheckResult> {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  await assertPropertyExists(pool, propertyId);

  const phone = normalizePhone(input.phone);
  const normalizedPhone = normalizeDigitsOnly(input.phone);
  const nik = input.nik ? String(input.nik).trim() : null;
  const normalizedNik = normalizeIdentityNumber(input.nik);
  const email = normalizeEmail(input.email);
  const name = input.name ? String(input.name).trim() : null;
  const birthDate = input.birth_date ? String(input.birth_date).trim() : null;
  const excludeGuestId = input.exclude_guest_id ? Number(input.exclude_guest_id) : null;

  if (!phone && !normalizedPhone && !nik && !normalizedNik && !email && !name) {
    return { has_duplicate: false, candidates: [] };
  }

  const baseFilter = `
    (
      g.created_property_id = $1
      OR EXISTS (
        SELECT 1
        FROM reservation_guests rg
        JOIN reservations r ON rg.reservation_id = r.id
        JOIN bookings b ON r.booking_id = b.id
        WHERE rg.guest_id = g.id AND b.property_id = $1
      )
    )
  `;

  const orConditions: string[] = [];
  const params: any[] = [propertyId];

  if (excludeGuestId) {
    params.push(excludeGuestId);
    // exclude from matches
  }

  if (normalizedPhone && normalizedPhone.length >= 7) {
    params.push(normalizedPhone);
    orConditions.push(`(REGEXP_REPLACE(g.phone, '[^0-9]', '', 'g') = $${params.length} OR g.normalized_phone = $${params.length})`);
  }

  if (normalizedNik && normalizedNik.length >= 6) {
    params.push(normalizedNik);
    orConditions.push(`(UPPER(REGEXP_REPLACE(g.identity_number, '[^0-9A-Za-z]', '', 'g')) = $${params.length} OR g.normalized_identity_number = $${params.length})`);
  }

  if (email) {
    params.push(email);
    orConditions.push(`LOWER(TRIM(g.email)) = $${params.length}`);
  }

  if (name && birthDate) {
    params.push(name.toLowerCase());
    const nameIdx = params.length;
    params.push(birthDate);
    const dobIdx = params.length;
    orConditions.push(`(LOWER(TRIM(g.full_name)) = $${nameIdx} AND g.birth_date = $${dobIdx}::date)`);
  }

  if (orConditions.length === 0) {
    return { has_duplicate: false, candidates: [] };
  }

  let query = `
    SELECT
      g.*,
      COALESCE(g.guest_code, 'GST-' || LPAD(g.id::text, 5, '0')) AS guest_code,
      COALESCE(stats.visit_count, 0)::int AS visit_count,
      stats.last_stay
    FROM guests g
    LEFT JOIN LATERAL (
      SELECT
        COUNT(DISTINCT r.id)::int AS visit_count,
        TO_CHAR(MAX(r.check_out), 'YYYY-MM-DD') AS last_stay
      FROM reservation_guests rg
      JOIN reservations r ON rg.reservation_id = r.id
      JOIN bookings b ON r.booking_id = b.id
      WHERE rg.guest_id = g.id
        AND b.property_id = $1
        AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
    ) stats ON true
    WHERE ${baseFilter}
      AND (${orConditions.join(' OR ')})
  `;

  if (excludeGuestId) {
    query += ` AND g.id != $2`;
  }

  query += ` ORDER BY g.updated_at DESC LIMIT 10`;

  const res = await pool.query(query, params);

  const candidates: DuplicateCandidate[] = res.rows.map(row => {
    let matchStrength: DuplicateCandidate['match_strength'] = 'SOFT_NAME_PHONE';
    let matchReason = 'Kemiripan data tamu';

    const rowNormPhone = normalizeDigitsOnly(row.phone || row.normalized_phone);
    const rowNormNik = normalizeIdentityNumber(row.identity_number || row.normalized_identity_number);
    const rowNormEmail = normalizeEmail(row.email || row.normalized_email);

    if (normalizedNik && rowNormNik && normalizedNik === rowNormNik) {
      matchStrength = 'STRONG_NIK';
      matchReason = `Nomor identitas/NIK cocok (${row.identity_number})`;
    } else if (normalizedPhone && rowNormPhone && normalizedPhone === rowNormPhone) {
      matchStrength = 'STRONG_PHONE';
      matchReason = `Nomor telepon cocok (${row.phone})`;
    } else if (email && rowNormEmail && email === rowNormEmail) {
      matchStrength = 'STRONG_EMAIL';
      matchReason = `Email cocok (${row.email})`;
    } else if (name && birthDate && row.full_name?.toLowerCase() === name.toLowerCase()) {
      matchStrength = 'SOFT_NAME_DOB';
      matchReason = `Nama dan tanggal lahir cocok (${row.full_name})`;
    }

    return {
      id: row.id,
      guest_code: row.guest_code,
      full_name: row.full_name,
      phone: row.phone,
      email: row.email,
      identity_number: row.identity_number,
      birth_date: row.birth_date ? String(row.birth_date).slice(0, 10) : null,
      guest_segment: row.guest_segment || 'Reguler',
      vip_status: row.vip_status,
      has_valid_identity: Boolean(row.has_valid_identity || row.identity_number || row.identity_path),
      visit_count: row.visit_count,
      last_stay: row.last_stay,
      match_strength: matchStrength,
      match_type: matchStrength,
      match_reason: matchReason
    };
  });

  return {
    has_duplicate: candidates.length > 0,
    candidates
  };
}

const COMMON_CITY_KEYWORDS = [
  'MALANG', 'SURABAYA', 'SIDOARJO', 'PASURUAN', 'BATU', 'JAKARTA', 'BANDUNG',
  'SEMARANG', 'YOGYAKARTA', 'JOGJA', 'DENPASAR', 'BALI', 'KEDIRI', 'BLITAR',
  'JEMBER', 'BANYUWANGI', 'GRESIK', 'MOJOKERTO', 'PROBOLINGGO', 'LUMAJANG',
  'MADIUN', 'SURAKARTA', 'SOLO', 'MEDAN', 'MAKASSAR', 'BALIKPAPAN', 'SAMARINDA',
  'BOGOR', 'DEPOK', 'TANGERANG', 'BEKASI', 'LAMONGAN', 'TUBAN', 'BOJONEGORO',
  'JOMBANG', 'NGANJUK', 'TULUNGAGUNG', 'TRENGGALEK', 'PONOROGO', 'JEPARA',
  'KUDUS', 'PATI', 'PEKALONGAN', 'TEGAL', 'CILACAP', 'PURWOKERTO', 'MAGELANG',
  'KLATEN', 'SRAGEN', 'PALEMBANG', 'PEKANBARU', 'BATAM', 'PADANG', 'LAMPUNG',
  'BANJARMASIN', 'PONTIANAK', 'MANADO', 'MATARAM', 'LOMBOK', 'KUPANG', 'JAYAPURA'
];

function classifyGuestCitizenship(row: any): 'WNI' | 'WNA' {
  const cit = String(row.citizenship || '').trim().toUpperCase();
  if (cit === 'WNA' || cit === 'FOREIGN' || cit === 'ASING') return 'WNA';
  if (cit !== '' && !['WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN'].includes(cit)) {
    return 'WNA';
  }
  const nat = String(row.nationality || '').trim().toUpperCase();
  if (nat !== '' && !['WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN'].includes(nat)) {
    return 'WNA';
  }
  const country = String(row.country || '').trim().toUpperCase();
  if (country !== '' && !['WNI', 'INDONESIA', 'INDONESIAN', 'ID', 'IDN'].includes(country)) {
    return 'WNA';
  }
  const phone = String(row.phone || '').trim();
  if (phone.startsWith('+') && !phone.startsWith('+62') && cit !== 'WNI') {
    return 'WNA';
  }
  return 'WNI';
}

function formatTitleCaseCity(raw: string): string {
  const clean = raw
    .replace(/\s+/g, ' ')
    .replace(/^KABUPATEN\s+/i, 'Kab. ')
    .replace(/^KAB\.?\s+/i, 'Kab. ')
    .replace(/^KOTA\s+ADMINISTRASI\s+/i, 'Kota ')
    .replace(/^KOTA\s+/i, 'Kota ')
    .trim();
  return clean
    .split(' ')
    .map((w) => {
      if (w.toLowerCase() === 'kab.') return 'Kab.';
      if (w.length <= 1) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
}

export function classifyGuestReligion(rawReligion: any): string | null {
  const raw = String(rawReligion || '').trim().toUpperCase();
  if (!raw || raw === '-' || raw === 'NULL' || raw === 'TIDAK DIKETAHUI') return null;
  if (/\b(ISLAM|MUSLIM|MOSLEM|MOESLIM)\b/.test(raw)) return 'Islam';
  if (/\b(KATOLIK|KATHOLIK|CATHOLIC)\b/.test(raw)) return 'Katolik';
  if (/\b(KRISTEN|PROTESTAN|CHRISTIAN|PROTESTANT)\b/.test(raw)) return 'Kristen';
  if (/\b(HINDU|HINDUISM)\b/.test(raw)) return 'Hindu';
  if (/\b(BUDDHA|BUDHA|BUDDHIST|BUDDHISM)\b/.test(raw)) return 'Buddha';
  if (/\b(KONGHUCU|KHONGHUCU|CONFUCIAN|CONFUCIANISM)\b/.test(raw)) return 'Konghucu';
  return 'Lainnya';
}

function resolveGuestCityLabel(row: any): string | null {
  const candidates = [
    row.ktp_regency_name,
    row.resolved_city,
    row.city,
    row.birth_place,
  ];
  for (const cand of candidates) {
    const str = String(cand || '').trim();
    if (str && str.length >= 3 && !/^\d+$/.test(str) && str !== '-' && str.toLowerCase() !== 'null') {
      return formatTitleCaseCity(str);
    }
  }
  const addr = String(row.address || '').toUpperCase();
  if (addr) {
    for (const kw of COMMON_CITY_KEYWORDS) {
      const regex = new RegExp(`\\b${kw}\\b`, 'i');
      if (regex.test(addr)) {
        return formatTitleCaseCity(kw === 'JOGJA' ? 'Yogyakarta' : kw);
      }
    }
  }
  return null;
}

export async function getCrmSummary(
  pool: Pool,
  propertyId: number,
  hotelDateInput?: string,
  demographicsMonthInput?: string
): Promise<GuestCrmSummary> {
  await assertPropertyExists(pool, propertyId);

  const hotelDate = hotelDateInput && /^\d{4}-\d{2}-\d{2}$/.test(hotelDateInput)
    ? hotelDateInput
    : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

  const currentYear = Number(hotelDate.slice(0, 4));
  const currentMonth = Number(hotelDate.slice(5, 7));
  const validDemographicsMonth =
    demographicsMonthInput && /^\d{4}-\d{2}$/.test(demographicsMonthInput.trim())
      ? demographicsMonthInput.trim()
      : (demographicsMonthInput === 'ALL' ? null : hotelDate.slice(0, 7));

  const baseFilter = `
    (
      g.created_property_id = $1
      OR EXISTS (
        SELECT 1
        FROM reservation_guests rg
        JOIN reservations r ON rg.reservation_id = r.id
        JOIN bookings b ON r.booking_id = b.id
        WHERE rg.guest_id = g.id AND b.property_id = $1
      )
    )
  `;

  const [
    totalGuestsRes,
    stayStatsRes,
    newGuestsRes,
    bdayRes,
    followUpRes,
    availableMonthsRes,
    demographicsRowsRes,
    recentCheckoutsRes,
  ] = await Promise.all([
    pool.query(
      `SELECT COUNT(DISTINCT g.id)::int as total
       FROM guests g
       WHERE ${baseFilter} AND (g.is_archived IS NULL OR g.is_archived = FALSE)`,
      [propertyId]
    ),
    pool.query(
      `WITH qualifying_stays AS (
         SELECT
           rg.guest_id,
           COUNT(DISTINCT r.id) AS stay_count,
           MAX(r.check_out::date) AS last_checkout,
           COALESCE(
             SUM(
               CASE
                 WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                   AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
                   AND COALESCE(r.discount_percent, 0) < 100
                   AND COALESCE(r.total_price, 0) > 0
                   AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
                   AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
                   AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
                 THEN COALESCE(r.total_price, 0)
                 ELSE 0
               END
             ),
             0
           )::numeric(14,2) AS paid_spend
         FROM reservation_guests rg
         JOIN reservations r ON rg.reservation_id = r.id
         JOIN bookings b ON r.booking_id = b.id
         WHERE b.property_id = $1
           AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
           AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
           AND COALESCE(b.booking_status, '') != 'CANCELLED'
         GROUP BY rg.guest_id
       )
       SELECT
         COUNT(DISTINCT qs.guest_id)::int AS qualifying_guests,
         COUNT(DISTINCT CASE WHEN qs.stay_count > 1 THEN qs.guest_id END)::int AS repeat_guests,
         COUNT(DISTINCT CASE WHEN ($2::date - qs.last_checkout) >= 30 THEN qs.guest_id END)::int AS dormant_30d,
         COUNT(DISTINCT CASE WHEN ($2::date - qs.last_checkout) >= 60 THEN qs.guest_id END)::int AS dormant_60d,
         COUNT(DISTINCT CASE WHEN ($2::date - qs.last_checkout) >= 90 THEN qs.guest_id END)::int AS dormant_90d,
         COALESCE(SUM(qs.paid_spend), 0)::numeric(14,2) AS total_customer_revenue
       FROM qualifying_stays qs
       JOIN guests g ON qs.guest_id = g.id
       WHERE (g.is_archived IS NULL OR g.is_archived = FALSE)`,
      [propertyId, hotelDate]
    ),
    pool.query(
      `SELECT COUNT(DISTINCT g.id)::int as new_guests
       FROM guests g
       WHERE ${baseFilter}
         AND g.created_at >= ($2::date - INTERVAL '30 days')
         AND (g.is_archived IS NULL OR g.is_archived = FALSE)`,
      [propertyId, hotelDate]
    ),
    pool.query(
      `SELECT
         g.id,
         g.full_name,
         g.phone,
         g.email,
         TO_CHAR(g.birth_date, 'YYYY-MM-DD') AS birth_date,
         EXTRACT(DAY FROM g.birth_date)::int AS birth_day,
         EXTRACT(MONTH FROM g.birth_date)::int AS birth_month,
         g.vip_status
       FROM guests g
       WHERE ${baseFilter}
         AND g.birth_date IS NOT NULL
         AND EXTRACT(MONTH FROM g.birth_date) = $2
         AND (g.is_archived IS NULL OR g.is_archived = FALSE)
       ORDER BY EXTRACT(DAY FROM g.birth_date) ASC, g.full_name ASC`,
      [propertyId, currentMonth]
    ),
    pool.query(
      `WITH guest_last_stay AS (
         SELECT
           rg.guest_id,
           MAX(r.check_out::date) AS last_stay,
           COUNT(DISTINCT r.id)::int AS visit_count,
           COALESCE(SUM(CASE WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID' THEN COALESCE(r.total_price, 0) ELSE 0 END), 0)::numeric(14,2) AS total_spend
         FROM reservation_guests rg
         JOIN reservations r ON rg.reservation_id = r.id
         JOIN bookings b ON r.booking_id = b.id
         WHERE b.property_id = $1
           AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
           AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
           AND COALESCE(b.booking_status, '') != 'CANCELLED'
         GROUP BY rg.guest_id
       )
       SELECT
         g.id,
         g.full_name,
         g.phone,
         g.email,
         g.vip_status,
         TO_CHAR(gls.last_stay, 'YYYY-MM-DD') AS last_stay,
         ($2::date - gls.last_stay)::int AS days_since_last_stay,
         gls.visit_count,
         gls.total_spend
       FROM guest_last_stay gls
       JOIN guests g ON gls.guest_id = g.id
       WHERE ($2::date - gls.last_stay) >= 1
         AND (g.is_archived IS NULL OR g.is_archived = FALSE)
       ORDER BY gls.last_stay ASC, gls.total_spend DESC
       LIMIT 300`,
      [propertyId, hotelDate]
    ),
    pool.query(
      `SELECT DISTINCT ym FROM (
         SELECT TO_CHAR(r.check_in, 'YYYY-MM') AS ym
         FROM reservations r
         JOIN bookings b ON r.booking_id = b.id
         WHERE b.property_id = $1
           AND r.check_in IS NOT NULL
           AND r.status IN ('CHECKED_IN', 'CHECKED_OUT', 'BOOKED')
         UNION
         SELECT TO_CHAR(g.created_at, 'YYYY-MM') AS ym
         FROM guests g
         WHERE ${baseFilter}
           AND g.created_at IS NOT NULL
       ) m
       WHERE ym IS NOT NULL AND ym ~ '^[0-9]{4}-[0-9]{2}$'
       ORDER BY ym DESC
       LIMIT 24`,
      [propertyId]
    ),
    validDemographicsMonth
      ? pool.query(
          `WITH stay_sp AS (
             SELECT
               rg.guest_id,
               COUNT(DISTINCT r.id)::int AS month_stays,
               COALESCE(
                 SUM(
                   CASE
                     WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                       AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
                       AND COALESCE(r.discount_percent, 0) < 100
                       AND COALESCE(r.total_price, 0) > 0
                       AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
                       AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
                       AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
                     THEN COALESCE(r.total_price, 0)
                     ELSE 0
                   END
                 ),
                 0
               ) AS paid_spend
             FROM reservation_guests rg
             JOIN reservations r ON rg.reservation_id = r.id
             JOIN bookings b ON r.booking_id = b.id
             WHERE b.property_id = $1
               AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
               AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
               AND COALESCE(b.booking_status, '') != 'CANCELLED'
               AND (TO_CHAR(r.check_in, 'YYYY-MM') = $2 OR TO_CHAR(r.check_out, 'YYYY-MM') = $2)
             GROUP BY rg.guest_id
           )
           SELECT
             g.id,
             g.city,
             reg.name AS ktp_regency_name,
             g.birth_place,
             g.address,
             g.religion,
             g.citizenship,
             g.nationality,
             g.country,
             g.phone,
             COALESCE(stay_sp.paid_spend, 0)::numeric(14,2) AS paid_spend
           FROM guests g
           LEFT JOIN regencies reg ON reg.id = g.ktp_regency_id
           LEFT JOIN stay_sp ON stay_sp.guest_id = g.id
           WHERE ${baseFilter}
             AND (g.is_archived IS NULL OR g.is_archived = FALSE)
             AND (
               COALESCE(stay_sp.month_stays, 0) > 0
               OR EXISTS (
                 SELECT 1 FROM transactions t_m
                 WHERE t_m.property_id = $1
                   AND t_m.guest_id = g.id
                   AND t_m.deleted_at IS NULL
                   AND TO_CHAR(t_m.transaction_date, 'YYYY-MM') = $2
               )
             )`,
          [propertyId, validDemographicsMonth]
        )
      : pool.query(
          `WITH stay_sp AS (
             SELECT
               rg.guest_id,
               COALESCE(
                 SUM(
                   CASE
                     WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                       AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
                       AND COALESCE(r.discount_percent, 0) < 100
                       AND COALESCE(r.total_price, 0) > 0
                       AND UPPER(COALESCE(r.payment_status, '')) NOT LIKE '%COMP%'
                       AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%COMPLIMENT%'
                       AND UPPER(COALESCE(r.special_requests, '')) NOT LIKE '%HOUSE USE%'
                     THEN COALESCE(r.total_price, 0)
                     ELSE 0
                   END
                 ),
                 0
               ) AS paid_spend
             FROM reservation_guests rg
             JOIN reservations r ON rg.reservation_id = r.id
             JOIN bookings b ON r.booking_id = b.id
             WHERE b.property_id = $1
               AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
               AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
               AND COALESCE(b.booking_status, '') != 'CANCELLED'
             GROUP BY rg.guest_id
           )
           SELECT
             g.id,
             g.city,
             reg.name AS ktp_regency_name,
             g.birth_place,
             g.address,
             g.religion,
             g.citizenship,
             g.nationality,
             g.country,
             g.phone,
             COALESCE(stay_sp.paid_spend, 0)::numeric(14,2) AS paid_spend
           FROM guests g
           LEFT JOIN regencies reg ON reg.id = g.ktp_regency_id
           LEFT JOIN stay_sp ON stay_sp.guest_id = g.id
           WHERE ${baseFilter}
             AND (g.is_archived IS NULL OR g.is_archived = FALSE)`,
          [propertyId]
        ),
    pool.query(
      `SELECT
         r.id AS reservation_id,
         b.id AS booking_id,
         COALESCE(b.bid, '') AS booking_code,
         g.id AS guest_id,
         COALESCE(g.full_name, 'Tamu') AS guest_name,
         g.phone AS guest_phone,
         rm.room_number,
         COALESCE(rt.name, rm.name, '') AS room_type_name,
         TO_CHAR(r.check_in, 'YYYY-MM-DD') AS check_in,
         TO_CHAR(r.check_out, 'YYYY-MM-DD') AS check_out,
         CASE
           WHEN r.checked_out_at IS NOT NULL
           THEN TO_CHAR(r.checked_out_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')
           ELSE TO_CHAR(r.check_out, 'YYYY-MM-DD') || ' 12:00:00'
         END AS checked_out_at,
         CASE
           WHEN os.id IS NOT NULL 
             OR UPPER(COALESCE(b.booking_channel, '')) = 'OTA' 
             OR UPPER(COALESCE(r.booking_type, '')) = 'OTA' 
             OR UPPER(COALESCE(b.booking_source, '')) IN ('TRIP.COM', 'AGODA', 'BOOKING.COM', 'TIKET.COM', 'TRAVELOKA', 'EXPEDIA', 'AIRBNB')
           THEN 'OTA'
           ELSE 'DIRECT'
         END AS channel_type,
         COALESCE(os.name, CASE
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TRIP%' THEN 'Trip.com'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%AGODA%' THEN 'Agoda'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%BOOKING%' THEN 'Booking.com'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TIKET%' THEN 'Tiket.com'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TRAVELOKA%' THEN 'Traveloka'
           WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%AIRBNB%' THEN 'Airbnb'
           ELSE COALESCE(b.booking_source, 'OTA')
         END) AS ota_source_name,
         CASE
           WHEN os.id IS NOT NULL 
             OR UPPER(COALESCE(b.booking_channel, '')) = 'OTA' 
             OR UPPER(COALESCE(r.booking_type, '')) = 'OTA' 
             OR UPPER(COALESCE(b.booking_source, '')) IN ('TRIP.COM', 'AGODA', 'BOOKING.COM', 'TIKET.COM', 'TRAVELOKA', 'EXPEDIA', 'AIRBNB')
           THEN COALESCE(os.name, CASE
             WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TRIP%' THEN 'Trip.com'
             WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%AGODA%' THEN 'Agoda'
             WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%BOOKING%' THEN 'Booking.com'
             WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TIKET%' THEN 'Tiket.com'
             WHEN UPPER(COALESCE(b.booking_source, '')) LIKE '%TRAVELOKA%' THEN 'Traveloka'
             ELSE 'OTA'
           END)
           ELSE 'Google Maps'
         END AS review_platform,
         EXISTS (
           SELECT 1 FROM guest_communication_logs gcl
           WHERE gcl.reservation_id = r.id AND gcl.scope = 'POST_STAY'
         ) AS is_contacted,
         (
           SELECT TO_CHAR(gcl.initiated_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')
           FROM guest_communication_logs gcl
           WHERE gcl.reservation_id = r.id AND gcl.scope = 'POST_STAY'
           ORDER BY gcl.id DESC LIMIT 1
         ) AS contacted_at
       FROM reservations r
       JOIN bookings b ON r.booking_id = b.id
       JOIN rooms rm ON r.room_id = rm.id
       LEFT JOIN room_types rt ON rm.room_type_id = rt.id
       LEFT JOIN ota_sources os ON os.id = COALESCE(r.ota_source_id, b.ota_source_id)
       JOIN LATERAL (
         SELECT g_sub.id, g_sub.full_name, g_sub.phone
         FROM reservation_guests rg
         JOIN guests g_sub ON rg.guest_id = g_sub.id
         WHERE rg.reservation_id = r.id
         ORDER BY CASE WHEN rg.role = 'PRIMARY_GUEST' THEN 1 WHEN rg.role = 'BOOKER' THEN 2 ELSE 3 END, rg.id ASC
         LIMIT 1
       ) g ON true
       WHERE b.property_id = $1
         AND r.status = 'CHECKED_OUT'
         AND r.check_out >= ($2::date - INTERVAL '14 days')
       ORDER BY COALESCE(r.checked_out_at, r.check_out) DESC
       LIMIT 100`,
      [propertyId, hotelDate]
    ),
  ]);

  const totalGuests = totalGuestsRes.rows[0]?.total || 0;
  const qualifyingCount = stayStatsRes.rows[0]?.qualifying_guests || 0;
  const repeatGuests = stayStatsRes.rows[0]?.repeat_guests || 0;
  const dormantGuests30d = stayStatsRes.rows[0]?.dormant_30d || 0;
  const dormantGuests60d = stayStatsRes.rows[0]?.dormant_60d || 0;
  const dormantGuests90d = stayStatsRes.rows[0]?.dormant_90d || 0;
  const totalCustomerRevenue = Number(stayStatsRes.rows[0]?.total_customer_revenue || 0);
  const avgCustomerLtv = qualifyingCount > 0 ? Math.round(totalCustomerRevenue / qualifyingCount) : 0;
  const repeatRate = qualifyingCount > 0 ? Number(((repeatGuests / qualifyingCount) * 100).toFixed(1)) : 0;
  const newGuestsLast30d = newGuestsRes.rows[0]?.new_guests || 0;

  const currentYm = hotelDate.slice(0, 7);
  const monthSet = new Set<string>([currentYm]);
  for (const mRow of availableMonthsRes.rows) {
    if (mRow.ym) monthSet.add(String(mRow.ym));
  }
  const availableMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

  let wniCount = 0;
  let wnaCount = 0;
  let knownCityGuests = 0;
  let unknownCityGuests = 0;
  let knownReligionGuests = 0;
  let unknownReligionGuests = 0;
  const cityMap = new Map<string, { city: string; guest_count: number; total_spend: number }>();
  const religionMap = new Map<string, { religion: string; guest_count: number; total_spend: number }>();

  for (const dRow of demographicsRowsRes.rows) {
    const citType = classifyGuestCitizenship(dRow);
    if (citType === 'WNA') {
      wnaCount++;
    } else {
      wniCount++;
    }
    const cityLabel = resolveGuestCityLabel(dRow);
    if (cityLabel) {
      knownCityGuests++;
      const normKey = cityLabel.toUpperCase();
      const existing = cityMap.get(normKey) || { city: cityLabel, guest_count: 0, total_spend: 0 };
      existing.guest_count += 1;
      existing.total_spend += Number(dRow.paid_spend || 0);
      cityMap.set(normKey, existing);
    } else {
      unknownCityGuests++;
    }

    const relLabel = classifyGuestReligion(dRow.religion);
    if (relLabel) {
      knownReligionGuests++;
      const relKey = relLabel.toUpperCase();
      const existingRel = religionMap.get(relKey) || { religion: relLabel, guest_count: 0, total_spend: 0 };
      existingRel.guest_count += 1;
      existingRel.total_spend += Number(dRow.paid_spend || 0);
      religionMap.set(relKey, existingRel);
    } else {
      unknownReligionGuests++;
    }
  }

  const totalDemGuests = wniCount + wnaCount;
  const wniPct = totalDemGuests > 0 ? Number(((wniCount / totalDemGuests) * 100).toFixed(1)) : 100;
  const wnaPct = totalDemGuests > 0 ? Number(((wnaCount / totalDemGuests) * 100).toFixed(1)) : 0;

  const topCities = Array.from(cityMap.values())
    .sort((a, b) => b.guest_count - a.guest_count || b.total_spend - a.total_spend)
    .slice(0, 12)
    .map((c) => ({
      city: c.city,
      guest_count: c.guest_count,
      pct: knownCityGuests > 0 ? Number(((c.guest_count / knownCityGuests) * 100).toFixed(1)) : 0,
      total_spend: Math.round(c.total_spend),
    }));

  const religions = Array.from(religionMap.values())
    .sort((a, b) => b.guest_count - a.guest_count || b.total_spend - a.total_spend)
    .map((rel) => ({
      religion: rel.religion,
      guest_count: rel.guest_count,
      pct: knownReligionGuests > 0 ? Number(((rel.guest_count / knownReligionGuests) * 100).toFixed(1)) : 0,
      total_spend: Math.round(rel.total_spend),
    }));

  return {
    property_id: propertyId,
    hotel_date: hotelDate,
    total_guests: totalGuests,
    guests_with_qualifying_stay: qualifyingCount,
    repeat_guests: repeatGuests,
    repeat_rate: repeatRate,
    new_guests_last_30d: newGuestsLast30d,
    dormant_guests_30d: dormantGuests30d,
    dormant_guests_60d: dormantGuests60d,
    dormant_guests_90d: dormantGuests90d,
    total_customer_revenue: totalCustomerRevenue,
    avg_customer_ltv: avgCustomerLtv,
    birthdays_this_month: bdayRes.rows,
    follow_up_candidates: followUpRes.rows.map((r) => ({
      ...r,
      total_spend: Number(r.total_spend || 0),
    })),
    recent_checkout_reviews: recentCheckoutsRes.rows,
    demographics: {
      selected_month: validDemographicsMonth || 'ALL',
      available_months: availableMonths,
      wni_count: wniCount,
      wna_count: wnaCount,
      wni_pct: wniPct,
      wna_pct: wnaPct,
      known_city_guests: knownCityGuests,
      unknown_city_guests: unknownCityGuests,
      top_cities: topCities,
      known_religion_guests: knownReligionGuests,
      unknown_religion_guests: unknownReligionGuests,
      religions: religions,
    },
  };
}

export async function getDuplicateCandidates(
  pool: Pool,
  propertyId: number
): Promise<DuplicateCandidateCluster[]> {
  await assertPropertyExists(pool, propertyId);

  const baseFilter = `
    (
      g.created_property_id = $1
      OR EXISTS (
        SELECT 1
        FROM reservation_guests rg
        JOIN reservations r ON rg.reservation_id = r.id
        JOIN bookings b ON r.booking_id = b.id
        WHERE rg.guest_id = g.id AND b.property_id = $1
      )
    )
    AND (g.is_archived IS NULL OR g.is_archived = FALSE)
  `;

  const phoneNormExpr = `
    CASE
      WHEN REGEXP_REPLACE(COALESCE(g.phone, ''), '[^0-9]', '', 'g') LIKE '62%'
        AND LENGTH(REGEXP_REPLACE(COALESCE(g.phone, ''), '[^0-9]', '', 'g')) > 8
      THEN '0' || SUBSTRING(REGEXP_REPLACE(COALESCE(g.phone, ''), '[^0-9]', '', 'g') FROM 3)
      ELSE REGEXP_REPLACE(COALESCE(g.phone, ''), '[^0-9]', '', 'g')
    END
  `;

  const [phoneRes, emailRes, nameDobRes] = await Promise.all([
    // 1. Matching Phone Candidates (normalized digits >= 7)
    pool.query(
      `WITH visible_guests AS (
         SELECT g.*, (${phoneNormExpr}) AS norm_phone_key
         FROM guests g
         WHERE ${baseFilter}
           AND g.phone IS NOT NULL
           AND LENGTH((${phoneNormExpr})) >= 7
       ),
       matched_keys AS (
         SELECT norm_phone_key AS phone_key
         FROM visible_guests
         GROUP BY norm_phone_key
         HAVING COUNT(*) >= 2
       )
       SELECT
         vg.*,
         COALESCE(vg.guest_code, 'GST-' || LPAD(vg.id::text, 5, '0')) AS guest_code,
         COALESCE(stats.visit_count, 0)::int AS visit_count,
         COALESCE(stats.room_nights, 0)::int AS room_nights,
         stats.first_stay,
         stats.last_stay
       FROM visible_guests vg
       JOIN matched_keys mk ON vg.norm_phone_key = mk.phone_key
       LEFT JOIN LATERAL (
         SELECT
           COUNT(DISTINCT r.id)::int AS visit_count,
           COALESCE(SUM(r.check_out::date - r.check_in::date), 0)::int AS room_nights,
           TO_CHAR(MIN(r.check_in), 'YYYY-MM-DD') AS first_stay,
           TO_CHAR(MAX(r.check_out), 'YYYY-MM-DD') AS last_stay
         FROM reservation_guests rg
         JOIN reservations r ON rg.reservation_id = r.id
         JOIN bookings b ON r.booking_id = b.id
         WHERE rg.guest_id = vg.id
           AND b.property_id = $1
           AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
       ) stats ON true
       ORDER BY vg.norm_phone_key ASC, stats.visit_count DESC NULLS LAST, vg.updated_at DESC`,
      [propertyId]
    ),
    // 2. Matching Email Candidates
    pool.query(
      `WITH visible_guests AS (
         SELECT g.*
         FROM guests g
         WHERE ${baseFilter}
           AND g.email IS NOT NULL
           AND TRIM(g.email) != ''
       ),
       matched_keys AS (
         SELECT LOWER(TRIM(email)) AS email_key
         FROM visible_guests
         GROUP BY LOWER(TRIM(email))
         HAVING COUNT(*) >= 2
       )
       SELECT
         vg.*,
         COALESCE(vg.guest_code, 'GST-' || LPAD(vg.id::text, 5, '0')) AS guest_code,
         COALESCE(stats.visit_count, 0)::int AS visit_count,
         COALESCE(stats.room_nights, 0)::int AS room_nights,
         stats.first_stay,
         stats.last_stay
       FROM visible_guests vg
       JOIN matched_keys mk ON LOWER(TRIM(vg.email)) = mk.email_key
       LEFT JOIN LATERAL (
         SELECT
           COUNT(DISTINCT r.id)::int AS visit_count,
           COALESCE(SUM(r.check_out::date - r.check_in::date), 0)::int AS room_nights,
           TO_CHAR(MIN(r.check_in), 'YYYY-MM-DD') AS first_stay,
           TO_CHAR(MAX(r.check_out), 'YYYY-MM-DD') AS last_stay
         FROM reservation_guests rg
         JOIN reservations r ON rg.reservation_id = r.id
         JOIN bookings b ON r.booking_id = b.id
         WHERE rg.guest_id = vg.id
           AND b.property_id = $1
           AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
       ) stats ON true
       ORDER BY LOWER(TRIM(vg.email)) ASC, stats.visit_count DESC NULLS LAST, vg.updated_at DESC`,
      [propertyId]
    ),
    // 3. Matching Name and DOB Candidates
    pool.query(
      `WITH visible_guests AS (
         SELECT g.*
         FROM guests g
         WHERE ${baseFilter}
           AND g.full_name IS NOT NULL
           AND TRIM(g.full_name) != ''
           AND g.birth_date IS NOT NULL
       ),
       matched_keys AS (
         SELECT LOWER(TRIM(full_name)) AS name_key, birth_date AS dob_key
         FROM visible_guests
         GROUP BY LOWER(TRIM(full_name)), birth_date
         HAVING COUNT(*) >= 2
       )
       SELECT
         vg.*,
         COALESCE(vg.guest_code, 'GST-' || LPAD(vg.id::text, 5, '0')) AS guest_code,
         COALESCE(stats.visit_count, 0)::int AS visit_count,
         COALESCE(stats.room_nights, 0)::int AS room_nights,
         stats.first_stay,
         stats.last_stay
       FROM visible_guests vg
       JOIN matched_keys mk ON LOWER(TRIM(vg.full_name)) = mk.name_key AND vg.birth_date = mk.dob_key
       LEFT JOIN LATERAL (
         SELECT
           COUNT(DISTINCT r.id)::int AS visit_count,
           COALESCE(SUM(r.check_out::date - r.check_in::date), 0)::int AS room_nights,
           TO_CHAR(MIN(r.check_in), 'YYYY-MM-DD') AS first_stay,
           TO_CHAR(MAX(r.check_out), 'YYYY-MM-DD') AS last_stay
         FROM reservation_guests rg
         JOIN reservations r ON rg.reservation_id = r.id
         JOIN bookings b ON r.booking_id = b.id
         WHERE rg.guest_id = vg.id
           AND b.property_id = $1
           AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')
       ) stats ON true
       ORDER BY LOWER(TRIM(vg.full_name)) ASC, stats.visit_count DESC NULLS LAST, vg.updated_at DESC`,
      [propertyId]
    ),
  ]);

  const clusters: DuplicateCandidateCluster[] = [];

  const phoneMap = new Map<string, GuestWithStats[]>();
  for (const row of phoneRes.rows) {
    const key = String(row.norm_phone_key || row.phone).trim();
    if (!phoneMap.has(key)) phoneMap.set(key, []);
    phoneMap.get(key)!.push(row);
  }
  for (const [key, guests] of phoneMap.entries()) {
    clusters.push({
      match_reason: 'PHONE',
      match_key: key,
      guests
    });
  }

  const emailMap = new Map<string, GuestWithStats[]>();
  for (const row of emailRes.rows) {
    const key = String(row.email).trim().toLowerCase();
    if (!emailMap.has(key)) emailMap.set(key, []);
    emailMap.get(key)!.push(row);
  }
  for (const [key, guests] of emailMap.entries()) {
    clusters.push({
      match_reason: 'EMAIL',
      match_key: key,
      guests
    });
  }

  const nameDobMap = new Map<string, GuestWithStats[]>();
  for (const row of nameDobRes.rows) {
    const key = `${String(row.full_name).trim().toLowerCase()}||${row.birth_date}`;
    if (!nameDobMap.has(key)) nameDobMap.set(key, []);
    nameDobMap.get(key)!.push(row);
  }
  for (const [key, guests] of nameDobMap.entries()) {
    clusters.push({
      match_reason: 'NAME_AND_DOB',
      match_key: key,
      guests
    });
  }

  return clusters;
}

export async function mergeGuests(
  pool: Pool,
  input: GuestMergeInput,
  correlationId?: string,
  actorUserId?: number | null
): Promise<GuestMergeResult> {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  const primaryId = Number(input.primary_guest_id);
  if (!Number.isInteger(primaryId) || primaryId <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'primary_guest_id wajib dipilih');
  }
  const dupIds = Array.from(
    new Set(
      (input.duplicate_guest_ids || [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0 && id !== primaryId)
    )
  );
  if (dupIds.length === 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'Pilih minimal 1 profil duplikat untuk digabungkan');
  }

  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const primaryGuest = await assertGuestBelongsToProperty(client, primaryId, propertyId);
    const dupGuests: Guest[] = [];
    for (const dId of dupIds) {
      const dg = await assertGuestBelongsToProperty(client, dId, propertyId);
      dupGuests.push(dg);
    }

    // Lock rows
    await client.query(
      `SELECT id FROM guests WHERE id = ANY($1::bigint[]) FOR UPDATE`,
      [[primaryId, ...dupIds]]
    );

    // 1. Auto-enrich empty fields on primary guest from duplicate guests
    const vipRank: Record<string, number> = { STANDARD: 0, VIP: 1, VVIP: 2 };
    let bestVip: VipStatus = primaryGuest.vip_status || 'STANDARD';
    let phone = primaryGuest.phone;
    let email = primaryGuest.email;
    let identityType = primaryGuest.identity_type;
    let identityNumber = primaryGuest.identity_number;
    let identityPath = primaryGuest.identity_path;
    let hasValidIdentity = Boolean(primaryGuest.has_valid_identity);
    let birthDate = primaryGuest.birth_date;
    let birthPlace = primaryGuest.birth_place;
    let gender = primaryGuest.gender;
    let address = primaryGuest.address;
    let city = primaryGuest.city;
    let province = primaryGuest.province;
    let nationality = primaryGuest.nationality;
    let occupation = primaryGuest.occupation;
    let preferences = primaryGuest.preferences;
    const notesParts: string[] = [];
    if (primaryGuest.notes && primaryGuest.notes.trim()) {
      notesParts.push(primaryGuest.notes.trim());
    }

    for (const dg of dupGuests) {
      if ((vipRank[dg.vip_status] || 0) > (vipRank[bestVip] || 0)) {
        bestVip = dg.vip_status;
      }
      if (!phone && dg.phone) phone = dg.phone;
      if (!email && dg.email) email = dg.email;
      if (!identityNumber && dg.identity_number) {
        identityNumber = dg.identity_number;
        identityType = dg.identity_type || identityType || 'KTP';
      }
      if (!identityPath && dg.identity_path) identityPath = dg.identity_path;
      if (dg.has_valid_identity) hasValidIdentity = true;
      if (!birthDate && dg.birth_date) birthDate = dg.birth_date;
      if (!birthPlace && dg.birth_place) birthPlace = dg.birth_place;
      if (!gender && dg.gender) gender = dg.gender;
      if (!address && dg.address) address = dg.address;
      if (!city && dg.city) city = dg.city;
      if (!province && dg.province) province = dg.province;
      if (!nationality && dg.nationality) nationality = dg.nationality;
      if (!occupation && dg.occupation) occupation = dg.occupation;
      if (!preferences && dg.preferences) preferences = dg.preferences;
      if (dg.notes && dg.notes.trim() && !notesParts.includes(dg.notes.trim())) {
        notesParts.push(dg.notes.trim());
      }
    }

    const normPhone = normalizeDigitsOnly(phone);
    const normEmail = normalizeEmail(email);
    const normNik = normalizeIdentityNumber(identityNumber);
    const mergedNotes = notesParts.length > 0 ? notesParts.join(' | ') : null;

    await client.query(
      `UPDATE guests
       SET phone = $1,
           normalized_phone = $2,
           email = $3,
           normalized_email = $4,
           identity_type = $5,
           identity_number = $6,
           normalized_identity_number = $7,
           identity_path = $8,
           has_valid_identity = $9,
           birth_date = $10,
           birth_place = $11,
           gender = $12,
           address = $13,
           city = $14,
           province = $15,
           nationality = $16,
           occupation = $17,
           preferences = $18,
           vip_status = $19,
           notes = $20,
           is_archived = FALSE,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $21`,
      [
        phone,
        normPhone,
        email,
        normEmail,
        identityType,
        identityNumber,
        normNik,
        identityPath,
        hasValidIdentity,
        birthDate,
        birthPlace,
        gender,
        address,
        city,
        province,
        nationality,
        occupation,
        preferences,
        bestVip,
        mergedNotes,
        primaryId
      ]
    );

    // 2. Relink reservation_guests safely (avoid duplicate (reservation_id, guest_id))
    // First upgrade primary guest role to PRIMARY_GUEST if a duplicate had PRIMARY_GUEST on the same reservation
    await client.query(
      `UPDATE reservation_guests rg_prim
       SET role = 'PRIMARY_GUEST',
           updated_at = CURRENT_TIMESTAMP
       FROM reservation_guests rg_dup
       WHERE rg_prim.reservation_id = rg_dup.reservation_id
         AND rg_prim.guest_id = $1
         AND rg_dup.guest_id = ANY($2::bigint[])
         AND rg_dup.role = 'PRIMARY_GUEST'
         AND rg_prim.role != 'PRIMARY_GUEST'`,
      [primaryId, dupIds]
    );

    // Delete duplicate reservation_guests rows where primaryId is already linked to that reservation
    await client.query(
      `DELETE FROM reservation_guests rg_dup
       WHERE rg_dup.guest_id = ANY($2::bigint[])
         AND EXISTS (
           SELECT 1 FROM reservation_guests rg_prim
           WHERE rg_prim.reservation_id = rg_dup.reservation_id
             AND rg_prim.guest_id = $1
         )`,
      [primaryId, dupIds]
    );

    // For remaining reservation_guests rows where multiple duplicates were on the same reservation, deduplicate them before relinking
    await client.query(
      `DELETE FROM reservation_guests rg_a
       USING reservation_guests rg_b
       WHERE rg_a.reservation_id = rg_b.reservation_id
         AND rg_a.guest_id = ANY($1::bigint[])
         AND rg_b.guest_id = ANY($1::bigint[])
         AND rg_a.id > rg_b.id`,
      [dupIds]
    );

    const relinkResv = await client.query(
      `UPDATE reservation_guests
       SET guest_id = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE guest_id = ANY($2::bigint[])`,
      [primaryId, dupIds]
    );

    // 3. Relink transactions
    const relinkTx = await client.query(
      `UPDATE transactions
       SET guest_id = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE guest_id = ANY($2::bigint[])`,
      [primaryId, dupIds]
    );

    // 4. Relink loyalty ledger
    await client.query(
      `UPDATE guest_loyalty_ledger
       SET guest_id = $1
       WHERE guest_id = ANY($2::bigint[])`,
      [primaryId, dupIds]
    );

    // 5. Relink communication logs if table exists
    const commTableRes = await client.query(`SELECT to_regclass('guest_communication_logs') AS tbl`);
    if (commTableRes.rows[0]?.tbl) {
      await client.query(
        `UPDATE guest_communication_logs
         SET guest_id = $1
         WHERE guest_id = ANY($2::bigint[])`,
        [primaryId, dupIds]
      );
    }

    // 6. Soft-archive duplicate guests so they no longer appear in active lists or duplicate clusters
    await client.query(
      `UPDATE guests
       SET is_archived = TRUE,
           is_active = FALSE,
           notes = CASE
             WHEN notes IS NULL OR BTRIM(notes) = '' THEN 'Digabungkan ke profil #' || $1::text
             ELSE notes || ' | Digabungkan ke profil #' || $1::text
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($2::bigint[])`,
      [primaryId, dupIds]
    );

    const updatedPrimaryRes = await client.query(`SELECT * FROM guests WHERE id = $1`, [primaryId]);
    const updatedPrimary = updatedPrimaryRes.rows[0];

    await writeGuestAudit(client, {
      action: 'GUEST_MERGE',
      entity: 'GUEST',
      recordId: primaryId,
      newValue: {
        primary_guest_id: primaryId,
        merged_duplicate_guest_ids: dupIds,
        relinked_reservations: relinkResv.rowCount || 0,
        relinked_transactions: relinkTx.rowCount || 0
      },
      propertyId,
      correlationId,
      actorUserId
    });

    await client.query('COMMIT');
    return {
      primary_guest: updatedPrimary,
      merged_guest_ids: dupIds,
      relinked_reservations: relinkResv.rowCount || 0,
      relinked_transactions: relinkTx.rowCount || 0
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listLoyaltyLedger(
  pool: Pool,
  propertyId: number,
  guestId?: number
): Promise<GuestLoyaltyLedgerEntry[]> {
  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);

  const params: any[] = [propertyId];
  let guestClause = '';
  if (guestId && Number.isInteger(guestId) && guestId > 0) {
    params.push(guestId);
    guestClause = `AND gll.guest_id = $2`;
  }

  const res = await pool.query(
    `SELECT
       gll.*,
       g.full_name AS guest_name
     FROM guest_loyalty_ledger gll
     JOIN guests g ON g.id = gll.guest_id
     WHERE gll.property_id = $1
       ${guestClause}
     ORDER BY gll.created_at DESC, gll.id DESC
     LIMIT 200`,
    params
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    property_id: Number(r.property_id),
    guest_id: Number(r.guest_id),
    guest_name: r.guest_name,
    entry_type: r.entry_type,
    points: Number(r.points),
    description: r.description,
    reference_no: r.reference_no,
    created_by: r.created_by,
    created_at: r.created_at
  }));
}

export async function addLoyaltyLedgerEntry(
  pool: Pool,
  input: {
    property_id: number;
    guest_id: number;
    entry_type: 'BONUS' | 'REDEEM' | 'ADJUSTMENT';
    points: number;
    description: string;
    reference_no?: string | null;
    created_by?: string | null;
  },
  correlationId?: string,
  actorUserId?: number | null
): Promise<GuestLoyaltyLedgerEntry> {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  const guestId = Number(input.guest_id);
  if (!Number.isInteger(guestId) || guestId <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'guest_id wajib valid');
  }
  const entryType = String(input.entry_type || '').trim().toUpperCase() as 'BONUS' | 'REDEEM' | 'ADJUSTMENT';
  if (!['BONUS', 'REDEEM', 'ADJUSTMENT'].includes(entryType)) {
    throw httpError(400, 'VALIDATION_ERROR', 'entry_type harus BONUS, REDEEM, atau ADJUSTMENT');
  }
  const rawPoints = Math.round(Number(input.points || 0));
  if (!Number.isFinite(rawPoints) || rawPoints === 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'Jumlah poin harus berupa angka bulat bukan nol');
  }
  const description = String(input.description || '').trim();
  if (!description) {
    throw httpError(400, 'VALIDATION_ERROR', 'Keterangan poin wajib diisi');
  }

  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);
  await assertGuestBelongsToProperty(pool, guestId, propertyId);

  const signedPoints = entryType === 'REDEEM' ? -Math.abs(rawPoints) : (entryType === 'BONUS' ? Math.abs(rawPoints) : rawPoints);

  if (signedPoints < 0) {
    // Check available points
    const { guests } = await searchGuests(pool, propertyId, undefined, 2000, 0, undefined, true);
    const target = guests.find((g) => Number(g.id) === guestId);
    const currentPoints = Number(target?.loyalty_points || 0);
    if (Math.abs(signedPoints) > currentPoints) {
      throw httpError(
        400,
        'INSUFFICIENT_POINTS',
        `Saldo poin tamu (${currentPoints} poin) tidak mencukupi untuk penukaran ${Math.abs(signedPoints)} poin`
      );
    }
  }

  const insRes = await pool.query(
    `INSERT INTO guest_loyalty_ledger (
       property_id, guest_id, entry_type, points, description, reference_no, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      propertyId,
      guestId,
      entryType,
      signedPoints,
      description,
      input.reference_no ? String(input.reference_no).trim() : null,
      input.created_by || 'Front Office'
    ]
  );

  const row = insRes.rows[0];
  await writeGuestAudit(pool, {
    action: 'GUEST_LOYALTY',
    entity: 'GUEST',
    recordId: guestId,
    newValue: row,
    propertyId,
    correlationId,
    actorUserId
  });

  return {
    id: Number(row.id),
    property_id: Number(row.property_id),
    guest_id: Number(row.guest_id),
    entry_type: row.entry_type,
    points: Number(row.points),
    description: row.description,
    reference_no: row.reference_no,
    created_by: row.created_by,
    created_at: row.created_at
  };
}

export async function syncGuestLoyaltyVipTiers(
  pool: Pool,
  propertyId: number,
  correlationId?: string,
  actorUserId?: number | null
): Promise<{ updated_count: number }> {
  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);

  const { guests } = await searchGuests(pool, propertyId, undefined, 2000, 0, undefined, false);
  let updatedCount = 0;

  for (const g of guests) {
    let targetVip: VipStatus = 'STANDARD';
    if (g.loyalty_tier === 'PLATINUM') {
      targetVip = 'VVIP';
    } else if (g.loyalty_tier === 'GOLD') {
      targetVip = 'VIP';
    } else {
      targetVip = 'STANDARD';
    }
    if (targetVip !== g.vip_status) {
      await pool.query(
        `UPDATE guests SET vip_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [targetVip, g.id]
      );
      updatedCount++;
    }
  }

  if (updatedCount > 0) {
    await writeGuestAudit(pool, {
      action: 'GUEST_LOYALTY',
      entity: 'GUEST',
      recordId: propertyId,
      newValue: { action: 'SYNC_VIP_TIERS', updated_count: updatedCount },
      propertyId,
      correlationId,
      actorUserId
    });
  }

  return { updated_count: updatedCount };
}

export async function getGuestPosMinibarHistory(
  pool: Pool,
  guestId: number,
  propertyId: number,
  guestFullName: string
): Promise<GuestPosMinibarHistoryItem[]> {
  try {
    const cleanName = String(guestFullName || '').trim();
    const res = await pool.query(
      `
      SELECT * FROM (
        SELECT
          ('POI-' || poi.id::text)::text AS id,
          po.id::bigint AS order_id,
          poi.id::bigint AS sort_id,
          CASE
            WHEN NULLIF(BTRIM(b.bid), '') IS NOT NULL
            THEN 'POS-' || LPAD(po.id::text, 6, '0') || ' • ' || BTRIM(b.bid)
            ELSE 'POS-' || LPAD(po.id::text, 6, '0')
          END::text AS booking_or_order_no,
          to_char(COALESCE(t.transaction_date, ((po.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta')::date), 'YYYY-MM-DD')::text AS tx_date,
          to_char(COALESCE(t.created_at, (po.created_at AT TIME ZONE 'UTC')) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI')::text AS tx_datetime,
          COALESCE(NULLIF(BTRIM(rm.room_number), ''), NULLIF(BTRIM(t.room_number_snapshot), ''), NULLIF(BTRIM(po.table_number), ''), '-')::text AS room_or_table,
          COALESCE(NULLIF(BTRIM(pmi.name), ''), NULLIF(BTRIM(poi.item_name_snapshot), ''), 'Pesanan POS / In-Room Dining')::text AS item_name,
          COALESCE(pmc.name, 'F&B / POS')::text AS category_name,
          'POS'::text AS sale_source,
          COALESCE(poi.quantity, 1)::numeric(12,3) AS quantity,
          COALESCE(
            poi.unit_price,
            GREATEST(0, COALESCE(po.total_amount, 0) - COALESCE(po.service_amount, 0) - COALESCE(po.tax_amount, 0) + COALESCE(po.discount_amount, 0))
          )::numeric(14,2) AS unit_price,
          0::numeric(14,2) AS discount_amount,
          COALESCE(
            poi.quantity * poi.unit_price,
            GREATEST(0, COALESCE(po.total_amount, 0) - COALESCE(po.service_amount, 0) - COALESCE(po.tax_amount, 0) + COALESCE(po.discount_amount, 0))
          )::numeric(14,2) AS line_total,
          COALESCE(
            NULLIF(BTRIM(t.payment_method), ''),
            (
              SELECT NULLIF(BTRIM(ps.payment_method), '')
              FROM pos_settlements ps
              WHERE ps.property_id = po.property_id
                AND ps.pos_order_id = po.id
                AND ps.status = 'SUCCESS'
              ORDER BY ps.id DESC
              LIMIT 1
            ),
            (
              SELECT NULLIF(BTRIM(COALESCE(dt.pos_payment_method, dt.payment_channel)), '')
              FROM doku_payment_transactions dt
              WHERE dt.property_id = po.property_id
                AND dt.pos_order_id = po.id
              ORDER BY dt.id DESC
              LIMIT 1
            ),
            (
              SELECT NULLIF(BTRIM(pt.payment_method), '')
              FROM payment_transactions pt
              WHERE pt.transaction_id = t.id
                AND pt.status = 'SUCCESS'
              ORDER BY pt.id DESC
              LIMIT 1
            ),
            'Cash'
          )::text AS payment_method,
          (CASE
            WHEN UPPER(COALESCE(po.status, '')) IN ('PAID', 'COMPLETED', 'CLOSED', 'SETTLED') THEN 'PAID'
            WHEN UPPER(COALESCE(t.payment_status, '')) = 'PAID' THEN 'PAID'
            WHEN po.reservation_id IS NOT NULL AND r.id IS NOT NULL THEN
              CASE
                WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                  AND COALESCE(r.remaining_balance, GREATEST(0, COALESCE(r.total_price, 0) - COALESCE(r.amount_paid, 0))) <= 0
                THEN 'PAID'
                ELSE COALESCE(NULLIF(BTRIM(r.payment_status), ''), 'UNPAID')
              END
            ELSE COALESCE(NULLIF(BTRIM(t.payment_status), ''), 'PAID')
          END)::text AS payment_status,
          (
            (COALESCE(poi.quantity, 1) * COALESCE(poi.unit_price, po.total_amount, 0)) = 0
            OR UPPER(COALESCE(t.payment_method, '')) LIKE '%COMP%'
            OR (UPPER(COALESCE(t.payment_status, '')) LIKE '%COMP%' AND UPPER(COALESCE(t.payment_status, '')) != 'COMPLETED')
            OR UPPER(COALESCE(po.status, '')) IN ('COMP', 'COMPLIMENTARY')
            OR UPPER(COALESCE(poi.notes, '')) LIKE '%COMPLIMENT%'
          )::boolean AS is_complimentary
        FROM pos_orders po
        LEFT JOIN pos_order_items poi ON poi.order_id = po.id
        LEFT JOIN pos_menu_items pmi ON pmi.id = poi.menu_item_id AND pmi.property_id = po.property_id
        LEFT JOIN pos_menu_categories pmc ON pmc.id = pmi.category_id AND pmc.property_id = po.property_id
        LEFT JOIN reservations r ON r.id = po.reservation_id
        LEFT JOIN bookings b ON b.id = r.booking_id
        LEFT JOIN rooms rm ON rm.id = r.room_id AND rm.property_id = po.property_id
        LEFT JOIN LATERAL (
          SELECT t_cand.*
          FROM transactions t_cand
          WHERE t_cand.property_id = po.property_id
            AND t_cand.deleted_at IS NULL
            AND UPPER(COALESCE(t_cand.transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
            AND NOT EXISTS (
              SELECT 1 FROM transactions t_rev
              WHERE t_rev.property_id = t_cand.property_id
                AND t_rev.reversal_of_transaction_id = t_cand.id
                AND t_rev.deleted_at IS NULL
            )
            AND (
              (UPPER(COALESCE(t_cand.source_type, '')) IN ('POS_ORDER', 'POS') AND (t_cand.source_id = po.id::text OR t_cand.source_reference = po.order_number))
              OR (
                UPPER(COALESCE(t_cand.source_type, '')) = 'FOLIO_ENTRY'
                AND EXISTS (
                  SELECT 1 FROM folio_entries fe
                  WHERE fe.id::text = t_cand.source_id
                    AND fe.property_id = po.property_id
                    AND fe.source_type = 'POS_ORDER'
                    AND fe.source_id = po.id::text
                    AND COALESCE(fe.is_voided, FALSE) = FALSE
                )
              )
            )
          ORDER BY t_cand.id DESC
          LIMIT 1
        ) t ON TRUE
        WHERE po.property_id = $1
          AND UPPER(COALESCE(po.status, 'OPEN')) IN ('PAID', 'COMPLETED', 'POSTED', 'CLOSED', 'BILLED_TO_ROOM')
          AND (
            t.id IS NOT NULL
            OR UPPER(COALESCE(po.status, '')) IN ('PAID', 'COMPLETED', 'POSTED', 'CLOSED')
            OR NOT EXISTS (
              SELECT 1 FROM transactions t_any
              WHERE t_any.property_id = po.property_id
                AND (
                  (UPPER(COALESCE(t_any.source_type, '')) IN ('POS_ORDER', 'POS') AND (t_any.source_id = po.id::text OR t_any.source_reference = po.order_number))
                  OR (
                    UPPER(COALESCE(t_any.source_type, '')) = 'FOLIO_ENTRY'
                    AND EXISTS (
                      SELECT 1 FROM folio_entries fe_any
                      WHERE fe_any.id::text = t_any.source_id
                        AND fe_any.property_id = po.property_id
                        AND fe_any.source_type = 'POS_ORDER'
                        AND fe_any.source_id = po.id::text
                    )
                  )
                )
            )
          )
          AND (
            po.reservation_id IS NULL
            OR (
              UPPER(COALESCE(r.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
              AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
              AND COALESCE(b.booking_status, '') != 'CANCELLED'
            )
          )
          AND (
            t.guest_id = $2
            OR (
              po.reservation_id IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM reservation_guests rg_po
                WHERE rg_po.reservation_id = po.reservation_id
                  AND rg_po.guest_id = $2
              )
            )
            OR (
              t.reservation_id IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM reservation_guests rg_tx
                WHERE rg_tx.reservation_id = t.reservation_id
                  AND rg_tx.guest_id = $2
              )
            )
            OR (
              $3 != ''
              AND po.guest_name IS NOT NULL
              AND BTRIM(po.guest_name) != ''
              AND UPPER(BTRIM(po.guest_name)) = UPPER(BTRIM($3))
            )
          )

        UNION ALL

        SELECT
          ('TX-' || t.id::text)::text AS id,
          t.id::bigint AS order_id,
          t.id::bigint AS sort_id,
          COALESCE(NULLIF(BTRIM(t.transaction_no), ''), 'POS-' || LPAD(t.id::text, 6, '0'))::text AS booking_or_order_no,
          to_char(t.transaction_date, 'YYYY-MM-DD')::text AS tx_date,
          to_char(t.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI')::text AS tx_datetime,
          COALESCE(NULLIF(BTRIM(t.room_number_snapshot), ''), '-')::text AS room_or_table,
          COALESCE(NULLIF(BTRIM(t.description), ''), COALESCE(t.category_name, 'Penjualan POS'))::text AS item_name,
          COALESCE(t.category_name, 'F&B / POS')::text AS category_name,
          'POS'::text AS sale_source,
          1::numeric(12,3) AS quantity,
          COALESCE(t.amount, t.net_amount, 0)::numeric(14,2) AS unit_price,
          COALESCE(t.discount_amount, 0)::numeric(14,2) AS discount_amount,
          COALESCE(t.net_amount, 0)::numeric(14,2) AS line_total,
          COALESCE(
            NULLIF(BTRIM(t.payment_method), ''),
            (
              SELECT NULLIF(BTRIM(pt.payment_method), '')
              FROM payment_transactions pt
              WHERE pt.transaction_id = t.id
                AND pt.status = 'SUCCESS'
              ORDER BY pt.id DESC
              LIMIT 1
            ),
            'Cash'
          )::text AS payment_method,
          COALESCE(NULLIF(BTRIM(t.payment_status), ''), 'PAID')::text AS payment_status,
          (
            COALESCE(t.net_amount, 0) <= 0
            OR UPPER(COALESCE(t.payment_method, '')) LIKE '%COMP%'
            OR (UPPER(COALESCE(t.payment_status, '')) LIKE '%COMP%' AND UPPER(COALESCE(t.payment_status, '')) != 'COMPLETED')
          )::boolean AS is_complimentary
        FROM transactions t
        WHERE t.property_id = $1
          AND t.transaction_type = 'SALE'
          AND UPPER(COALESCE(t.category_code, '')) != 'MINIBAR_SALES'
          AND UPPER(COALESCE(t.source_type, '')) != 'MINIBAR'
          AND (
            UPPER(COALESCE(t.source_type, '')) IN ('POS', 'POS_ORDER', 'MANUAL_SALE', 'OTHER_SALE')
            OR UPPER(COALESCE(t.category_code, '')) LIKE '%POS%'
            OR UPPER(COALESCE(t.category_code, '')) LIKE '%FNB%'
          )
          AND t.deleted_at IS NULL
          AND UPPER(COALESCE(t.transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
          AND NOT EXISTS (
            SELECT 1 FROM transactions t_rev
            WHERE t_rev.property_id = t.property_id
              AND t_rev.reversal_of_transaction_id = t.id
              AND t_rev.deleted_at IS NULL
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pos_orders po
            WHERE po.property_id = t.property_id
              AND (po.id::text = COALESCE(t.source_id, '') OR po.order_number = COALESCE(t.source_reference, ''))
          )
          AND (
            t.guest_id = $2
            OR (
              t.reservation_id IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM reservation_guests rg_tx
                WHERE rg_tx.reservation_id = t.reservation_id
                  AND rg_tx.guest_id = $2
              )
            )
            OR (
              $3 != ''
              AND t.guest_id IS NULL
              AND t.reservation_id IS NULL
              AND t.guest_name_snapshot IS NOT NULL
              AND BTRIM(t.guest_name_snapshot) != ''
              AND UPPER(BTRIM(t.guest_name_snapshot)) = UPPER(BTRIM($3))
            )
          )

        UNION ALL

        SELECT
          ('MB-' || t.id::text || '-' || COALESCE(mb_item.item_idx, 0)::text)::text AS id,
          t.id::bigint AS order_id,
          (t.id * 1000 + COALESCE(mb_item.item_idx, 0))::bigint AS sort_id,
          COALESCE(NULLIF(BTRIM(b.bid), ''), NULLIF(BTRIM(r.booking_number), ''), NULLIF(BTRIM(t.transaction_no), ''), 'MB-' || LPAD(t.id::text, 6, '0'))::text AS booking_or_order_no,
          to_char(t.transaction_date, 'YYYY-MM-DD')::text AS tx_date,
          to_char(t.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI')::text AS tx_datetime,
          COALESCE(NULLIF(BTRIM(rm.room_number), ''), NULLIF(BTRIM(t.room_number_snapshot), ''), '-')::text AS room_or_table,
          COALESCE(NULLIF(BTRIM(mb_item.item_name), ''), NULLIF(BTRIM(pmi_mb.name), ''), NULLIF(BTRIM(t.description), ''), 'Item Minibar')::text AS item_name,
          'Minibar'::text AS category_name,
          'MINIBAR'::text AS sale_source,
          COALESCE(mb_item.qty, 1)::numeric(12,3) AS quantity,
          COALESCE(mb_item.unit_price, t.amount, t.net_amount, 0)::numeric(14,2) AS unit_price,
          (CASE WHEN COALESCE(mb_item.item_idx, 1) = 1 THEN COALESCE(t.discount_amount, 0) ELSE 0 END)::numeric(14,2) AS discount_amount,
          COALESCE(mb_item.subtotal, t.net_amount, 0)::numeric(14,2) AS line_total,
          COALESCE(
            NULLIF(BTRIM(t.payment_method), ''),
            NULLIF(BTRIM(ht_mb.minibar_billing_meta->>'payment_method'), ''),
            (
              SELECT NULLIF(BTRIM(pt.payment_method), '')
              FROM payment_transactions pt
              WHERE (pt.transaction_id = t.id OR (t.reservation_id IS NOT NULL AND pt.reservation_id = t.reservation_id))
                AND pt.status = 'SUCCESS'
              ORDER BY pt.id DESC
              LIMIT 1
            ),
            'Tagihan Kamar'
          )::text AS payment_method,
          (CASE
            WHEN t.reservation_id IS NOT NULL AND r.id IS NOT NULL THEN
              CASE
                WHEN UPPER(COALESCE(r.payment_status, '')) = 'PAID'
                  OR UPPER(COALESCE(t.payment_status, '')) = 'PAID'
                THEN 'PAID'
                ELSE COALESCE(NULLIF(BTRIM(t.payment_status), ''), NULLIF(BTRIM(r.payment_status), ''), 'PAID')
              END
            ELSE COALESCE(NULLIF(BTRIM(t.payment_status), ''), 'PAID')
          END)::text AS payment_status,
          (
            COALESCE(mb_item.subtotal, t.net_amount, 0) <= 0
            OR UPPER(COALESCE(mb_item.item_role, '')) = 'COMPLIMENTARY'
            OR UPPER(COALESCE(t.payment_method, '')) LIKE '%COMP%'
            OR (UPPER(COALESCE(t.payment_status, '')) LIKE '%COMP%' AND UPPER(COALESCE(t.payment_status, '')) != 'COMPLETED')
          )::boolean AS is_complimentary
        FROM transactions t
        LEFT JOIN reservations r ON r.id = t.reservation_id
        LEFT JOIN bookings b ON b.id = COALESCE(t.booking_id, r.booking_id)
        LEFT JOIN rooms rm ON rm.id = r.room_id AND rm.property_id = t.property_id
        LEFT JOIN folio_entries fe_mb
          ON UPPER(COALESCE(t.source_type, '')) IN ('FOLIO_ENTRY', 'MINIBAR')
         AND fe_mb.id::text = COALESCE(t.source_id, '')
         AND fe_mb.property_id = t.property_id
        LEFT JOIN housekeeping_tasks ht_mb
          ON ht_mb.property_id = t.property_id
         AND (
           ht_mb.id::text = fe_mb.source_id
           OR (fe_mb.id IS NULL AND UPPER(COALESCE(t.source_type, '')) = 'MINIBAR' AND ht_mb.id::text = t.source_id)
         )
        LEFT JOIN LATERAL (
          SELECT
            (mb_el.ord)::int AS item_idx,
            NULLIF(BTRIM(mb_el.val->>'menu_item_id'), '')::int AS menu_item_id,
            NULLIF(BTRIM(mb_el.val->>'name'), '') AS item_name,
            NULLIF(BTRIM(mb_el.val->>'sku'), '') AS item_sku,
            NULLIF(BTRIM(mb_el.val->>'item_role'), '') AS item_role,
            COALESCE(NULLIF(mb_el.val->>'quantity', '')::numeric, 1) AS qty,
            COALESCE(NULLIF(mb_el.val->>'unit_price', '')::numeric, 0) AS unit_price,
            COALESCE(
              NULLIF(mb_el.val->>'subtotal', '')::numeric,
              COALESCE(NULLIF(mb_el.val->>'quantity', '')::numeric, 1) * COALESCE(NULLIF(mb_el.val->>'unit_price', '')::numeric, 0)
            ) AS subtotal
          FROM jsonb_array_elements(
            CASE
              WHEN ht_mb.id IS NOT NULL AND jsonb_typeof(ht_mb.minibar_items_json) = 'array' AND jsonb_array_length(ht_mb.minibar_items_json) > 0
              THEN ht_mb.minibar_items_json
              ELSE '[]'::jsonb
            END
          ) WITH ORDINALITY AS mb_el(val, ord)
        ) mb_item ON TRUE
        LEFT JOIN pos_menu_items pmi_mb
          ON pmi_mb.id = mb_item.menu_item_id
         AND pmi_mb.property_id = t.property_id
        WHERE t.property_id = $1
          AND t.transaction_type = 'SALE'
          AND (
            UPPER(COALESCE(t.category_code, '')) = 'MINIBAR_SALES'
            OR UPPER(COALESCE(t.source_type, '')) = 'MINIBAR'
            OR (
              UPPER(COALESCE(t.source_type, '')) = 'FOLIO_ENTRY'
              AND fe_mb.id IS NOT NULL
              AND (
                UPPER(COALESCE(fe_mb.entry_type, '')) = 'MINIBAR'
                OR UPPER(COALESCE(fe_mb.source_type, '')) = 'MINIBAR'
                OR UPPER(COALESCE(fe_mb.revenue_category, '')) = 'MINIBAR_SALES'
              )
            )
          )
          AND t.deleted_at IS NULL
          AND UPPER(COALESCE(t.transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
          AND NOT EXISTS (
            SELECT 1 FROM transactions t_rev
            WHERE t_rev.property_id = t.property_id
              AND t_rev.reversal_of_transaction_id = t.id
              AND t_rev.deleted_at IS NULL
          )
          AND (
            t.reservation_id IS NULL
            OR (
              UPPER(COALESCE(r.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
              AND UPPER(COALESCE(r.stay_status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
              AND COALESCE(b.booking_status, '') != 'CANCELLED'
            )
          )
          AND (
            t.guest_id = $2
            OR (
              t.reservation_id IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM reservation_guests rg_mb
                WHERE rg_mb.reservation_id = t.reservation_id
                  AND rg_mb.guest_id = $2
              )
            )
            OR (
              $3 != ''
              AND t.guest_id IS NULL
              AND t.reservation_id IS NULL
              AND t.guest_name_snapshot IS NOT NULL
              AND BTRIM(t.guest_name_snapshot) != ''
              AND UPPER(BTRIM(t.guest_name_snapshot)) = UPPER(BTRIM($3))
            )
          )
      ) combined_guest_pos
      ORDER BY tx_datetime DESC, order_id DESC, sort_id ASC
      LIMIT 300
      `,
      [propertyId, guestId, cleanName]
    );

    return res.rows.map((r) => ({
      id: String(r.id),
      booking_or_order_no: String(r.booking_or_order_no || '-'),
      tx_date: String(r.tx_date || ''),
      tx_datetime: String(r.tx_datetime || ''),
      room_or_table: String(r.room_or_table || '-'),
      item_name: String(r.item_name || 'Item POS'),
      category_name: String(r.category_name || 'POS'),
      sale_source: r.sale_source === 'MINIBAR' ? 'MINIBAR' : 'POS',
      quantity: Number(r.quantity || 1),
      unit_price: Number(r.unit_price || 0),
      discount_amount: Number(r.discount_amount || 0),
      line_total: Number(r.line_total || 0),
      payment_method: String(r.payment_method || 'Cash'),
      payment_status: String(r.payment_status || 'PAID'),
      is_complimentary: Boolean(r.is_complimentary)
    }));
  } catch (err) {
    console.error('[getGuestPosMinibarHistory] Error fetching POS/Minibar history for guest:', guestId, err);
    return [];
  }
}

export async function getGuestById(
  pool: Pool,
  guestId: number,
  propertyId: number
): Promise<GuestWithStats & { stays: any[]; pos_minibar_items: GuestPosMinibarHistoryItem[] }> {
  await assertPropertyExists(pool, propertyId);
  const guest = await assertGuestBelongsToProperty(pool, guestId, propertyId);

  // Filter stay history strictly to the requesting property (privacy boundary)
  const staysRes = await pool.query(
    `SELECT
       r.id AS reservation_id,
       r.booking_id,
       b.bid,
       r.room_id,
       rm.room_number,
       rt.name AS room_type_name,
       rp.name AS rate_plan_name,
       r.check_in,
       r.check_out,
       r.status AS status,
       r.status AS reservation_status,
       r.stay_type,
       r.total_price,
       r.guest_segment,
       b.booking_source,
       b.booking_channel,
       rg.role,
       rg.relationship,
       rg.is_staying,
       rg.is_legacy_inferred,
       rg.identity_verified,
       rg.relation_source
     FROM reservation_guests rg
     JOIN reservations r ON rg.reservation_id = r.id
     JOIN bookings b ON r.booking_id = b.id
     LEFT JOIN rooms rm ON r.room_id = rm.id
     LEFT JOIN room_types rt ON rm.room_type_id = rt.id
     LEFT JOIN rate_plans rp ON r.rate_plan_id = rp.id
     WHERE rg.guest_id = $1 AND b.property_id = $2
     ORDER BY r.check_in DESC`,
    [guestId, propertyId]
  );

  const statsRes = await pool.query(
    `SELECT
       COUNT(DISTINCT r.id)::int AS visit_count,
       COALESCE(SUM(r.check_out::date - r.check_in::date), 0)::int AS room_nights,
       TO_CHAR(MIN(r.check_in), 'YYYY-MM-DD') AS first_stay,
       TO_CHAR(MAX(r.check_out), 'YYYY-MM-DD') AS last_stay
     FROM reservation_guests rg
     JOIN reservations r ON rg.reservation_id = r.id
     JOIN bookings b ON r.booking_id = b.id
     WHERE rg.guest_id = $1
       AND b.property_id = $2
       AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`,
    [guestId, propertyId]
  );

  const stats = statsRes.rows[0] || { visit_count: 0, room_nights: 0, first_stay: null, last_stay: null };

  // Compute loyalty metrics and fetch POS & Minibar purchase history in parallel
  const [{ guests: matchedGuests }, posMinibarItems] = await Promise.all([
    searchGuests(pool, propertyId, guest.guest_code || guest.full_name, 100, 0, undefined, true),
    getGuestPosMinibarHistory(pool, guestId, propertyId, guest.full_name)
  ]);

  let enriched = matchedGuests.find((g) => Number(g.id) === Number(guestId));
  if (!enriched) {
    const fallbackSearch = await searchGuests(pool, propertyId, guest.full_name, 200, 0, undefined, true);
    enriched = fallbackSearch.guests.find((g) => Number(g.id) === Number(guestId));
  }

  return {
    ...guest,
    city: enriched?.city || guest.city || null,
    province: enriched?.province || guest.province || null,
    religion: classifyGuestReligion(guest.religion) ? classifyGuestReligion(guest.religion)!.toUpperCase() : (guest.religion || null),
    guest_code: guest.guest_code || `GST-${String(guest.id).padStart(5, '0')}`,
    visit_count: stats.visit_count,
    room_nights: stats.room_nights,
    first_stay: stats.first_stay,
    last_stay: stats.last_stay,
    room_spend: enriched?.room_spend ?? 0,
    pos_spend: enriched?.pos_spend ?? 0,
    total_spend: enriched?.total_spend ?? 0,
    earned_points: enriched?.earned_points ?? 0,
    bonus_points: enriched?.bonus_points ?? 0,
    redeemed_points: enriched?.redeemed_points ?? 0,
    loyalty_points: enriched?.loyalty_points ?? 0,
    point_value_idr: enriched?.point_value_idr ?? 0,
    loyalty_tier: enriched?.loyalty_tier ?? 'BRONZE',
    loyalty_tier_name: enriched?.loyalty_tier_name ?? 'Bronze',
    tier_discount_pct: enriched?.tier_discount_pct ?? 0,
    stays: staysRes.rows,
    pos_minibar_items: posMinibarItems
  };
}

export async function redeemPointsForReservation(
  pool: Pool,
  input: {
    property_id: number;
    reservation_id: number;
    guest_id: number;
    points_to_redeem: number;
    created_by?: string | null;
  },
  correlationId?: string,
  actorUserId?: number | null
): Promise<{
  ledger_entry: GuestLoyaltyLedgerEntry;
  redeemed_points: number;
  discount_amount_idr: number;
  new_total_price: number;
  new_remaining_balance: number;
}> {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  const reservationId = Number(input.reservation_id);
  const guestId = Number(input.guest_id);
  const pointsToRedeem = Math.round(Number(input.points_to_redeem || 0));

  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'reservation_id wajib valid');
  }
  if (!Number.isInteger(guestId) || guestId <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'guest_id wajib valid');
  }
  if (!Number.isInteger(pointsToRedeem) || pointsToRedeem <= 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'Jumlah poin yang ditukar harus lebih dari 0');
  }

  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);
  const settings = await getPropertyLoyaltySettings(pool, propertyId);
  if (!settings.points_enabled) {
    throw httpError(400, 'LOYALTY_DISABLED', 'Program Poin sedang dinonaktifkan untuk properti ini.');
  }
  if (pointsToRedeem < settings.min_redeem_points) {
    throw httpError(
      400,
      'MIN_REDEEM_NOT_MET',
      `Minimal penukaran adalah ${settings.min_redeem_points} poin.`
    );
  }

  const guestDetail = await getGuestById(pool, guestId, propertyId);
  const availablePoints = Number(guestDetail.loyalty_points || 0);
  if (pointsToRedeem > availablePoints) {
    throw httpError(
      400,
      'INSUFFICIENT_POINTS',
      `Saldo poin tamu (${availablePoints} poin) tidak mencukupi untuk penukaran ${pointsToRedeem} poin.`
    );
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const resvLock = await client.query(
      `SELECT r.*, b.bid, b.property_id AS booking_property_id
       FROM reservations r
       JOIN bookings b ON b.id = r.booking_id
       WHERE r.id = $1
       FOR UPDATE`,
      [reservationId]
    );
    if ((resvLock.rowCount ?? 0) === 0) {
      throw httpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan');
    }
    const resv = resvLock.rows[0];
    if (Number(resv.booking_property_id) !== propertyId) {
      throw httpError(403, 'PROPERTY_MISMATCH', 'Reservasi bukan milik properti ini');
    }

    const preCalc = await recalculateReservationFinancials(client, reservationId, propertyId);
    const currentTotal = Math.max(0, Number(preCalc.total_price ?? resv.total_price ?? 0));
    const amountPaid = Math.max(0, Number(preCalc.amount_paid ?? resv.amount_paid ?? 0));
    const currentRemaining = Math.max(0, Number(preCalc.remaining_balance ?? 0));

    if (currentRemaining <= 0) {
      throw httpError(
        400,
        'ALREADY_PAID',
        'Tagihan reservasi sudah lunas (Sisa Tagihan Rp 0). Potongan poin hanya dapat digunakan jika masih ada sisa tagihan.'
      );
    }

    const pointValueIdr = Math.max(1, Number(settings.point_value_idr || 350));
    const maxPointsForRemaining = Math.max(1, Math.ceil(currentRemaining / pointValueIdr));
    const effectivePointsToRedeem = Math.min(pointsToRedeem, maxPointsForRemaining);
    const rawDiscountIdr = Math.round(effectivePointsToRedeem * pointValueIdr);
    const effectiveDiscountIdr = Math.min(rawDiscountIdr, currentRemaining);
    const newTotalPrice = Math.max(0, currentTotal - effectiveDiscountIdr);
    const newRemainingBalance = Math.max(0, currentRemaining - effectiveDiscountIdr);
    const newPaymentStatus =
      newRemainingBalance <= 0 && (amountPaid > 0 || newTotalPrice === 0)
        ? 'PAID'
        : resv.payment_status;

    const noteTag = `[Redeem ${effectivePointsToRedeem} Poin = -Rp ${effectiveDiscountIdr.toLocaleString('id-ID')}]`;
    const updatedSpecialRequests = resv.special_requests
      ? `${resv.special_requests} ${noteTag}`
      : noteTag;

    await client.query(
      `UPDATE reservations
       SET total_price = $1,
           remaining_balance = $2,
           payment_status = $3,
           special_requests = $4,
           discount_amount = COALESCE(discount_amount, 0) + $5
       WHERE id = $6`,
      [newTotalPrice, newRemainingBalance, newPaymentStatus, updatedSpecialRequests, effectiveDiscountIdr, reservationId]
    );

    const ledgerRes = await client.query(
      `INSERT INTO guest_loyalty_ledger (
         property_id, guest_id, entry_type, points, description, reference_no, created_by
       ) VALUES ($1, $2, 'REDEEM', $3, $4, $5, $6)
       RETURNING *`,
      [
        propertyId,
        guestId,
        -Math.abs(effectivePointsToRedeem),
        `Potong Tagihan Reservasi ${resv.bid || '#' + reservationId} (-Rp ${effectiveDiscountIdr.toLocaleString('id-ID')})`,
        resv.bid || `RESV-${reservationId}`,
        input.created_by || 'Front Office',
      ]
    );

    const ledgerRow = ledgerRes.rows[0];

    // Insert Folio Credit Entry so Rincian Folio Transaksi & calculateReservationFinancials reflect the point redemption
    const folioDesc = `Potong Tagihan Poin Loyalitas (${effectivePointsToRedeem} Poin)`;
    await client.query(
      `INSERT INTO folio_entries (
         reservation_id, property_id, entry_type, source_type, source_id,
         description, amount, direction, base_amount, unit_price, quantity,
         tax_amount, service_amount, status, notes, revenue_category,
         actor_user_id, actor_name_snapshot, actor_role_snapshot
       ) VALUES (
         $1::int, $2::int, 'LOYALTY_REDEEM_REVERSAL', 'LOYALTY_REDEEM', $3::varchar,
         $4::varchar, $5::numeric, 'CREDIT', $6::numeric, $7::numeric, 1,
         0, 0, 'POSTED', $8::text, 'DISCOUNT',
         $9::varchar, $10::varchar, 'STAFF'
       )`,
      [
        reservationId,
        propertyId,
        String(ledgerRow.id),
        folioDesc,
        effectiveDiscountIdr,
        effectiveDiscountIdr,
        effectiveDiscountIdr,
        folioDesc,
        actorUserId ? String(actorUserId) : null,
        input.created_by || 'Front Office',
      ]
    );

    // Sync transactions if present (bookings table has no total_amount column; reservations & folio_entries are authoritative)
    await client.query(
      `UPDATE transactions
       SET discount_amount = COALESCE(discount_amount, 0) + ROUND($1::numeric)::bigint,
           net_amount = GREATEST(0, COALESCE(net_amount, 0) - ROUND($1::numeric)::bigint),
           updated_at = CURRENT_TIMESTAMP
       WHERE property_id = $2::int
         AND (reservation_id = $3::int OR (reservation_id IS NULL AND booking_id = $4::int))
         AND transaction_type = 'SALE'
         AND deleted_at IS NULL`,
      [effectiveDiscountIdr, propertyId, reservationId, Number(resv.booking_id)]
    );

    const recalcFin = await recalculateReservationFinancials(client, reservationId, propertyId);
    const finalTotalPrice = Number(recalcFin.total_price ?? newTotalPrice);
    const finalRemainingBalance = Number(recalcFin.remaining_balance ?? newRemainingBalance);
    await writeGuestAudit(client, {
      action: 'GUEST_LOYALTY',
      entity: 'GUEST',
      recordId: guestId,
      newValue: {
        action: 'REDEEM_FOR_RESERVATION',
        reservation_id: reservationId,
        bid: resv.bid,
        points_redeemed: effectivePointsToRedeem,
        discount_amount_idr: effectiveDiscountIdr,
        new_total_price: finalTotalPrice,
        new_remaining_balance: finalRemainingBalance,
      },
      propertyId,
      correlationId,
      actorUserId,
    });

    await client.query('COMMIT');
    return {
      ledger_entry: {
        id: Number(ledgerRow.id),
        property_id: Number(ledgerRow.property_id),
        guest_id: Number(ledgerRow.guest_id),
        entry_type: ledgerRow.entry_type,
        points: Number(ledgerRow.points),
        description: ledgerRow.description,
        reference_no: ledgerRow.reference_no,
        created_by: ledgerRow.created_by,
        created_at: ledgerRow.created_at,
      },
      redeemed_points: effectivePointsToRedeem,
      discount_amount_idr: effectiveDiscountIdr,
      new_total_price: finalTotalPrice,
      new_remaining_balance: finalRemainingBalance,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function createGuest(
  pool: Pool,
  input: GuestCreateInput,
  correlationId?: string
): Promise<Guest> {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  await assertPropertyExists(pool, propertyId);

  const fullName = String(input.full_name || '').trim().toUpperCase();
  if (!fullName) {
    throw httpError(400, 'VALIDATION_ERROR', 'full_name is required');
  }

  const preferredName = input.preferred_name ? String(input.preferred_name).trim().toUpperCase() || null : null;
  const gender = normalizeGender(input.gender);
  const birthPlace = input.birth_place ? String(input.birth_place).trim().toUpperCase() || null : null;
  const birthDate = input.birth_date ? String(input.birth_date).trim() || null : null;
  const nationality = input.nationality ? String(input.nationality).trim().toUpperCase() || 'ID' : 'ID';
  const phone = normalizePhone(input.phone);
  const normalizedPhone = normalizeDigitsOnly(input.phone);
  const email = normalizeEmail(input.email);
  const normalizedEmail = email;
  const address = input.address ? String(input.address).trim().toUpperCase() || null : null;
  const city = input.city ? String(input.city).trim().toUpperCase() || null : null;
  const province = input.province ? String(input.province).trim().toUpperCase() || null : null;
  const country = input.country ? String(input.country).trim().toUpperCase() || 'INDONESIA' : 'INDONESIA';
  const guestSegment = input.guest_segment ? String(input.guest_segment).trim() : 'Reguler';
  const vipStatus = normalizeVipStatus(input.vip_status);
  const preferences = input.preferences ? String(input.preferences).trim().toUpperCase() || null : null;
  const notes = input.notes ? String(input.notes).trim().toUpperCase() || null : null;
  const identityType = input.identity_type ? String(input.identity_type).trim().toUpperCase() : 'KTP';
  const identityNumber = input.identity_number ? String(input.identity_number).trim().toUpperCase() : null;
  const normalizedIdentity = normalizeIdentityNumber(input.identity_number);
  const identityPath = input.identity_path ? String(input.identity_path).trim() : null;
  const hasValidIdentity = input.has_valid_identity !== undefined ? Boolean(input.has_valid_identity) : Boolean(identityNumber || identityPath);
  const rtRw = input.rt_rw ? String(input.rt_rw).trim() || null : null;
  const villageKelurahan = input.village_kelurahan ? String(input.village_kelurahan).trim().toUpperCase() || null : null;
  const districtKecamatan = input.district_kecamatan ? String(input.district_kecamatan).trim().toUpperCase() || null : null;
  const religion = input.religion ? String(input.religion).trim().toUpperCase() || null : null;
  const maritalStatus = input.marital_status ? String(input.marital_status).trim().toUpperCase() || null : null;
  const occupation = input.occupation ? String(input.occupation).trim().toUpperCase() || null : null;
  const citizenship = input.citizenship ? String(input.citizenship).trim().toUpperCase() || null : null;
  const validUntil = input.valid_until ? String(input.valid_until).trim() || null : null;
  const ktpOcrConfidence = input.ktp_ocr_confidence !== undefined ? input.ktp_ocr_confidence : null;
  const ktpOcrProvider = input.ktp_ocr_provider ? String(input.ktp_ocr_provider).trim() || null : null;
  const createdBy = input.created_by ? String(input.created_by).trim() || null : null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const normalizedName = fullName.toLowerCase();
    const ktpExtractedAt = (identityPath || identityNumber) ? new Date() : null;
    const res = await client.query(
      `INSERT INTO guests (
        full_name, normalized_name, preferred_name, gender, birth_place, birth_date,
        nationality, phone, normalized_phone, email, normalized_email, address, city, province, country,
        guest_segment, vip_status, preferences, is_blacklisted, notes, identity_type, identity_number, normalized_identity_number, identity_path,
        has_valid_identity, rt_rw, village_kelurahan, district_kecamatan, religion, marital_status, occupation, citizenship, valid_until,
        ktp_ocr_confidence, ktp_ocr_provider, ktp_extracted_at,
        is_archived, is_active, created_by, created_property_id, created_at, updated_at
      )
      VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, false, $19, $20, $21, $22, $23,
        $24, $25, $26, $27, $28, $29, $30, $31, $32,
        $33, $34, $35,
        false, true, $36, $37, NOW(), NOW()
      )
      RETURNING *`,
      [
        fullName,
        normalizedName,
        preferredName,
        gender,
        birthPlace,
        birthDate,
        nationality,
        phone,
        normalizedPhone,
        email,
        normalizedEmail,
        address,
        city,
        province,
        country,
        guestSegment,
        vipStatus,
        preferences,
        notes,
        identityType,
        identityNumber,
        normalizedIdentity,
        identityPath,
        hasValidIdentity,
        rtRw,
        villageKelurahan,
        districtKecamatan,
        religion,
        maritalStatus,
        occupation,
        citizenship,
        validUntil,
        ktpOcrConfidence,
        ktpOcrProvider,
        ktpExtractedAt,
        createdBy,
        propertyId
      ]
    );
    let createdGuest = res.rows[0];

    // Ensure guest_code is populated
    const guestCode = input.guest_code || `GST-${String(createdGuest.id).padStart(5, '0')}`;
    const updateCodeRes = await client.query(
      `UPDATE guests SET guest_code = $1 WHERE id = $2 RETURNING *`,
      [guestCode, createdGuest.id]
    );
    createdGuest = updateCodeRes.rows[0];

    await writeGuestAudit(client, {
      action: 'GUEST_CREATE',
      entity: 'GUEST',
      recordId: createdGuest.id,
      newValue: createdGuest,
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
    return createdGuest;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function updateGuest(
  pool: Pool,
  guestId: number,
  input: GuestUpdateInput,
  correlationId?: string
): Promise<Guest> {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  await assertPropertyExists(pool, propertyId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Authorize property access
    await assertGuestBelongsToProperty(client, guestId, propertyId);

    const existingRes = await client.query('SELECT * FROM guests WHERE id = $1 FOR UPDATE', [guestId]);
    if ((existingRes.rowCount ?? 0) === 0) {
      throw httpError(404, 'GUEST_NOT_FOUND', `guest ${guestId} not found`);
    }
    const existing = existingRes.rows[0];

    const fullName = (input.full_name !== undefined ? String(input.full_name || '').trim() : String(existing.full_name || '').trim()).toUpperCase();
    if (!fullName) {
      throw httpError(400, 'VALIDATION_ERROR', 'full_name must not be empty');
    }

    const guestCode = input.guest_code !== undefined ? (input.guest_code ? String(input.guest_code).trim().toUpperCase() : null) : existing.guest_code;
    const preferredName = input.preferred_name !== undefined ? (input.preferred_name ? String(input.preferred_name).trim().toUpperCase() : null) : existing.preferred_name;
    const gender = input.gender !== undefined ? normalizeGender(input.gender) : existing.gender;
    const birthPlace = input.birth_place !== undefined ? (input.birth_place ? String(input.birth_place).trim().toUpperCase() : null) : existing.birth_place;
    const birthDate = input.birth_date !== undefined ? (input.birth_date ? String(input.birth_date).trim() : null) : existing.birth_date;
    const nationality = input.nationality !== undefined ? (input.nationality ? String(input.nationality).trim().toUpperCase() : 'ID') : existing.nationality;
    const phone = input.phone !== undefined ? normalizePhone(input.phone) : existing.phone;
    const normalizedPhone = phone ? normalizeDigitsOnly(phone) : null;
    const email = input.email !== undefined ? normalizeEmail(input.email) : existing.email;
    const normalizedEmail = email;
    const address = input.address !== undefined ? (input.address ? String(input.address).trim().toUpperCase() : null) : existing.address;
    const city = input.city !== undefined ? (input.city ? String(input.city).trim().toUpperCase() : null) : existing.city;
    const province = input.province !== undefined ? (input.province ? String(input.province).trim().toUpperCase() : null) : existing.province;
    const country = input.country !== undefined ? (input.country ? String(input.country).trim().toUpperCase() : 'INDONESIA') : existing.country;
    const guestSegment = input.guest_segment !== undefined ? (input.guest_segment ? String(input.guest_segment).trim() : 'Reguler') : existing.guest_segment;
    const vipStatus = input.vip_status !== undefined ? normalizeVipStatus(input.vip_status) : existing.vip_status;
    const preferences = input.preferences !== undefined ? (input.preferences ? String(input.preferences).trim().toUpperCase() : null) : existing.preferences;
    const isBlacklisted = input.is_blacklisted !== undefined ? Boolean(input.is_blacklisted) : existing.is_blacklisted;
    const blacklistReason = input.blacklist_reason !== undefined ? (input.blacklist_reason ? String(input.blacklist_reason).trim().toUpperCase() : null) : existing.blacklist_reason;
    const identityType = input.identity_type !== undefined ? (input.identity_type ? String(input.identity_type).trim().toUpperCase() : null) : existing.identity_type;
    const identityNumber = input.identity_number !== undefined ? (input.identity_number ? String(input.identity_number).trim().toUpperCase() : null) : existing.identity_number;
    const normalizedIdentity = identityNumber ? normalizeIdentityNumber(identityNumber) : null;
    const identityPath = input.identity_path !== undefined ? (input.identity_path ? String(input.identity_path).trim() : null) : existing.identity_path;
    const hasValidIdentity = input.has_valid_identity !== undefined
      ? Boolean(input.has_valid_identity)
      : (Boolean(identityNumber || identityPath) || existing.has_valid_identity);
    const rtRw = input.rt_rw !== undefined ? (input.rt_rw ? String(input.rt_rw).trim() : null) : existing.rt_rw;
    const villageKelurahan = input.village_kelurahan !== undefined ? (input.village_kelurahan ? String(input.village_kelurahan).trim().toUpperCase() : null) : existing.village_kelurahan;
    const districtKecamatan = input.district_kecamatan !== undefined ? (input.district_kecamatan ? String(input.district_kecamatan).trim().toUpperCase() : null) : existing.district_kecamatan;
    const religion = input.religion !== undefined ? (input.religion ? String(input.religion).trim().toUpperCase() : null) : existing.religion;
    const maritalStatus = input.marital_status !== undefined ? (input.marital_status ? String(input.marital_status).trim().toUpperCase() : null) : existing.marital_status;
    const occupation = input.occupation !== undefined ? (input.occupation ? String(input.occupation).trim().toUpperCase() : null) : existing.occupation;
    const citizenship = input.citizenship !== undefined ? (input.citizenship ? String(input.citizenship).trim().toUpperCase() : null) : existing.citizenship;
    const validUntil = input.valid_until !== undefined ? (input.valid_until ? String(input.valid_until).trim() : null) : existing.valid_until;
    const ktpOcrConfidence = input.ktp_ocr_confidence !== undefined ? input.ktp_ocr_confidence : existing.ktp_ocr_confidence;
    const ktpOcrProvider = input.ktp_ocr_provider !== undefined ? (input.ktp_ocr_provider ? String(input.ktp_ocr_provider).trim() : null) : existing.ktp_ocr_provider;

    // ktp_regency_id: preserve existing when input is undefined/null; validate only when a number is provided.
    let ktpRegencyId: number | null = existing.ktp_regency_id ?? null;
    let resolvedRegencyCity: string | null = null;
    let resolvedRegencyProvince: string | null = null;
    if (input.ktp_regency_id !== undefined && input.ktp_regency_id !== null) {
      const parsed = Number(input.ktp_regency_id);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw httpError(400, 'INVALID_KTP_REGENCY_ID', 'ID kabupaten/kota KTP tidak valid.');
      }
      const regCheck = await client.query(
        `SELECT r.name AS regency_name, p.name AS province_name
         FROM regencies r
         LEFT JOIN provinces p ON p.bps_code = r.province_bps_code
         WHERE r.id = $1
         LIMIT 1`,
        [parsed]
      );
      if ((regCheck.rowCount ?? 0) === 0) {
        throw httpError(400, 'INVALID_KTP_REGENCY_ID', 'Kota/Kabupaten KTP tidak ditemukan.');
      }
      ktpRegencyId = parsed;
      resolvedRegencyCity = regCheck.rows[0].regency_name || null;
      resolvedRegencyProvince = regCheck.rows[0].province_name || null;
    }

    const finalCity = city || resolvedRegencyCity || existing.city || null;
    const finalProvince = province || resolvedRegencyProvince || existing.province || null;

    const notes = input.notes !== undefined ? (input.notes ? String(input.notes).trim() : null) : existing.notes;
    const isArchived = input.is_archived !== undefined ? Boolean(input.is_archived) : existing.is_archived;
    const isActive = input.is_active !== undefined ? Boolean(input.is_active) : existing.is_active;

    if (normalizedIdentity && normalizedIdentity !== existing.normalized_identity_number) {
      const dupNikRes = await client.query(
        `SELECT id, full_name FROM guests
         WHERE created_property_id = $1
           AND normalized_identity_number = $2
           AND id <> $3
         LIMIT 1`,
        [propertyId, normalizedIdentity, guestId]
      );
      if ((dupNikRes.rowCount ?? 0) > 0) {
        throw httpError(
          409,
          'DUPLICATE_IDENTITY_NUMBER',
          `Nomor identitas sudah terdaftar pada profil tamu lain (#${dupNikRes.rows[0].id}).`
        );
      }
    }

    const normalizedName = fullName.toLowerCase();
    const res = await client.query(
      `UPDATE guests
       SET full_name = $1, normalized_name = $2, guest_code = COALESCE($3, guest_code), preferred_name = $4, gender = $5, birth_place = $6, birth_date = $7,
           nationality = $8, phone = $9, normalized_phone = $10, email = $11, normalized_email = $12, address = $13, city = $14,
           province = $15, country = $16, guest_segment = $17, vip_status = $18, preferences = $19, is_blacklisted = $20,
           blacklist_reason = $21, notes = $22, identity_type = $23, identity_number = $24, normalized_identity_number = $25,
           identity_path = $26, has_valid_identity = $27, rt_rw = $28, village_kelurahan = $29, district_kecamatan = $30,
           religion = $31, marital_status = $32, occupation = $33, citizenship = $34, valid_until = $35,
            ktp_ocr_confidence = $36, ktp_ocr_provider = $37,
            ktp_regency_id = $38,
            is_archived = $39, is_active = $40, updated_at = NOW()
        WHERE id = $41
       RETURNING *`,
      [
        fullName,
        normalizedName,
        guestCode,
        preferredName,
        gender,
        birthPlace,
        birthDate,
        nationality,
        phone,
        normalizedPhone,
        email,
        normalizedEmail,
        address,
        finalCity,
        finalProvince,
        country,
        guestSegment,
        vipStatus,
        preferences,
        isBlacklisted,
        blacklistReason,
        notes,
        identityType,
        identityNumber,
        normalizedIdentity,
        identityPath,
        hasValidIdentity,
        rtRw,
        villageKelurahan,
        districtKecamatan,
        religion,
        maritalStatus,
        occupation,
        citizenship,
        validUntil,
        ktpOcrConfidence,
        ktpOcrProvider,
        ktpRegencyId,
        isArchived,
        isActive,
        guestId
      ]
    );
    const updated = res.rows[0];

    await writeGuestAudit(client, {
      action: 'GUEST_UPDATE',
      entity: 'GUEST',
      recordId: guestId,
      newValue: {
        ...updated,
        before: existing,
        after: updated
      },
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function archiveGuest(
  pool: Pool,
  guestId: number,
  propertyId: number,
  correlationId?: string
): Promise<Guest> {
  await assertPropertyExists(pool, propertyId);
  await assertGuestBelongsToProperty(pool, guestId, propertyId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `UPDATE guests
       SET is_archived = TRUE, is_active = FALSE, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [guestId]
    );
    const updated = res.rows[0];

    await writeGuestAudit(client, {
      action: 'GUEST_ARCHIVE',
      entity: 'GUEST',
      recordId: guestId,
      newValue: updated,
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function restoreGuest(
  pool: Pool,
  guestId: number,
  propertyId: number,
  correlationId?: string
): Promise<Guest> {
  await assertPropertyExists(pool, propertyId);
  await assertGuestBelongsToProperty(pool, guestId, propertyId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `UPDATE guests
       SET is_archived = FALSE, is_active = TRUE, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [guestId]
    );
    const updated = res.rows[0];

    await writeGuestAudit(client, {
      action: 'GUEST_RESTORE',
      entity: 'GUEST',
      recordId: guestId,
      newValue: updated,
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteGuest(
  pool: Pool,
  guestId: number,
  propertyId: number,
  correlationId?: string
): Promise<{ deleted: boolean }> {
  await assertPropertyExists(pool, propertyId);
  await assertGuestBelongsToProperty(pool, guestId, propertyId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Check if guest is linked to any reservation
    const stayCheck = await client.query(
      `SELECT COUNT(*)::int AS count FROM reservation_guests WHERE guest_id = $1`,
      [guestId]
    );
    if ((stayCheck.rows[0]?.count || 0) > 0) {
      throw httpError(
        409,
        'GUEST_HAS_STAY_HISTORY',
        'Tamu memiliki riwayat reservasi dan tidak dapat dihapus secara permanen. Silakan gunakan fitur Arsipkan Tamu untuk menonaktifkannya.'
      );
    }

    await client.query(`DELETE FROM guests WHERE id = $1`, [guestId]);

    await writeGuestAudit(client, {
      action: 'GUEST_DELETE',
      entity: 'GUEST',
      recordId: guestId,
      newValue: { deleted_id: guestId },
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
    return { deleted: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function matchGuest(
  pool: Pool,
  propertyId: number,
  query: { name?: string; phone?: string; email?: string }
): Promise<{ classification: MatchClassification; candidates: Guest[] }> {
  await assertPropertyExists(pool, propertyId);

  const name = query.name ? query.name.trim() : '';
  const phone = normalizePhone(query.phone);
  const email = normalizeEmail(query.email);

  if (!name && !phone && !email) {
    return { classification: 'NEW_GUEST', candidates: [] };
  }

  const baseFilter = `
    (
      g.created_property_id = $1
      OR EXISTS (
        SELECT 1
        FROM reservation_guests rg
        JOIN reservations r ON rg.reservation_id = r.id
        JOIN bookings b ON r.booking_id = b.id
        WHERE rg.guest_id = g.id AND b.property_id = $1
      )
    )
  `;

  const conditions: string[] = [];
  const params: any[] = [propertyId];

  if (phone) {
    params.push(phone);
    conditions.push(`g.phone = $${params.length}`);
  }
  if (email) {
    params.push(email);
    conditions.push(`LOWER(g.email) = LOWER($${params.length})`);
  }
  if (name) {
    params.push(name);
    conditions.push(`LOWER(g.full_name) = LOWER($${params.length})`);
  }

  const res = await pool.query(
    `SELECT g.*, COALESCE(g.guest_code, 'GST-' || LPAD(g.id::text, 5, '0')) AS guest_code
     FROM guests g
     WHERE ${baseFilter} AND (${conditions.join(' OR ')})
     ORDER BY g.updated_at DESC LIMIT 10`,
    params
  );

  if (res.rows.length === 0) {
    return { classification: 'NEW_GUEST', candidates: [] };
  }

  return { classification: 'POSSIBLE_MATCH', candidates: res.rows };
}

// ---------------------------------------------------------------------------
// Reservation Guests Relations
// ---------------------------------------------------------------------------

export async function listReservationGuests(
  pool: Pool,
  reservationId: number,
  propertyId: number
): Promise<ReservationGuest[]> {
  await assertPropertyExists(pool, propertyId);
  await assertReservationBelongsToProperty(pool, reservationId, propertyId);

  const res = await pool.query(
    `SELECT
       rg.*,
       g.full_name,
       g.phone,
       g.email,
       g.vip_status,
       g.is_blacklisted,
       g.identity_type,
       g.identity_number,
       g.identity_path,
       g.has_valid_identity
     FROM reservation_guests rg
     JOIN guests g ON rg.guest_id = g.id
     WHERE rg.reservation_id = $1
     ORDER BY
       CASE rg.role
         WHEN 'PRIMARY_GUEST' THEN 1
         WHEN 'BOOKER' THEN 2
         WHEN 'ADDITIONAL_GUEST' THEN 3
         ELSE 4
       END,
       rg.created_at ASC`,
    [reservationId]
  );

  return res.rows;
}

export async function addReservationGuest(
   pool: Pool,
   reservationId: number,
   propertyId: number,
   input: ReservationGuestCreateInput,
   correlationId?: string,
   actorUserId?: number | null
 ): Promise<ReservationGuest> {
   await assertPropertyExists(pool, propertyId);
   await assertReservationBelongsToProperty(pool, reservationId, propertyId);

   const guestId = Number(input.guest_id);
   if (!Number.isInteger(guestId) || guestId <= 0) {
     throw httpError(400, 'VALIDATION_ERROR', 'guest_id must be a positive integer');
   }
   await assertGuestBelongsToProperty(pool, guestId, propertyId);

   const role = normalizeRole(input.role);
   const relationship = input.relationship ? String(input.relationship).trim() || null : null;
   const isStaying = input.is_staying !== undefined ? Boolean(input.is_staying) : true;
   const identityVerified = input.identity_verified !== undefined ? Boolean(input.identity_verified) : false;
   const relationSource = input.relation_source ? String(input.relation_source).trim() : 'MANUAL_ENTRY';
   const expectedPrimaryGuestId = input.expected_primary_guest_id ? Number(input.expected_primary_guest_id) : null;
   const isCheckinIdentityConfirm = relationSource === 'CHECKIN_IDENTITY_CONFIRMATION' && role === 'PRIMARY_GUEST';

   const client = await pool.connect();
   try {
     await client.query('BEGIN');

     // Invariant: Exactly 1 PRIMARY_GUEST per reservation
     if (role === 'PRIMARY_GUEST') {
       // Canonical lock order: reservations first, then reservation_guests.
       // This matches check-in lock order (rooms → reservations → reservation_guests)
       // to prevent deadlocks.
       if (isCheckinIdentityConfirm) {
         // Lock the reservation row first (same lock as check-in transaction)
         await client.query(
           'SELECT id FROM reservations WHERE id = $1 FOR UPDATE',
           [reservationId]
         );
       }

        const existingPrimaryRes = await client.query(
          `SELECT id, guest_id FROM reservation_guests WHERE reservation_id = $1 AND role = 'PRIMARY_GUEST' FOR UPDATE`,
          [reservationId]
        );
        if ((existingPrimaryRes.rowCount ?? 0) > 0) {
          // CAS validation for CHECKIN_IDENTITY_CONFIRMATION
          if (isCheckinIdentityConfirm && expectedPrimaryGuestId !== null) {
            const currentPrimaryGuestId = Number(existingPrimaryRes.rows[0].guest_id);
            if (currentPrimaryGuestId !== expectedPrimaryGuestId) {
              await client.query('ROLLBACK');
              throw httpError(409, 'PRIMARY_GUEST_CHANGED', 'PRIMARY_GUEST has changed since the identity was confirmed. Please refresh and retry.');
            }
          }

          // Replace existing primary guest relation
          const existingId = existingPrimaryRes.rows[0].id;
          const currentGuestId = Number(existingPrimaryRes.rows[0].guest_id);

          await client.query(
            `UPDATE reservation_guests
             SET guest_id = $1, relationship = $2, is_staying = $3, identity_verified = $4,
                 relation_source = $5, updated_at = NOW()
             WHERE id = $6`,
            [guestId, relationship, isStaying, identityVerified, relationSource, existingId]
          );

           // Atomic snapshot sync for CHECKIN_IDENTITY_CONFIRMATION
           if (isCheckinIdentityConfirm) {
             await client.query(
               `UPDATE reservations SET
                  guest_name = (SELECT full_name FROM guests WHERE id = $1),
                  guest_phone = (SELECT phone FROM guests WHERE id = $1),
                  identity_number = (SELECT identity_number FROM guests WHERE id = $1),
                  has_valid_identity = (SELECT has_valid_identity FROM guests WHERE id = $1),
                  ktp_path = (SELECT identity_path FROM guests WHERE id = $1)
                WHERE id = $2`,
               [guestId, reservationId]
             );
          }

           await writeGuestAudit(client, {
             action: 'PRIMARY_GUEST_REPLACE',
             entity: 'RESERVATION_GUEST',
             recordId: existingId,
             newValue: {
               reservation_id: reservationId,
               previous_guest_id: currentGuestId,
               new_guest_id: guestId,
               role,
               relation_source: relationSource
             },
             propertyId,
             correlationId,
             actorUserId
           });

          await client.query('COMMIT');
          const updatedRes = await client.query('SELECT * FROM reservation_guests WHERE id = $1', [existingId]);
          return updatedRes.rows[0];
        }

        // MISSING-ROW GUARD: CHECKIN_IDENTITY_CONFIRMATION requires an existing
        // PRIMARY_GUEST row. If expected_primary_guest_id is provided and the
        // relation is missing, this violates CAS semantics — treat as changed.
        if (isCheckinIdentityConfirm && expectedPrimaryGuestId !== null) {
          await client.query('ROLLBACK');
          throw httpError(409, 'PRIMARY_GUEST_CHANGED', 'PRIMARY_GUEST relation not found or has changed since the identity was confirmed. Please refresh and retry.');
        }
     }

     const res = await client.query(
       `INSERT INTO reservation_guests (
         reservation_id, guest_id, role, relationship, is_staying,
         identity_verified, relation_source, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       ON CONFLICT (reservation_id, guest_id, role)
       DO UPDATE SET
         relationship = EXCLUDED.relationship,
         is_staying = EXCLUDED.is_staying,
         identity_verified = EXCLUDED.identity_verified,
         updated_at = NOW()
       RETURNING *`,
       [reservationId, guestId, role, relationship, isStaying, identityVerified, relationSource]
     );

     const createdRelation = res.rows[0];

     await writeGuestAudit(client, {
       action: 'RESERVATION_GUEST_ADD',
       entity: 'RESERVATION_GUEST',
       recordId: createdRelation.id,
       newValue: createdRelation,
       propertyId,
       correlationId
     });

     await client.query('COMMIT');
     return createdRelation;
   } catch (err) {
     await client.query('ROLLBACK').catch(() => {});
     throw err;
   } finally {
     client.release();
   }
 }

export async function updateReservationGuest(
  pool: Pool,
  reservationId: number,
  relationId: number,
  propertyId: number,
  input: ReservationGuestUpdateInput,
  correlationId?: string
): Promise<ReservationGuest> {
  await assertPropertyExists(pool, propertyId);
  await assertReservationBelongsToProperty(pool, reservationId, propertyId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT * FROM reservation_guests WHERE id = $1 AND reservation_id = $2 FOR UPDATE`,
      [relationId, reservationId]
    );
    if ((existingRes.rowCount ?? 0) === 0) {
      throw httpError(404, 'RELATION_NOT_FOUND', `reservation guest relation ${relationId} not found`);
    }
    const existing = existingRes.rows[0];

    const targetRole = input.role !== undefined ? normalizeRole(input.role) : existing.role;
    const relationship = input.relationship !== undefined ? (input.relationship ? String(input.relationship).trim() : null) : existing.relationship;
    const isStaying = input.is_staying !== undefined ? Boolean(input.is_staying) : existing.is_staying;
    const identityVerified = input.identity_verified !== undefined ? Boolean(input.identity_verified) : existing.identity_verified;

    // Invariant: Only 1 PRIMARY_GUEST allowed
    if (targetRole === 'PRIMARY_GUEST' && existing.role !== 'PRIMARY_GUEST') {
      const otherPrimary = await client.query(
        `SELECT id FROM reservation_guests WHERE reservation_id = $1 AND role = 'PRIMARY_GUEST' AND id != $2`,
        [reservationId, relationId]
      );
      if ((otherPrimary.rowCount ?? 0) > 0) {
        throw httpError(409, 'PRIMARY_GUEST_CONFLICT', 'reservation already has a primary guest');
      }
    }

    const res = await client.query(
      `UPDATE reservation_guests
       SET role = $1, relationship = $2, is_staying = $3, identity_verified = $4, updated_at = NOW()
       WHERE id = $5
       RETURNING *`,
      [targetRole, relationship, isStaying, identityVerified, relationId]
    );

    const updated = res.rows[0];

    await writeGuestAudit(client, {
      action: 'RESERVATION_GUEST_UPDATE',
      entity: 'RESERVATION_GUEST',
      recordId: relationId,
      newValue: updated,
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteReservationGuest(
  pool: Pool,
  reservationId: number,
  relationId: number,
  propertyId: number,
  correlationId?: string
): Promise<void> {
  await assertPropertyExists(pool, propertyId);
  await assertReservationBelongsToProperty(pool, reservationId, propertyId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT * FROM reservation_guests WHERE id = $1 AND reservation_id = $2 FOR UPDATE`,
      [relationId, reservationId]
    );
    if ((existingRes.rowCount ?? 0) === 0) {
      throw httpError(404, 'RELATION_NOT_FOUND', `reservation guest relation ${relationId} not found`);
    }
    const existing = existingRes.rows[0];

    // Invariant: Do not delete the only PRIMARY_GUEST unless replacing
    if (existing.role === 'PRIMARY_GUEST') {
      const allGuests = await client.query(
        `SELECT id, role FROM reservation_guests WHERE reservation_id = $1`,
        [reservationId]
      );
      if (allGuests.rowCount === 1) {
        throw httpError(409, 'PRIMARY_GUEST_REQUIRED', 'cannot delete the only primary guest of a reservation');
      }
    }

    await client.query('DELETE FROM reservation_guests WHERE id = $1', [relationId]);

    await writeGuestAudit(client, {
      action: 'RESERVATION_GUEST_REMOVE',
      entity: 'RESERVATION_GUEST',
      recordId: relationId,
      newValue: existing,
      propertyId,
      correlationId
    });

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface SyncPrimaryGuestInput {
  guestPhone?: string | null;
  guestName?: string | null;
  propertyId?: number | null;
  relationSource?: string;
}

/**
 * Authoritatively synchronizes primary staying guest phone between reservation write-paths
 * and the canonical guests table via reservation_guests (role = 'PRIMARY_GUEST').
 *
 * Invariants:
 * 1. Do not overwrite an existing valid canonical phone with empty input.
 * 2. Synchronize normalized_phone using canonical normalizeDigitsOnly.
 * 3. Never swallow database errors silently.
 * 4. Narrow scope: phone + normalized_phone (and name if explicitly provided).
 *    Never touches identityNumber, ktpPath, or hasValidIdentity.
 * 5. Fail closed if PRIMARY_GUEST relation is missing; do not guess identity by phone.
 */
export async function syncPrimaryGuestFromReservation(
  client: PoolClient,
  reservationId: number,
  input: SyncPrimaryGuestInput
): Promise<number> {
  const rawPhone = input.guestPhone !== undefined && input.guestPhone !== null ? String(input.guestPhone).trim() : null;
  const normPhone = rawPhone ? normalizeDigitsOnly(rawPhone) : null;
  const rawName = input.guestName !== undefined && input.guestName !== null ? String(input.guestName).trim() : null;

  // 1. Lock and check if PRIMARY_GUEST is already linked in reservation_guests
  const pgLinkRes = await client.query(
    `SELECT rg.id AS link_id, rg.guest_id, g.phone, g.normalized_phone, g.full_name,
            g.normalized_name, g.has_valid_identity, g.created_property_id
     FROM reservation_guests rg
     JOIN guests g ON g.id = rg.guest_id
     WHERE rg.reservation_id = $1 AND rg.role = 'PRIMARY_GUEST'
     FOR UPDATE OF rg, g
     LIMIT 1`,
    [reservationId]
  );

  if ((pgLinkRes.rowCount ?? 0) === 0) {
    const err: any = new Error(
      `CANONICAL_PRIMARY_GUEST_MISSING: Reservation #${reservationId} does not have a linked PRIMARY_GUEST relation.`
    );
    err.statusCode = 404;
    err.code = 'PRIMARY_GUEST_RELATION_MISSING';
    throw err;
  }

  const existingGuest = pgLinkRes.rows[0];
  const guestId = Number(existingGuest.guest_id);
  const currentNormName = String(existingGuest.full_name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  const targetNormName = rawName
    ? rawName.replace(/\s+/g, ' ').toLowerCase()
    : null;
  const existingNormPhone =
    existingGuest.normalized_phone || normalizeDigitsOnly(existingGuest.phone);
  const nameChanged = Boolean(
    targetNormName && currentNormName && targetNormName !== currentNormName
  );
  const phoneChanged = Boolean(normPhone && normPhone !== existingNormPhone);

  if (nameChanged || phoneChanged) {
    const sharedRes = await client.query(
      `SELECT COUNT(*)::int AS other_count
       FROM reservation_guests
       WHERE guest_id = $1 AND reservation_id <> $2`,
      [guestId, reservationId]
    );
    const isSharedAcrossReservations = Number(sharedRes.rows[0]?.other_count || 0) > 0;

    if (nameChanged) {
      const err: any = new Error(
        isSharedAcrossReservations
          ? 'SHARED_PRIMARY_GUEST_CONFLICT: Tamu utama pada reservasi ini terhubung ke profil bersama. Pilih atau buat profil tamu menginap yang sesuai tanpa menimpa profil bersama.'
          : 'GUEST_IDENTITY_TARGET_MISMATCH: Nama tamu menginap berbeda dari profil tamu yang terhubung. Pilih profil tamu yang sesuai atau lengkapi KTP tamu baru.'
      );
      err.statusCode = 409;
      err.code = isSharedAcrossReservations
        ? 'SHARED_PRIMARY_GUEST_CONFLICT'
        : 'GUEST_IDENTITY_TARGET_MISMATCH';
      throw err;
    }

    if (isSharedAcrossReservations && phoneChanged && !existingGuest.has_valid_identity) {
      const err: any = new Error(
        'SHARED_PRIMARY_GUEST_CONFLICT: Tamu utama pada reservasi ini masih menggunakan profil grup bersama dan belum memiliki identitas terverifikasi. Lengkapi identitas tamu kamar ini terlebih dahulu sebelum mengubah nomor telepon master.'
      );
      err.statusCode = 409;
      err.code = 'SHARED_PRIMARY_GUEST_CONFLICT';
      throw err;
    }
  }

  // 2. Authoritatively synchronize phone (and name if explicitly supplied for same person).
  const updatedGuestRes = await client.query(
    `UPDATE guests
     SET phone = CASE
           WHEN $1::VARCHAR IS NOT NULL AND TRIM($1::VARCHAR) <> '' THEN $1::VARCHAR
           ELSE phone
         END,
         normalized_phone = CASE
           WHEN $2::VARCHAR IS NOT NULL AND TRIM($2::VARCHAR) <> '' THEN $2::VARCHAR
           ELSE normalized_phone
         END,
         full_name = CASE
           WHEN $3::VARCHAR IS NOT NULL AND TRIM($3::VARCHAR) <> '' THEN $3::VARCHAR
           ELSE full_name
         END,
         normalized_name = CASE
           WHEN $3::VARCHAR IS NOT NULL AND TRIM($3::VARCHAR) <> '' THEN LOWER($3::VARCHAR)
           ELSE normalized_name
         END,
         updated_at = NOW()
     WHERE id = $4
     RETURNING id, full_name, phone, normalized_phone, created_property_id`,
    [
      rawPhone || null,
      normPhone || null,
      rawName || null,
      guestId
    ]
  );

  const auditPropertyId = Number(
    input.propertyId || existingGuest.created_property_id || 0
  );
  if ((nameChanged || phoneChanged) && Number.isInteger(auditPropertyId) && auditPropertyId > 0) {
    const afterGuest = updatedGuestRes.rows[0] || {};
    await writeGuestAudit(client, {
      action: 'GUEST_UPDATE',
      entity: 'GUEST',
      recordId: guestId,
      newValue: {
        reservation_id: reservationId,
        relation_source: input.relationSource || 'RESERVATION_SYNC',
        before: {
          full_name: existingGuest.full_name,
          phone: existingGuest.phone,
          normalized_phone: existingGuest.normalized_phone
        },
        after: {
          full_name: afterGuest.full_name,
          phone: afterGuest.phone,
          normalized_phone: afterGuest.normalized_phone
        }
      },
      propertyId: auditPropertyId
    });
  }

  return guestId;
}

export interface BulkImportGuestRowInput {
  row_number?: number;
  full_name?: string;
  phone?: string | null;
  email?: string | null;
  identity_type?: string | null;
  identity_number?: string | null;
  gender?: string | null;
  birth_place?: string | null;
  birth_date?: string | null;
  citizenship?: string | null;
  city?: string | null;
  address?: string | null;
  notes?: string | null;
  action?: 'CREATE' | 'MERGE' | 'SKIP';
  target_guest_id?: number | null;
}

export async function bulkImportGuests(
  pool: Pool,
  input: {
    property_id: number;
    mode: 'preview' | 'commit';
    rows: BulkImportGuestRowInput[];
    created_by?: string | null;
  },
  correlationId?: string,
  actorUserId?: number | null
) {
  const propertyId = parsePropertyId(input.property_id, 'property_id');
  await assertPropertyExists(pool, propertyId);
  await ensureGuestCrmTables(pool);

  const mode = input.mode === 'commit' ? 'commit' : 'preview';
  const rawRows = Array.isArray(input.rows) ? input.rows : [];
  if (rawRows.length === 0) {
    throw httpError(400, 'VALIDATION_ERROR', 'Tidak ada baris data pelanggan untuk diimport.');
  }
  if (rawRows.length > 2000) {
    throw httpError(400, 'VALIDATION_ERROR', 'Maksimal 2.000 baris per proses import.');
  }

  const { guests: existingGuests } = await searchGuests(pool, propertyId, undefined, 2000, 0, undefined, false);

  const byNik = new Map<string, GuestWithStats>();
  const byPhone = new Map<string, GuestWithStats>();
  const byName = new Map<string, GuestWithStats>();
  const byId = new Map<number, GuestWithStats>();

  for (const g of existingGuests) {
    byId.set(Number(g.id), g);
    const nik = normalizeIdentityNumber(g.identity_number);
    if (nik && nik.length >= 6 && !byNik.has(nik)) {
      byNik.set(nik, g);
    }
    const ph = normalizeDigitsOnly(g.phone);
    if (ph && ph.length >= 7 && !byPhone.has(ph)) {
      byPhone.set(ph, g);
    }
    const nm = String(g.full_name || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (nm && !byName.has(nm)) {
      byName.set(nm, g);
    }
  }

  function normalizeDateStr(raw: unknown): string | null {
    if (!raw) return null;
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
      return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    return null;
  }

  function mapGenderInput(raw: unknown): 'MALE' | 'FEMALE' | 'OTHER' | null {
    if (!raw) return null;
    const s = String(raw).trim().toUpperCase();
    if (['L', 'LK', 'LAKI-LAKI', 'LAKI', 'PRIA', 'MALE', 'M'].includes(s)) return 'MALE';
    if (['P', 'PR', 'PEREMPUAN', 'WANITA', 'FEMALE', 'F', 'W'].includes(s)) return 'FEMALE';
    if (s === 'OTHER') return 'OTHER';
    return null;
  }

  const previewItems = rawRows.map((r, idx) => {
    const rowNumber = Number(r.row_number || idx + 2);
    const fullName = String(r.full_name || '').trim().replace(/\s+/g, ' ').toUpperCase();
    const phone = normalizePhone(r.phone);
    const normPhone = normalizeDigitsOnly(phone);
    const email = normalizeEmail(r.email);
    const identityType = String(r.identity_type || 'KTP').trim().toUpperCase() || 'KTP';
    const identityNumber = r.identity_number ? String(r.identity_number).trim().toUpperCase() : null;
    const normNik = normalizeIdentityNumber(identityNumber);
    const gender = mapGenderInput(r.gender);
    const birthPlace = r.birth_place ? String(r.birth_place).trim().toUpperCase() : null;
    const birthDate = normalizeDateStr(r.birth_date);
    const rawCit = String(r.citizenship || 'WNI').trim().toUpperCase();
    const citizenship = rawCit === 'WNA' || rawCit === 'ASING' || rawCit === 'FOREIGN' ? 'WNA' : 'WNI';
    const city = r.city ? String(r.city).trim().toUpperCase() : null;
    const address = r.address ? String(r.address).trim().toUpperCase() : null;
    const notes = r.notes ? String(r.notes).trim().toUpperCase() : null;

    if (!fullName) {
      return {
        row_number: rowNumber,
        status: 'INVALID' as const,
        recommended_action: 'SKIP' as const,
        action: 'SKIP' as const,
        match_reason: 'Nama lengkap kosong',
        matched_guest: null,
        row_data: {
          full_name: '',
          phone,
          email,
          identity_type: identityType,
          identity_number: identityNumber,
          gender,
          birth_place: birthPlace,
          birth_date: birthDate,
          citizenship,
          city,
          address,
          notes,
        },
      };
    }

    let matched: GuestWithStats | null = null;
    let matchReason = '';

    if (r.target_guest_id && byId.has(Number(r.target_guest_id))) {
      matched = byId.get(Number(r.target_guest_id)) || null;
      matchReason = 'Dipilih untuk Merger';
    } else if (normNik && normNik.length >= 6 && byNik.has(normNik)) {
      matched = byNik.get(normNik) || null;
      matchReason = 'NIK / No. Identitas Sama';
    } else if (normPhone && normPhone.length >= 7 && byPhone.has(normPhone)) {
      matched = byPhone.get(normPhone) || null;
      matchReason = 'No. Telepon / WhatsApp Sama';
    } else if (byName.has(fullName)) {
      matched = byName.get(fullName) || null;
      matchReason = 'Nama Pelanggan Sama';
    }

    const status = matched ? ('DUPLICATE' as const) : ('NEW' as const);
    const recommendedAction = matched ? ('MERGE' as const) : ('CREATE' as const);
    const chosenAction = r.action && ['CREATE', 'MERGE', 'SKIP'].includes(r.action)
      ? r.action
      : recommendedAction;

    return {
      row_number: rowNumber,
      status,
      recommended_action: recommendedAction,
      action: chosenAction,
      match_reason: matchReason || null,
      matched_guest: matched
        ? {
            id: matched.id,
            guest_code: matched.guest_code,
            full_name: matched.full_name,
            phone: matched.phone,
            email: matched.email,
            identity_number: matched.identity_number,
            city: matched.city,
            birth_date: matched.birth_date,
            citizenship: matched.citizenship,
            visit_count: matched.visit_count,
            total_spend: matched.total_spend,
          }
        : null,
      row_data: {
        full_name: fullName,
        phone,
        email,
        identity_type: identityType,
        identity_number: identityNumber,
        gender,
        birth_place: birthPlace,
        birth_date: birthDate,
        citizenship,
        city,
        address,
        notes,
      },
    };
  });

  if (mode === 'preview') {
    const newCount = previewItems.filter((i) => i.status === 'NEW').length;
    const dupCount = previewItems.filter((i) => i.status === 'DUPLICATE').length;
    const invalidCount = previewItems.filter((i) => i.status === 'INVALID').length;
    return {
      mode: 'preview',
      total_rows: previewItems.length,
      new_count: newCount,
      duplicate_count: dupCount,
      invalid_count: invalidCount,
      items: previewItems,
    };
  }

  // Commit mode
  let createdCount = 0;
  let mergedCount = 0;
  let skippedCount = 0;
  const errors: Array<{ row_number: number; message: string }> = [];

  for (const item of previewItems) {
    if (item.status === 'INVALID' || item.action === 'SKIP') {
      skippedCount++;
      continue;
    }

    const d = item.row_data;
    try {
      if (item.action === 'MERGE' && item.matched_guest?.id) {
        const targetId = Number(item.matched_guest.id);
        const existing = byId.get(targetId);
        await updateGuest(
          pool,
          targetId,
          {
            property_id: propertyId,
            full_name: existing?.full_name ? existing.full_name.toUpperCase() : d.full_name,
            phone: existing?.phone || d.phone || undefined,
            email: existing?.email || d.email || undefined,
            identity_type: existing?.identity_type || d.identity_type || undefined,
            identity_number: existing?.identity_number || d.identity_number || undefined,
            gender: (existing?.gender as any) || d.gender || undefined,
            birth_place: existing?.birth_place || d.birth_place || undefined,
            birth_date: existing?.birth_date || d.birth_date || undefined,
            citizenship: existing?.citizenship || d.citizenship || undefined,
            nationality: (existing?.citizenship || d.citizenship) === 'WNA' ? 'WNA' : 'WNI',
            city: existing?.city || d.city || undefined,
            address: existing?.address || d.address || undefined,
            notes: existing?.notes
              ? d.notes && !existing.notes.includes(d.notes)
                ? `${existing.notes} | ${d.notes}`
                : existing.notes
              : d.notes || undefined,
          },
          correlationId
        );
        mergedCount++;
      } else {
        await createGuest(
          pool,
          {
            property_id: propertyId,
            full_name: d.full_name,
            phone: d.phone,
            email: d.email,
            identity_type: d.identity_type,
            identity_number: d.identity_number,
            gender: d.gender,
            birth_place: d.birth_place,
            birth_date: d.birth_date,
            citizenship: d.citizenship,
            nationality: d.citizenship === 'WNA' ? 'WNA' : 'WNI',
            city: d.city,
            address: d.address,
            notes: d.notes,
            created_by: input.created_by || 'Import CRM',
          },
          correlationId
        );
        createdCount++;
      }
    } catch (err: any) {
      errors.push({
        row_number: item.row_number,
        message: String(err?.message || 'Gagal memproses baris'),
      });
    }
  }

  await writeGuestAudit(pool, {
    action: 'GUEST_CREATE',
    entity: 'GUEST',
    recordId: propertyId,
    newValue: {
      action: 'BULK_IMPORT_COMMIT',
      created_count: createdCount,
      merged_count: mergedCount,
      skipped_count: skippedCount,
      error_count: errors.length,
    },
    propertyId,
    correlationId,
    actorUserId,
  });

  return {
    mode: 'commit',
    total_rows: previewItems.length,
    created_count: createdCount,
    merged_count: mergedCount,
    skipped_count: skippedCount,
    error_count: errors.length,
    errors,
  };
}
