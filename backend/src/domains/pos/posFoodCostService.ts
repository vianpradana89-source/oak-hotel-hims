/**
 * OAK HIMS — MP-04E Food Cost Calculation, HPP Margin Analysis & F&B Menu Engineering
 *
 * Mengimplementasikan:
 * 1. Kalkulasi real-time HPP (Cost of Goods Sold / COGS) per porsi berdasarkan Bill of Materials (BOM)
 *    dari pos_product_recipes dan weighted moving average cost aktual bahan baku di pos_menu_items.
 * 2. Analisis margin profit kotor (Gross Profit) dan persentase Food Cost ((HPP / Selling Price) * 100%).
 * 3. Matriks Menu Engineering F&B (Kasavana & Smith 1982 model) mengelompokkan menu ke dalam 4 kuadran:
 *    - STARS: Popularitas Tinggi, Margin Tinggi
 *    - PLOWHORSES: Popularitas Tinggi, Margin Rendah
 *    - PUZZLES: Popularitas Rendah, Margin Tinggi
 *    - DOGS: Popularitas Rendah, Margin Rendah
 *    beserta rekomendasi taktis otomatis untuk pengelola hotel/restoran.
 */

import type { Pool, PoolClient } from 'pg';

export interface IngredientCostDetail {
  recipe_id: number;
  ingredient_id: number;
  ingredient_name: string;
  ingredient_code: string | null;
  quantity: number;
  uom_id: number | null;
  uom_code: string | null;
  uom_name: string | null;
  master_base_unit?: string | null;
  master_unit_cost?: number;
  converted_master_qty?: number;
  conversion_factor?: number;
  unit_cost: number;
  subtotal_cost: number;
  cost_share_percentage: number;
  notes: string | null;
}

export type FoodCostClassification =
  | 'LOW_COST'
  | 'HEALTHY'
  | 'OVER_COST'
  | 'NO_RECIPE'
  | 'ZERO_COST';

export interface ProductFoodCostAnalysis {
  product_id: number;
  property_id: number;
  product_name: string;
  item_code: string | null;
  category_id: number | null;
  category_name: string | null;
  selling_price: number;
  hpp: number; // Total HPP per porsi
  gross_profit: number; // selling_price - hpp
  food_cost_percentage: number; // (hpp / selling_price) * 100
  classification: FoodCostClassification;
  classification_label: string;
  has_recipe: boolean;
  ingredient_count: number;
  ingredients: IngredientCostDetail[];
}

export interface FoodCostOverviewSummary {
  total_items: number;
  items_with_recipe: number;
  average_food_cost_percentage: number;
  count_low_cost: number;
  count_healthy: number;
  count_over_cost: number;
  count_no_recipe: number;
}

export interface FoodCostOverviewItem {
  product_id: number;
  product_name: string;
  item_code: string | null;
  category_id: number | null;
  category_name: string | null;
  selling_price: number;
  hpp: number;
  gross_profit: number;
  food_cost_percentage: number;
  classification: FoodCostClassification;
  classification_label: string;
  has_recipe: boolean;
  ingredient_count: number;
}

export interface FoodCostOverviewResponse {
  summary: FoodCostOverviewSummary;
  items: FoodCostOverviewItem[];
}

export type MenuEngineeringQuadrant = 'STARS' | 'PLOWHORSES' | 'PUZZLES' | 'DOGS';

export interface MenuEngineeringItem {
  product_id: number;
  product_name: string;
  item_code: string | null;
  category_id: number | null;
  category_name: string | null;
  selling_price: number;
  hpp: number;
  unit_margin: number; // selling_price - hpp
  quantity_sold: number;
  total_revenue: number;
  total_cost: number;
  total_margin: number; // quantity_sold * unit_margin
  menu_mix_percentage: number; // (quantity_sold / total_volume) * 100
  food_cost_percentage: number; // (hpp / selling_price) * 100
  is_high_popularity: boolean; // menu_mix >= hurdle_rate
  is_high_margin: boolean; // unit_margin >= avg_contribution_margin
  quadrant: MenuEngineeringQuadrant;
  quadrant_label: string;
  recommendation: string;
}

export interface MenuEngineeringReportResponse {
  period: {
    start_date: string;
    end_date: string;
  };
  benchmarks: {
    total_volume_sold: number;
    total_revenue: number;
    total_cost: number;
    total_contribution_margin: number;
    overall_food_cost_percentage: number;
    average_contribution_margin: number;
    average_volume_per_item: number;
    popularity_hurdle_rate_percentage: number; // 70% of 1/N
    distinct_item_count: number;
  };
  quadrants: {
    stars: MenuEngineeringItem[];
    plowhorses: MenuEngineeringItem[];
    puzzles: MenuEngineeringItem[];
    dogs: MenuEngineeringItem[];
  };
  items: MenuEngineeringItem[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper Format & Klasifikasi
// ─────────────────────────────────────────────────────────────────────────────

export function classifyFoodCost(
  hasRecipe: boolean,
  hpp: number,
  sellingPrice: number
): { classification: FoodCostClassification; label: string } {
  if (!hasRecipe && hpp <= 0) {
    return { classification: 'NO_RECIPE', label: 'Belum Ada Resep' };
  }
  if (sellingPrice <= 0) {
    return { classification: 'ZERO_COST', label: 'Harga Jual Rp 0' };
  }

  const fcPct = (hpp / sellingPrice) * 100;

  if (fcPct < 30) {
    return { classification: 'LOW_COST', label: 'Biaya Rendah (<30%)' };
  } else if (fcPct <= 35) {
    return { classification: 'HEALTHY', label: 'Ideal (30-35%)' };
  } else {
    return { classification: 'OVER_COST', label: 'Biaya Tinggi (>35%)' };
  }
}

export function getQuadrantRecommendation(quadrant: MenuEngineeringQuadrant): {
  label: string;
  recommendation: string;
} {
  switch (quadrant) {
    case 'STARS':
      return {
        label: 'Stars (Bintang)',
        recommendation:
          'Pertahankan resep & konsistensi porsi. Berikan posisi visual utama di menu. Jaga harga jual dan hindari diskon berlebihan.',
      };
    case 'PLOWHORSES':
      return {
        label: 'Plowhorses (Kuda Beban)',
        recommendation:
          'Sangat diminati namun margin tipis. Tinjau porsi resep bahan baku, negosiasikan harga beli dengan supplier, atau naikkan harga jual secara bertahap.',
      };
    case 'PUZZLES':
      return {
        label: 'Puzzles (Teka-Teki)',
        recommendation:
          'Margin profit tinggi namun volume penjualan rendah. Berikan promosi khusus, instruksikan staf kasir untuk upselling, atau ubah penempatan/nama menu.',
      };
    case 'DOGS':
      return {
        label: 'Dogs (Anjing)',
        recommendation:
          'Popularitas dan margin rendah. Evaluasi kelangsungan menu ini. Pertimbangkan modifikasi resep, bundling paket, atau ganti dengan menu alternatif yang lebih diminati.',
      };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper Konversi Satuan (UOM) & Kalkulasi Subtotal Resep BOM
// ─────────────────────────────────────────────────────────────────────────────

export function normalizeRecipeUnit(raw: string | null | undefined): string {
  const u = String(raw || '').trim().toLowerCase();
  if (!u) return '';
  if (['g', 'gr', 'gram', 'grams', 'grm'].includes(u)) return 'gram';
  if (['kg', 'kilo', 'kilogram', 'kilograms'].includes(u)) return 'kg';
  if (['mg', 'miligram'].includes(u)) return 'mg';
  if (['ons', 'on'].includes(u)) return 'ons';
  if (['ml', 'mililiter', 'milliliter', 'cc', 'mili'].includes(u)) return 'ml';
  if (['l', 'lt', 'ltr', 'liter', 'litre', 'liters'].includes(u)) return 'liter';
  if (
    [
      'pcs',
      'pc',
      'porsi',
      'portion',
      'buah',
      'biji',
      'butir',
      'btr',
      'lembar',
      'sachet',
      'pak',
      'pack',
      'bungkus',
      'btg',
      'batang',
      'siung',
      'ikat',
      'unit',
    ].includes(u)
  ) {
    return 'pcs';
  }
  return u;
}

export function getUnitConversionFactor(fromUnit: string, toBaseUnit: string): number | null {
  if (!fromUnit || !toBaseUnit || fromUnit === toBaseUnit) return 1;
  const weightInGrams: Record<string, number> = {
    mg: 0.001,
    gram: 1,
    ons: 100,
    kg: 1000,
  };
  const volumeInMl: Record<string, number> = {
    ml: 1,
    liter: 1000,
  };
  if (weightInGrams[fromUnit] !== undefined && weightInGrams[toBaseUnit] !== undefined) {
    return weightInGrams[fromUnit] / weightInGrams[toBaseUnit];
  }
  if (volumeInMl[fromUnit] !== undefined && volumeInMl[toBaseUnit] !== undefined) {
    return volumeInMl[fromUnit] / volumeInMl[toBaseUnit];
  }
  // Common culinary density approximation (1 ml ≈ 1 gram, 1 liter ≈ 1 kg)
  if (weightInGrams[fromUnit] !== undefined && volumeInMl[toBaseUnit] !== undefined) {
    return weightInGrams[fromUnit] / volumeInMl[toBaseUnit];
  }
  if (volumeInMl[fromUnit] !== undefined && weightInGrams[toBaseUnit] !== undefined) {
    return volumeInMl[fromUnit] / weightInGrams[toBaseUnit];
  }
  return null;
}

/**
 * Mengonversi kuantitas bahan baku di resep (mis. 50 ML atau 15 GRAM)
 * ke dalam satuan dasar Master Barang (mis. 0.05 LITER atau 0.015 KG)
 * untuk pemotongan stok gudang/outlet dan perhitungan HPP.
 */
export function convertRecipeQtyToMasterUnit(params: {
  quantity: number;
  uom_code?: string | null;
  uom_name?: string | null;
  notes?: string | null;
  ingredient_base_unit?: string | null;
  ingredient_canonical_unit?: string | null;
}): {
  converted_quantity: number;
  conversion_factor: number;
  recipe_unit_norm: string;
  master_unit_norm: string;
  is_converted: boolean;
} {
  const qty = Number(params.quantity) || 0;
  if (qty <= 0) {
    return {
      converted_quantity: 0,
      conversion_factor: 1,
      recipe_unit_norm: '',
      master_unit_norm: '',
      is_converted: false,
    };
  }

  const notesStr = String(params.notes || '').trim();
  const hppNoteMatch = notesStr.match(
    /^\s*([\d.,]+)\s+([a-zA-Z]+)\s*\(Beli\s+Rp\s*([\d.,]+)\s*\/\s*([\d.,]+)\s*([a-zA-Z]+)\)/i
  );
  const noteUsageUnit = hppNoteMatch ? normalizeRecipeUnit(hppNoteMatch[2]) : '';

  const explicitRecipeUnit = normalizeRecipeUnit(params.uom_code || params.uom_name);
  const masterUnit = normalizeRecipeUnit(
    params.ingredient_canonical_unit || params.ingredient_base_unit
  );
  const recipeUnit = explicitRecipeUnit || noteUsageUnit || masterUnit;

  const factor = getUnitConversionFactor(recipeUnit, masterUnit);
  const resolvedFactor = factor !== null && factor > 0 ? factor : 1;
  const convertedQty = Number((qty * resolvedFactor).toFixed(6));

  return {
    converted_quantity: convertedQty,
    conversion_factor: resolvedFactor,
    recipe_unit_norm: recipeUnit,
    master_unit_norm: masterUnit,
    is_converted: Math.abs(resolvedFactor - 1) > 0.000001,
  };
}

let misalignedRecipeUomsRepaired = false;

export async function ensureRecipeUomAutoRepair(poolOrClient: Pool | PoolClient): Promise<void> {
  if (misalignedRecipeUomsRepaired) return;
  try {
    // Auto-repair recipe rows where ingredient master is LITER/KG and recipe was saved as >= 5 LITER/KG
    // (caused by previous UI defaulting UOM dropdown to LITER/KG when user typed ML/GRAM quantities like 50 or 15)
    await poolOrClient.query(`
      ALTER TABLE pos_menu_items ADD COLUMN IF NOT EXISTS is_recipe_active BOOLEAN NOT NULL DEFAULT TRUE;
    `);

    await poolOrClient.query(`
      UPDATE pos_product_recipes r
         SET uom_id = (
               SELECT u_ml.id
                 FROM pos_product_uoms u_ml
                WHERE UPPER(u_ml.code) = 'ML'
                  AND (u_ml.property_id IS NULL OR u_ml.property_id = r.property_id)
                ORDER BY u_ml.id ASC
                LIMIT 1
             ),
             updated_at = NOW()
        FROM pos_product_uoms u_cur
       WHERE r.uom_id = u_cur.id
         AND UPPER(u_cur.code) = 'LITER'
         AND r.quantity >= 5
         AND EXISTS (
           SELECT 1 FROM pos_product_uoms u_ml
            WHERE UPPER(u_ml.code) = 'ML'
              AND (u_ml.property_id IS NULL OR u_ml.property_id = r.property_id)
         );
    `);

    await poolOrClient.query(`
      UPDATE pos_product_recipes r
         SET uom_id = (
               SELECT u_gr.id
                 FROM pos_product_uoms u_gr
                WHERE UPPER(u_gr.code) = 'GRAM'
                  AND (u_gr.property_id IS NULL OR u_gr.property_id = r.property_id)
                ORDER BY u_gr.id ASC
                LIMIT 1
             ),
             updated_at = NOW()
        FROM pos_product_uoms u_cur
       WHERE r.uom_id = u_cur.id
         AND UPPER(u_cur.code) = 'KG'
         AND r.quantity >= 5
         AND EXISTS (
           SELECT 1 FROM pos_product_uoms u_gr
            WHERE UPPER(u_gr.code) = 'GRAM'
              AND (u_gr.property_id IS NULL OR u_gr.property_id = r.property_id)
         );
    `);

    misalignedRecipeUomsRepaired = true;
  } catch {
    // ignore if table not ready
  }
}

export function computeRecipeRowCost(params: {
  quantity: number;
  uom_code?: string | null;
  uom_name?: string | null;
  notes?: string | null;
  ingredient_base_unit?: string | null;
  ingredient_canonical_unit?: string | null;
  average_cost?: number | string | null;
  last_cost?: number | string | null;
}): {
  effective_unit_cost: number;
  subtotal_cost: number;
  resolved_uom_label: string | null;
  master_unit_cost: number;
  converted_master_qty: number;
  conversion_factor: number;
} {
  const qty = Number(params.quantity) || 0;
  if (qty <= 0) {
    return {
      effective_unit_cost: 0,
      subtotal_cost: 0,
      resolved_uom_label: null,
      master_unit_cost: 0,
      converted_master_qty: 0,
      conversion_factor: 1,
    };
  }

  const avgCost =
    params.average_cost !== null && params.average_cost !== undefined
      ? parseFloat(String(params.average_cost))
      : 0;
  const lastCost =
    params.last_cost !== null && params.last_cost !== undefined
      ? parseFloat(String(params.last_cost))
      : 0;
  const rawUnitCost = avgCost > 0 ? avgCost : lastCost > 0 ? lastCost : 0;

  // Parse HPP Calculator note pattern if present: e.g. "80 gram (Beli Rp 25000/1 kg)"
  const notesStr = String(params.notes || '').trim();
  const hppNoteMatch = notesStr.match(
    /^\s*([\d.,]+)\s+([a-zA-Z]+)\s*\(Beli\s+Rp\s*([\d.,]+)\s*\/\s*([\d.,]+)\s*([a-zA-Z]+)\)/i
  );

  let noteUsageUnit = '';
  let noteUnitCostPerUsageUnit: number | null = null;
  if (hppNoteMatch) {
    noteUsageUnit = normalizeRecipeUnit(hppNoteMatch[2]);
    const rawPriceToken = hppNoteMatch[3].trim();
    const normalizedPriceToken = /^\d{1,3}(\.\d{3})+$/.test(rawPriceToken)
      ? rawPriceToken.replace(/\./g, '')
      : rawPriceToken.replace(/,/g, '');
    const pPrice = parseFloat(normalizedPriceToken) || 0;
    const pQty = parseFloat(hppNoteMatch[4].replace(/,/g, '')) || 1;
    const pUnit = normalizeRecipeUnit(hppNoteMatch[5]);
    let factor = getUnitConversionFactor(noteUsageUnit, pUnit);
    if (factor === null && (noteUsageUnit === 'gram' || noteUsageUnit === 'ml') && pQty <= 5) {
      factor = 0.001;
    }
    if (pPrice > 0 && pQty > 0 && factor !== null) {
      noteUnitCostPerUsageUnit = (pPrice / pQty) * factor;
    }
  }

  const explicitRecipeUnit = normalizeRecipeUnit(params.uom_code || params.uom_name);
  const masterUnit = normalizeRecipeUnit(
    params.ingredient_canonical_unit || params.ingredient_base_unit
  );
  const recipeUnit = explicitRecipeUnit || noteUsageUnit || masterUnit;
  const resolvedUomLabel = params.uom_code || params.uom_name || noteUsageUnit || params.ingredient_base_unit || null;

  let effectiveUnitCost = rawUnitCost;
  const convFactor = getUnitConversionFactor(recipeUnit, masterUnit);

  if (convFactor !== null) {
    effectiveUnitCost = rawUnitCost * convFactor;
  } else if (noteUnitCostPerUsageUnit !== null && noteUnitCostPerUsageUnit > 0) {
    // Master unit was incompatible (e.g. 'pcs'/'porsi' vs 'gram'), use note's exact unit cost
    effectiveUnitCost = noteUnitCostPerUsageUnit;
  }

  // Guard 1: if noteUnitCostPerUsageUnit exists and effectiveUnitCost is >5x higher
  // (e.g. rawUnitCost stored per-KG on a gram-labeled or pcs-labeled item), use noteUnitCostPerUsageUnit
  if (
    noteUnitCostPerUsageUnit !== null &&
    noteUnitCostPerUsageUnit > 0 &&
    (effectiveUnitCost <= 0 || effectiveUnitCost > noteUnitCostPerUsageUnit * 5)
  ) {
    effectiveUnitCost = noteUnitCostPerUsageUnit;
  }

  // Guard 2: if recipe usage is in gram/ml (or qty >= 5) and effectiveUnitCost is still a bulk KG/Liter/Pack price (>= Rp 500 per gram/ml),
  // divide by 1000 so 100g or 200g is never multiplied by a whole-KG or whole-pack price.
  if (
    (recipeUnit === 'gram' || recipeUnit === 'ml' || qty >= 5) &&
    effectiveUnitCost >= 500
  ) {
    effectiveUnitCost = effectiveUnitCost / 1000;
  }

  const subtotalCost = Math.round(qty * effectiveUnitCost * 100) / 100;
  const resolvedFactor = convFactor !== null && convFactor > 0 ? convFactor : 1;
  const convertedMasterQty = Number((qty * resolvedFactor).toFixed(6));
  return {
    effective_unit_cost: Math.round(effectiveUnitCost * 100) / 100,
    subtotal_cost: subtotalCost,
    resolved_uom_label: resolvedUomLabel,
    master_unit_cost: Math.round(rawUnitCost * 100) / 100,
    converted_master_qty: convertedMasterQty,
    conversion_factor: resolvedFactor,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. getProductFoodCostAnalysis
// ─────────────────────────────────────────────────────────────────────────────

export async function getProductFoodCostAnalysis(
  poolOrClient: Pool | PoolClient,
  propertyId: number,
  productId: number
): Promise<ProductFoodCostAnalysis> {
  await ensureRecipeUomAutoRepair(poolOrClient);
  const prodRes = await poolOrClient.query(
    `SELECT p.id, p.property_id, p.name, p.item_code, p.price,
            p.average_cost, p.last_cost, p.category_id,
            COALESCE(p.is_recipe_active, TRUE) AS is_recipe_active,
            c.name AS category_name
       FROM pos_menu_items p
       LEFT JOIN pos_menu_categories c ON c.id = p.category_id
      WHERE p.property_id = $1 AND p.id = $2`,
    [propertyId, productId]
  );

  if (prodRes.rowCount === 0) {
    throw Object.assign(
      new Error(`Produk menu #${productId} tidak ditemukan pada properti #${propertyId}`),
      { statusCode: 404, code: 'PRODUCT_NOT_FOUND' }
    );
  }

  const p = prodRes.rows[0];
  const sellingPrice = p.price !== null ? parseFloat(p.price) : 0;
  const isRecipeActive = p.is_recipe_active !== false;

  // Ambil rincian resep bahan baku
  const ingRes = await poolOrClient.query(
    `SELECT r.id AS recipe_id, r.ingredient_product_id, r.quantity, r.uom_id, r.notes,
            i.name AS ingredient_name, i.item_code AS ingredient_code,
            i.base_unit AS ingredient_base_unit,
            i.canonical_base_unit_code AS ingredient_canonical_unit,
            i.average_cost, i.last_cost,
            u.code AS uom_code, u.name AS uom_name
       FROM pos_product_recipes r
       JOIN pos_menu_items i ON i.id = r.ingredient_product_id
       LEFT JOIN pos_product_uoms u ON u.id = r.uom_id
      WHERE r.property_id = $1 AND r.product_id = $2
      ORDER BY r.id ASC`,
    [propertyId, productId]
  );

  const hasRecipe = isRecipeActive && ingRes.rows.length > 0;
  let totalHpp = 0;
  const rawIngredients: Array<{
    recipe_id: number;
    ingredient_id: number;
    ingredient_name: string;
    ingredient_code: string | null;
    quantity: number;
    uom_id: number | null;
    uom_code: string | null;
    uom_name: string | null;
    master_base_unit: string | null;
    master_unit_cost: number;
    converted_master_qty: number;
    conversion_factor: number;
    unit_cost: number;
    subtotal_cost: number;
    notes: string | null;
  }> = [];

  if (hasRecipe) {
    for (const row of ingRes.rows) {
      const qty = parseFloat(row.quantity) || 0;
      const calc = computeRecipeRowCost({
        quantity: qty,
        uom_code: row.uom_code,
        uom_name: row.uom_name,
        notes: row.notes,
        ingredient_base_unit: row.ingredient_base_unit,
        ingredient_canonical_unit: row.ingredient_canonical_unit,
        average_cost: row.average_cost,
        last_cost: row.last_cost,
      });

      totalHpp += calc.subtotal_cost;
      rawIngredients.push({
        recipe_id: Number(row.recipe_id),
        ingredient_id: Number(row.ingredient_product_id),
        ingredient_name: row.ingredient_name,
        ingredient_code: row.ingredient_code || null,
        quantity: qty,
        uom_id: row.uom_id ? Number(row.uom_id) : null,
        uom_code: row.uom_code || calc.resolved_uom_label || null,
        uom_name: row.uom_name || calc.resolved_uom_label || null,
        master_base_unit: row.ingredient_base_unit || row.ingredient_canonical_unit || null,
        master_unit_cost: calc.master_unit_cost ?? calc.effective_unit_cost,
        converted_master_qty: calc.converted_master_qty ?? qty,
        conversion_factor: calc.conversion_factor ?? 1,
        unit_cost: calc.effective_unit_cost,
        subtotal_cost: calc.subtotal_cost,
        notes: row.notes || null,
      });
    }
  } else if (!isRecipeActive) {
    // Jika Gunakan Resep di-OFF-kan oleh user, HPP resep = 0
    totalHpp = 0;
  } else {
    // Non-BOM / produk retail langsung
    const avgCost = p.average_cost !== null ? parseFloat(p.average_cost) : 0;
    const lastCost = p.last_cost !== null ? parseFloat(p.last_cost) : 0;
    totalHpp = avgCost > 0 ? avgCost : lastCost > 0 ? lastCost : 0;
  }

  totalHpp = Math.round(totalHpp * 100) / 100;
  const grossProfit = Math.round((sellingPrice - totalHpp) * 100) / 100;
  const foodCostPct =
    sellingPrice > 0 ? Math.round((totalHpp / sellingPrice) * 10000) / 100 : 0;

  const { classification, label: classificationLabel } = classifyFoodCost(
    hasRecipe,
    totalHpp,
    sellingPrice
  );

  const ingredientsWithShare: IngredientCostDetail[] = rawIngredients.map((item) => ({
    ...item,
    cost_share_percentage:
      totalHpp > 0 ? Math.round((item.subtotal_cost / totalHpp) * 10000) / 100 : 0,
  }));

  return {
    product_id: Number(p.id),
    property_id: Number(p.property_id),
    product_name: p.name,
    item_code: p.item_code || null,
    category_id: p.category_id ? Number(p.category_id) : null,
    category_name: p.category_name || null,
    selling_price: sellingPrice,
    hpp: totalHpp,
    gross_profit: grossProfit,
    food_cost_percentage: foodCostPct,
    classification,
    classification_label: classificationLabel,
    has_recipe: hasRecipe,
    ingredient_count: ingredientsWithShare.length,
    ingredients: ingredientsWithShare,
  };
}

export async function syncMenuProductHppFromRecipe(
  poolOrClient: Pool | PoolClient,
  propertyId: number,
  productId: number
): Promise<void> {
  try {
    const analysis = await getProductFoodCostAnalysis(poolOrClient, propertyId, productId);
    if (analysis.has_recipe) {
      await poolOrClient.query(
        `UPDATE pos_menu_items
            SET average_cost = $1,
                last_cost = $1,
                updated_at = NOW()
          WHERE id = $2 AND property_id = $3`,
        [analysis.hpp, productId, propertyId]
      );
    } else {
      // If product has recipe rows but is_recipe_active is FALSE, reset cached recipe HPP to 0
      const recCheck = await poolOrClient.query(
        `SELECT 1 FROM pos_product_recipes WHERE property_id = $1 AND product_id = $2 LIMIT 1`,
        [propertyId, productId]
      );
      if ((recCheck.rowCount ?? 0) > 0) {
        await poolOrClient.query(
          `UPDATE pos_menu_items
              SET average_cost = 0,
                  last_cost = 0,
                  updated_at = NOW()
            WHERE id = $1 AND property_id = $2 AND COALESCE(is_recipe_active, TRUE) = FALSE`,
          [productId, propertyId]
        );
      }
    }
  } catch {
    // non-fatal sync
  }
}

export async function syncAllMenuProductsHppFromRecipes(
  poolOrClient: Pool | PoolClient,
  propertyId: number
): Promise<void> {
  try {
    await ensureRecipeUomAutoRepair(poolOrClient);

    const recProds = await poolOrClient.query(
      `SELECT DISTINCT r.product_id, COALESCE(p.is_recipe_active, TRUE) AS is_recipe_active
         FROM pos_product_recipes r
         JOIN pos_menu_items p ON p.id = r.product_id AND p.property_id = r.property_id
        WHERE r.property_id = $1`,
      [propertyId]
    );

    if ((recProds.rowCount ?? 0) === 0) return;

    const recipesRes = await poolOrClient.query(
      `SELECT r.product_id, r.quantity, r.notes,
              i.base_unit AS ingredient_base_unit,
              i.canonical_base_unit_code AS ingredient_canonical_unit,
              i.average_cost, i.last_cost,
              u.code AS uom_code, u.name AS uom_name
         FROM pos_product_recipes r
         JOIN pos_menu_items i ON i.id = r.ingredient_product_id
         LEFT JOIN pos_product_uoms u ON u.id = r.uom_id
        WHERE r.property_id = $1`,
      [propertyId]
    );

    const costByProduct = new Map<number, number>();
    for (const r of recipesRes.rows) {
      const pid = Number(r.product_id);
      const qty = parseFloat(r.quantity) || 0;
      const calc = computeRecipeRowCost({
        quantity: qty,
        uom_code: r.uom_code,
        uom_name: r.uom_name,
        notes: r.notes,
        ingredient_base_unit: r.ingredient_base_unit,
        ingredient_canonical_unit: r.ingredient_canonical_unit,
        average_cost: r.average_cost,
        last_cost: r.last_cost,
      });
      costByProduct.set(pid, (costByProduct.get(pid) || 0) + calc.subtotal_cost);
    }

    for (const row of recProds.rows) {
      const pid = Number(row.product_id);
      const isRecipeActive = row.is_recipe_active !== false;
      const nextHpp = isRecipeActive ? Math.round((costByProduct.get(pid) || 0) * 100) / 100 : 0;
      await poolOrClient.query(
        `UPDATE pos_menu_items
            SET average_cost = $1,
                last_cost = $1
          WHERE id = $2
            AND property_id = $3
            AND (COALESCE(average_cost, -1) <> $1 OR COALESCE(last_cost, -1) <> $1)`,
        [nextHpp, pid, propertyId]
      );
    }
  } catch (err) {
    console.warn('[posFoodCostService] syncAllMenuProductsHppFromRecipes warning:', err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. getFoodCostOverview
// ─────────────────────────────────────────────────────────────────────────────

export async function getFoodCostOverview(
  poolOrClient: Pool | PoolClient,
  propertyId: number,
  options?: {
    categoryId?: number;
    status?: FoodCostClassification | 'ALL';
    search?: string;
  }
): Promise<FoodCostOverviewResponse> {
  await ensureRecipeUomAutoRepair(poolOrClient);
  // Ambil semua menu aktif dan sellable
  let query = `
    SELECT p.id, p.name, p.item_code, p.price, p.average_cost, p.last_cost,
           COALESCE(p.is_recipe_active, TRUE) AS is_recipe_active,
           p.category_id, c.name AS category_name
      FROM pos_menu_items p
      LEFT JOIN pos_menu_categories c ON c.id = p.category_id
     WHERE p.property_id = $1
       AND p.is_active = TRUE
       AND p.is_sellable_pos = TRUE
       AND COALESCE(p.product_type, '') != 'OPERATIONAL_ITEM'
  `;
  const queryParams: any[] = [propertyId];

  if (options?.categoryId) {
    queryParams.push(options.categoryId);
    query += ` AND p.category_id = $${queryParams.length}`;
  }

  if (options?.search && options.search.trim()) {
    queryParams.push(`%${options.search.trim().toLowerCase()}%`);
    query += ` AND (LOWER(p.name) LIKE $${queryParams.length} OR LOWER(COALESCE(p.item_code, '')) LIKE $${queryParams.length})`;
  }

  query += ` ORDER BY p.name ASC`;

  const prodsRes = await poolOrClient.query(query, queryParams);

  // Ambil semua resep properti ini
  const recipesRes = await poolOrClient.query(
    `SELECT r.product_id, r.quantity, r.notes,
            i.base_unit AS ingredient_base_unit,
            i.canonical_base_unit_code AS ingredient_canonical_unit,
            i.average_cost, i.last_cost,
            u.code AS uom_code, u.name AS uom_name
       FROM pos_product_recipes r
       JOIN pos_menu_items i ON i.id = r.ingredient_product_id
       LEFT JOIN pos_product_uoms u ON u.id = r.uom_id
      WHERE r.property_id = $1`,
    [propertyId]
  );

  // Petakan resep per product_id
  const recipeCostMap = new Map<number, { totalHpp: number; ingredientCount: number }>();
  for (const r of recipesRes.rows) {
    const pid = Number(r.product_id);
    const qty = parseFloat(r.quantity) || 0;
    const calc = computeRecipeRowCost({
      quantity: qty,
      uom_code: r.uom_code,
      uom_name: r.uom_name,
      notes: r.notes,
      ingredient_base_unit: r.ingredient_base_unit,
      ingredient_canonical_unit: r.ingredient_canonical_unit,
      average_cost: r.average_cost,
      last_cost: r.last_cost,
    });

    const existing = recipeCostMap.get(pid) || { totalHpp: 0, ingredientCount: 0 };
    existing.totalHpp += calc.subtotal_cost;
    existing.ingredientCount += 1;
    recipeCostMap.set(pid, existing);
  }

  const items: FoodCostOverviewItem[] = [];
  let sumFcPct = 0;
  let countFcPctValid = 0;
  let countLow = 0;
  let countHealthy = 0;
  let countOver = 0;
  let countNoRecipe = 0;
  let itemsWithRecipe = 0;

  for (const p of prodsRes.rows) {
    const pid = Number(p.id);
    const sellingPrice = p.price !== null ? parseFloat(p.price) : 0;
    const isRecipeActive = p.is_recipe_active !== false;
    const rec = recipeCostMap.get(pid);

    let hpp = 0;
    let hasRecipe = false;
    let ingredientCount = 0;

    if (isRecipeActive && rec && rec.ingredientCount > 0) {
      hasRecipe = true;
      hpp = Math.round(rec.totalHpp * 100) / 100;
      ingredientCount = rec.ingredientCount;
      itemsWithRecipe++;
    } else if (!isRecipeActive) {
      hpp = 0;
    } else {
      const avgCost = p.average_cost !== null ? parseFloat(p.average_cost) : 0;
      const lastCost = p.last_cost !== null ? parseFloat(p.last_cost) : 0;
      hpp = Math.round((avgCost > 0 ? avgCost : lastCost > 0 ? lastCost : 0) * 100) / 100;
    }

    const grossProfit = Math.round((sellingPrice - hpp) * 100) / 100;
    const fcPct =
      sellingPrice > 0 ? Math.round((hpp / sellingPrice) * 10000) / 100 : 0;

    const { classification, label: classificationLabel } = classifyFoodCost(
      hasRecipe,
      hpp,
      sellingPrice
    );

    // Filter status jika diisi
    if (options?.status && options.status !== 'ALL' && classification !== options.status) {
      continue;
    }

    // Statistik
    if (classification === 'LOW_COST') countLow++;
    else if (classification === 'HEALTHY') countHealthy++;
    else if (classification === 'OVER_COST') countOver++;
    else if (classification === 'NO_RECIPE') countNoRecipe++;

    if (sellingPrice > 0 && hpp > 0) {
      sumFcPct += fcPct;
      countFcPctValid++;
    }

    items.push({
      product_id: pid,
      product_name: p.name,
      item_code: p.item_code || null,
      category_id: p.category_id ? Number(p.category_id) : null,
      category_name: p.category_name || null,
      selling_price: sellingPrice,
      hpp,
      gross_profit: grossProfit,
      food_cost_percentage: fcPct,
      classification,
      classification_label: classificationLabel,
      has_recipe: hasRecipe,
      ingredient_count: ingredientCount,
    });
  }

  const averageFoodCostPercentage =
    countFcPctValid > 0 ? Math.round((sumFcPct / countFcPctValid) * 100) / 100 : 0;

  return {
    summary: {
      total_items: items.length,
      items_with_recipe: itemsWithRecipe,
      average_food_cost_percentage: averageFoodCostPercentage,
      count_low_cost: countLow,
      count_healthy: countHealthy,
      count_over_cost: countOver,
      count_no_recipe: countNoRecipe,
    },
    items,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. getMenuEngineeringReport
// ─────────────────────────────────────────────────────────────────────────────

export async function getMenuEngineeringReport(
  poolOrClient: Pool | PoolClient,
  propertyId: number,
  startDate?: string,
  endDate?: string,
  categoryId?: number
): Promise<MenuEngineeringReportResponse> {
  // Default tanggal: 30 hari terakhir bila tidak ditentukan
  const end = endDate || new Date().toISOString().slice(0, 10);
  const start =
    startDate ||
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // Ambil agregasi penjualan menu berstatus PAID dalam rentang tanggal
  let salesQuery = `
    SELECT poi.menu_item_id,
           p.name AS product_name,
           p.item_code,
           p.price AS master_price,
           p.average_cost,
           p.last_cost,
           p.category_id,
           c.name AS category_name,
           SUM(poi.quantity)::numeric AS quantity_sold,
           SUM(poi.quantity * poi.unit_price)::numeric AS total_revenue
      FROM pos_order_items poi
      JOIN pos_orders po ON po.id = poi.order_id
      JOIN pos_menu_items p ON p.id = poi.menu_item_id
      LEFT JOIN pos_menu_categories c ON c.id = p.category_id
     WHERE po.property_id = $1
       AND po.status = 'PAID'
       AND po.created_at >= $2::date
       AND po.created_at < ($3::date + INTERVAL '1 day')
  `;
  const salesParams: any[] = [propertyId, start, end];

  if (categoryId) {
    salesParams.push(categoryId);
    salesQuery += ` AND p.category_id = $${salesParams.length}`;
  }

  salesQuery += ` GROUP BY poi.menu_item_id, p.name, p.item_code, p.price, p.average_cost, p.last_cost, p.category_id, c.name
                  ORDER BY quantity_sold DESC`;

  const salesRes = await poolOrClient.query(salesQuery, salesParams);

  // Ambil data resep untuk menu yang terjual
  const productIds = salesRes.rows.map((r: any) => Number(r.menu_item_id));
  const recipeCostMap = new Map<number, number>();

  if (productIds.length > 0) {
    const recRes = await poolOrClient.query(
      `SELECT r.product_id, r.quantity, r.notes,
              i.base_unit AS ingredient_base_unit,
              i.canonical_base_unit_code AS ingredient_canonical_unit,
              i.average_cost, i.last_cost,
              u.code AS uom_code, u.name AS uom_name
         FROM pos_product_recipes r
         JOIN pos_menu_items p_menu ON p_menu.id = r.product_id AND p_menu.property_id = r.property_id
         JOIN pos_menu_items i ON i.id = r.ingredient_product_id
         LEFT JOIN pos_product_uoms u ON u.id = r.uom_id
        WHERE r.property_id = $1
          AND COALESCE(p_menu.is_recipe_active, TRUE) = TRUE
          AND r.product_id = ANY($2::int[])`,
      [propertyId, productIds]
    );

    for (const r of recRes.rows) {
      const pid = Number(r.product_id);
      const qty = parseFloat(r.quantity) || 0;
      const calc = computeRecipeRowCost({
        quantity: qty,
        uom_code: r.uom_code,
        uom_name: r.uom_name,
        notes: r.notes,
        ingredient_base_unit: r.ingredient_base_unit,
        ingredient_canonical_unit: r.ingredient_canonical_unit,
        average_cost: r.average_cost,
        last_cost: r.last_cost,
      });

      const current = recipeCostMap.get(pid) || 0;
      recipeCostMap.set(pid, current + calc.subtotal_cost);
    }
  }

  // Hitung total dan agregat
  let totalVolumeSold = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let totalContributionMargin = 0;

  interface PrecomputedItem {
    product_id: number;
    product_name: string;
    item_code: string | null;
    category_id: number | null;
    category_name: string | null;
    selling_price: number;
    hpp: number;
    unit_margin: number;
    quantity_sold: number;
    total_revenue: number;
    total_cost: number;
    total_margin: number;
    food_cost_percentage: number;
  }

  const precomputed: PrecomputedItem[] = [];

  for (const row of salesRes.rows) {
    const pid = Number(row.menu_item_id);
    const qty = parseFloat(row.quantity_sold) || 0;
    const rev = parseFloat(row.total_revenue) || 0;
    const masterPrice = row.master_price !== null ? parseFloat(row.master_price) : 0;
    // Rata-rata harga jual aktual per item
    const sellingPrice = qty > 0 ? Math.round((rev / qty) * 100) / 100 : masterPrice;

    // HPP: resep atau biaya langsung
    let hpp = 0;
    if (recipeCostMap.has(pid)) {
      hpp = Math.round(recipeCostMap.get(pid)! * 100) / 100;
    } else {
      const avgCost = row.average_cost !== null ? parseFloat(row.average_cost) : 0;
      const lastCost = row.last_cost !== null ? parseFloat(row.last_cost) : 0;
      hpp = Math.round((avgCost > 0 ? avgCost : lastCost > 0 ? lastCost : 0) * 100) / 100;
    }

    const unitMargin = Math.round((sellingPrice - hpp) * 100) / 100;
    const rowCost = Math.round(qty * hpp * 100) / 100;
    const rowMargin = Math.round(qty * unitMargin * 100) / 100;
    const fcPct =
      sellingPrice > 0 ? Math.round((hpp / sellingPrice) * 10000) / 100 : 0;

    totalVolumeSold += qty;
    totalRevenue += rev;
    totalCost += rowCost;
    totalContributionMargin += rowMargin;

    precomputed.push({
      product_id: pid,
      product_name: row.product_name,
      item_code: row.item_code || null,
      category_id: row.category_id ? Number(row.category_id) : null,
      category_name: row.category_name || null,
      selling_price: sellingPrice,
      hpp,
      unit_margin: unitMargin,
      quantity_sold: qty,
      total_revenue: rev,
      total_cost: rowCost,
      total_margin: rowMargin,
      food_cost_percentage: fcPct,
    });
  }

  const N = precomputed.length;

  // Standar Menu Engineering:
  // 1. Popularity Hurdle Rate = (1 / N) * 70% (atau 70% dari rata-rata penjualan per item)
  const popularityHurdleRatePercentage =
    N > 0 ? Math.round((1 / N) * 70 * 100) / 100 : 0;
  const averageVolumePerItem = N > 0 ? Math.round((totalVolumeSold / N) * 100) / 100 : 0;

  // 2. Average Contribution Margin Benchmark (Weighted Average CM)
  const averageContributionMargin =
    totalVolumeSold > 0
      ? Math.round((totalContributionMargin / totalVolumeSold) * 100) / 100
      : 0;

  const overallFoodCostPercentage =
    totalRevenue > 0
      ? Math.round((totalCost / totalRevenue) * 10000) / 100
      : 0;

  // Klasifikasikan ke dalam 4 kuadran
  const stars: MenuEngineeringItem[] = [];
  const plowhorses: MenuEngineeringItem[] = [];
  const puzzles: MenuEngineeringItem[] = [];
  const dogs: MenuEngineeringItem[] = [];
  const allItems: MenuEngineeringItem[] = [];

  for (const item of precomputed) {
    const mmPct =
      totalVolumeSold > 0
        ? Math.round((item.quantity_sold / totalVolumeSold) * 10000) / 100
        : 0;

    const isHighPopularity = mmPct >= popularityHurdleRatePercentage;
    const isHighMargin = item.unit_margin >= averageContributionMargin;

    let quadrant: MenuEngineeringQuadrant;
    if (isHighPopularity && isHighMargin) {
      quadrant = 'STARS';
    } else if (isHighPopularity && !isHighMargin) {
      quadrant = 'PLOWHORSES';
    } else if (!isHighPopularity && isHighMargin) {
      quadrant = 'PUZZLES';
    } else {
      quadrant = 'DOGS';
    }

    const { label: quadrantLabel, recommendation } = getQuadrantRecommendation(quadrant);

    const classifiedItem: MenuEngineeringItem = {
      ...item,
      menu_mix_percentage: mmPct,
      is_high_popularity: isHighPopularity,
      is_high_margin: isHighMargin,
      quadrant,
      quadrant_label: quadrantLabel,
      recommendation,
    };

    allItems.push(classifiedItem);
    if (quadrant === 'STARS') stars.push(classifiedItem);
    else if (quadrant === 'PLOWHORSES') plowhorses.push(classifiedItem);
    else if (quadrant === 'PUZZLES') puzzles.push(classifiedItem);
    else dogs.push(classifiedItem);
  }

  return {
    period: {
      start_date: start,
      end_date: end,
    },
    benchmarks: {
      total_volume_sold: totalVolumeSold,
      total_revenue: Math.round(totalRevenue * 100) / 100,
      total_cost: Math.round(totalCost * 100) / 100,
      total_contribution_margin: Math.round(totalContributionMargin * 100) / 100,
      overall_food_cost_percentage: overallFoodCostPercentage,
      average_contribution_margin: averageContributionMargin,
      average_volume_per_item: averageVolumePerItem,
      popularity_hurdle_rate_percentage: popularityHurdleRatePercentage,
      distinct_item_count: N,
    },
    quadrants: {
      stars,
      plowhorses,
      puzzles,
      dogs,
    },
    items: allItems,
  };
}
