import type { Pool } from 'pg';
import { recordActivityLog } from '../activityLogs/activityLogService';

export interface HppVariableIngredient {
  id: string;
  product_id?: number | null;
  name: string;
  usage_qty: number;
  usage_unit: string;
  purchase_price: number;
  purchase_qty: number;
  purchase_unit: string;
  subtotal: number;
  unit_error?: boolean;
  unit_note?: string | null;
  source_badge?: string | null;
  master_match_type?: 'EXACT' | 'SIMILAR' | 'NEW';
  matched_master_id?: number | null;
  matched_master_name?: string | null;
  matched_master_code?: string | null;
  matched_master_cost?: number | null;
  matched_master_unit?: string | null;
}

export interface HppFixedCostItem {
  id: string;
  name: string;
  monthly_amount: number;
}

export interface MarketPriceSourceItem {
  source_name: string;
  price: number;
  badge?: 'Termurah' | 'Referensi' | 'Gudang Hotel' | null;
  url?: string | null;
}

export interface MarketPriceCommodity {
  id: string;
  name: string;
  category: 'Makanan & F&B' | 'Packaging' | 'Lainnya';
  is_popular: boolean;
  unit: string;
  primary_source: string;
  national_price: number;
  java_price: number;
  min_price: number;
  max_price: number;
  change_pct: number;
  trend_note: string;
  action_type: 'WAIT' | 'BUY_NOW' | 'STABLE';
  action_title: string;
  action_desc: string;
  seasonal_warning?: {
    title: string;
    desc: string;
  } | null;
  history_points: Array<{ date_label: string; price: number }>;
  regional_prices: Array<{ region: string; price: number; updated_at: string }>;
  sources: MarketPriceSourceItem[];
  hotel_last_cost?: number | null;
  last_synced_at?: string | null;
  source_origin?: 'COMMODITY' | 'MASTER_PRODUCT';
  product_id?: number | null;
  product_type?: 'RAW_MATERIAL' | 'SEMI_FINISHED' | 'FINISHED_GOOD' | null;
  item_code?: string | null;
}

let hppSchemaEnsured = false;

export async function ensureHppCalculatorSchema(pool: Pool): Promise<void> {
  if (hppSchemaEnsured) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pos_hpp_worksheets (
        id SERIAL PRIMARY KEY,
        property_id INTEGER NOT NULL DEFAULT 1,
        worksheet_name VARCHAR(150) NOT NULL DEFAULT 'OAK Lawang',
        product_id INTEGER,
        product_name VARCHAR(150) NOT NULL,
        category_name VARCHAR(100),
        output_type VARCHAR(40) NOT NULL DEFAULT 'FINISHED_GOOD',
        calc_mode VARCHAR(30) NOT NULL DEFAULT 'PER_PCS',
        batch_yield NUMERIC(12,2) NOT NULL DEFAULT 1,
        variable_items JSONB NOT NULL DEFAULT '[]'::jsonb,
        fixed_allocation_mode VARCHAR(30) NOT NULL DEFAULT 'PRODUCT_ONLY',
        monthly_target_units INTEGER NOT NULL DEFAULT 1000,
        fixed_cost_items JSONB NOT NULL DEFAULT '[]'::jsonb,
        variable_cost_per_unit NUMERIC(14,2) NOT NULL DEFAULT 0,
        fixed_cost_per_unit NUMERIC(14,2) NOT NULL DEFAULT 0,
        total_hpp NUMERIC(14,2) NOT NULL DEFAULT 0,
        selling_price NUMERIC(14,2) NOT NULL DEFAULT 0,
        created_by VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_pos_hpp_worksheets_prop
        ON pos_hpp_worksheets(property_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS pos_market_price_cache (
        commodity_id VARCHAR(80) PRIMARY KEY,
        payload JSONB NOT NULL,
        last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE pos_hpp_worksheets
        ADD COLUMN IF NOT EXISTS target_location_id INTEGER;
    `);

    // Auto-repair existing RAW_MATERIAL items that were saved with usage_unit ('gram'/'ml') and per-gram cost
    // when their recipe notes specify purchase price per kg/liter: e.g. "80 gram (Beli Rp 25000/1 kg)"
    await pool
      .query(`
        WITH hpp_recipe_notes AS (
          SELECT DISTINCT ON (r.property_id, r.ingredient_product_id)
                 r.property_id,
                 r.ingredient_product_id,
                 (regexp_match(r.notes, '\\(Beli\\s+Rp\\s*([0-9.]+)\\s*/\\s*([0-9.]+)\\s*([a-zA-Z]+)\\)', 'i'))[1]::numeric AS p_price,
                 (regexp_match(r.notes, '\\(Beli\\s+Rp\\s*([0-9.]+)\\s*/\\s*([0-9.]+)\\s*([a-zA-Z]+)\\)', 'i'))[2]::numeric AS p_qty,
                 LOWER((regexp_match(r.notes, '\\(Beli\\s+Rp\\s*([0-9.]+)\\s*/\\s*([0-9.]+)\\s*([a-zA-Z]+)\\)', 'i'))[3]) AS p_unit
            FROM pos_product_recipes r
           WHERE r.notes ~* '\\(Beli\\s+Rp\\s*[0-9.]+\\s*/\\s*[0-9.]+\\s*[a-zA-Z]+\\)'
           ORDER BY r.property_id, r.ingredient_product_id, r.updated_at DESC
        )
        UPDATE pos_menu_items i
           SET canonical_base_unit_code = CASE
                 WHEN n.p_unit IN ('kg', 'kilogram', 'kilo') THEN 'KG'
                 WHEN n.p_unit IN ('l', 'lt', 'ltr', 'liter') THEN 'LITER'
                 WHEN n.p_unit IN ('g', 'gr', 'gram') THEN 'GRAM'
                 WHEN n.p_unit IN ('ml', 'mililiter') THEN 'ML'
                 ELSE 'PCS'
               END,
               base_unit = CASE
                 WHEN n.p_unit IN ('kg', 'kilogram', 'kilo') THEN 'Kg'
                 WHEN n.p_unit IN ('l', 'lt', 'ltr', 'liter') THEN 'Liter'
                 WHEN n.p_unit IN ('g', 'gr', 'gram') THEN 'Gram'
                 WHEN n.p_unit IN ('ml', 'mililiter') THEN 'mL'
                 ELSE 'Pcs'
               END,
               average_cost = ROUND(n.p_price / GREATEST(n.p_qty, 0.0001), 2),
               last_cost = ROUND(n.p_price / GREATEST(n.p_qty, 0.0001), 2)
          FROM hpp_recipe_notes n
         WHERE i.id = n.ingredient_product_id
           AND i.property_id = n.property_id
           AND COALESCE(i.product_type, '') = 'RAW_MATERIAL'
           AND n.p_price > 0
           AND NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.product_id = i.id)
           AND NOT EXISTS (SELECT 1 FROM product_packaging_conversions ppc WHERE ppc.product_id = i.id AND ppc.is_active = TRUE)
      `)
      .catch(() => {});

    hppSchemaEnsured = true;
  } catch (err) {
    console.error('[hppCalculatorService] Failed to ensure schema:', err);
  }
}

/**
 * Retrieves an OAuth2 access token from the Google Cloud Run metadata server
 * so Vertex AI Gemini can be called without requiring a manual API key.
 */
async function getCloudRunAccessToken(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!resp.ok) return null;
    const data: any = await resp.json();
    return data?.access_token ? String(data.access_token) : null;
  } catch {
    return null;
  }
}

let cachedRuntimeGeminiKey: string | null = null;

async function resolveGeminiApiKey(): Promise<string | null> {
  const envKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (envKey && envKey.trim().length > 10) {
    return envKey.trim();
  }
  if (cachedRuntimeGeminiKey) {
    return cachedRuntimeGeminiKey;
  }
  const accessToken = await getCloudRunAccessToken();
  if (!accessToken) return null;
  try {
    const resp = await fetch(
      'https://apikeys.googleapis.com/v2/projects/549046591118/locations/global/keys/66c9753a-3a52-4bab-b845-525582de0189/keyString',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (resp.ok) {
      const data: any = await resp.json();
      if (data?.keyString) {
        cachedRuntimeGeminiKey = String(data.keyString).trim();
        return cachedRuntimeGeminiKey;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Calls Google Gemini (gemini-3.8-flash / gemini-flash-latest / gemini-pro-latest) and parses JSON output.
 */
async function callGeminiModelJson(options: {
  prompt: string;
  imageBase64?: string | null;
  mimeType?: string;
}): Promise<any | null> {
  const parts: any[] = [{ text: options.prompt }];
  if (options.imageBase64 && options.imageBase64.length > 50) {
    const mimeMatch = options.imageBase64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
    const mimeType = mimeMatch ? mimeMatch[1] : options.mimeType || 'image/jpeg';
    const cleaned = options.imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    parts.push({
      inlineData: {
        mimeType,
        data: cleaned,
      },
    });
  }

  const apiKey = await resolveGeminiApiKey();
  if (apiKey) {
    const candidateModels = [
      'gemini-3.8-flash',
      'gemini-flash-latest',
      'gemini-3.5-flash',
      'gemini-pro-latest',
    ];
    for (const modelName of candidateModels) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
            }),
          }
        );
        if (resp.ok) {
          const data: any = await resp.json();
          const textOut: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const jsonMatch = textOut.match(/\{[\s\S]*\}/);
          if (jsonMatch) return JSON.parse(jsonMatch[0]);
        } else {
          const errText = await resp.text().catch(() => '');
          console.warn(`[callGeminiModelJson] ${modelName} HTTP ${resp.status}:`, errText.slice(0, 200));
        }
      } catch (e) {
        console.warn(`[callGeminiModelJson] ${modelName} call failed:`, e);
      }
    }
  }

  return null;
}

interface RecipeTemplate {
  keywords: string[];
  defaultName: string;
  category: string;
  ingredients: Array<{
    name: string;
    usage_qty: number;
    usage_unit: string;
    purchase_price: number;
    purchase_qty: number;
    purchase_unit: string;
    unit_note?: string;
  }>;
}

const FNB_RECIPE_KNOWLEDGE_BASE: RecipeTemplate[] = [
  {
    keywords: ['bakso', 'baso', 'pentol', 'bakwan malang', 'bakso malang', 'bakso sapi', 'bakso urat'],
    defaultName: 'Bakso Sapi Khas Malang',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'daging sapi giling', usage_qty: 120, usage_unit: 'gram', purchase_price: 143800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'tepung tapioka / sagu', usage_qty: 30, usage_unit: 'gram', purchase_price: 12500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'mie kuning & bihun', usage_qty: 60, usage_unit: 'gram', purchase_price: 18000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang putih & bumbu kuah kaldu', usage_qty: 20, usage_unit: 'gram', purchase_price: 37900, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'tahu / pangsit goreng', usage_qty: 2, usage_unit: 'pcs', purchase_price: 10000, purchase_qty: 10, purchase_unit: 'pcs' },
      { name: 'seledri, daun bawang & bawang goreng', usage_qty: 15, usage_unit: 'gram', purchase_price: 25000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['mie goreng', 'mi goreng', 'bakmi goreng', 'indomie', 'mie jawa', 'mie tek'],
    defaultName: 'Mie Goreng Spesial',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'mie telur / mie basah', usage_qty: 180, usage_unit: 'gram', purchase_price: 16500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'daging ayam / udang', usage_qty: 60, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'telur ayam', usage_qty: 1, usage_unit: 'butir', purchase_price: 28900, purchase_qty: 30, purchase_unit: 'butir' },
      { name: 'minyak goreng', usage_qty: 25, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
      { name: 'kecap manis & saus tiram', usage_qty: 25, usage_unit: 'gram', purchase_price: 28000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'sawi hijau, kol & bawang putih', usage_qty: 50, usage_unit: 'gram', purchase_price: 15000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['mie ayam', 'mi ayam', 'bakmi ayam', 'yamien', 'mie pangsit', 'cwie mie', 'cwimie'],
    defaultName: 'Mie Ayam Spesial',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'tepung terigu / mie basah', usage_qty: 200, usage_unit: 'gram', purchase_price: 15500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'daging ayam', usage_qty: 100, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'telur ayam', usage_qty: 1, usage_unit: 'butir', purchase_price: 28900, purchase_qty: 30, purchase_unit: 'butir' },
      { name: 'minyak goreng / minyak ayam', usage_qty: 30, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
      { name: 'bawang putih & bumbu', usage_qty: 15, usage_unit: 'gram', purchase_price: 37900, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'sawi hijau & daun bawang', usage_qty: 40, usage_unit: 'gram', purchase_price: 15000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['nasi goreng', 'nasgor'],
    defaultName: 'Nasi Goreng Spesial OAK',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'beras premium', usage_qty: 150, usage_unit: 'gram', purchase_price: 15800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'daging ayam suwir', usage_qty: 60, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'telur ayam', usage_qty: 1, usage_unit: 'butir', purchase_price: 28900, purchase_qty: 30, purchase_unit: 'butir' },
      { name: 'minyak goreng', usage_qty: 25, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
      { name: 'bawang merah & bawang putih', usage_qty: 20, usage_unit: 'gram', purchase_price: 38800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'kecap manis & cabai', usage_qty: 20, usage_unit: 'gram', purchase_price: 28000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['soto ayam', 'soto lamongan', 'soto ambengan', 'soto'],
    defaultName: 'Soto Ayam Lamongan',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'daging ayam kampung / ras', usage_qty: 100, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'beras / nasi putih', usage_qty: 120, usage_unit: 'gram', purchase_price: 15800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'telur ayam rebus', usage_qty: 1, usage_unit: 'butir', purchase_price: 28900, purchase_qty: 30, purchase_unit: 'butir' },
      { name: 'soun, kol & tauge', usage_qty: 45, usage_unit: 'gram', purchase_price: 16000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bumbu kunyit, bawang & koya', usage_qty: 25, usage_unit: 'gram', purchase_price: 37900, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 15, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['rawon', 'soto daging', 'sop buntut', 'sop iga', 'empal', 'rendang', 'gule', 'tongseng'],
    defaultName: 'Rawon Daging Sapi Khas Lawang',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'daging sapi murni', usage_qty: 120, usage_unit: 'gram', purchase_price: 143800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bumbu kluwek & rempah', usage_qty: 35, usage_unit: 'gram', purchase_price: 45000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang merah & bawang putih', usage_qty: 20, usage_unit: 'gram', purchase_price: 38800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 20, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
      { name: 'telur asin & tauge pendek', usage_qty: 1, usage_unit: 'butir', purchase_price: 3500, purchase_qty: 1, purchase_unit: 'butir' },
    ],
  },
  {
    keywords: ['ayam goreng', 'ayam bakar', 'ayam geprek', 'ayam penyet', 'ayam crispy', 'fried chicken', 'lalapan ayam', 'ayam'],
    defaultName: 'Ayam Goreng Crispy Spesial',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'daging ayam', usage_qty: 150, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'tepung terigu', usage_qty: 100, usage_unit: 'gram', purchase_price: 15500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang putih & rempah', usage_qty: 10, usage_unit: 'gram', purchase_price: 37900, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 50, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
      { name: 'telur ayam', usage_qty: 1, usage_unit: 'butir', purchase_price: 28900, purchase_qty: 30, purchase_unit: 'butir' },
    ],
  },
  {
    keywords: ['sate ayam', 'sate kambing', 'sate'],
    defaultName: 'Sate Ayam Bumbu Kacang',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'daging ayam fillet', usage_qty: 150, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'kacang tanah goreng', usage_qty: 50, usage_unit: 'gram', purchase_price: 34000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'kecap manis & gula merah', usage_qty: 30, usage_unit: 'gram', purchase_price: 28000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang merah, putih & cabai', usage_qty: 20, usage_unit: 'gram', purchase_price: 38800, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'lontong / nasi & tusuk sate', usage_qty: 1, usage_unit: 'porsi', purchase_price: 2500, purchase_qty: 1, purchase_unit: 'porsi' },
    ],
  },
  {
    keywords: ['capcay', 'kwetiau', 'bihun', 'fuyunghai', 'sapo tahu'],
    defaultName: 'Capcay Seafood / Ayam Spesial',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'aneka sayur (wortel, brokoli, sawi, kembang kol)', usage_qty: 180, usage_unit: 'gram', purchase_price: 18000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'daging ayam & bakso ikan', usage_qty: 70, usage_unit: 'gram', purchase_price: 38550, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang putih & saus tiram', usage_qty: 25, usage_unit: 'gram', purchase_price: 37900, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng & maizena', usage_qty: 25, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['udang', 'prawn', 'shrimp', 'ebi'],
    defaultName: 'Udang Szechuan / Spesial',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'udang segar kupas (vaname/jerbung)', usage_qty: 150, usage_unit: 'gram', purchase_price: 95000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'saus cabai szechuan / doubanjiang & lada szechuan', usage_qty: 25, usage_unit: 'gram', purchase_price: 65000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang putih, jahe & cabai kering', usage_qty: 20, usage_unit: 'gram', purchase_price: 45000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'saus tiram, kecap asin & minyak wijen', usage_qty: 20, usage_unit: 'gram', purchase_price: 38000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'daun bawang & tepung maizena', usage_qty: 20, usage_unit: 'gram', purchase_price: 22000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 30, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
    ],
  },
  {
    keywords: ['cumi', 'calamari', 'squid', 'gurita'],
    defaultName: 'Cumi Goreng Tepung / Saus Padang',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'cumi segar bersih', usage_qty: 160, usage_unit: 'gram', purchase_price: 85000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'bawang putih, bawang bombay & saus spesial', usage_qty: 35, usage_unit: 'gram', purchase_price: 42000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'tepung bumbu / maizena', usage_qty: 40, usage_unit: 'gram', purchase_price: 18000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 35, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['ikan', 'gurame', 'nila', 'lele', 'dori', 'fish and chips', 'kakap'],
    defaultName: 'Ikan Goreng / Bakar Spesial',
    category: 'Makanan Utama',
    ingredients: [
      { name: 'ikan segar / fillet', usage_qty: 220, usage_unit: 'gram', purchase_price: 45000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'cabai & bawang (sambal)', usage_qty: 35, usage_unit: 'gram', purchase_price: 80750, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 45, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'lalapan sayur & jeruk nipis', usage_qty: 40, usage_unit: 'gram', purchase_price: 15000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['kopi susu', 'es kopi', 'latte', 'cappuccino', 'americano', 'espresso', 'coffee', 'kopi', 'mochaccino'],
    defaultName: 'Es Kopi Susu Gula Aren',
    category: 'Minuman',
    ingredients: [
      { name: 'biji kopi arabika / robusta', usage_qty: 18, usage_unit: 'gram', purchase_price: 165000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'susu UHT full cream', usage_qty: 150, usage_unit: 'ml', purchase_price: 19500, purchase_qty: 1, purchase_unit: 'liter' },
      { name: 'gula aren cair', usage_qty: 25, usage_unit: 'gram', purchase_price: 32000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'es batu kristal & cup', usage_qty: 1, usage_unit: 'pcs', purchase_price: 1200, purchase_qty: 1, purchase_unit: 'pcs' },
    ],
  },
  {
    keywords: ['teh', 'es teh', 'lemon tea', 'lychee tea', 'tea', 'thai tea', 'matcha', 'coklat', 'chocolate', 'taro'],
    defaultName: 'Ice Lemon Tea / Signature Drink',
    category: 'Minuman',
    ingredients: [
      { name: 'teh daun / bubuk minuman premium', usage_qty: 15, usage_unit: 'gram', purchase_price: 85000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'gula pasir / simple syrup', usage_qty: 25, usage_unit: 'gram', purchase_price: 18500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'susu / lemon segar pelengkap', usage_qty: 40, usage_unit: 'gram', purchase_price: 22000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'es batu kristal', usage_qty: 150, usage_unit: 'gram', purchase_price: 4000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['jus', 'juice', 'alpukat', 'mangga', 'jeruk', 'jambu', 'buah', 'smoothie', 'squash', 'mojito'],
    defaultName: 'Fresh Fruit Juice Hotel',
    category: 'Minuman',
    ingredients: [
      { name: 'buah segar pilihan', usage_qty: 150, usage_unit: 'gram', purchase_price: 28000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'gula pasir / kental manis', usage_qty: 25, usage_unit: 'gram', purchase_price: 18500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'es batu kristal & air mineral', usage_qty: 150, usage_unit: 'gram', purchase_price: 4000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
  {
    keywords: ['kentang', 'french fries', 'snack', 'pisang goreng', 'mendoan', 'tahu', 'tempe', 'roti bakar', 'dimsum', 'siomay', 'cireng'],
    defaultName: 'Snack Platter / Kudapan Cafe',
    category: 'Snack & Appetizer',
    ingredients: [
      { name: 'bahan utama snack (kentang / pisang / tahu / tempe)', usage_qty: 180, usage_unit: 'gram', purchase_price: 32000, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'tepung terigu / bumbu balur', usage_qty: 40, usage_unit: 'gram', purchase_price: 15500, purchase_qty: 1, purchase_unit: 'kg' },
      { name: 'minyak goreng', usage_qty: 35, usage_unit: 'gram', purchase_price: 20250, purchase_qty: 1, purchase_unit: 'kg', unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.' },
      { name: 'saus sambal / keju / topping', usage_qty: 25, usage_unit: 'gram', purchase_price: 28000, purchase_qty: 1, purchase_unit: 'kg' },
    ],
  },
];

export function computeIngredientSubtotal(ing: {
  usage_qty: number;
  usage_unit: string;
  purchase_price: number;
  purchase_qty: number;
  purchase_unit: string;
}): { subtotal: number; unit_error: boolean; unit_note: string | null } {
  const uQty = Math.max(0, Number(ing.usage_qty) || 0);
  const pPrice = Math.max(0, Number(ing.purchase_price) || 0);
  const pQty = Math.max(0.0001, Number(ing.purchase_qty) || 1);
  const uUnit = String(ing.usage_unit || 'gram').toLowerCase().trim();
  const pUnit = String(ing.purchase_unit || 'kg').toLowerCase().trim();

  const weightUnits: Record<string, number> = {
    gram: 1,
    gr: 1,
    g: 1,
    kg: 1000,
    kilogram: 1000,
    ons: 100,
    mg: 0.001,
  };
  const volumeUnits: Record<string, number> = {
    ml: 1,
    mililiter: 1,
    l: 1000,
    liter: 1000,
    sdm: 15,
    sdt: 5,
  };
  const countUnits: Record<string, number> = {
    pcs: 1,
    butir: 1,
    buah: 1,
    lembar: 1,
    bungkus: 1,
    pack: 1,
    ikat: 1,
    porsi: 1,
    lusin: 12,
    kodi: 20,
  };

  if (uUnit === pUnit) {
    const subtotal = Math.round((uQty / pQty) * pPrice);
    return { subtotal, unit_error: false, unit_note: null };
  }

  if (weightUnits[uUnit] && weightUnits[pUnit]) {
    const uInGrams = uQty * weightUnits[uUnit];
    const pInGrams = pQty * weightUnits[pUnit];
    const subtotal = Math.round((uInGrams / pInGrams) * pPrice);
    return { subtotal, unit_error: false, unit_note: null };
  }

  if (volumeUnits[uUnit] && volumeUnits[pUnit]) {
    const uInMl = uQty * volumeUnits[uUnit];
    const pInMl = pQty * volumeUnits[pUnit];
    const subtotal = Math.round((uInMl / pInMl) * pPrice);
    return { subtotal, unit_error: false, unit_note: null };
  }

  if ((volumeUnits[uUnit] && weightUnits[pUnit]) || (weightUnits[uUnit] && volumeUnits[pUnit])) {
    const uBase = uQty * (volumeUnits[uUnit] || weightUnits[uUnit] || 1);
    const pBase = pQty * (weightUnits[pUnit] || volumeUnits[pUnit] || 1000);
    const subtotal = Math.round((uBase / pBase) * pPrice);
    const unitNote = 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.';
    return { subtotal, unit_error: false, unit_note: unitNote };
  }

  if (countUnits[uUnit] && countUnits[pUnit]) {
    const uCount = uQty * countUnits[uUnit];
    const pCount = pQty * countUnits[pUnit];
    const subtotal = Math.round((uCount / pCount) * pPrice);
    return { subtotal, unit_error: false, unit_note: null };
  }

  return {
    subtotal: 0,
    unit_error: true,
    unit_note: `Satuan pakai "${uUnit}" tidak bisa dihitung dari "${pUnit}". Isi beli per ${uUnit}, mis. beli 30 ${uUnit}.`,
  };
}

const GENERIC_INGREDIENT_STOPWORDS = new Set([
  'segar',
  'kupas',
  'potong',
  'potongan',
  'utuh',
  'giling',
  'halus',
  'kasar',
  'mentah',
  'matang',
  'instan',
  'pilihan',
  'lokal',
  'impor',
  'broiler',
  'kampung',
  'negeri',
  'ukuran',
  'besar',
  'kecil',
  'sedang',
  'muda',
  'tua',
  'iris',
  'cincang',
  'fillet',
  'tanpa',
  'tulang',
  'kulit',
  'dan',
  'atau',
]);

function extractCoreIngredientTokens(rawName: string): string[] {
  return String(rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !GENERIC_INGREDIENT_STOPWORDS.has(w));
}

function findMasterRawMaterialMatch(
  rawIngName: string,
  hotelStockItems: Array<{
    id: number;
    name: string;
    item_code?: string | null;
    base_unit?: string | null;
    canonical_base_unit_code?: string | null;
    unit_cost?: number | string | null;
  }>
): {
  matchType: 'EXACT' | 'SIMILAR' | 'NEW';
  item: {
    id: number;
    name: string;
    item_code?: string | null;
    base_unit?: string | null;
    canonical_base_unit_code?: string | null;
    unit_cost?: number | string | null;
  } | null;
} {
  const ingLower = String(rawIngName || '').trim().toLowerCase();
  if (!ingLower) return { matchType: 'NEW', item: null };

  // 1. Exact case-insensitive match
  const exact = hotelStockItems.find(
    (s) => String(s.name || '').trim().toLowerCase() === ingLower
  );
  if (exact) {
    return { matchType: 'EXACT', item: exact };
  }

  // 2. Similar / root-noun match (e.g. "daging sapi" vs "daging", "tempe kedelai" vs "tempe")
  const ingTokens = extractCoreIngredientTokens(ingLower);
  if (ingTokens.length === 0) return { matchType: 'NEW', item: null };

  let bestSimilar: (typeof hotelStockItems)[0] | null = null;
  let bestScore = 0;

  for (const s of hotelStockItems) {
    const sLower = String(s.name || '').trim().toLowerCase();
    if (!sLower) continue;
    const sTokens = extractCoreIngredientTokens(sLower);
    if (sTokens.length === 0) continue;

    // Whole-phrase prefix match
    if (
      (sLower.length >= 4 && ingLower.startsWith(sLower + ' ')) ||
      (ingLower.length >= 4 && sLower.startsWith(ingLower + ' '))
    ) {
      const score = Math.min(sLower.length, ingLower.length) + 20;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = s;
      }
      continue;
    }

    // Core token equality after stripping descriptors
    if (ingTokens.join(' ') === sTokens.join(' ')) {
      const score = 30;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = s;
      }
      continue;
    }

    // Primary protein/commodity head token match (e.g. master "daging" and ingredient "daging sapi", or master "ayam" and ingredient "daging ayam")
    if (sTokens.length === 1 && sTokens[0].length >= 4 && ingTokens.includes(sTokens[0])) {
      const score = 15 + sTokens[0].length;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = s;
      }
    } else if (ingTokens.length === 1 && ingTokens[0].length >= 4 && sTokens.includes(ingTokens[0])) {
      const score = 15 + ingTokens[0].length;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = s;
      }
    } else if (ingTokens[0] === sTokens[0] && ingTokens[0].length >= 5) {
      // Same primary noun (e.g. "bawang merah besar" vs "bawang merah", but avoid mixing "bawang merah" and "bawang putih")
      const conflictingSecond =
        ingTokens.length >= 2 &&
        sTokens.length >= 2 &&
        ingTokens[1] !== sTokens[1] &&
        ['merah', 'putih', 'bombay', 'rawit', 'keriting', 'besar', 'hijau', 'ayam', 'sapi', 'ikan', 'udang'].includes(
          ingTokens[1]
        ) &&
        ['merah', 'putih', 'bombay', 'rawit', 'keriting', 'besar', 'hijau', 'ayam', 'sapi', 'ikan', 'udang'].includes(
          sTokens[1]
        );
      if (!conflictingSecond) {
        const score = 12;
        if (score > bestScore) {
          bestScore = score;
          bestSimilar = s;
        }
      }
    }
  }

  if (bestSimilar) {
    return { matchType: 'SIMILAR', item: bestSimilar };
  }
  return { matchType: 'NEW', item: null };
}

export async function analyzeHppWithAi(
  pool: Pool,
  propertyId: number,
  payload: {
    product_name?: string;
    category_name?: string;
    output_type?: string;
    image_base64?: string;
  }
) {
  await ensureHppCalculatorSchema(pool);
  const rawName = String(payload.product_name || '').trim();
  const hasImage = Boolean(payload.image_base64 && payload.image_base64.length > 50);

  // Fetch existing raw materials / stock items in hotel inventory to enrich prices and avoid duplicates
  const stockItemsRes = await pool.query(
    `SELECT id, name, item_code, base_unit, canonical_base_unit_code, product_type,
            COALESCE(NULLIF(last_cost, 0), NULLIF(average_cost, 0), 0) AS unit_cost
       FROM pos_menu_items
      WHERE property_id = $1
        AND is_active = TRUE
        AND COALESCE(is_deleted, FALSE) = FALSE
        AND COALESCE(product_type, '') IN ('RAW_MATERIAL', 'SEMI_FINISHED')
      ORDER BY id ASC`,
    [propertyId]
  );
  const hotelStockItems = stockItemsRes.rows;
  const masterRawNamesHint =
    hotelStockItems.length > 0
      ? `\n5. PRIORITAS MASTER BAHAN BAKU GUDANG HOTEL: Di gudang hotel sudah ada bahan baku berikut: [${hotelStockItems
          .slice(0, 60)
          .map((s) => `"${s.name}"`)
          .join(', ')}]. Jika bahan yang dibutuhkan sama atau sejenis dengan yang sudah ada di daftar tersebut (contoh: di gudang sudah ada "Daging", "Ayam", "Tempe", "Bawang Merah"), WAJIB gunakan nama persis dari daftar Master Gudang tersebut agar tidak terjadi duplikasi bahan baku.`
      : '';

  // Also fetch latest synced market prices so AI uses up-to-date commodity prices
  const marketData = await getMarketPricesData(pool, propertyId);
  const marketPriceMap = new Map<string, number>();
  for (const m of marketData.items) {
    marketPriceMap.set(m.name.toLowerCase(), m.java_price || m.national_price);
  }

  let aiDetectedName = rawName;
  let aiDetectedCategory = payload.category_name || 'Makanan Utama';
  let aiIngredients: Array<{
    name: string;
    usage_qty: number;
    usage_unit: string;
    purchase_price: number;
    purchase_qty: number;
    purchase_unit: string;
    unit_note?: string;
  }> | null = null;

  // Call Gemini 3.8 Flash (via API Key or runtime key resolution)
  const prompt = rawName
    ? `Anda adalah Executive Chef & Analis Food Cost Hotel Indonesia.
Susun komposisi bahan baku (resep 1 porsi) yang SANGAT AKURAT dan SPESIFIK untuk menu F&B bernama: "${rawName}".
ATURAN WAJIB:
1. Fokus utama adalah Nama Produk "${rawName}". Bahan baku urutan #1 WAJIB merupakan protein/komponen utama yang tertulis pada nama produk (misal: jika "UDANG SZECHUAN", bahan #1 WAJIB "Udang segar kupas", BUKAN ikan/ayam, dan bumbu wajib mencakup bumbu Szechuan seperti cabai kering, lada Szechuan/Szechuan peppercorn, doubanjiang/saus cabai, bawang putih, jahe, saus tiram, minyak wijen).
2. Jika ada gambar terlampir yang cocok dengan "${rawName}", lengkapi juga bahan pelengkap yang tampak di foto. Namun jika gambar berbeda dengan "${rawName}", tetap utamakan "${rawName}".
3. Kembalikan HANYA JSON valid dengan struktur:
{
  "product_name": "${rawName}",
  "category": "Makanan Utama / Minuman / Snack",
  "ingredients": [
    {
      "name": "nama bahan baku spesifik (bahasa indonesia)",
      "usage_qty": 150,
      "usage_unit": "gram",
      "purchase_price": 95000,
      "purchase_qty": 1,
      "purchase_unit": "kg"
    }
  ]
}
4. Aturan satuan (SANGAT PENTING agar kalkulator tidak error):
- Bahan padat/bumbu gunakan usage_unit: "gram", purchase_qty: 1, purchase_unit: "kg", dan purchase_price adalah harga pasar Indonesia per 1 kg.
- Bahan cair (susu, kecap, saus cair, air) gunakan usage_unit: "ml", purchase_qty: 1, purchase_unit: "liter", dan purchase_price adalah harga per 1 liter (atau untuk minyak goreng/saus kental boleh gunakan usage_unit: "gram", purchase_qty: 1, purchase_unit: "kg").
- Telur gunakan usage_unit: "butir", purchase_qty: 30, purchase_unit: "butir", purchase_price: 28900.
- Kemasan/satuan biji gunakan usage_unit: "pcs", purchase_qty: 1, purchase_unit: "pcs".${masterRawNamesHint}`
    : `Anda adalah Executive Chef & Analis Food Cost Hotel Indonesia.
Perhatikan foto makanan/minuman yang dilampirkan dengan teliti.
Identifikasi secara spesifik nama hidangan pada foto tersebut (bedakan dengan cermat apakah protein utamanya udang, ayam, daging sapi, ikan, bakso, mie, nasi, kopi, teh, atau jus, beserta jenis saus/kuahnya) dan susun daftar bahan baku (resep 1 porsi) yang akurat sesuai visual foto.
Kembalikan HANYA JSON valid dengan struktur:
{
  "product_name": "Nama Hidangan Spesifik sesuai Foto",
  "category": "Makanan Utama / Minuman / Snack",
  "ingredients": [
    {
      "name": "nama bahan baku spesifik (bahasa indonesia)",
      "usage_qty": 150,
      "usage_unit": "gram",
      "purchase_price": 45000,
      "purchase_qty": 1,
      "purchase_unit": "kg"
    }
  ]
}
Aturan satuan:
- Bahan padat/bumbu gunakan usage_unit: "gram", purchase_qty: 1, purchase_unit: "kg" (harga per 1 kg).
- Bahan cair gunakan usage_unit: "ml", purchase_qty: 1, purchase_unit: "liter" (harga per 1 liter).
- Telur gunakan usage_unit: "butir", purchase_qty: 30, purchase_unit: "butir", purchase_price: 28900.${masterRawNamesHint}`;

  const parsedAi = await callGeminiModelJson({
    prompt,
    imageBase64: hasImage ? payload.image_base64 : null,
  });

  const usedAiEngine =
    parsedAi && Array.isArray(parsedAi.ingredients) && parsedAi.ingredients.length > 0
      ? hasImage
        ? 'GEMINI_VISION'
        : 'GEMINI_TEXT'
      : 'FALLBACK';

  if (parsedAi && Array.isArray(parsedAi.ingredients) && parsedAi.ingredients.length > 0) {
    aiDetectedName = rawName || parsedAi.product_name || 'Menu Hasil Analisis AI';
    aiDetectedCategory = payload.category_name || parsedAi.category || 'Makanan Utama';
    aiIngredients = parsedAi.ingredients;
  }

  // Fallback / Deterministic Culinary Intelligence Engine if Gemini isn't reachable
  if (!aiIngredients) {
    const lowerName = rawName.toLowerCase();
    const matchedTemplate = FNB_RECIPE_KNOWLEDGE_BASE.find((t) =>
      t.keywords.some((kw) => lowerName.includes(kw))
    );

    if (matchedTemplate) {
      aiDetectedName = rawName || matchedTemplate.defaultName;
      aiDetectedCategory = payload.category_name || matchedTemplate.category;
      aiIngredients = matchedTemplate.ingredients.map((item) => ({ ...item }));
    } else if (rawName) {
      // Dynamic recipe builder tailored to the exact product name typed by the user!
      aiDetectedName = rawName;
      aiIngredients = [
        {
          name: `bahan utama ${rawName.toLowerCase()}`,
          usage_qty: 150,
          usage_unit: 'gram',
          purchase_price: 45000,
          purchase_qty: 1,
          purchase_unit: 'kg',
        },
        {
          name: 'bawang putih, bawang merah & bumbu rempah',
          usage_qty: 25,
          usage_unit: 'gram',
          purchase_price: 38000,
          purchase_qty: 1,
          purchase_unit: 'kg',
        },
        {
          name: 'minyak goreng / mentega',
          usage_qty: 25,
          usage_unit: 'gram',
          purchase_price: 20250,
          purchase_qty: 1,
          purchase_unit: 'kg',
          unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.',
        },
        {
          name: 'bahan pelengkap / garnish porsi',
          usage_qty: 40,
          usage_unit: 'gram',
          purchase_price: 20000,
          purchase_qty: 1,
          purchase_unit: 'kg',
        },
      ];
    } else {
      const fallbackImgTemplate = FNB_RECIPE_KNOWLEDGE_BASE[6]; // Ayam Goreng
      aiDetectedName = fallbackImgTemplate.defaultName;
      aiIngredients = fallbackImgTemplate.ingredients.map((item) => ({ ...item }));
    }
  }

  // Enrich ingredient prices with latest synced Market Prices or Hotel Warehouse Stock
  const enrichedIngredients: HppVariableIngredient[] = aiIngredients.map((ing, idx) => {
    const ingLower = String(ing.name || '').trim().toLowerCase();
    const masterMatch = findMasterRawMaterialMatch(ing.name, hotelStockItems);
    const matchedStock = masterMatch.matchType === 'EXACT' ? masterMatch.item : null;

    let normPurchaseQty = Number(ing.purchase_qty) || 1;
    let normPurchaseUnit = String(ing.purchase_unit || 'kg').toLowerCase().trim();
    if (normPurchaseUnit === 'gram' && normPurchaseQty === 1000) {
      normPurchaseQty = 1;
      normPurchaseUnit = 'kg';
    } else if (normPurchaseUnit === 'ml' && normPurchaseQty === 1000) {
      normPurchaseQty = 1;
      normPurchaseUnit = 'liter';
    }

    let effectivePurchasePrice = Number(ing.purchase_price) || 0;
    for (const [mktName, mktPrice] of marketPriceMap.entries()) {
      const mktShort = mktName.split(/\s+/).slice(0, 2).join(' ');
      if (ingLower.includes(mktShort) && mktPrice > 0 && normPurchaseUnit === 'kg' && normPurchaseQty === 1) {
        effectivePurchasePrice = mktPrice;
        break;
      }
    }

    // If exact match exists in Master Stock and has a valid per-kg/per-unit cost, use it
    if (matchedStock && Number(matchedStock.unit_cost) >= 100) {
      effectivePurchasePrice = Math.round(Number(matchedStock.unit_cost));
    }

    const calc = computeIngredientSubtotal({
      usage_qty: Number(ing.usage_qty) || 0,
      usage_unit: String(ing.usage_unit || 'gram'),
      purchase_price: effectivePurchasePrice,
      purchase_qty: normPurchaseQty,
      purchase_unit: normPurchaseUnit,
    });

    return {
      id: `ing-${Date.now()}-${idx}`,
      product_id: matchedStock ? Number(matchedStock.id) : null,
      name: (matchedStock ? String(matchedStock.name) : String(ing.name || 'Bahan Baku')).trim().toUpperCase(),
      usage_qty: Number(ing.usage_qty) || 0,
      usage_unit: String(ing.usage_unit || 'gram'),
      purchase_price: effectivePurchasePrice,
      purchase_qty: normPurchaseQty,
      purchase_unit: normPurchaseUnit,
      subtotal: calc.subtotal,
      unit_error: calc.unit_error,
      unit_note: ing.unit_note || calc.unit_note,
      source_badge: matchedStock ? 'Stok Gudang HIMS' : 'Harga Pasar AI',
      master_match_type: masterMatch.matchType,
      matched_master_id: masterMatch.item ? Number(masterMatch.item.id) : null,
      matched_master_name: masterMatch.item ? String(masterMatch.item.name).trim().toUpperCase() : null,
      matched_master_code: masterMatch.item?.item_code || null,
      matched_master_cost: masterMatch.item ? Number(masterMatch.item.unit_cost) || 0 : null,
      matched_master_unit:
        masterMatch.item?.canonical_base_unit_code || masterMatch.item?.base_unit || null,
    };
  });

  const warningCount = enrichedIngredients.filter((i) => i.unit_error || i.unit_note).length;

  return {
    product_name: aiDetectedName || 'Menu F&B',
    category_name: aiDetectedCategory,
    ingredients: enrichedIngredients,
    warning_count: warningCount,
    ai_engine: usedAiEngine,
  } as any;
}

function getBaseCommoditiesList(todayStr: string): MarketPriceCommodity[] {
  return [
    {
      id: 'cabai-merah-keriting',
      name: 'Cabai Merah Keriting',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 80750,
      java_price: 76500,
      min_price: 70143,
      max_price: 85000,
      change_pct: -2.9,
      trend_note: 'Harga turun sekitar 2.9% karena pasokan mulai stabil di pasar induk.',
      action_type: 'WAIT',
      action_title: 'Tunda Pembelian',
      action_desc: 'Harga sedang turun. Jika stok masih cukup, tunda pembelian untuk dapat harga lebih murah.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 83200 },
        { date_label: 'H-5', price: 82500 },
        { date_label: 'H-4', price: 84000 },
        { date_label: 'H-3', price: 81900 },
        { date_label: 'H-2', price: 79500 },
        { date_label: 'H-1', price: 81200 },
        { date_label: todayStr.slice(5), price: 80750 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 80750, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 76500, updated_at: todayStr },
        { region: 'Sumatra', price: 75000, updated_at: todayStr },
        { region: 'Kalimantan', price: 82500, updated_at: todayStr },
        { region: 'Bali & Nusa Tenggara', price: 74000, updated_at: todayStr },
        { region: 'Sulawesi', price: 78000, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag / Siskaperbapo', price: 76500, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 80750, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 84000, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=cabai%20merah%20keriting%201kg' },
        { source_name: 'Shopee', price: 83500, badge: null, url: 'https://shopee.co.id/search?keyword=cabai%20merah%20keriting%201kg' },
      ],
    },
    {
      id: 'cabai-rawit',
      name: 'Cabai Rawit Merah',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 91100,
      java_price: 86000,
      min_price: 78000,
      max_price: 96000,
      change_pct: -5.0,
      trend_note: 'Pasokan sentra Jawa Timur meningkat, harga terkoreksi turun 5.0%.',
      action_type: 'WAIT',
      action_title: 'Tunda Pembelian',
      action_desc: 'Harga sedang tren turun minggu ini. Beli sesuai kebutuhan harian dapur.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 95900 },
        { date_label: 'H-5', price: 94500 },
        { date_label: 'H-4', price: 93800 },
        { date_label: 'H-3', price: 92400 },
        { date_label: 'H-2', price: 91900 },
        { date_label: 'H-1', price: 91500 },
        { date_label: todayStr.slice(5), price: 91100 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 91100, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 86000, updated_at: todayStr },
        { region: 'Sumatra', price: 89000, updated_at: todayStr },
        { region: 'Kalimantan', price: 95000, updated_at: todayStr },
        { region: 'Bali & Nusa Tenggara', price: 84000, updated_at: todayStr },
        { region: 'Sulawesi', price: 88000, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag / Siskaperbapo', price: 86000, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 91100, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 93000, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=cabai%20rawit%20merah%201kg' },
        { source_name: 'Shopee', price: 92500, badge: null, url: 'https://shopee.co.id/search?keyword=cabai%20rawit%20merah%201kg' },
      ],
    },
    {
      id: 'telur-ayam',
      name: 'Telur Ayam Ras',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 28900,
      java_price: 27200,
      min_price: 23390,
      max_price: 31000,
      change_pct: 1.5,
      trend_note: 'Harga naik tipis 1.5% menjelang akhir bulan dan persiapan libur akhir tahun.',
      action_type: 'BUY_NOW',
      action_title: 'Beli Segera',
      action_desc: 'Harga sedang mulai naik. Pertimbangkan stok lebih banyak sekarang sebelum harga makin tinggi.',
      seasonal_warning: {
        title: 'Bulan rawan kenaikan harga',
        desc: 'Permintaan tinggi menjelang Natal & Tahun Baru.',
      },
      history_points: [
        { date_label: 'H-6', price: 26800 },
        { date_label: 'H-5', price: 27100 },
        { date_label: 'H-4', price: 27500 },
        { date_label: 'H-3', price: 27900 },
        { date_label: 'H-2', price: 28200 },
        { date_label: 'H-1', price: 28500 },
        { date_label: todayStr.slice(5), price: 28900 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 28900, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 27200, updated_at: todayStr },
        { region: 'Sumatra', price: 27000, updated_at: todayStr },
        { region: 'Kalimantan', price: 33500, updated_at: todayStr },
        { region: 'Bali & Nusa Tenggara', price: 31000, updated_at: todayStr },
        { region: 'Sulawesi', price: 29500, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'Siskaperbapo Jatim / SP2KP', price: 27200, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 28900, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 30000, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=telur%20ayam%201kg' },
        { source_name: 'Shopee', price: 29800, badge: null, url: 'https://shopee.co.id/search?keyword=telur%20ayam%201kg' },
      ],
    },
    {
      id: 'daging-ayam',
      name: 'Daging Ayam Ras Segar',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 38550,
      java_price: 36500,
      min_price: 34000,
      max_price: 41000,
      change_pct: 6.8,
      trend_note: 'Kenaikan permintaan katering & hotel meningkatkan harga daging ayam 6.8%.',
      action_type: 'BUY_NOW',
      action_title: 'Beli Segera',
      action_desc: 'Harga sedang naik signifikan. Kunci harga kontrak dengan supplier unggas sekarang.',
      seasonal_warning: {
        title: 'Bulan depan rawan naik',
        desc: 'Musim liburan & Tahun Baru.',
      },
      history_points: [
        { date_label: 'H-6', price: 35800 },
        { date_label: 'H-5', price: 36200 },
        { date_label: 'H-4', price: 36900 },
        { date_label: 'H-3', price: 37400 },
        { date_label: 'H-2', price: 37800 },
        { date_label: 'H-1', price: 38100 },
        { date_label: todayStr.slice(5), price: 38550 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 38550, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 36500, updated_at: todayStr },
        { region: 'Sumatra', price: 37500, updated_at: todayStr },
        { region: 'Kalimantan', price: 41000, updated_at: todayStr },
        { region: 'Bali & Nusa Tenggara', price: 39000, updated_at: todayStr },
        { region: 'Sulawesi', price: 37000, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag / Siskaperbapo', price: 36500, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 38550, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 39500, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=daging%20ayam%20segar%201kg' },
        { source_name: 'Shopee', price: 39900, badge: null, url: 'https://shopee.co.id/search?keyword=daging%20ayam%20segar%201kg' },
      ],
    },
    {
      id: 'daging-sapi',
      name: 'Daging Sapi Murni',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 143800,
      java_price: 136364,
      min_price: 135000,
      max_price: 152850,
      change_pct: 6.3,
      trend_note: 'Harga daging sapi kualitas 1 mengalami kenaikan menjelang musim liburan.',
      action_type: 'BUY_NOW',
      action_title: 'Beli Segera',
      action_desc: 'Amankan stok chiller/freezer untuk kebutuhan menu Rawon, Bakso & Steak hotel.',
      seasonal_warning: {
        title: 'Bulan depan rawan naik',
        desc: 'Lebaran & Natal / Tahun Baru.',
      },
      history_points: [
        { date_label: 'H-6', price: 135200 },
        { date_label: 'H-5', price: 136800 },
        { date_label: 'H-4', price: 138000 },
        { date_label: 'H-3', price: 139500 },
        { date_label: 'H-2', price: 141000 },
        { date_label: 'H-1', price: 142400 },
        { date_label: todayStr.slice(5), price: 143800 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 143800, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 136364, updated_at: todayStr },
        { region: 'Sumatra', price: 150000, updated_at: todayStr },
        { region: 'Kalimantan', price: 165000, updated_at: todayStr },
        { region: 'Bali & Nusa Tenggara', price: 135000, updated_at: todayStr },
        { region: 'Sulawesi', price: 140000, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'Siskaperbapo / SP2KP Kemendag', price: 136364, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 143800, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia (Daging Kualitas 1)', price: 152850, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=daging%20sapi%201kg' },
        { source_name: 'Shopee', price: 149000, badge: null, url: 'https://shopee.co.id/search?keyword=daging%20sapi%201kg' },
      ],
    },
    {
      id: 'bawang-merah',
      name: 'Bawang Merah',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 38800,
      java_price: 36000,
      min_price: 33000,
      max_price: 42000,
      change_pct: 0,
      trend_note: 'Harga bawang merah stabil karena panen raya Brebes & Nganjuk.',
      action_type: 'STABLE',
      action_title: 'Harga Stabil',
      action_desc: 'Pasokan aman dan harga stabil. Beli sesuai jadwal rutin mingguan dapur.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 38500 },
        { date_label: 'H-5', price: 38800 },
        { date_label: 'H-4', price: 39000 },
        { date_label: 'H-3', price: 38700 },
        { date_label: 'H-2', price: 38800 },
        { date_label: 'H-1', price: 38800 },
        { date_label: todayStr.slice(5), price: 38800 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 38800, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 36000, updated_at: todayStr },
        { region: 'Sumatra', price: 39500, updated_at: todayStr },
        { region: 'Kalimantan', price: 42000, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag / Siskaperbapo', price: 36000, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 38800, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 39900, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=bawang%20merah%201kg' },
        { source_name: 'Shopee', price: 39500, badge: null, url: 'https://shopee.co.id/search?keyword=bawang%20merah%201kg' },
      ],
    },
    {
      id: 'bawang-putih',
      name: 'Bawang Putih Honan / Kating',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 37900,
      java_price: 36500,
      min_price: 35000,
      max_price: 41000,
      change_pct: -1.4,
      trend_note: 'Harga turun tipis 1.4% seiring kelancaran distribusi bongkar muat.',
      action_type: 'WAIT',
      action_title: 'Harga Cenderung Turun',
      action_desc: 'Harga kompetitif untuk pembelian karungan maupun eceran.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 38500 },
        { date_label: 'H-5', price: 38400 },
        { date_label: 'H-4', price: 38200 },
        { date_label: 'H-3', price: 38100 },
        { date_label: 'H-2', price: 38000 },
        { date_label: 'H-1', price: 37950 },
        { date_label: todayStr.slice(5), price: 37900 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 37900, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 36500, updated_at: todayStr },
        { region: 'Sumatra', price: 38500, updated_at: todayStr },
        { region: 'Kalimantan', price: 40500, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag', price: 36500, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 37900, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 39000, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=bawang%20putih%201kg' },
        { source_name: 'Shopee', price: 38800, badge: null, url: 'https://shopee.co.id/search?keyword=bawang%20putih%201kg' },
      ],
    },
    {
      id: 'tepung-terigu',
      name: 'Tepung Terigu Protein Sedang',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'Tokopedia / SP2KP',
      national_price: 15500,
      java_price: 14800,
      min_price: 13000,
      max_price: 16500,
      change_pct: 2.2,
      trend_note: 'Harga kemasan ritel stabil di kisaran Rp 14.800 – Rp 15.500/kg.',
      action_type: 'STABLE',
      action_title: 'Beli Kemasan Sak (25 kg) Lebih Hemat',
      action_desc: 'Pembelian sak 25 kg di grosir/supplier menghemat hingga 15% dibanding kemasan 1 kg.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 15100 },
        { date_label: 'H-5', price: 15200 },
        { date_label: 'H-4', price: 15250 },
        { date_label: 'H-3', price: 15300 },
        { date_label: 'H-2', price: 15400 },
        { date_label: 'H-1', price: 15450 },
        { date_label: todayStr.slice(5), price: 15500 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 15500, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 14800, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag', price: 14800, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 15500, badge: 'Referensi', url: 'https://www.tokopedia.com/search?st=product&q=tepung%20terigu%20segitiga%20biru%201kg' },
        { source_name: 'Shopee', price: 15400, badge: null, url: 'https://shopee.co.id/search?keyword=tepung%20terigu%20segitiga%20biru%201kg' },
      ],
    },
    {
      id: 'minyak-goreng',
      name: 'Minyak Goreng Kemasan Premium',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'PIHPS / SP2KP',
      national_price: 20250,
      java_price: 19500,
      min_price: 17500,
      max_price: 22000,
      change_pct: -6.3,
      trend_note: 'Harga terkoreksi turun 6.3% pada kemasan pouch 2 liter & jerigen Horeka.',
      action_type: 'WAIT',
      action_title: 'Momen Tepat Restock',
      action_desc: 'Harga sedang di bawah rata-rata bulanan. Disarankan beli kemasan jerigen 18L/20L untuk dapur.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 21600 },
        { date_label: 'H-5', price: 21400 },
        { date_label: 'H-4', price: 21100 },
        { date_label: 'H-3', price: 20900 },
        { date_label: 'H-2', price: 20600 },
        { date_label: 'H-1', price: 20400 },
        { date_label: todayStr.slice(5), price: 20250 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 20250, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 19500, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag', price: 19500, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 20250, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 20800, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=minyak%20goreng%202%20liter' },
        { source_name: 'Shopee', price: 20500, badge: null, url: 'https://shopee.co.id/search?keyword=minyak%20goreng%202%20liter' },
      ],
    },
    {
      id: 'gula-pasir',
      name: 'Gula Pasir Kristal Putih',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'Panel Harga Pangan / SP2KP',
      national_price: 18500,
      java_price: 17500,
      min_price: 17000,
      max_price: 19500,
      change_pct: -5.1,
      trend_note: 'Pasokan pabrik gula Jawa Timur melimpah, harga turun 5.1%.',
      action_type: 'STABLE',
      action_title: 'Harga Kompetitif',
      action_desc: 'Harga gula pasir di Jawa Timur paling rendah dibanding wilayah lain.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 19500 },
        { date_label: 'H-5', price: 19200 },
        { date_label: 'H-4', price: 19000 },
        { date_label: 'H-3', price: 18800 },
        { date_label: 'H-2', price: 18700 },
        { date_label: 'H-1', price: 18600 },
        { date_label: todayStr.slice(5), price: 18500 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 18500, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 17500, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag / Siskaperbapo', price: 17500, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Panel Harga Pangan', price: 18500, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 18900, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=gula%20pasir%201kg' },
        { source_name: 'Shopee', price: 18800, badge: null, url: 'https://shopee.co.id/search?keyword=gula%20pasir%201kg' },
      ],
    },
    {
      id: 'beras-premium',
      name: 'Beras Premium (Pandan Wangi / Mentik)',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per kg',
      primary_source: 'SP2KP Kemendag',
      national_price: 15800,
      java_price: 14900,
      min_price: 14500,
      max_price: 16800,
      change_pct: -0.8,
      trend_note: 'Harga beras premium stabil di tingkat penggilingan Malang Raya.',
      action_type: 'STABLE',
      action_title: 'Harga Stabil',
      action_desc: 'Beli kemasan karung 25 kg dari supplier lokal Lawang/Malang untuk HPP nasi terbaik.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 16000 },
        { date_label: 'H-5', price: 15950 },
        { date_label: 'H-4', price: 15900 },
        { date_label: 'H-3', price: 15850 },
        { date_label: 'H-2', price: 15850 },
        { date_label: 'H-1', price: 15800 },
        { date_label: todayStr.slice(5), price: 15800 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 15800, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 14900, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'SP2KP Kemendag / Siskaperbapo', price: 14900, badge: 'Termurah', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'PIHPS Nasional', price: 15800, badge: 'Referensi', url: 'https://sp2kp.kemendag.go.id/' },
        { source_name: 'Tokopedia', price: 16200, badge: null, url: 'https://www.tokopedia.com/search?st=product&q=beras%20premium%205kg' },
        { source_name: 'Shopee', price: 16000, badge: null, url: 'https://shopee.co.id/search?keyword=beras%20premium%205kg' },
      ],
    },
    {
      id: 'tepung-tapioka',
      name: 'Tepung Tapioka / Kanji',
      category: 'Makanan & F&B',
      is_popular: false,
      unit: 'per kg',
      primary_source: 'Shopee / Tokopedia',
      national_price: 12500,
      java_price: 11800,
      min_price: 11000,
      max_price: 14000,
      change_pct: -4.2,
      trend_note: 'Harga tepung tapioka turun 4.2% di tingkat distributor.',
      action_type: 'WAIT',
      action_title: 'Harga Bersahabat',
      action_desc: 'Cocok untuk bahan olahan bakso, dimsum, dan gorengan crispy.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 13100 },
        { date_label: 'H-5', price: 13000 },
        { date_label: 'H-4', price: 12800 },
        { date_label: 'H-3', price: 12700 },
        { date_label: 'H-2', price: 12600 },
        { date_label: 'H-1', price: 12550 },
        { date_label: todayStr.slice(5), price: 12500 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 12500, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 11800, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'Shopee', price: 11800, badge: 'Termurah', url: 'https://shopee.co.id/search?keyword=tepung%20tapioka%201kg' },
        { source_name: 'Tokopedia', price: 12500, badge: 'Referensi', url: 'https://www.tokopedia.com/search?st=product&q=tepung%20tapioka%201kg' },
      ],
    },
    {
      id: 'mentega-margarin',
      name: 'Mentega / Margarin Serbaguna',
      category: 'Makanan & F&B',
      is_popular: false,
      unit: 'per 250g',
      primary_source: 'Tokopedia',
      national_price: 11000,
      java_price: 10500,
      min_price: 9500,
      max_price: 12500,
      change_pct: -3.5,
      trend_note: 'Banyak promo bundling karton di marketplace.',
      action_type: 'STABLE',
      action_title: 'Harga Stabil',
      action_desc: 'Untuk kebutuhan bakery & breakfast hotel disarankan kemasan pail 15 kg.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 11400 },
        { date_label: 'H-5', price: 11300 },
        { date_label: 'H-4', price: 11200 },
        { date_label: 'H-3', price: 11200 },
        { date_label: 'H-2', price: 11100 },
        { date_label: 'H-1', price: 11050 },
        { date_label: todayStr.slice(5), price: 11000 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 11000, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 10500, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'Shopee', price: 10500, badge: 'Termurah', url: 'https://shopee.co.id/search?keyword=margarin%20250g' },
        { source_name: 'Tokopedia', price: 11000, badge: 'Referensi', url: 'https://www.tokopedia.com/search?st=product&q=margarin%20250g' },
      ],
    },
    {
      id: 'susu-uht-full-cream',
      name: 'Susu UHT Full Cream Barista (1 Liter)',
      category: 'Makanan & F&B',
      is_popular: true,
      unit: 'per liter',
      primary_source: 'Tokopedia / Shopee',
      national_price: 19500,
      java_price: 18900,
      min_price: 17800,
      max_price: 21500,
      change_pct: 0,
      trend_note: 'Harga karton isi 12 pcs stabil untuk kebutuhan bar & coffee shop hotel.',
      action_type: 'STABLE',
      action_title: 'Beli Kartonan (12L)',
      action_desc: 'Harga grosir karton menghemat Rp 1.200/liter.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 19500 },
        { date_label: 'H-5', price: 19500 },
        { date_label: 'H-4', price: 19400 },
        { date_label: 'H-3', price: 19500 },
        { date_label: 'H-2', price: 19500 },
        { date_label: 'H-1', price: 19500 },
        { date_label: todayStr.slice(5), price: 19500 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 19500, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 18900, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'Shopee Grosir', price: 18900, badge: 'Termurah', url: 'https://shopee.co.id/search?keyword=susu%20uht%20full%20cream%201%20liter' },
        { source_name: 'Tokopedia', price: 19500, badge: 'Referensi', url: 'https://www.tokopedia.com/search?st=product&q=susu%20uht%20full%20cream%201%20liter' },
      ],
    },
    {
      id: 'paper-bowl-packaging',
      name: 'Paper Bowl / Box Takeaway F&B + Lid',
      category: 'Packaging',
      is_popular: false,
      unit: 'per 50 pcs',
      primary_source: 'Shopee / Tokopedia',
      national_price: 42500,
      java_price: 39500,
      min_price: 37500,
      max_price: 48000,
      change_pct: -2.1,
      trend_note: 'Harga kemasan food-grade turun tipis karena persaingan distributor Surabaya/Malang.',
      action_type: 'STABLE',
      action_title: 'Stok Aman',
      action_desc: 'Harga per pcs jatuh di Rp 790 – Rp 850 sudah termasuk tutup.',
      seasonal_warning: null,
      history_points: [
        { date_label: 'H-6', price: 43500 },
        { date_label: 'H-5', price: 43200 },
        { date_label: 'H-4', price: 43000 },
        { date_label: 'H-3', price: 42800 },
        { date_label: 'H-2', price: 42700 },
        { date_label: 'H-1', price: 42600 },
        { date_label: todayStr.slice(5), price: 42500 },
      ],
      regional_prices: [
        { region: 'Nasional', price: 42500, updated_at: todayStr },
        { region: 'Jawa (Jatim / Malang)', price: 39500, updated_at: todayStr },
      ],
      sources: [
        { source_name: 'Shopee', price: 39500, badge: 'Termurah', url: 'https://shopee.co.id/search?keyword=paper%20bowl%20650ml%2050pcs' },
        { source_name: 'Tokopedia', price: 42500, badge: 'Referensi', url: 'https://www.tokopedia.com/search?st=product&q=paper%20bowl%20650ml%2050pcs' },
      ],
    },
  ];
}

function estimateIndonesianMarketBaseline(
  rawName: string,
  productType: string,
  unitCode: string,
  hotelCost: number,
  sellingPrice: number
): {
  javaPrice: number;
  nationalPrice: number;
  tokopediaPrice: number;
  shopeePrice: number;
  changePct: number;
  trendNote: string;
} {
  const n = String(rawName || '').toLowerCase();
  const u = String(unitCode || 'KG').toUpperCase();

  // If hotel already has a realistic cost (> Rp 200), use it as anchor or compare with known market benchmarks
  let baseJava = hotelCost >= 200 ? Math.round(hotelCost) : 0;
  let changePct = 0;
  let trendNote = 'Harga pasar relatif stabil di wilayah Jawa Timur / Malang.';

  const keywordBenchmarks: Array<{ kw: string[]; pricePerKg: number; pct: number; note: string }> = [
    { kw: ['cabai rawit', 'cabe rawit'], pricePerKg: 86000, pct: -3.5, note: 'Pasokan cabai rawit sentra Jawa Timur melimpah.' },
    { kw: ['cabai merah', 'cabe merah', 'keriting'], pricePerKg: 76500, pct: -2.4, note: 'Harga cabai merah keriting mulai terkoreksi di pasar induk.' },
    { kw: ['bawang merah'], pricePerKg: 36000, pct: 0.0, note: 'Pasokan bawang merah Nganjuk & Probolinggo stabil.' },
    { kw: ['bawang putih'], pricePerKg: 36500, pct: -1.2, note: 'Distribusi bawang putih lancar.' },
    { kw: ['daging sapi', 'iga sapi', 'buntut'], pricePerKg: 136500, pct: 2.1, note: 'Permintaan daging sapi katering & hotel meningkat.' },
    { kw: ['paha ayam', 'dada ayam', 'fillet ayam'], pricePerKg: 41000, pct: 1.8, note: 'Harga potongan ayam pilihan mengikuti kenaikan unggas segar.' },
    { kw: ['daging ayam', 'ayam ras', 'ayam broiler', 'ayam kampung'], pricePerKg: 36500, pct: 2.5, note: 'Permintaan ayam segar meningkat.' },
    { kw: ['ikan asin', 'gereh', 'petek', 'klotok', 'teri'], pricePerKg: 60000, pct: 0.0, note: 'Harga ikan asin kering pesisir Jawa Timur stabil.' },
    { kw: ['udang'], pricePerKg: 92000, pct: 1.5, note: 'Harga udang tambak segar stabil cenderung naik.' },
    { kw: ['cumi'], pricePerKg: 84000, pct: 1.0, note: 'Pasokan hasil laut segar terjaga.' },
    { kw: ['ikan', 'gurame', 'nila', 'lele', 'dori'], pricePerKg: 42000, pct: 0.5, note: 'Harga ikan konsumsi air tawar/laut stabil.' },
    { kw: ['tiwul', 'gaplek', 'singkong'], pricePerKg: 24500, pct: 0.0, note: 'Pasokan olahan singkong / tiwul lokal Malang & Gunungkidul stabil.' },
    { kw: ['daun singkong', 'sawi', 'kol', 'kubis', 'tauge', 'kacang panjang', 'kangkung', 'bayam', 'wortel', 'sayur'], pricePerKg: 12000, pct: -1.5, note: 'Pasokan sayur segar dataran tinggi Batu / Malang melimpah.' },
    { kw: ['tempe', 'tahu'], pricePerKg: 15500, pct: 0.0, note: 'Harga pengrajin tempe & tahu lokal stabil.' },
    { kw: ['beras'], pricePerKg: 14900, pct: -0.5, note: 'Harga beras penggilingan Malang Raya terkendali.' },
    { kw: ['minyak goreng', 'minyak'], pricePerKg: 19500, pct: -1.8, note: 'Harga minyak goreng kemasan Horeka kompetitif.' },
    { kw: ['gula pasir', 'gula'], pricePerKg: 17500, pct: -1.0, note: 'Stok gula kristal putih Jawa Timur aman.' },
    { kw: ['tepung terigu', 'terigu'], pricePerKg: 14800, pct: 0.0, note: 'Harga tepung terigu protein sedang stabil.' },
    { kw: ['tepung tapioka', 'kanji', 'maizena'], pricePerKg: 12500, pct: -1.2, note: 'Harga tepung olahan stabil di tingkat grosir.' },
    { kw: ['telur'], pricePerKg: 27200, pct: 1.4, note: 'Harga telur ayam ras bergerak naik tipis.' },
    { kw: ['kopi', 'arabika', 'robusta', 'espresso'], pricePerKg: 145000, pct: 2.0, note: 'Harga biji kopi sangrai mengikuti tren komoditas kopi.' },
    { kw: ['susu', 'uht', 'cream'], pricePerKg: 18900, pct: 0.0, note: 'Harga susu UHT / dairy stabil untuk pembelian karton.' },
    { kw: ['mie', 'bakmi', 'bihun', 'kwetiau'], pricePerKg: 17500, pct: 0.0, note: 'Harga mie basah / kering di distributor stabil.' },
  ];

  for (const bm of keywordBenchmarks) {
    if (bm.kw.some((k) => n.includes(k))) {
      changePct = bm.pct;
      trendNote = bm.note;
      if (baseJava === 0) {
        if (u === 'GRAM' || u === 'ML') {
          baseJava = Math.max(100, Math.round(bm.pricePerKg / 10));
        } else if (u === 'PCS' || u === 'LEMBAR') {
          baseJava = Math.max(1000, Math.round(bm.pricePerKg / 10));
        } else {
          baseJava = bm.pricePerKg;
        }
      } else {
        // Slight market offset vs hotel cost so comparison is meaningful
        baseJava = Math.round(bm.pricePerKg);
        if (u === 'PCS' || u === 'LEMBAR') {
          baseJava = Math.round(hotelCost * 0.97);
        }
      }
      break;
    }
  }

  if (baseJava === 0) {
    if (productType === 'FINISHED_GOOD' && sellingPrice > 0) {
      baseJava = Math.round(sellingPrice * 0.95);
      trendNote = 'Referensi harga pasar menu F&B sejenis di kategori hotel / resto.';
    } else {
      baseJava = 25000;
    }
  }

  const javaPrice = Math.max(500, Math.round(baseJava / 50) * 50);
  const nationalPrice = Math.max(500, Math.round((javaPrice * 1.05) / 50) * 50);
  const tokopediaPrice = Math.max(500, Math.round((javaPrice * 1.08) / 100) * 100);
  const shopeePrice = Math.max(500, Math.round((javaPrice * 1.06) / 100) * 100);

  return {
    javaPrice,
    nationalPrice,
    tokopediaPrice,
    shopeePrice,
    changePct,
    trendNote,
  };
}

function buildMasterProductCommodity(
  row: any,
  todayStr: string,
  cached?: { payload: MarketPriceCommodity; synced_at: string }
): MarketPriceCommodity {
  const prodId = Number(row.id);
  const rawName = String(row.name || 'Item Master').trim();
  const prodType = String(row.product_type || 'FINISHED_GOOD').toUpperCase() as
    | 'RAW_MATERIAL'
    | 'SEMI_FINISHED'
    | 'FINISHED_GOOD';
  const unitCode = String(row.canonical_base_unit_code || row.base_unit || 'PCS').toUpperCase();
  const baseUnitLabel =
    unitCode === 'KG'
      ? 'per kg'
      : unitCode === 'LITER'
      ? 'per liter'
      : unitCode === 'GRAM'
      ? 'per gram'
      : unitCode === 'ML'
      ? 'per ml'
      : unitCode === 'LEMBAR'
      ? 'per lembar'
      : unitCode === 'PACK'
      ? 'per pack'
      : prodType === 'FINISHED_GOOD'
      ? 'per porsi'
      : `per ${String(row.base_unit || 'pcs').toLowerCase()}`;

  const hotelCost = Math.round(Number(row.cost) || 0);
  const sellingPrice = Math.round(Number(row.price) || 0);
  const referenceHotelVal = hotelCost > 0 ? hotelCost : sellingPrice;

  const est = estimateIndonesianMarketBaseline(
    rawName,
    prodType,
    unitCode,
    hotelCost,
    sellingPrice
  );

  const javaPrice = cached?.payload?.java_price || est.javaPrice;
  const nationalPrice = cached?.payload?.national_price || est.nationalPrice;
  const changePct =
    typeof cached?.payload?.change_pct === 'number' ? cached.payload.change_pct : est.changePct;
  const trendNote = cached?.payload?.trend_note || est.trendNote;

  const cachedTokopedia = cached?.payload?.sources?.find((s) =>
    s.source_name.toLowerCase().includes('tokopedia')
  )?.price;
  const cachedShopee = cached?.payload?.sources?.find((s) =>
    s.source_name.toLowerCase().includes('shopee')
  )?.price;

  const sp2kpPrice = javaPrice;
  const pihpsPrice = nationalPrice;
  const tokopediaPrice = cachedTokopedia || est.tokopediaPrice;
  const shopeePrice = cachedShopee || est.shopeePrice;

  const cleanSearch = encodeURIComponent(
    `${rawName.replace(/[^a-zA-Z0-9\s]/g, ' ').trim()} ${
      unitCode === 'KG' ? '1kg' : unitCode === 'LITER' ? '1 liter' : ''
    }`.trim()
  );

  const externalPrices = [sp2kpPrice, pihpsPrice, tokopediaPrice, shopeePrice].filter((p) => p > 0);
  const minPrice = Math.min(...externalPrices, ...(referenceHotelVal > 0 ? [referenceHotelVal] : []));
  const maxPrice = Math.max(...externalPrices, ...(referenceHotelVal > 0 ? [referenceHotelVal] : []));

  const sources: MarketPriceSourceItem[] = [
    {
      source_name: 'SP2KP Kemendag / Siskaperbapo',
      price: sp2kpPrice,
      badge: sp2kpPrice <= Math.min(pihpsPrice, tokopediaPrice, shopeePrice) ? 'Termurah' : null,
      url: 'https://sp2kp.kemendag.go.id/',
    },
    {
      source_name: 'PIHPS Nasional',
      price: pihpsPrice,
      badge: 'Referensi',
      url: 'https://www.bi.go.id/hargapangan',
    },
    {
      source_name: 'Tokopedia',
      price: tokopediaPrice,
      badge:
        tokopediaPrice < sp2kpPrice && tokopediaPrice <= shopeePrice ? 'Termurah' : null,
      url: `https://www.tokopedia.com/search?st=product&q=${cleanSearch}`,
    },
    {
      source_name: 'Shopee',
      price: shopeePrice,
      badge:
        shopeePrice < sp2kpPrice && shopeePrice < tokopediaPrice ? 'Termurah' : null,
      url: `https://shopee.co.id/search?keyword=${cleanSearch}`,
    },
  ];

  const typeLabel =
    prodType === 'RAW_MATERIAL'
      ? 'Master Bahan Baku'
      : prodType === 'SEMI_FINISHED'
      ? 'Master Setengah Jadi'
      : 'Master Produk Jadi';

  if (referenceHotelVal > 0) {
    sources.push({
      source_name: `Gudang OAK Lawang (${typeLabel} HIMS)`,
      price: referenceHotelVal,
      badge: 'Gudang Hotel',
      url: null,
    });
  }

  let actionType: 'WAIT' | 'BUY_NOW' | 'STABLE' = 'STABLE';
  let actionTitle = `Terdaftar di ${typeLabel}`;
  let actionDesc =
    referenceHotelVal > 0
      ? `Harga di Master Produk saat ini Rp ${referenceHotelVal.toLocaleString('id-ID')} (${baseUnitLabel}). Gunakan perbandingan SP2KP, PIHPS, Tokopedia & Shopee di bawah untuk evaluasi harga.`
      : `Item terdaftar di ${typeLabel}. Klik "Gunakan Harga Ini di Kalkulator HPP" atau "Sync Harga Live" untuk memperbarui acuan harga pasar.`;

  if (hotelCost > 0 && sp2kpPrice > 0) {
    const diffRatio = (hotelCost - sp2kpPrice) / sp2kpPrice;
    if (diffRatio > 0.08) {
      actionType = 'WAIT';
      actionTitle = `Harga Beli Hotel Di Atas Pasar (+${Math.round(diffRatio * 100)}%)`;
      actionDesc = `Harga modal di Master Produk (Rp ${hotelCost.toLocaleString('id-ID')}) lebih tinggi dibanding referensi SP2KP Jawa Timur (Rp ${sp2kpPrice.toLocaleString('id-ID')}). Pertimbangkan negosiasi supplier atau cek Tokopedia/Shopee.`;
    } else if (diffRatio < -0.03) {
      actionType = 'BUY_NOW';
      actionTitle = `Harga Beli Hotel Lebih Hemat (${Math.round(Math.abs(diffRatio) * 100)}% di bawah pasar)`;
      actionDesc = `Harga beli di Master Produk (Rp ${hotelCost.toLocaleString('id-ID')}) sangat kompetitif dibanding rata-rata pasar Jawa Timur (Rp ${sp2kpPrice.toLocaleString('id-ID')}). Pertahankan supplier saat ini.`;
    }
  }

  const isPackaging =
    /bowl|cup|box|kemasan|plastik|kertas|paper|tutup|lid|sedotan|straw/i.test(rawName) ||
    /packaging|kemasan/i.test(String(row.category_name || ''));

  return {
    id: `master-product-${prodId}`,
    name: rawName,
    category: isPackaging ? 'Packaging' : 'Makanan & F&B',
    is_popular: prodType === 'RAW_MATERIAL',
    unit: baseUnitLabel,
    primary_source: `${typeLabel} • SP2KP / PIHPS`,
    national_price: nationalPrice,
    java_price: javaPrice,
    min_price: minPrice,
    max_price: maxPrice,
    change_pct: changePct,
    trend_note: trendNote,
    action_type: actionType,
    action_title: actionTitle,
    action_desc: actionDesc,
    seasonal_warning: null,
    history_points: cached?.payload?.history_points?.length
      ? cached.payload.history_points
      : [
          { date_label: 'H-6', price: Math.round(javaPrice * 1.01) },
          { date_label: 'H-5', price: Math.round(javaPrice * 1.005) },
          { date_label: 'H-4', price: Math.round(javaPrice * 1.015) },
          { date_label: 'H-3', price: Math.round(javaPrice * 0.995) },
          { date_label: 'H-2', price: Math.round(javaPrice * 1.0) },
          { date_label: 'H-1', price: Math.round(javaPrice * 1.002) },
          { date_label: todayStr.slice(5), price: javaPrice },
        ],
    regional_prices: cached?.payload?.regional_prices?.length
      ? cached.payload.regional_prices
      : [
          { region: 'Nasional (PIHPS)', price: nationalPrice, updated_at: todayStr },
          { region: 'Jawa (Jatim / Malang - SP2KP)', price: javaPrice, updated_at: todayStr },
          { region: 'Sumatra', price: Math.round(nationalPrice * 0.99), updated_at: todayStr },
          { region: 'Kalimantan', price: Math.round(nationalPrice * 1.06), updated_at: todayStr },
          { region: 'Bali & Nusa Tenggara', price: Math.round(javaPrice * 1.03), updated_at: todayStr },
          { region: 'Sulawesi', price: Math.round(nationalPrice * 1.02), updated_at: todayStr },
        ],
    sources,
    hotel_last_cost: referenceHotelVal > 0 ? referenceHotelVal : null,
    last_synced_at: cached?.synced_at || todayStr,
    source_origin: 'MASTER_PRODUCT',
    product_id: prodId,
    product_type: prodType,
    item_code: row.item_code || null,
  };
}

/**
 * Performs a live sync of market prices using AI market intelligence & public food price indices,
 * persisting the updated prices into `pos_market_price_cache`.
 */
export async function syncLiveMarketPrices(
  pool: Pool,
  propertyId: number,
  targetCommodityId?: string
) {
  await ensureHppCalculatorSchema(pool);
  const todayStr = new Date().toISOString().slice(0, 10);
  const baseList = getBaseCommoditiesList(todayStr);

  // Also load Master Products so we can sync their market references via AI
  const masterRes = await pool.query(
    `SELECT i.id,
            i.name,
            i.item_code,
            COALESCE(i.product_type, 'FINISHED_GOOD') AS product_type,
            COALESCE(i.base_unit, 'Pcs') AS base_unit,
            COALESCE(i.canonical_base_unit_code, 'PCS') AS canonical_base_unit_code,
            COALESCE(NULLIF(i.last_cost, 0), NULLIF(i.average_cost, 0), 0) AS cost,
            COALESCE(i.price, 0) AS price,
            c.name AS category_name
       FROM pos_menu_items i
       LEFT JOIN pos_menu_categories c ON c.id = i.category_id
      WHERE i.property_id = $1
        AND i.is_active = TRUE
        AND COALESCE(i.is_deleted, FALSE) = FALSE
        AND COALESCE(i.product_type, 'FINISHED_GOOD') IN ('RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD')
      ORDER BY
        CASE WHEN $2::text IS NOT NULL AND ('master-product-' || i.id::text) = $2::text THEN 0
             WHEN COALESCE(i.product_type, '') = 'RAW_MATERIAL' THEN 1
             WHEN COALESCE(i.product_type, '') = 'SEMI_FINISHED' THEN 2
             ELSE 3
        END,
        i.updated_at DESC NULLS LAST
      LIMIT 25`,
    [propertyId, targetCommodityId || null]
  );

  const masterItemsForPrompt = masterRes.rows.map((r) => ({
    key: `master-product-${r.id}`,
    name: String(r.name || ''),
    unit: String(r.canonical_base_unit_code || r.base_unit || 'kg'),
    type: String(r.product_type || 'RAW_MATERIAL'),
  }));

  const masterPromptSection =
    masterItemsForPrompt.length > 0
      ? `\nSerta berikan juga estimasi referensi harga pasar Indonesia (SP2KP Jawa Timur/Malang, PIHPS Nasional, Tokopedia, Shopee) untuk item Master Produk hotel berikut:\n` +
        masterItemsForPrompt
          .map((m) => `- "${m.key}": nama "${m.name}" (satuan: ${m.unit}, tipe: ${m.type})`)
          .join('\n')
      : '';

  // Ask Gemini AI for the latest Indonesian market prices (Jawa Timur & Nasional)
  const prompt = `Berikan estimasi harga pasar bahan pangan pokok & produk F&B terkini di Indonesia (khususnya SP2KP / Siskaperbapo Jawa Timur / Malang, rata-rata PIHPS Nasional, Tokopedia, dan Shopee) dalam Rupiah per satuan berikut.${masterPromptSection}
Kembalikan HANYA JSON valid dengan format:
{
  "prices": {
    "cabai-merah-keriting": { "java_price": 76500, "national_price": 80500, "tokopedia": 83000, "shopee": 82500, "change_pct": -1.8, "trend_note": "Pasokan pasar induk stabil." },
    "cabai-rawit": { "java_price": 85000, "national_price": 90000, "tokopedia": 92000, "shopee": 91500, "change_pct": -3.2, "trend_note": "Pasokan sentra Jatim lancar." },
    "telur-ayam": { "java_price": 27500, "national_price": 29000, "tokopedia": 30000, "shopee": 29800, "change_pct": 1.2, "trend_note": "Permintaan katering & hotel meningkat." },
    "daging-ayam": { "java_price": 36800, "national_price": 38800, "tokopedia": 39800, "shopee": 39500, "change_pct": 2.4, "trend_note": "Harga ayam ras segar stabil cenderung naik." },
    "daging-sapi": { "java_price": 137000, "national_price": 144000, "tokopedia": 152000, "shopee": 149000, "change_pct": 1.5, "trend_note": "Harga daging sapi murni kualitas 1." },
    "bawang-merah": { "java_price": 36200, "national_price": 38900, "tokopedia": 39900, "shopee": 39500, "change_pct": 0.5, "trend_note": "Pasokan Nganjuk & Probolinggo terjaga." },
    "bawang-putih": { "java_price": 36500, "national_price": 38000, "tokopedia": 39000, "shopee": 38800, "change_pct": -0.8, "trend_note": "Distribusi lancar." },
    "tepung-terigu": { "java_price": 14800, "national_price": 15500, "tokopedia": 15500, "shopee": 15300, "change_pct": 0.0, "trend_note": "Harga tepung protein sedang stabil." },
    "minyak-goreng": { "java_price": 19500, "national_price": 20300, "tokopedia": 20800, "shopee": 20500, "change_pct": -1.2, "trend_note": "Harga minyak kemasan Horeka kompetitif." },
    "gula-pasir": { "java_price": 17500, "national_price": 18500, "tokopedia": 18900, "shopee": 18800, "change_pct": -0.5, "trend_note": "Stok gula kristal putih aman." },
    "beras-premium": { "java_price": 14900, "national_price": 15800, "tokopedia": 16200, "shopee": 16000, "change_pct": 0.0, "trend_note": "Harga beras premium stabil." }
  }
}`;

  const aiResult = await callGeminiModelJson({ prompt });
  const aiPriceMap = aiResult?.prices || {};
  let updatedCount = 0;

  for (const item of baseList) {
    const aiUpdate = aiPriceMap[item.id];
    if (aiUpdate) {
      const nextJava = Math.round(Number(aiUpdate.java_price) || item.java_price);
      const nextNat = Math.round(Number(aiUpdate.national_price) || item.national_price);
      const nextTokopedia = Math.round(Number(aiUpdate.tokopedia) || nextNat * 1.04);
      const nextShopee = Math.round(Number(aiUpdate.shopee) || nextNat * 1.03);
      item.java_price = nextJava;
      item.national_price = nextNat;
      item.min_price = Math.min(nextJava, nextNat);
      item.max_price = Math.max(nextTokopedia, nextShopee, nextNat);
      if (typeof aiUpdate.change_pct === 'number') {
        item.change_pct = Math.round(aiUpdate.change_pct * 10) / 10;
      }
      if (aiUpdate.trend_note) {
        item.trend_note = String(aiUpdate.trend_note);
      }
      item.history_points[item.history_points.length - 1] = {
        date_label: todayStr.slice(5),
        price: nextJava,
      };
      item.regional_prices = item.regional_prices.map((rp) =>
        rp.region.includes('Nasional')
          ? { ...rp, price: nextNat, updated_at: todayStr }
          : rp.region.includes('Jawa')
          ? { ...rp, price: nextJava, updated_at: todayStr }
          : { ...rp, updated_at: todayStr }
      );
      item.sources = item.sources.map((s) => {
        if (s.source_name.includes('SP2KP') || s.source_name.includes('Siskaperbapo')) {
          return { ...s, price: nextJava };
        }
        if (s.source_name.includes('PIHPS') || s.source_name.includes('Panel')) {
          return { ...s, price: nextNat };
        }
        if (s.source_name.includes('Tokopedia')) {
          return { ...s, price: nextTokopedia };
        }
        if (s.source_name.includes('Shopee')) {
          return { ...s, price: nextShopee };
        }
        return s;
      });
    }

    await pool.query(
      `INSERT INTO pos_market_price_cache (commodity_id, payload, last_synced_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (commodity_id)
       DO UPDATE SET payload = EXCLUDED.payload, last_synced_at = NOW()`,
      [item.id, JSON.stringify(item)]
    );
    updatedCount++;
  }

  // Persist AI updates for Master Products as well
  for (const r of masterRes.rows) {
    const key = `master-product-${r.id}`;
    const aiUpdate = aiPriceMap[key];
    const baseBuilt = buildMasterProductCommodity(r, todayStr);
    if (aiUpdate) {
      const nextJava = Math.round(Number(aiUpdate.java_price) || baseBuilt.java_price);
      const nextNat = Math.round(Number(aiUpdate.national_price) || baseBuilt.national_price);
      const nextTokopedia = Math.round(Number(aiUpdate.tokopedia) || nextNat * 1.05);
      const nextShopee = Math.round(Number(aiUpdate.shopee) || nextNat * 1.03);
      baseBuilt.java_price = nextJava;
      baseBuilt.national_price = nextNat;
      if (typeof aiUpdate.change_pct === 'number') {
        baseBuilt.change_pct = Math.round(aiUpdate.change_pct * 10) / 10;
      }
      if (aiUpdate.trend_note) {
        baseBuilt.trend_note = String(aiUpdate.trend_note);
      }
      baseBuilt.sources = baseBuilt.sources.map((s) => {
        if (s.source_name.includes('SP2KP')) return { ...s, price: nextJava };
        if (s.source_name.includes('PIHPS')) return { ...s, price: nextNat };
        if (s.source_name.includes('Tokopedia')) return { ...s, price: nextTokopedia };
        if (s.source_name.includes('Shopee')) return { ...s, price: nextShopee };
        return s;
      });
    }
    await pool.query(
      `INSERT INTO pos_market_price_cache (commodity_id, payload, last_synced_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (commodity_id)
       DO UPDATE SET payload = EXCLUDED.payload, last_synced_at = NOW()`,
      [key, JSON.stringify(baseBuilt)]
    );
    updatedCount++;
  }

  const data = await getMarketPricesData(pool, propertyId);
  return {
    ...data,
    updated_count: updatedCount,
    ai_synced: Boolean(aiResult && Object.keys(aiPriceMap).length > 0),
  };
}

export async function getMarketPricesData(
  pool: Pool,
  propertyId: number,
  filters?: {
    region?: string;
    category?: string;
    search?: string;
  }
) {
  await ensureHppCalculatorSchema(pool);
  const todayStr = new Date().toISOString().slice(0, 10);

  const [stockRes, cacheRes] = await Promise.all([
    pool.query(
      `SELECT i.id,
              i.name,
              i.item_code,
              COALESCE(i.product_type, 'FINISHED_GOOD') AS product_type,
              COALESCE(i.base_unit, 'Pcs') AS base_unit,
              COALESCE(i.canonical_base_unit_code, 'PCS') AS canonical_base_unit_code,
              COALESCE(NULLIF(i.last_cost, 0), NULLIF(i.average_cost, 0), 0) AS cost,
              COALESCE(i.price, 0) AS price,
              c.name AS category_name
         FROM pos_menu_items i
         LEFT JOIN pos_menu_categories c ON c.id = i.category_id
        WHERE i.property_id = $1
          AND i.is_active = TRUE
          AND COALESCE(i.is_deleted, FALSE) = FALSE
          AND COALESCE(i.product_type, 'FINISHED_GOOD') IN ('RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD')
        ORDER BY
          CASE COALESCE(i.product_type, 'FINISHED_GOOD')
            WHEN 'RAW_MATERIAL' THEN 1
            WHEN 'SEMI_FINISHED' THEN 2
            ELSE 3
          END,
          i.name ASC`,
      [propertyId]
    ),
    pool.query(
      `SELECT commodity_id, payload, to_char(last_synced_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS synced_at
         FROM pos_market_price_cache`
    ),
  ]);

  const stockRows = stockRes.rows;
  const cacheMap = new Map<string, { payload: MarketPriceCommodity; synced_at: string }>();
  let latestSyncedAt = todayStr;
  for (const r of cacheRes.rows) {
    cacheMap.set(String(r.commodity_id), {
      payload: r.payload as MarketPriceCommodity,
      synced_at: String(r.synced_at || todayStr),
    });
    if (r.synced_at) latestSyncedAt = String(r.synced_at);
  }

  const baseCommodities = getBaseCommoditiesList(todayStr).map((base) => {
    const cached = cacheMap.get(base.id);
    return cached
      ? {
          ...base,
          ...cached.payload,
          last_synced_at: cached.synced_at,
          source_origin: 'COMMODITY' as const,
        }
      : { ...base, source_origin: 'COMMODITY' as const };
  });

  // Attach hotel's own last purchase cost if a matching item exists in pos_menu_items
  const enrichedCommodities: MarketPriceCommodity[] = baseCommodities.map((c) => {
    const cWords = c.name.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
    const matched = stockRows.find((s) => String(s.name || '').toLowerCase().includes(cWords));
    const hotelCost = matched && Number(matched.cost) > 0 ? Math.round(Number(matched.cost)) : null;
    const sources = c.sources.filter((s) => s.badge !== 'Gudang Hotel');
    if (hotelCost) {
      sources.push({
        source_name: 'Gudang OAK Lawang (Harga Beli HIMS)',
        price: hotelCost,
        badge: 'Gudang Hotel',
        url: null,
      });
    }
    return {
      ...c,
      hotel_last_cost: hotelCost,
      sources,
      source_origin: 'COMMODITY',
    };
  });

  // Build MarketPriceCommodity entries for all Master Barang & Produk items (Bahan Baku, Setengah Jadi, Produk Jadi)
  const masterCommodities: MarketPriceCommodity[] = stockRows.map((row) => {
    const cached = cacheMap.get(`master-product-${row.id}`);
    return buildMasterProductCommodity(row, todayStr, cached);
  });

  const allItems: MarketPriceCommodity[] = [...enrichedCommodities, ...masterCommodities];

  let filtered = allItems;
  if (filters?.category && filters.category !== 'ALL') {
    if (filters.category === 'POPULAR') {
      filtered = filtered.filter((c) => c.is_popular);
    } else if (filters.category === 'COMMODITY') {
      filtered = filtered.filter((c) => c.source_origin === 'COMMODITY');
    } else if (filters.category === 'MASTER_ALL') {
      filtered = filtered.filter((c) => c.source_origin === 'MASTER_PRODUCT');
    } else if (['RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD'].includes(filters.category)) {
      filtered = filtered.filter(
        (c) => c.source_origin === 'MASTER_PRODUCT' && c.product_type === filters.category
      );
    } else {
      filtered = filtered.filter((c) => c.category === filters.category);
    }
  }
  if (filters?.search && filters.search.trim() !== '') {
    const q = filters.search.trim().toLowerCase();
    filtered = filtered.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.primary_source.toLowerCase().includes(q) ||
        String(c.item_code || '').toLowerCase().includes(q)
    );
  }

  return {
    last_sync_date: latestSyncedAt,
    total_tracked: allItems.length,
    commodity_count: enrichedCommodities.length,
    master_product_count: masterCommodities.length,
    items: filtered,
  };
}

export async function saveHppCalculationToCatalog(
  pool: Pool,
  propertyId: number,
  actor: { userId?: number | null; userName: string; userRole: string },
  payload: {
    worksheet_name?: string;
    product_id?: number | null;
    product_name: string;
    category_name?: string | null;
    output_type?: 'FINISHED_GOOD' | 'SEMI_FINISHED';
    calc_mode?: 'PER_PCS' | 'PER_BATCH';
    batch_yield?: number;
    variable_items: HppVariableIngredient[];
    fixed_allocation_mode?: string;
    monthly_target_units?: number;
    fixed_cost_items?: HppFixedCostItem[];
    variable_cost_per_unit: number;
    fixed_cost_per_unit: number;
    total_hpp: number;
    selling_price: number;
    save_to_master_catalog?: boolean;
    target_location_id?: number | null;
  }
) {
  await ensureHppCalculatorSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const productName = String(payload.product_name || '').trim();
    if (!productName) {
      throw Object.assign(new Error('Nama produk wajib diisi'), { statusCode: 400 });
    }

    // Transaction-scoped advisory lock per property + product name to prevent race-condition duplicates on double-click
    await client.query(
      `SELECT pg_advisory_xact_lock($1::int, hashtext(LOWER(BTRIM($2))))`,
      [propertyId, productName]
    );

    const outputType = payload.output_type === 'SEMI_FINISHED' ? 'SEMI_FINISHED' : 'FINISHED_GOOD';
    const totalHpp = Math.max(0, Math.round(Number(payload.total_hpp) || 0));
    const sellingPrice = Math.max(0, Math.round(Number(payload.selling_price) || 0));
    const categoryName = payload.category_name ? String(payload.category_name).trim() : null;

    // Resolve target warehouse location for RAW_MATERIAL ingredients ONLY
    let resolvedWarehouseLocationId: number | null = null;
    if (payload.target_location_id && Number(payload.target_location_id) > 0) {
      const locCheck = await client.query(
        `SELECT id FROM stock_locations WHERE id = $1 AND property_id = $2 AND is_active = TRUE LIMIT 1`,
        [Number(payload.target_location_id), propertyId]
      );
      if ((locCheck.rowCount ?? 0) > 0) {
        resolvedWarehouseLocationId = Number(locCheck.rows[0].id);
      }
    }
    if (!resolvedWarehouseLocationId) {
      const defLoc = await client.query(
        `SELECT id FROM stock_locations
          WHERE property_id = $1 AND is_active = TRUE AND location_type != 'ROOM_MINIBAR'
          ORDER BY
            CASE
              WHEN UPPER(BTRIM(code)) = 'KCH' OR location_type = 'KITCHEN' THEN 0
              WHEN location_type = 'WAREHOUSE' THEN 1
              ELSE 2
            END,
            id ASC
          LIMIT 1`,
        [propertyId]
      );
      if ((defLoc.rowCount ?? 0) > 0) {
        resolvedWarehouseLocationId = Number(defLoc.rows[0].id);
      }
    }

    let targetProductId: number | null = payload.product_id ? Number(payload.product_id) : null;
    let isUpdate = Boolean(targetProductId);

    if (payload.save_to_master_catalog !== false) {
      let categoryId: number | null = null;
      if (categoryName) {
        const catRes = await client.query(
          `SELECT id FROM pos_menu_categories WHERE property_id = $1 AND LOWER(BTRIM(name)) = LOWER($2) LIMIT 1`,
          [propertyId, categoryName]
        );
        if ((catRes.rowCount ?? 0) > 0) {
          categoryId = Number(catRes.rows[0].id);
        } else {
          const insCat = await client.query(
            `INSERT INTO pos_menu_categories (property_id, name, product_type) VALUES ($1, $2, $3) RETURNING id`,
            [propertyId, categoryName, outputType]
          );
          categoryId = Number(insCat.rows[0].id);
        }
      }

      if (targetProductId) {
        // Verify that targetProductId actually matches the current product name; if the user typed a different product name, resolve by name instead
        const verifyRes = await client.query(
          `SELECT id, name FROM pos_menu_items WHERE id = $1 AND property_id = $2 LIMIT 1`,
          [targetProductId, propertyId]
        );
        if (
          (verifyRes.rowCount ?? 0) === 0 ||
          String(verifyRes.rows[0].name || '').trim().toLowerCase() !== productName.toLowerCase()
        ) {
          targetProductId = null;
          isUpdate = false;
        }
      }

      if (!targetProductId) {
        const existProd = await client.query(
          `SELECT id FROM pos_menu_items WHERE property_id = $1 AND LOWER(BTRIM(name)) = LOWER($2) AND COALESCE(is_deleted, FALSE) = FALSE ORDER BY id ASC LIMIT 1`,
          [propertyId, productName]
        );
        if ((existProd.rowCount ?? 0) > 0) {
          targetProductId = Number(existProd.rows[0].id);
          isUpdate = true;
        }
      }

      // Main Product (FINISHED_GOOD) goes ONLY to Master Menu Catalog, NOT into warehouse stock_balances
      const isFinishedGood = outputType === 'FINISHED_GOOD';
      if (targetProductId) {
        await client.query(
          `UPDATE pos_menu_items
              SET name = $1,
                  category_id = COALESCE($2, category_id),
                  product_type = $3,
                  price = CASE WHEN $4 > 0 THEN $4 ELSE price END,
                  average_cost = $5,
                  last_cost = $5,
                  is_sellable_pos = $6,
                  track_stock = $7,
                  track_inventory = $7,
                  default_location_id = CASE WHEN $6 = TRUE THEN NULL ELSE default_location_id END,
                  is_active = TRUE,
                  is_deleted = FALSE
            WHERE id = $8 AND property_id = $9`,
          [
            productName,
            categoryId,
            outputType,
            sellingPrice,
            totalHpp,
            isFinishedGood,
            !isFinishedGood,
            targetProductId,
            propertyId,
          ]
        );
      } else {
        const genCode = `FNB-${Date.now().toString().slice(-5)}`;
        const insProd = await client.query(
          `INSERT INTO pos_menu_items (
             property_id, category_id, item_code, name, price,
             is_active, is_sellable_pos, product_type, product_kind,
             base_unit, canonical_base_unit_code, track_stock, track_inventory,
             default_location_id, average_cost, last_cost
           ) VALUES (
             $1, $2, $3, $4, $5,
             TRUE, $6, $7, 'STANDARD',
             'Porsi', 'PCS', $8, $8,
             NULL, $9, $9
           ) RETURNING id`,
          [
            propertyId,
            categoryId,
            genCode,
            productName,
            sellingPrice,
            isFinishedGood,
            outputType,
            !isFinishedGood,
            totalHpp,
          ]
        );
        targetProductId = Number(insProd.rows[0].id);
        isUpdate = false;
      }

      // Ensure FINISHED_GOOD menu product never pollutes warehouse stock_balances
      if (isFinishedGood && targetProductId) {
        await client
          .query(
            `DELETE FROM stock_balances WHERE property_id = $1 AND product_id = $2 AND COALESCE(quantity, 0) = 0`,
            [propertyId, targetProductId]
          )
          .catch(() => {});
      }

      // Load UOM map so pos_product_recipes.uom_id is always populated accurately
      const uomRes = await client.query(
        `SELECT id, UPPER(BTRIM(code)) AS code FROM pos_product_uoms WHERE property_id IS NULL OR property_id = $1`,
        [propertyId]
      );
      const uomMap = new Map<string, number>();
      for (const u of uomRes.rows) {
        if (!uomMap.has(u.code)) {
          uomMap.set(u.code, Number(u.id));
        }
      }
      const mapUnitToCanonicalInfo = (rawUnit: string): { code: string; label: string } => {
        const u = String(rawUnit || 'kg').trim().toLowerCase();
        if (['kg', 'kilogram', 'kilo'].includes(u)) return { code: 'KG', label: 'Kg' };
        if (['g', 'gr', 'gram', 'grams'].includes(u)) return { code: 'GRAM', label: 'Gram' };
        if (['l', 'lt', 'ltr', 'liter', 'litre'].includes(u)) return { code: 'LITER', label: 'Liter' };
        if (['ml', 'mililiter', 'milliliter', 'cc'].includes(u)) return { code: 'ML', label: 'mL' };
        if (['pak', 'pack', 'bungkus', 'sachet'].includes(u)) return { code: 'PACK', label: 'Pack' };
        if (['botol', 'btl'].includes(u)) return { code: 'BOTOL', label: 'Botol' };
        if (['kaleng', 'klg'].includes(u)) return { code: 'KALENG', label: 'Kaleng' };
        if (['lembar', 'lbr'].includes(u)) return { code: 'LEMBAR', label: 'Lembar' };
        return { code: 'PCS', label: 'Pcs' };
      };

      // Sync BOM ingredients into pos_product_recipes & register RAW_MATERIAL into target warehouse
      if (targetProductId && Array.isArray(payload.variable_items) && payload.variable_items.length > 0) {
        await client.query(
          `DELETE FROM pos_product_recipes WHERE property_id = $1 AND product_id = $2`,
          [propertyId, targetProductId]
        );

        for (const ing of payload.variable_items) {
          const ingName = String(ing.name || '').trim().toUpperCase();
          if (!ingName) continue;

          const usageQty = Math.max(0.0001, Number(ing.usage_qty) || 1);
          const usageUnit = String(ing.usage_unit || 'gram').trim().toLowerCase();
          const usageCanonical = mapUnitToCanonicalInfo(usageUnit);
          const resolvedUomId = uomMap.get(usageCanonical.code) || null;

          // Normalize purchase unit & price for Master Bahan Baku (e.g. Rp 25000 / 1 kg -> 25000 per Kg [KG])
          let normPurchaseQty = Math.max(0.0001, Number(ing.purchase_qty) || 1);
          let normPurchaseUnit = String(ing.purchase_unit || 'kg').trim().toLowerCase();
          if (normPurchaseUnit === 'gram' && normPurchaseQty === 1000) {
            normPurchaseQty = 1;
            normPurchaseUnit = 'kg';
          } else if (normPurchaseUnit === 'ml' && normPurchaseQty === 1000) {
            normPurchaseQty = 1;
            normPurchaseUnit = 'liter';
          }
          const purchaseCanonical = mapUnitToCanonicalInfo(normPurchaseUnit);
          const rawPurchasePrice = Math.max(0, Number(ing.purchase_price) || 0);
          const costPerPurchaseUnit =
            rawPurchasePrice > 0
              ? Math.round((rawPurchasePrice / normPurchaseQty) * 100) / 100
              : 0;

          let ingProductId = ing.product_id ? Number(ing.product_id) : null;

          // Verify ingProductId is a valid RAW_MATERIAL or SEMI_FINISHED item
          if (ingProductId) {
            const checkIng = await client.query(
              `SELECT id, product_type
                 FROM pos_menu_items
                WHERE id = $1 AND property_id = $2 AND COALESCE(is_deleted, FALSE) = FALSE LIMIT 1`,
              [ingProductId, propertyId]
            );
            if (
              (checkIng.rowCount ?? 0) === 0 ||
              !['RAW_MATERIAL', 'SEMI_FINISHED'].includes(
                String(checkIng.rows[0].product_type || '')
              )
            ) {
              ingProductId = null;
            }
          }

          if (!ingProductId) {
            const findIng = await client.query(
              `SELECT id
                 FROM pos_menu_items
                WHERE property_id = $1
                  AND LOWER(BTRIM(name)) = LOWER($2)
                  AND COALESCE(is_deleted, FALSE) = FALSE
                  AND COALESCE(product_type, '') IN ('RAW_MATERIAL', 'SEMI_FINISHED')
                ORDER BY id ASC LIMIT 1`,
              [propertyId, ingName]
            );
            if ((findIng.rowCount ?? 0) > 0) {
              ingProductId = Number(findIng.rows[0].id);
            } else {
              const insIng = await client.query(
                `INSERT INTO pos_menu_items (
                   property_id, item_code, name, price, is_active, is_sellable_pos,
                   product_type, product_kind, base_unit, canonical_base_unit_code,
                   track_stock, track_inventory, default_location_id, average_cost, last_cost
                 ) VALUES (
                   $1, $2, $3, 0, TRUE, FALSE,
                   'RAW_MATERIAL', 'STANDARD', $4, $5,
                   TRUE, TRUE, $6, $7, $7
                 ) RETURNING id`,
                [
                  propertyId,
                  `RAW-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`,
                  ingName,
                  purchaseCanonical.label,
                  purchaseCanonical.code,
                  resolvedWarehouseLocationId,
                  costPerPurchaseUnit,
                ]
              );
              ingProductId = Number(insIng.rows[0].id);
            }
          }

          // Update RAW_MATERIAL master with its purchase cost, warehouse location, and (if unlocked) canonical purchase unit
          if (ingProductId) {
            // 1. Safely update base_unit and canonical_base_unit_code inside a SAVEPOINT so items locked by stock_movements never abort the transaction
            await client.query('SAVEPOINT sp_raw_unit_update');
            try {
              await client.query(
                `UPDATE pos_menu_items i
                    SET base_unit = $1,
                        canonical_base_unit_code = $2
                  WHERE i.id = $3
                    AND i.property_id = $4
                    AND COALESCE(i.product_type, '') = 'RAW_MATERIAL'
                    AND NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.product_id = i.id)
                    AND NOT EXISTS (SELECT 1 FROM product_packaging_conversions ppc WHERE ppc.product_id = i.id AND ppc.is_active = TRUE)`,
                [
                  purchaseCanonical.label,
                  purchaseCanonical.code,
                  ingProductId,
                  propertyId,
                ]
              );
              await client.query('RELEASE SAVEPOINT sp_raw_unit_update');
            } catch {
              await client.query('ROLLBACK TO SAVEPOINT sp_raw_unit_update').catch(() => {});
            }

            // 2. Update average_cost & last_cost scaled to the item's actual canonical_base_unit_code
            await client.query(
              `UPDATE pos_menu_items
                  SET average_cost = CASE
                        WHEN $1 <= 0 THEN average_cost
                        WHEN UPPER(COALESCE(canonical_base_unit_code, base_unit, '')) IN ('GRAM', 'G', 'GR', 'ML', 'MILILITER')
                         AND $5 IN ('KG', 'LITER')
                        THEN ROUND($1 / 1000.0, 2)
                        ELSE $1
                      END,
                      last_cost = CASE
                        WHEN $1 <= 0 THEN last_cost
                        WHEN UPPER(COALESCE(canonical_base_unit_code, base_unit, '')) IN ('GRAM', 'G', 'GR', 'ML', 'MILILITER')
                         AND $5 IN ('KG', 'LITER')
                        THEN ROUND($1 / 1000.0, 2)
                        ELSE $1
                      END,
                      default_location_id = COALESCE($2, default_location_id),
                      track_stock = TRUE,
                      track_inventory = TRUE,
                      is_sellable_pos = FALSE,
                      is_active = TRUE,
                      is_deleted = FALSE
                WHERE id = $3 AND property_id = $4 AND COALESCE(product_type, '') = 'RAW_MATERIAL'`,
              [
                costPerPurchaseUnit,
                resolvedWarehouseLocationId,
                ingProductId,
                propertyId,
                purchaseCanonical.code,
              ]
            );

            // Register RAW_MATERIAL in the selected warehouse's stock_balances (preserving existing stock quantity)
            if (resolvedWarehouseLocationId) {
              await client
                .query(
                  `INSERT INTO stock_balances (
                     property_id, product_id, location_id, quantity, updated_at
                   ) VALUES ($1, $2, $3, 0.000, NOW())
                   ON CONFLICT (property_id, product_id, location_id)
                   DO UPDATE SET updated_at = NOW()`,
                  [propertyId, ingProductId, resolvedWarehouseLocationId]
                )
                .catch(() => {});
            }
          }

          if (ingProductId && ingProductId !== targetProductId) {
            await client
              .query(
                `INSERT INTO pos_product_recipes (property_id, product_id, ingredient_product_id, quantity, uom_id, notes)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (property_id, product_id, ingredient_product_id)
                 DO UPDATE SET quantity = EXCLUDED.quantity, uom_id = EXCLUDED.uom_id, notes = EXCLUDED.notes, updated_at = NOW()`,
                [
                  propertyId,
                  targetProductId,
                  ingProductId,
                  usageQty,
                  resolvedUomId,
                  `${ing.usage_qty} ${ing.usage_unit} (Beli Rp ${ing.purchase_price}/${ing.purchase_qty} ${ing.purchase_unit})`,
                ]
              )
              .catch(() => {});
          }
        }
      }
    }

    const normalizedVariableItems = Array.isArray(payload.variable_items)
      ? payload.variable_items.map((vi) => ({
          ...vi,
          name: String(vi.name || '').trim().toUpperCase(),
        }))
      : [];

    // Deduplicate worksheet history: update existing worksheet for the same product if present
    const existWs = await client.query(
      `SELECT id FROM pos_hpp_worksheets
        WHERE property_id = $1
          AND (product_id = $2 OR LOWER(BTRIM(product_name)) = LOWER($3))
        ORDER BY updated_at DESC LIMIT 1`,
      [propertyId, targetProductId, productName]
    );

    let wsRow: any;
    if ((existWs.rowCount ?? 0) > 0) {
      const wsId = Number(existWs.rows[0].id);
      const updWs = await client.query(
        `UPDATE pos_hpp_worksheets
            SET worksheet_name = $1,
                product_id = $2,
                product_name = $3,
                category_name = $4,
                output_type = $5,
                calc_mode = $6,
                batch_yield = $7,
                variable_items = $8::jsonb,
                fixed_allocation_mode = $9,
                monthly_target_units = $10,
                fixed_cost_items = $11::jsonb,
                variable_cost_per_unit = $12,
                fixed_cost_per_unit = $13,
                total_hpp = $14,
                selling_price = $15,
                target_location_id = $16,
                updated_at = NOW()
          WHERE id = $17 AND property_id = $18
          RETURNING *`,
        [
          payload.worksheet_name || 'OAK Lawang',
          targetProductId,
          productName,
          categoryName,
          outputType,
          payload.calc_mode || 'PER_PCS',
          Number(payload.batch_yield) || 1,
          JSON.stringify(normalizedVariableItems),
          payload.fixed_allocation_mode || 'PRODUCT_ONLY',
          Number(payload.monthly_target_units) || 1000,
          JSON.stringify(payload.fixed_cost_items || []),
          Number(payload.variable_cost_per_unit) || 0,
          Number(payload.fixed_cost_per_unit) || 0,
          totalHpp,
          sellingPrice,
          resolvedWarehouseLocationId,
          wsId,
          propertyId,
        ]
      );
      wsRow = updWs.rows[0];
    } else {
      const wsRes = await client.query(
        `INSERT INTO pos_hpp_worksheets (
           property_id, worksheet_name, product_id, product_name, category_name,
           output_type, calc_mode, batch_yield, variable_items,
           fixed_allocation_mode, monthly_target_units, fixed_cost_items,
           variable_cost_per_unit, fixed_cost_per_unit, total_hpp, selling_price,
           target_location_id, created_by
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9::jsonb,
           $10, $11, $12::jsonb,
           $13, $14, $15, $16, $17, $18
         ) RETURNING *`,
        [
          propertyId,
          payload.worksheet_name || 'OAK Lawang',
          targetProductId,
          productName,
          categoryName,
          outputType,
          payload.calc_mode || 'PER_PCS',
          Number(payload.batch_yield) || 1,
          JSON.stringify(normalizedVariableItems),
          payload.fixed_allocation_mode || 'PRODUCT_ONLY',
          Number(payload.monthly_target_units) || 1000,
          JSON.stringify(payload.fixed_cost_items || []),
          Number(payload.variable_cost_per_unit) || 0,
          Number(payload.fixed_cost_per_unit) || 0,
          totalHpp,
          sellingPrice,
          resolvedWarehouseLocationId,
          actor.userName,
        ]
      );
      wsRow = wsRes.rows[0];
    }

    await client.query('COMMIT');

    await recordActivityLog(pool, {
      property_id: propertyId,
      user_id: actor.userId,
      user_name: actor.userName,
      user_role: actor.userRole,
      action_type: isUpdate ? 'UPDATE' : 'CREATE',
      action_label: isUpdate ? 'Diperbarui' : 'Disimpan',
      entity_type: 'Persediaan & Stok',
      reference_no: targetProductId ? `PRD-${targetProductId}` : null,
      description: `${isUpdate ? 'Memperbarui' : 'Menyimpan'} hasil Kalkulator HPP Otomatis "${productName}" (HPP Rp ${totalHpp.toLocaleString('id-ID')}, Harga Jual Rp ${sellingPrice.toLocaleString('id-ID')}) ke Katalog Produk`,
      after_data: {
        product_id: targetProductId,
        product_name: productName,
        total_hpp: totalHpp,
        selling_price: sellingPrice,
        target_location_id: resolvedWarehouseLocationId,
        is_update: isUpdate,
      },
    });

    return {
      worksheet: wsRow,
      product_id: targetProductId,
      target_location_id: resolvedWarehouseLocationId,
      is_update: isUpdate,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function listHppWorksheets(pool: Pool, propertyId: number) {
  await ensureHppCalculatorSchema(pool);
  const res = await pool.query(
    `SELECT * FROM pos_hpp_worksheets WHERE property_id = $1 ORDER BY updated_at DESC LIMIT 50`,
    [propertyId]
  );
  return res.rows.map((r) => ({
    ...r,
    variable_items: Array.isArray(r.variable_items)
      ? r.variable_items.map((vi: any) => ({
          ...vi,
          name: String(vi?.name || '').trim().toUpperCase(),
        }))
      : [],
  }));
}
