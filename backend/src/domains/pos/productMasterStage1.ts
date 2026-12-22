/**
 * Master Produk — Tahap 1 Domain Helper
 *
 * Cakupan Tahap 1:
 * 1. Klasifikasi:
 *    - product_type: 'RAW_MATERIAL' (Bahan Baku) | 'SEMI_FINISHED' (Setengah Jadi) | 'FINISHED_GOOD' (Produk Jadi) | null (Belum diatur)
 *    - product_kind: 'STANDARD' (Biasa) | null (Belum diatur).
 *      Jenis operasional roadmap ('WEIGHED', 'UNLIMITED', 'SERVICE', 'BUNDLE', 'FORMULA') ditolak eksplisit pada Tahap 1.
 *    - base_unit: string metadata satuan dasar (1..50 karakter setelah trim) | null (Belum diatur).
 * 2. Visibilitas POS:
 *    - is_sellable_pos: boolean (default true untuk kompatibilitas mundur).
 * 3. Aturan Harga (price):
 *    - Produk jual (is_sellable_pos = true) wajib memiliki harga Rupiah utuh valid (>= 0).
 *    - Produk internal (is_sellable_pos = false) boleh memiliki price = null (tanpa harga jual) atau harga Rupiah utuh valid (>= 0).
 */

import crypto from 'node:crypto';

export {
  MAX_PRODUCT_PHOTO_BYTES,
  ALLOWED_PRODUCT_PHOTO_MIMES,
  isProductPhotoStorageKey,
  productPhotoMime,
  hasValidImageSignature,
  validateProductPhotoBuffer,
  saveProductPhoto,
  productPhotoExists,
  readProductPhoto,
  deleteProductPhoto,
  createProductPhotoUploadHandler,
  createProductPhotoDeleteHandler,
  createProductPhotoGetHandler,
} from './productPhotoStorage';

import {
  SYSTEM_CANONICAL_UNITS,
  CANONICAL_UNIT_CODES,
  UNIT_DIMENSIONS,
  STOCK_LOCATION_TYPES,
  getCanonicalUnitByCode,
  matchCanonicalUnitByText,
  isTextEquivalentToCanonicalUnit,
  milliToDecimalString,
  parseStrictDecimalString,
  parsePackagingFactorInput,
  parseCanonicalQuantityInput,
  convertPackagingToBaseQuantity,
  convertIntraDimensionQuantity,
  resolveCreateProductUnitInput,
  resolvePatchProductUnitMutation,
  checkProductBaseUnitLockStatus,
  formatPackagingConversionRow,
  fetchPropertyPackagingsByItem,
  createProductPackagingListHandler,
  createProductPackagingCreateHandler,
  createProductPackagingPatchHandler,
  createStockLocationRoomCandidatesHandler,
  createStockLocationListHandler,
  createStockLocationCreateHandler,
  createStockLocationPatchHandler,
  ensureCustomUnitsTableAndRelaxDbLocks,
  getPropertyCanonicalUnits,
  createCustomUnitsGetHandler,
  createCustomUnitsSaveHandler,
  type CanonicalUnitDefinition,
  type UnitDimension,
  type FormattedPackagingConversion,
  type StockLocationType,
} from './productUnitsAndLocations';

export {
  SYSTEM_CANONICAL_UNITS,
  CANONICAL_UNIT_CODES,
  UNIT_DIMENSIONS,
  STOCK_LOCATION_TYPES,
  getCanonicalUnitByCode,
  matchCanonicalUnitByText,
  isTextEquivalentToCanonicalUnit,
  milliToDecimalString,
  parseStrictDecimalString,
  parsePackagingFactorInput,
  parseCanonicalQuantityInput,
  convertPackagingToBaseQuantity,
  convertIntraDimensionQuantity,
  resolveCreateProductUnitInput,
  resolvePatchProductUnitMutation,
  checkProductBaseUnitLockStatus,
  formatPackagingConversionRow,
  fetchPropertyPackagingsByItem,
  createProductPackagingListHandler,
  createProductPackagingCreateHandler,
  createProductPackagingPatchHandler,
  createStockLocationRoomCandidatesHandler,
  createStockLocationListHandler,
  createStockLocationCreateHandler,
  createStockLocationPatchHandler,
  ensureCustomUnitsTableAndRelaxDbLocks,
  getPropertyCanonicalUnits,
  createCustomUnitsGetHandler,
  createCustomUnitsSaveHandler,
  type CanonicalUnitDefinition,
  type UnitDimension,
  type FormattedPackagingConversion,
  type StockLocationType,
};

export const PRODUCT_TYPES = ['RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD', 'OPERATIONAL_ITEM', 'MINI_ZOO', 'GARDEN'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

export const ACTIVE_PRODUCT_KINDS = ['STANDARD'] as const;
export type ActiveProductKind = (typeof ACTIVE_PRODUCT_KINDS)[number];

export const ROADMAP_PRODUCT_KINDS = ['WEIGHED', 'UNLIMITED', 'SERVICE', 'BUNDLE', 'FORMULA'] as const;
export type RoadmapProductKind = (typeof ROADMAP_PRODUCT_KINDS)[number];

export type ProductKind = ActiveProductKind | RoadmapProductKind;

export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  RAW_MATERIAL: 'Bahan Baku',
  SEMI_FINISHED: 'Setengah Jadi',
  FINISHED_GOOD: 'Produk Jadi',
  OPERATIONAL_ITEM: 'Item Operasional',
  MINI_ZOO: 'Mini Zoo',
  GARDEN: 'Garden',
};

export const PRODUCT_KIND_LABELS: Record<ProductKind, string> = {
  STANDARD: 'Biasa',
  WEIGHED: 'Timbangan',
  UNLIMITED: 'Unlimited',
  SERVICE: 'Jasa',
  BUNDLE: 'Bundle',
  FORMULA: 'Formula',
};

export type ParsedFieldResult<T> =
  | { ok: true; provided: false; value: undefined }
  | { ok: true; provided: true; value: T }
  | { ok: false; code: string; message: string };

const PRODUCT_TYPE_ALIASES: Record<string, ProductType> = {
  RAW_MATERIAL: 'RAW_MATERIAL',
  'RAW MATERIAL': 'RAW_MATERIAL',
  BAHAN_BAKU: 'RAW_MATERIAL',
  'BAHAN BAKU': 'RAW_MATERIAL',
  SEMI_FINISHED: 'SEMI_FINISHED',
  'SEMI FINISHED': 'SEMI_FINISHED',
  SETENGAH_JADI: 'SEMI_FINISHED',
  'SETENGAH JADI': 'SEMI_FINISHED',
  FINISHED_GOOD: 'FINISHED_GOOD',
  'FINISHED GOOD': 'FINISHED_GOOD',
  PRODUK_JADI: 'FINISHED_GOOD',
  'PRODUK JADI': 'FINISHED_GOOD',
  OPERATIONAL_ITEM: 'OPERATIONAL_ITEM',
  'OPERATIONAL ITEM': 'OPERATIONAL_ITEM',
  ITEM_OPERASIONAL: 'OPERATIONAL_ITEM',
  'ITEM OPERASIONAL': 'OPERATIONAL_ITEM',
  BARANG_OPERASIONAL: 'OPERATIONAL_ITEM',
  'BARANG OPERASIONAL': 'OPERATIONAL_ITEM',
  MINI_ZOO: 'MINI_ZOO',
  'MINI ZOO': 'MINI_ZOO',
  MINIZOO: 'MINI_ZOO',
  ZOO: 'MINI_ZOO',
  GARDEN: 'GARDEN',
  KEBUN: 'GARDEN',
  TAMAN: 'GARDEN',
};

const ACTIVE_KIND_ALIASES: Record<string, ActiveProductKind> = {
  STANDARD: 'STANDARD',
  BIASA: 'STANDARD',
};

const ROADMAP_KIND_ALIASES: Record<string, RoadmapProductKind> = {
  WEIGHED: 'WEIGHED',
  TIMBANGAN: 'WEIGHED',
  UNLIMITED: 'UNLIMITED',
  SERVICE: 'SERVICE',
  JASA: 'SERVICE',
  BUNDLE: 'BUNDLE',
  FORMULA: 'FORMULA',
};

/**
 * Normalisasi input product_type pada POST/PATCH.
 * - undefined -> provided: false
 * - null atau '' -> provided: true, value: null (Belum diatur)
 * - kode kanonik atau label Indonesia -> provided: true, value: ProductType
 */
export function parseProductTypeInput(raw: unknown): ParsedFieldResult<ProductType | null> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: null };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'product_type harus berupa string atau null (RAW_MATERIAL, SEMI_FINISHED, FINISHED_GOOD)',
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, provided: true, value: null };
  }
  const normalizedKey = trimmed.toUpperCase().replace(/\s+/g, ' ');
  const mapped = PRODUCT_TYPE_ALIASES[normalizedKey];
  if (!mapped) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'product_type tidak valid. Gunakan Bahan Baku (RAW_MATERIAL), Setengah Jadi (SEMI_FINISHED), atau Produk Jadi (FINISHED_GOOD)',
    };
  }
  return { ok: true, provided: true, value: mapped };
}

/**
 * Normalisasi input product_kind pada POST/PATCH.
 * - undefined -> provided: false
 * - null atau '' -> provided: true, value: null (Belum diatur)
 * - 'STANDARD' / 'Biasa' -> provided: true, value: 'STANDARD'
 * - Jenis roadmap ('WEIGHED', 'UNLIMITED', 'SERVICE', 'BUNDLE', 'FORMULA') -> ditolak eksplisit pada Tahap 1
 */
export function parseProductKindInput(raw: unknown): ParsedFieldResult<ActiveProductKind | null> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: null };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'product_kind harus berupa string atau null',
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, provided: true, value: null };
  }
  const normalizedKey = trimmed.toUpperCase().replace(/\s+/g, ' ');
  const active = ACTIVE_KIND_ALIASES[normalizedKey];
  if (active) {
    return { ok: true, provided: true, value: active };
  }
  const roadmap = ROADMAP_KIND_ALIASES[normalizedKey];
  if (roadmap) {
    const label = PRODUCT_KIND_LABELS[roadmap];
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `Jenis produk "${label}" (${roadmap}) masih dalam roadmap dan belum diaktifkan pada Tahap 1. Gunakan jenis "Biasa" (STANDARD).`,
    };
  }
  return {
    ok: false,
    code: 'VALIDATION_ERROR',
    message: 'product_kind tidak valid. Pada Tahap 1 hanya mendukung jenis "Biasa" (STANDARD).',
  };
}

/**
 * Normalisasi input base_unit pada POST/PATCH.
 * - undefined -> provided: false
 * - null atau '' -> provided: true, value: null (Belum diatur)
 * - string 1..50 karakter setelah trim -> provided: true, value: string
 */
export function parseBaseUnitInput(raw: unknown): ParsedFieldResult<string | null> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: null };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'base_unit harus berupa teks satuan dasar (maksimal 50 karakter) atau null',
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, provided: true, value: null };
  }
  if (trimmed.length > 50) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'base_unit maksimal 50 karakter',
    };
  }
  return { ok: true, provided: true, value: trimmed };
}

/**
 * Normalisasi input storage_sublocation (Tempat Penyimpanan) pada POST/PATCH.
 * Contoh: Showcase, Chiller, Freezer, Rak Kering, Lemari Linen.
 */
export function parseStorageSublocationInput(raw: unknown): ParsedFieldResult<string | null> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: null };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'storage_sublocation harus berupa teks tempat penyimpanan (maksimal 100 karakter) atau null',
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, provided: true, value: null };
  }
  if (trimmed.length > 100) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Tempat penyimpanan (storage_sublocation) maksimal 100 karakter',
    };
  }
  return { ok: true, provided: true, value: trimmed };
}

export interface ProductVariantItem {
  name: string;
  price: number;
  cost_price?: number | null;
  sku?: string | null;
  barcode?: string | null;
}

/**
 * Validasi dan normalisasi daftar varian untuk Produk Jadi (FINISHED_GOOD).
 */
export function parseVariantsInput(raw: unknown): ParsedFieldResult<ProductVariantItem[]> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: [] };
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'variants harus berupa array daftar varian produk',
    };
  }
  const result: ProductVariantItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (!v || typeof v !== 'object') {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: `Varian #${i + 1} tidak valid`,
      };
    }
    const rawName = typeof v.name === 'string' ? v.name.trim() : '';
    if (!rawName) {
      continue;
    }
    if (rawName.length > 100) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: `Nama varian #${i + 1} maksimal 100 karakter`,
      };
    }
    const rawPrice = v.price;
    const priceNum =
      rawPrice === null || rawPrice === undefined || rawPrice === '' ? 0 : Math.round(Number(rawPrice));
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: `Harga jual varian "${rawName}" harus berupa angka Rupiah >= 0`,
      };
    }
    let costPriceVal: number | null = null;
    if (v.cost_price !== undefined && v.cost_price !== null && String(v.cost_price).trim() !== '') {
      const cp = Math.round(Number(v.cost_price));
      if (Number.isFinite(cp) && cp >= 0) {
        costPriceVal = cp;
      }
    }
    const skuVal =
      typeof v.sku === 'string' && v.sku.trim() !== '' ? v.sku.trim().slice(0, 50).toUpperCase() : null;
    const barcodeVal =
      typeof v.barcode === 'string' && v.barcode.trim() !== '' ? v.barcode.trim().slice(0, 100) : null;

    result.push({
      name: rawName,
      price: priceNum,
      ...(costPriceVal !== null ? { cost_price: costPriceVal } : {}),
      ...(skuVal !== null ? { sku: skuVal } : {}),
      ...(barcodeVal !== null ? { barcode: barcodeVal } : {}),
    });
  }
  return { ok: true, provided: true, value: result };
}

/**
 * Normalisasi input barcode pada POST/PATCH (MP-02B).
 * - undefined -> provided: false, value: undefined
 * - null atau string kosong/whitespace -> provided: true, value: null
 * - string 1..100 karakter setelah trim -> provided: true, value: trimmed (mempertahankan nol awal & case)
 * - selain string/null/undefined (termasuk number) -> ditolak agar nol awal tidak hilang
 */
export function parseBarcodeInput(raw: unknown): ParsedFieldResult<string | null> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: null };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'barcode harus berupa string (maksimal 100 karakter) atau null',
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, provided: true, value: null };
  }
  if (trimmed.length > 100) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'barcode maksimal 100 karakter',
    };
  }
  return { ok: true, provided: true, value: trimmed };
}

/**
 * Validasi input is_sellable_pos pada POST/PATCH.
 * - undefined -> provided: false
 * - boolean -> provided: true, value: boolean
 * - selain boolean -> ditolak
 */
export function parseIsSellablePosInput(raw: unknown): ParsedFieldResult<boolean> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (typeof raw !== 'boolean') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'is_sellable_pos harus berupa boolean (true atau false)',
    };
  }
  return { ok: true, provided: true, value: raw };
}

/**
 * Validasi input price (Rupiah utuh >= 0 atau null untuk produk internal).
 * Mempertahankan kompatibilitas caller lama:
 * - number integer >= 0 atau string numerik yang bernilai integer >= 0 diterima.
 * - string kosong ('', '   '), boolean, array, object, negatif, NaN, Infinity, atau pecahan ditolak.
 */
export function parsePriceInput(raw: unknown): ParsedFieldResult<number | null> {
  if (raw === undefined) {
    return { ok: true, provided: false, value: undefined };
  }
  if (raw === null) {
    return { ok: true, provided: true, value: null };
  }
  if (typeof raw === 'boolean' || (typeof raw !== 'number' && typeof raw !== 'string')) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Valid whole-rupiah price (>= 0) is required',
    };
  }
  if (typeof raw === 'string' && raw.trim() === '') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Valid whole-rupiah price (>= 0) is required',
    };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || !Number.isSafeInteger(num)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Valid whole-rupiah price (>= 0) is required',
    };
  }
  return { ok: true, provided: true, value: num };
}

/**
 * Evaluasi kecocokan antara is_sellable_pos dan price efektif.
 * - Jika isSellablePos === true: price tidak boleh null, harus integer >= 0.
 * - Jika isSellablePos === false: price boleh null atau integer >= 0.
 */
export function validateEffectiveSellablePrice(
  isSellablePos: boolean,
  effectivePrice: number | null
): { ok: true; price: number | null } | { ok: false; code: string; message: string } {
  if (isSellablePos) {
    if (effectivePrice === null || effectivePrice === undefined) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'Valid whole-rupiah price (>= 0) is required for POS-sellable products',
      };
    }
    if (!Number.isFinite(effectivePrice) || effectivePrice < 0 || !Number.isSafeInteger(effectivePrice)) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'Valid whole-rupiah price (>= 0) is required',
      };
    }
    return { ok: true, price: effectivePrice };
  }

  if (effectivePrice === null || effectivePrice === undefined) {
    return { ok: true, price: null };
  }
  if (!Number.isFinite(effectivePrice) || effectivePrice < 0 || !Number.isSafeInteger(effectivePrice)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Valid whole-rupiah price (>= 0) is required when price is provided',
    };
  }
  return { ok: true, price: effectivePrice };
}

export type ProductTypeQueryFilter = 'ALL' | 'UNSET' | ProductType;

export function parseProductTypeQueryFilter(
  raw: unknown
): { ok: true; filter: ProductTypeQueryFilter } | { ok: false; code: string; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, filter: 'ALL' };
  }
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Filter product_type tidak valid',
    };
  }
  const upper = raw.trim().toUpperCase();
  if (upper === 'ALL' || upper === 'SEMUA') {
    return { ok: true, filter: 'ALL' };
  }
  if (upper === 'UNSET' || upper === 'NULL' || upper === 'BELUM_DIATUR' || upper === 'BELUM DIATUR') {
    return { ok: true, filter: 'UNSET' };
  }
  const parsed = parseProductTypeInput(raw);
  if (!parsed.ok || !parsed.provided || parsed.value === null) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Filter product_type tidak valid. Gunakan ALL, UNSET, RAW_MATERIAL, SEMI_FINISHED, atau FINISHED_GOOD',
    };
  }
  return { ok: true, filter: parsed.value };
}

export function parseStockTrackingInput(
  body: Record<string, any> | null | undefined,
  options?: { productType?: ProductType | null }
):
  | { ok: true; provided: boolean; track_stock: boolean; track_inventory: boolean }
  | { ok: false; code: string; message: string } {
  const rawTrackStock = body?.track_stock;
  const rawTrackInventory = body?.track_inventory;
  const hasTrackStock = rawTrackStock !== undefined;
  const hasTrackInventory = rawTrackInventory !== undefined;

  if (hasTrackStock && typeof rawTrackStock !== 'boolean') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'track_stock must be a boolean (true or false)',
    };
  }
  if (hasTrackInventory && typeof rawTrackInventory !== 'boolean') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'track_inventory must be a boolean (true or false)',
    };
  }
  if (hasTrackStock && hasTrackInventory && rawTrackStock !== rawTrackInventory) {
    return {
      ok: false,
      code: 'CONFLICTING_STOCK_TRACKING_FLAGS',
      message:
        'track_stock dan track_inventory harus selaras (keduanya true untuk produk stok fisik/GRN, atau keduanya false untuk produk non-stok/resep/jasa)',
    };
  }
  if (hasTrackStock || hasTrackInventory) {
    const resolved = Boolean(hasTrackStock ? rawTrackStock : rawTrackInventory);
    return {
      ok: true,
      provided: true,
      track_stock: resolved,
      track_inventory: resolved,
    };
  }
  const defaultTracked =
    options?.productType === 'RAW_MATERIAL' ||
    options?.productType === 'SEMI_FINISHED' ||
    options?.productType === 'OPERATIONAL_ITEM' ||
    options?.productType === 'MINI_ZOO' ||
    options?.productType === 'GARDEN';
  return {
    ok: true,
    provided: false,
    track_stock: defaultTracked,
    track_inventory: defaultTracked,
  };
}

/**
 * Format baris pos_menu_items dari database ke response JSON API.
 * Penting:
 * - price null dipertahankan sebagai null (tidak dikonversi menjadi 0).
 * - atribut klasifikasi/satuan yang null dipertahankan sebagai null (jangan menebak nilai default).
 */
export function formatPosMenuItemRow(row: Record<string, any>) {
  const { photo_storage_key, ...safeRow } = row;
  const rawPrice = safeRow.price;
  const formattedPrice =
    rawPrice === null || rawPrice === undefined ? null : Number(rawPrice);
  const rawLastCost = safeRow.last_cost;
  const rawAvgCost = safeRow.average_cost;
  const formattedLastCost =
    rawLastCost === null || rawLastCost === undefined ? null : Number(rawLastCost);
  const formattedAvgCost =
    rawAvgCost === null || rawAvgCost === undefined ? null : Number(rawAvgCost);
  const formattedCostPrice =
    formattedLastCost !== null && formattedLastCost > 0
      ? formattedLastCost
      : formattedAvgCost !== null && formattedAvgCost > 0
      ? formattedAvgCost
      : formattedLastCost ?? formattedAvgCost ?? null;

  const productType: ProductType | null = safeRow.product_type ?? null;
  const productKind: ProductKind | null = safeRow.product_kind ?? null;
  const baseUnit: string | null = safeRow.base_unit ?? null;
  const barcode: string | null =
    safeRow.barcode === null || safeRow.barcode === undefined ? null : String(safeRow.barcode);
  const isSellablePos: boolean =
    typeof safeRow.is_sellable_pos === 'boolean' ? safeRow.is_sellable_pos : true;

  const hasPhoto = typeof photo_storage_key === 'string' && photo_storage_key.trim().length > 0;
  const versionToken = hasPhoto
    ? crypto.createHash('sha256').update(String(photo_storage_key)).digest('hex').slice(0, 8)
    : '';
  const photoUrl =
    hasPhoto && safeRow.id != null && safeRow.property_id != null
      ? `/api/pos/menu/items/${safeRow.id}/photo?property_id=${safeRow.property_id}&v=${versionToken}`
      : null;

  const canonicalCodeRaw =
    safeRow.canonical_base_unit_code === null || safeRow.canonical_base_unit_code === undefined
      ? null
      : String(safeRow.canonical_base_unit_code).trim().toUpperCase();
  const canonicalUnitDef = canonicalCodeRaw ? getCanonicalUnitByCode(canonicalCodeRaw) : null;
  const isBaseUnitLocked =
    typeof safeRow.is_base_unit_locked === 'boolean' ? safeRow.is_base_unit_locked : false;
  const packagingConversions = Array.isArray(safeRow.packaging_conversions)
    ? safeRow.packaging_conversions
    : [];
  const trackStock: boolean =
    typeof safeRow.track_stock === 'boolean' ? safeRow.track_stock : Boolean(safeRow.track_stock);
  const trackInventory: boolean =
    typeof safeRow.track_inventory === 'boolean'
      ? safeRow.track_inventory
      : Boolean(safeRow.track_inventory);

  return {
    ...safeRow,
    price: formattedPrice,
    ...(formattedCostPrice !== null ? { cost_price: formattedCostPrice } : {}),
    ...(formattedLastCost !== null ? { last_cost: formattedLastCost } : {}),
    ...(formattedAvgCost !== null ? { average_cost: formattedAvgCost } : {}),
    is_sellable_pos: isSellablePos,
    product_type: productType,
    product_type_label: productType ? PRODUCT_TYPE_LABELS[productType] ?? 'Belum diatur' : 'Belum diatur',
    product_kind: productKind,
    product_kind_label: productKind ? PRODUCT_KIND_LABELS[productKind] ?? 'Belum diatur' : 'Belum diatur',
    base_unit: baseUnit,
    canonical_base_unit_code: canonicalUnitDef ? canonicalUnitDef.code : canonicalCodeRaw,
    base_unit_dimension: canonicalUnitDef ? canonicalUnitDef.dimension : (canonicalCodeRaw ? 'COUNT' : null),
    is_base_unit_locked: isBaseUnitLocked,
    packaging_conversions: packagingConversions,
    track_stock: trackStock,
    track_inventory: trackInventory,
    is_recipe_active:
      typeof safeRow.is_recipe_active === 'boolean'
        ? safeRow.is_recipe_active
        : safeRow.is_recipe_active === null || safeRow.is_recipe_active === undefined
        ? true
        : Boolean(safeRow.is_recipe_active),
    item_destination:
      typeof safeRow.item_destination === 'string' &&
      ['INVENTORY', 'ASSET', 'EXPENSE'].includes(safeRow.item_destination.trim().toUpperCase())
        ? safeRow.item_destination.trim().toUpperCase()
        : 'INVENTORY',
    storage_sublocation:
      safeRow.storage_sublocation === null || safeRow.storage_sublocation === undefined || String(safeRow.storage_sublocation).trim() === ''
        ? null
        : String(safeRow.storage_sublocation).trim(),
    variants: Array.isArray(safeRow.variants)
      ? safeRow.variants
      : typeof safeRow.variants === 'string'
      ? (() => {
          try {
            const parsed = JSON.parse(safeRow.variants);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [],
    barcode,
    has_photo: hasPhoto,
    photo_url: photoUrl,
  };
}

export interface PosMenuItemPatchDeps {
  pool: {
    query: (sql: string, params?: any[]) => Promise<any>;
    connect?: () => Promise<{
      query: (sql: string, params?: any[]) => Promise<any>;
      release: () => void;
    }>;
  };
  assertPropertyScope: (req: any, propertyId: number) => Promise<void>;
}

/**
 * Handler produksi untuk PATCH /api/pos/menu/items/:id.
 * Diekstrak agar dapat diuji langsung secara terisolasi maupun dipasang pada Express app.
 */
export function createPosMenuItemPatchHandler(deps: PosMenuItemPatchDeps) {
  return async (req: any, res: any) => {
    try {
      const itemId = Number(req.params?.id);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid item id' });
      }
      const propertyIdRaw = req.query?.property_id || req.body?.property_id;
      if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
      }
      const propertyId = Number(propertyIdRaw);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
      }
      await deps.assertPropertyScope(req, propertyId);

      const body = req.body || {};
      if (Object.prototype.hasOwnProperty.call(body, 'photo_storage_key') && body.photo_storage_key !== undefined) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'photo_storage_key dikelola oleh server melalui endpoint foto produk',
        });
      }
      // Build dynamic SET clause for only the fields present.
      const setClauses: string[] = [];
      const params: any[] = [];

      if (body.name !== undefined) {
        // name wajib string (bukan object/array/boolean/null) nonkosong.
        if (typeof body.name !== 'string') {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be a non-empty string' });
        }
        const nameStr = body.name.trim();
        if (!nameStr) {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be a non-empty string' });
        }
        if (nameStr.length > 100) {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be at most 100 characters' });
        }
        params.push(nameStr);
        setClauses.push(`name = $${params.length}`);
      }
      if (body.item_code !== undefined) {
        // item_code hanya string atau null; whitespace-only dinormalisasi null.
        if (body.item_code !== null && typeof body.item_code !== 'string') {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'item_code must be a string or null' });
        }
        let codeStr: string | null;
        if (body.item_code === null) {
          codeStr = null;
        } else {
          const t = body.item_code.trim();
          codeStr = t === '' ? null : t.toUpperCase();
          if (codeStr !== null && codeStr.length > 50) {
            return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'item_code must be at most 50 characters' });
          }
        }
        params.push(codeStr);
        setClauses.push(`item_code = $${params.length}`);
      }
      if (body.description !== undefined) {
        // description hanya string atau null.
        if (body.description !== null && typeof body.description !== 'string') {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'description must be a string or null' });
        }
        if (body.description === null) {
          params.push(null);
        } else {
          const t = body.description.trim();
          params.push(t === '' ? null : t);
        }
        setClauses.push(`description = $${params.length}`);
      }
      let parsedPatchSellable: { provided: boolean; value: boolean } | null = null;
      if (body.is_sellable_pos !== undefined) {
        const sp = parseIsSellablePosInput(body.is_sellable_pos);
        if (!sp.ok) {
          return res.status(400).json({ status: 'ERROR', code: sp.code, message: sp.message });
        }
        parsedPatchSellable = { provided: true, value: Boolean(sp.value) };
      }

      let parsedPatchPrice: { provided: boolean; value: number | null } | null = null;
      if (body.price !== undefined) {
        const pr = parsePriceInput(body.price);
        if (!pr.ok) {
          return res.status(400).json({ status: 'ERROR', code: pr.code, message: pr.message });
        }
        parsedPatchPrice = { provided: true, value: pr.value ?? null };
      }

      if (parsedPatchSellable && parsedPatchPrice) {
        const comboCheck = validateEffectiveSellablePrice(parsedPatchSellable.value, parsedPatchPrice.value);
        if (!comboCheck.ok) {
          return res.status(400).json({ status: 'ERROR', code: comboCheck.code, message: comboCheck.message });
        }
      } else if (parsedPatchPrice && parsedPatchPrice.value === null) {
        // Mengosongkan harga (price = null) tanpa mengirim is_sellable_pos:
        // hanya diizinkan bila item di DB berstatus produk internal (is_sellable_pos = false).
        const existingCheck = await deps.pool.query(
          'SELECT is_sellable_pos FROM pos_menu_items WHERE id = $1 AND property_id = $2',
          [itemId, propertyId]
        );
        if ((existingCheck.rowCount ?? 0) === 0 || existingCheck.rows[0].is_sellable_pos !== false) {
          return res.status(400).json({
            status: 'ERROR',
            code: 'VALIDATION_ERROR',
            message: 'price is required when is_sellable_pos is true (must be an integer >= 0)'
          });
        }
      } else if (parsedPatchSellable && parsedPatchSellable.value === true && !parsedPatchPrice) {
        // Mengaktifkan Dijual di POS tanpa mengirim harga baru:
        // validasi harga existing dengan aturan Rupiah utuh yang sama seperti helper domain
        // (non-null, finite, nonnegatif, Number.isSafeInteger) tanpa membulatkan/mengubahnya otomatis.
        const existingCheck = await deps.pool.query(
          'SELECT price FROM pos_menu_items WHERE id = $1 AND property_id = $2',
          [itemId, propertyId]
        );
        if ((existingCheck.rowCount ?? 0) > 0) {
          const curPrice = existingCheck.rows[0].price;
          const parsedExistingPrice = parsePriceInput(curPrice);
          const existingPriceVal =
            parsedExistingPrice.ok && parsedExistingPrice.provided ? parsedExistingPrice.value : null;
          const existingPriceCheck = validateEffectiveSellablePrice(true, existingPriceVal);
          if (
            curPrice === null ||
            curPrice === undefined ||
            !parsedExistingPrice.ok ||
            !existingPriceCheck.ok ||
            existingPriceVal === null ||
            !Number.isFinite(existingPriceVal) ||
            existingPriceVal < 0 ||
            !Number.isSafeInteger(existingPriceVal)
          ) {
            return res.status(400).json({
              status: 'ERROR',
              code: 'VALIDATION_ERROR',
              message: 'price is required when enabling is_sellable_pos (item currently has no valid whole-rupiah selling price)'
            });
          }
        }
      }

      if (parsedPatchPrice) {
        params.push(parsedPatchPrice.value);
        setClauses.push(`price = $${params.length}`);
      }
      if (parsedPatchSellable) {
        params.push(parsedPatchSellable.value);
        setClauses.push(`is_sellable_pos = $${params.length}`);
      }
      if (body.product_type !== undefined) {
        const pt = parseProductTypeInput(body.product_type);
        if (!pt.ok) {
          return res.status(400).json({ status: 'ERROR', code: pt.code, message: pt.message });
        }
        params.push(pt.value);
        setClauses.push(`product_type = $${params.length}`);
      }
      if (body.product_kind !== undefined) {
        const pk = parseProductKindInput(body.product_kind);
        if (!pk.ok) {
          return res.status(400).json({ status: 'ERROR', code: pk.code, message: pk.message });
        }
        params.push(pk.value);
        setClauses.push(`product_kind = $${params.length}`);
      }
      const hasCanonicalUnitField =
        Object.prototype.hasOwnProperty.call(body, 'canonical_base_unit_code') &&
        body.canonical_base_unit_code !== undefined;
      const hasLegacyBaseUnitField =
        Object.prototype.hasOwnProperty.call(body, 'base_unit') && body.base_unit !== undefined;
      const hasAnyUnitField = hasCanonicalUnitField || hasLegacyBaseUnitField;

      if (hasAnyUnitField) {
        if (body.force_unlock_base_unit || body.allow_custom_unit) {
          await ensureCustomUnitsTableAndRelaxDbLocks(deps.pool);
        }
        const preUnitCheck = resolvePatchProductUnitMutation({
          existingBaseUnit: null,
          existingCanonicalCode: null,
          body,
        });
        if (!preUnitCheck.ok) {
          return res.status(preUnitCheck.status).json({
            status: 'ERROR',
            code: preUnitCheck.code,
            message: preUnitCheck.error,
          });
        }
        if (typeof deps.pool.connect !== 'function') {
          if (hasCanonicalUnitField) {
            params.push(preUnitCheck.base_unit);
            setClauses.push(`base_unit = $${params.length}`);
            params.push(preUnitCheck.canonical_base_unit_code);
            setClauses.push(`canonical_base_unit_code = $${params.length}`);
          } else if (hasLegacyBaseUnitField) {
            const bu = parseBaseUnitInput(body.base_unit);
            if (!bu.ok) {
              return res.status(400).json({ status: 'ERROR', code: bu.code, message: bu.message });
            }
            params.push(bu.value);
            setClauses.push(`base_unit = $${params.length}`);
          }
        }
      }
      let parsedPatchBarcode: { provided: boolean; value: string | null } | null = null;
      if (body.barcode !== undefined) {
        const bc = parseBarcodeInput(body.barcode);
        if (!bc.ok) {
          return res.status(400).json({ status: 'ERROR', code: bc.code, message: bc.message });
        }
        parsedPatchBarcode = { provided: true, value: bc.value ?? null };
        params.push(parsedPatchBarcode.value);
        setClauses.push(`barcode = $${params.length}`);
      }
      if (body.category_id !== undefined) {
        // category_id hanya integer positif atau null (bukan string/objek).
        if (body.category_id !== null) {
          const cid = Number(body.category_id);
          if (typeof body.category_id === 'string' && body.category_id.trim() === '') {
            return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'category_id must be a positive integer or null' });
          }
          if (!Number.isInteger(cid) || cid <= 0) {
            return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'category_id must be a positive integer or null' });
          }
          // Verifikasi kategori milik properti yang sama (sebelum mutasi).
          const catCheck = await deps.pool.query(
            'SELECT id FROM pos_menu_categories WHERE id = $1 AND property_id = $2',
            [cid, propertyId]
          );
          if ((catCheck.rowCount ?? 0) === 0) {
            return res.status(400).json({ status: 'ERROR', code: 'CATEGORY_NOT_FOUND', message: 'category does not exist for this property' });
          }
          params.push(cid);
        } else {
          params.push(null);
        }
        setClauses.push(`category_id = $${params.length}`);
      }
      if (body.is_active !== undefined) {
        if (typeof body.is_active !== 'boolean') {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'is_active must be a boolean' });
        }
        params.push(body.is_active);
        setClauses.push(`is_active = $${params.length}`);
      }
      if (body.is_recipe_active !== undefined) {
        if (typeof body.is_recipe_active !== 'boolean') {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'is_recipe_active must be a boolean' });
        }
        params.push(body.is_recipe_active);
        setClauses.push(`is_recipe_active = $${params.length}`);
      }

      const parsedPatchTracking = parseStockTrackingInput(body);
      if (!parsedPatchTracking.ok) {
        return res.status(400).json({
          status: 'ERROR',
          code: parsedPatchTracking.code,
          message: parsedPatchTracking.message,
        });
      }
      if (parsedPatchTracking.provided) {
        params.push(parsedPatchTracking.track_stock);
        setClauses.push(`track_stock = $${params.length}`);
        params.push(parsedPatchTracking.track_inventory);
        setClauses.push(`track_inventory = $${params.length}`);
      }

      let parsedPatchStorageSublocation: { provided: boolean; value: string | null } | null = null;
      if (body.storage_sublocation !== undefined) {
        const ss = parseStorageSublocationInput(body.storage_sublocation);
        if (!ss.ok) {
          return res.status(400).json({ status: 'ERROR', code: ss.code, message: ss.message });
        }
        parsedPatchStorageSublocation = { provided: true, value: ss.value ?? null };
        params.push(parsedPatchStorageSublocation.value);
        setClauses.push(`storage_sublocation = $${params.length}`);
      }

      if (body.item_destination !== undefined) {
        const rawDest = String(body.item_destination || 'INVENTORY').trim().toUpperCase();
        if (!['INVENTORY', 'ASSET', 'EXPENSE'].includes(rawDest)) {
          return res.status(400).json({
            status: 'ERROR',
            code: 'VALIDATION_ERROR',
            message: 'item_destination harus berupa INVENTORY, ASSET, atau EXPENSE',
          });
        }
        params.push(rawDest);
        setClauses.push(`item_destination = $${params.length}`);
      }

      if (body.variants !== undefined) {
        const pv = parseVariantsInput(body.variants);
        if (!pv.ok) {
          return res.status(400).json({ status: 'ERROR', code: pv.code, message: pv.message });
        }
        params.push(JSON.stringify(pv.value ?? []));
        setClauses.push(`variants = $${params.length}::jsonb`);
      }

      if (body.default_location_id !== undefined) {
        if (body.default_location_id === null || body.default_location_id === '') {
          params.push(null);
          setClauses.push(`default_location_id = $${params.length}`);
        } else {
          const dlId = Number(body.default_location_id);
          if (!Number.isInteger(dlId) || dlId <= 0) {
            return res.status(400).json({
              status: 'ERROR',
              code: 'VALIDATION_ERROR',
              message: 'default_location_id harus berupa bilangan bulat positif atau null',
            });
          }
          params.push(dlId);
          setClauses.push(`default_location_id = $${params.length}`);
        }
      }

      if (body.cost_price !== undefined || body.last_cost !== undefined) {
        const rawCost = body.cost_price !== undefined ? body.cost_price : body.last_cost;
        if (rawCost === null || rawCost === '') {
          params.push(0);
          setClauses.push(`last_cost = $${params.length}`);
          params.push(0);
          setClauses.push(`average_cost = $${params.length}`);
        } else {
          const costNum = Number(rawCost);
          if (!Number.isFinite(costNum) || costNum < 0) {
            return res.status(400).json({
              status: 'ERROR',
              code: 'VALIDATION_ERROR',
              message: 'Harga beli (cost_price) harus berupa angka >= 0',
            });
          }
          const roundedCost = Math.round(costNum * 100) / 100;
          params.push(roundedCost);
          setClauses.push(`last_cost = $${params.length}`);
          params.push(roundedCost);
          setClauses.push(`average_cost = $${params.length}`);
        }
      }

      if (setClauses.length === 0 && !hasAnyUnitField) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'no valid fields to update' });
      }

      // Item code duplicate check: jika item_code diset, pastikan tidak ada item lain
      // di properti yang sama dengan kode yang sama. Ditangani melalui 23505 di bawah
      // ATAU pre-check (untuk pesan eksplisit).
      if (body.item_code !== undefined && body.item_code !== null && String(body.item_code).trim()) {
        const dupCheck = await deps.pool.query(
          'SELECT id FROM pos_menu_items WHERE property_id = $1 AND item_code = $2 AND id != $3',
          [propertyId, String(body.item_code).trim().toUpperCase(), itemId]
        );
        if ((dupCheck.rowCount ?? 0) > 0) {
          return res.status(409).json({ status: 'ERROR', code: 'ITEM_CODE_DUPLICATE', message: 'item code already exists for this property' });
        }
      }

      if (parsedPatchBarcode && parsedPatchBarcode.value !== null) {
        const barcodeDupCheck = await deps.pool.query(
          'SELECT id FROM pos_menu_items WHERE property_id = $1 AND barcode = $2 AND id != $3',
          [propertyId, parsedPatchBarcode.value, itemId]
        );
        if ((barcodeDupCheck.rowCount ?? 0) > 0) {
          return res.status(409).json({ status: 'ERROR', code: 'BARCODE_DUPLICATE', message: 'barcode already exists for this property' });
        }
      }

      if (hasAnyUnitField && typeof deps.pool.connect === 'function') {
        const forceUnlockBaseUnit = Boolean(body.force_unlock_base_unit || body.allow_custom_unit);
        if (forceUnlockBaseUnit) {
          await ensureCustomUnitsTableAndRelaxDbLocks(deps.pool);
        }
        const client = await deps.pool.connect();
        try {
          await client.query('BEGIN');
          const itemLockRes = await client.query(
            'SELECT * FROM pos_menu_items WHERE id = $1 AND property_id = $2 FOR UPDATE',
            [itemId, propertyId]
          );
          if ((itemLockRes.rowCount ?? 0) === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({
              status: 'ERROR',
              code: 'NOT_FOUND',
              message: `menu item ${itemId} not found for property ${propertyId}`,
            });
          }
          const lockedRow = itemLockRes.rows[0];
          const unitMutation = resolvePatchProductUnitMutation({
            existingBaseUnit: lockedRow.base_unit ?? null,
            existingCanonicalCode: lockedRow.canonical_base_unit_code ?? null,
            body,
          });
          if (!unitMutation.ok) {
            await client.query('ROLLBACK');
            return res.status(unitMutation.status).json({
              status: 'ERROR',
              code: unitMutation.code,
              message: unitMutation.error,
            });
          }
          const lockCheck = forceUnlockBaseUnit
            ? { schemaReady: true, isLocked: false, activePackagingCount: 0, hasInventoryOrMinibarUsage: false, hasStockMovements: false, lockCode: null, lockedReason: null }
            : await checkProductBaseUnitLockStatus(client, propertyId, itemId, {
                forMutation: unitMutation.isUnitChanging,
              });
          if (!forceUnlockBaseUnit && unitMutation.isUnitChanging && lockCheck.isLocked) {
            await client.query('ROLLBACK');
            const errCode = lockCheck.lockCode || (lockCheck.hasStockMovements ? 'BASE_UNIT_LOCKED_BY_STOCK' : 'BASE_UNIT_LOCKED_BY_USAGE');
            const message = lockCheck.hasStockMovements
              ? 'Satuan dasar tidak dapat diubah karena produk sudah memiliki mutasi stok'
              : 'Satuan dasar tidak dapat diubah karena produk sudah memiliki kemasan aktif atau penggunaan stok';
            return res.status(409).json({
              status: 'ERROR',
              code: errCode,
              message,
            });
          }

          params.push(unitMutation.base_unit);
          setClauses.push(`base_unit = $${params.length}`);
          params.push(unitMutation.canonical_base_unit_code);
          setClauses.push(`canonical_base_unit_code = $${params.length}`);

          if (setClauses.length === 0) {
            await client.query('COMMIT');
            return res.json({
              status: 'OK',
              data: formatPosMenuItemRow({
                ...lockedRow,
                is_base_unit_locked: lockCheck.isLocked,
              }),
            });
          }

          params.push(itemId, propertyId);
          const result = await client.query(
            `UPDATE pos_menu_items SET ${setClauses.join(', ')} WHERE id = $${params.length - 1} AND property_id = $${params.length} RETURNING *`,
            params
          );
          if ((result.rowCount ?? 0) === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({
              status: 'ERROR',
              code: 'NOT_FOUND',
              message: `menu item ${itemId} not found for property ${propertyId}`,
            });
          }
          await client.query('COMMIT');
          if (forceUnlockBaseUnit && unitMutation.canonical_base_unit_code) {
            await client
              .query(
                'UPDATE product_packaging_conversions SET base_unit_code = $1, updated_at = NOW() WHERE property_id = $2 AND menu_item_id = $3',
                [unitMutation.canonical_base_unit_code, propertyId, itemId]
              )
              .catch(() => {});
          }
          if (parsedPatchStorageSublocation) {
            await client
              .query(
                'UPDATE stock_balances SET storage_sublocation = $1 WHERE property_id = $2 AND product_id = $3',
                [parsedPatchStorageSublocation.value, propertyId, itemId]
              )
              .catch(() => {});
          }
          const updatedRow = {
            ...result.rows[0],
            is_base_unit_locked: lockCheck.isLocked,
          };
          return res.json({ status: 'OK', data: formatPosMenuItemRow(updatedRow) });
        } catch (txErr: any) {
          try { await client.query('ROLLBACK'); } catch { /* ignore */ }
          if (txErr.code === '23505' && txErr.constraint === 'uq_pmi_property_code') {
            return res.status(409).json({ status: 'ERROR', code: 'ITEM_CODE_DUPLICATE', message: 'item code already exists for this property' });
          }
          if (txErr.code === '23505' && txErr.constraint === 'uq_pmi_property_barcode') {
            return res.status(409).json({ status: 'ERROR', code: 'BARCODE_DUPLICATE', message: 'barcode already exists for this property' });
          }
          throw txErr;
        } finally {
          client.release();
        }
      }

      params.push(itemId, propertyId);
      try {
        const result = await deps.pool.query(
          `UPDATE pos_menu_items SET ${setClauses.join(', ')} WHERE id = $${params.length - 1} AND property_id = $${params.length} RETURNING *`,
          params
        );
        if ((result.rowCount ?? 0) === 0) {
          return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: `menu item ${itemId} not found for property ${propertyId}` });
        }
        if (parsedPatchStorageSublocation) {
          await deps.pool
            .query(
              'UPDATE stock_balances SET storage_sublocation = $1 WHERE property_id = $2 AND product_id = $3',
              [parsedPatchStorageSublocation.value, propertyId, itemId]
            )
            .catch(() => {});
        }
        res.json({ status: 'OK', data: formatPosMenuItemRow(result.rows[0]) });
      } catch (updateErr: any) {
        // Tangani concurrent code duplication via unique index (uq_pmi_property_code / uq_pmi_property_barcode).
        // HANYA jika 23505 dan constraint yang benar — bukan semua 23505 generik.
        if (updateErr.code === '23505' && updateErr.constraint === 'uq_pmi_property_code') {
          return res.status(409).json({ status: 'ERROR', code: 'ITEM_CODE_DUPLICATE', message: 'item code already exists for this property' });
        }
        if (updateErr.code === '23505' && updateErr.constraint === 'uq_pmi_property_barcode') {
          return res.status(409).json({ status: 'ERROR', code: 'BARCODE_DUPLICATE', message: 'barcode already exists for this property' });
        }
        throw updateErr;
      }
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: statusCode === 500 ? 'Internal server error' : err.message
      });
    }
  };
}

export interface PosMenuItemCreateDeps {
  pool: {
    query?: (sql: string, params?: any[]) => Promise<any>;
    connect: () => Promise<{
      query: (sql: string, params?: any[]) => Promise<any>;
      release: () => void;
    }>;
  };
  assertPropertyScope: (req: any, propertyId: number) => Promise<void>;
}

/**
 * Handler produksi untuk POST /api/pos/menu/items.
 * Diekstrak agar dapat diuji langsung maupun dipasang pada Express app.
 */
export function createPosMenuItemCreateHandler(deps: PosMenuItemCreateDeps) {
  return async (req: any, res: any) => {
    try {
      const body = req.body || {};
      if (Object.prototype.hasOwnProperty.call(body, 'photo_storage_key') && body.photo_storage_key !== undefined) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'photo_storage_key dikelola oleh server melalui endpoint foto produk',
        });
      }

      const {
        property_id,
        name,
        item_code,
        category_name,
        category_id,
        price,
        description,
        is_active,
        is_sellable_pos,
        product_type,
        product_kind,
        base_unit,
        barcode,
      } = body;

      if (!property_id) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
      }
      const propId = Number(property_id);
      if (!Number.isInteger(propId) || propId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
      }

      const parsedSellable = parseIsSellablePosInput(is_sellable_pos);
      if (!parsedSellable.ok) {
        return res.status(400).json({ status: 'ERROR', code: parsedSellable.code, message: parsedSellable.message });
      }
      const effectiveSellablePos = parsedSellable.provided ? parsedSellable.value : true;

      const parsedVariants = parseVariantsInput(body.variants);
      if (!parsedVariants.ok) {
        return res.status(400).json({
          status: 'ERROR',
          code: parsedVariants.code,
          message: parsedVariants.message,
        });
      }
      const variantsVal: ProductVariantItem[] = parsedVariants.provided ? parsedVariants.value : [];

      const effectiveRawPrice =
        (price === undefined || price === null) && effectiveSellablePos && variantsVal.length > 0
          ? variantsVal[0].price
          : price;

      if (effectiveSellablePos && effectiveRawPrice === undefined) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id and price are required' });
      }

      if (typeof name !== 'string' || name.trim() === '') {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be a non-empty string' });
      }
      const propName = name.trim();
      if (propName.length > 100) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be at most 100 characters' });
      }

      let code: string | null;
      if (item_code === undefined) {
        code = `PRD-${Date.now().toString().slice(-4)}`;
      } else if (item_code === null) {
        code = null;
      } else if (typeof item_code === 'string') {
        const trimmed = item_code.trim();
        code = trimmed === '' ? null : trimmed.toUpperCase();
        if (code !== null && code.length > 50) {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'item_code must be at most 50 characters' });
        }
      } else {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'item_code must be a string or null' });
      }

      let desc: string | null;
      if (description === undefined || description === null) {
        desc = null;
      } else if (typeof description === 'string') {
        const t = description.trim();
        desc = t === '' ? null : t;
      } else {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'description must be a string or null' });
      }

      const parsedPrice = parsePriceInput(effectiveRawPrice);
      if (!parsedPrice.ok) {
        return res.status(400).json({ status: 'ERROR', code: parsedPrice.code, message: parsedPrice.message });
      }
      const rawEffectivePrice = parsedPrice.provided ? parsedPrice.value : null;
      const priceCheck = validateEffectiveSellablePrice(effectiveSellablePos, rawEffectivePrice);
      if (!priceCheck.ok) {
        return res.status(400).json({ status: 'ERROR', code: priceCheck.code, message: priceCheck.message });
      }
      const priceVal = priceCheck.price;

      const parsedProductType = parseProductTypeInput(product_type);
      if (!parsedProductType.ok) {
        return res.status(400).json({ status: 'ERROR', code: parsedProductType.code, message: parsedProductType.message });
      }
      const productTypeVal = parsedProductType.provided ? parsedProductType.value : null;

      const parsedProductKind = parseProductKindInput(product_kind);
      if (!parsedProductKind.ok) {
        return res.status(400).json({ status: 'ERROR', code: parsedProductKind.code, message: parsedProductKind.message });
      }
      const productKindVal = parsedProductKind.provided ? parsedProductKind.value : null;

      const resolvedUnit = resolveCreateProductUnitInput(body);
      if (!resolvedUnit.ok) {
        return res.status(resolvedUnit.status).json({ status: 'ERROR', code: resolvedUnit.code, message: resolvedUnit.error });
      }
      const baseUnitVal = resolvedUnit.base_unit;
      const canonicalBaseUnitVal = resolvedUnit.canonical_base_unit_code;

      // Barcode: opsional, pertahankan nol awal, jangan isi otomatis dari SKU/item_code.
      const parsedBarcode = parseBarcodeInput(barcode);
      if (!parsedBarcode.ok) {
        return res.status(400).json({ status: 'ERROR', code: parsedBarcode.code, message: parsedBarcode.message });
      }
      const barcodeVal = parsedBarcode.provided ? parsedBarcode.value : null;

      const parsedStorageSublocation = parseStorageSublocationInput(body.storage_sublocation);
      if (!parsedStorageSublocation.ok) {
        return res.status(400).json({
          status: 'ERROR',
          code: parsedStorageSublocation.code,
          message: parsedStorageSublocation.message,
        });
      }
      const storageSublocationVal = parsedStorageSublocation.provided ? parsedStorageSublocation.value : null;

      let isActiveVal = true;
      if (is_active !== undefined) {
        if (typeof is_active !== 'boolean') {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'is_active must be a boolean' });
        }
        isActiveVal = is_active;
      }

      const parsedTracking = parseStockTrackingInput(body, { productType: productTypeVal });
      if (!parsedTracking.ok) {
        return res.status(400).json({
          status: 'ERROR',
          code: parsedTracking.code,
          message: parsedTracking.message,
        });
      }
      const trackStockVal = parsedTracking.track_stock;
      const trackInventoryVal = parsedTracking.track_inventory;

      let resolvedCategoryId: number | null = null;
      if (category_id !== undefined) {
        if (category_id === null) {
          resolvedCategoryId = null;
        } else {
          const cid = Number(category_id);
          if (!Number.isInteger(cid) || cid <= 0) {
            return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'category_id must be a positive integer or null' });
          }
          resolvedCategoryId = cid;
        }
      }

      let categoryNameArg: string | null = null;
      if (category_name !== undefined) {
        if (category_name === null) {
          categoryNameArg = null;
        } else if (typeof category_name === 'string') {
          const t = category_name.trim();
          categoryNameArg = t === '' ? null : t;
          if (categoryNameArg !== null && categoryNameArg.length > 100) {
            return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'category_name must be at most 100 characters' });
          }
        } else {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'category_name must be a string or null' });
        }
      }

      await deps.assertPropertyScope(req, propId);

      const client = await deps.pool.connect();
      try {
        if (body.allow_custom_unit || body.force_unlock_base_unit) {
          await ensureCustomUnitsTableAndRelaxDbLocks(client);
        }
        await client.query('BEGIN');
        await client.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [propId]);
        let finalCategoryId: number | null;
        let finalCategoryName: string | null = null;

        if (category_id !== undefined) {
          finalCategoryId = resolvedCategoryId;
          if (finalCategoryId !== null) {
            const catCheck = await client.query(
              'SELECT id, name FROM pos_menu_categories WHERE id = $1 AND property_id = $2 FOR UPDATE',
              [finalCategoryId, propId]
            );
            if ((catCheck.rowCount ?? 0) === 0) {
              await client.query('ROLLBACK');
              return res.status(400).json({ status: 'ERROR', code: 'CATEGORY_NOT_FOUND', message: 'category does not exist for this property' });
            }
            finalCategoryName = catCheck.rows[0].name;
          }
        } else if (categoryNameArg !== null) {
          finalCategoryId = null;
          const findCat = await client.query(
            'SELECT id FROM pos_menu_categories WHERE property_id = $1 AND LOWER(name) = LOWER($2) FOR UPDATE',
            [propId, categoryNameArg]
          );
          if ((findCat.rowCount ?? 0) > 0) {
            finalCategoryId = findCat.rows[0].id;
            finalCategoryName = categoryNameArg;
          } else {
            const recheck = await client.query(
              'SELECT id FROM pos_menu_categories WHERE property_id = $1 AND LOWER(name) = LOWER($2)',
              [propId, categoryNameArg]
            );
            if ((recheck.rowCount ?? 0) > 0) {
              finalCategoryId = recheck.rows[0].id;
            } else {
              const newCat = await client.query(
                'INSERT INTO pos_menu_categories (property_id, name) VALUES ($1, $2) RETURNING id',
                [propId, categoryNameArg]
              );
              finalCategoryId = newCat.rows[0].id;
            }
            finalCategoryName = categoryNameArg;
          }
        } else {
          finalCategoryId = null;
        }

        if (barcodeVal !== null) {
          const barcodeDup = await client.query(
            'SELECT id FROM pos_menu_items WHERE property_id = $1 AND barcode = $2',
            [propId, barcodeVal]
          );
          if ((barcodeDup.rowCount ?? 0) > 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({
              status: 'ERROR',
              code: 'BARCODE_DUPLICATE',
              message: 'barcode already exists for this property',
            });
          }
        }

        const insertRes =
          canonicalBaseUnitVal !== null
            ? await client.query(
                `INSERT INTO pos_menu_items (
                   property_id, category_id, item_code, name, description,
                   price, is_active, is_sellable_pos, product_type, product_kind, base_unit, barcode,
                   canonical_base_unit_code, track_stock, track_inventory
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
                 RETURNING *`,
                [
                  propId,
                  finalCategoryId,
                  code,
                  propName,
                  desc,
                  priceVal,
                  isActiveVal,
                  effectiveSellablePos,
                  productTypeVal,
                  productKindVal,
                  baseUnitVal,
                  barcodeVal,
                  canonicalBaseUnitVal,
                  trackStockVal,
                  trackInventoryVal,
                ]
              )
            : parsedTracking.provided || trackStockVal
            ? await client.query(
                `INSERT INTO pos_menu_items (
                   property_id, category_id, item_code, name, description,
                   price, is_active, is_sellable_pos, product_type, product_kind, base_unit, barcode,
                   track_stock, track_inventory
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                 RETURNING *`,
                [
                  propId,
                  finalCategoryId,
                  code,
                  propName,
                  desc,
                  priceVal,
                  isActiveVal,
                  effectiveSellablePos,
                  productTypeVal,
                  productKindVal,
                  baseUnitVal,
                  barcodeVal,
                  trackStockVal,
                  trackInventoryVal,
                ]
              )
            : await client.query(
                `INSERT INTO pos_menu_items (
                   property_id, category_id, item_code, name, description,
                   price, is_active, is_sellable_pos, product_type, product_kind, base_unit, barcode
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                 RETURNING *`,
                [
                  propId,
                  finalCategoryId,
                  code,
                  propName,
                  desc,
                  priceVal,
                  isActiveVal,
                  effectiveSellablePos,
                  productTypeVal,
                  productKindVal,
                  baseUnitVal,
                  barcodeVal,
                ]
              );
        let defaultLocationIdVal: number | null = null;
        if (
          body.default_location_id !== undefined &&
          body.default_location_id !== null &&
          String(body.default_location_id).trim() !== ''
        ) {
          const parsedLocId = Number(body.default_location_id);
          if (Number.isInteger(parsedLocId) && parsedLocId > 0) {
            defaultLocationIdVal = parsedLocId;
          }
        }

        let costPriceVal: number | null = null;
        const rawCreateCost = body.cost_price !== undefined ? body.cost_price : body.last_cost;
        if (rawCreateCost !== undefined && rawCreateCost !== null && String(rawCreateCost).trim() !== '') {
          const cNum = Number(rawCreateCost);
          if (Number.isFinite(cNum) && cNum >= 0) {
            costPriceVal = Math.round(cNum * 100) / 100;
          }
        }

        let itemDestinationVal = 'INVENTORY';
        if (body.item_destination !== undefined && body.item_destination !== null) {
          const rawDest = String(body.item_destination).trim().toUpperCase();
          if (['INVENTORY', 'ASSET', 'EXPENSE'].includes(rawDest)) {
            itemDestinationVal = rawDest;
          }
        }

        let row = insertRes.rows[0];
        if ((storageSublocationVal !== null || variantsVal.length > 0 || defaultLocationIdVal !== null || costPriceVal !== null || itemDestinationVal !== 'INVENTORY') && row?.id) {
          const subRes = await client
            .query(
              `UPDATE pos_menu_items
                  SET storage_sublocation = COALESCE($1, storage_sublocation),
                      variants = $2::jsonb,
                      default_location_id = COALESCE($3, default_location_id),
                      last_cost = COALESCE($4, last_cost),
                      average_cost = COALESCE($4, average_cost),
                      item_destination = COALESCE($5, item_destination)
                WHERE id = $6 AND property_id = $7
                RETURNING *`,
              [storageSublocationVal, JSON.stringify(variantsVal), defaultLocationIdVal, costPriceVal, itemDestinationVal, row.id, propId]
            )
            .catch(() => ({ rowCount: 0, rows: [] as any[] }));
          if ((subRes.rowCount ?? 0) > 0) {
            row = subRes.rows[0];
          } else {
            row = {
              ...row,
              storage_sublocation: storageSublocationVal,
              variants: variantsVal,
              item_destination: itemDestinationVal,
              ...(defaultLocationIdVal !== null ? { default_location_id: defaultLocationIdVal } : {}),
              ...(costPriceVal !== null ? { last_cost: costPriceVal, average_cost: costPriceVal } : {}),
            };
          }
        }
        if (finalCategoryId !== null && productTypeVal !== null) {
          await client
            .query(
              `UPDATE pos_menu_categories SET product_type = $1 WHERE id = $2 AND property_id = $3 AND product_type IS NULL`,
              [productTypeVal, finalCategoryId, propId]
            )
            .catch(() => {});
        }
        await client.query('COMMIT');
        res.status(201).json({
          status: 'OK',
          data: formatPosMenuItemRow({
            canonical_base_unit_code: canonicalBaseUnitVal,
            track_stock: trackStockVal,
            track_inventory: trackInventoryVal,
            storage_sublocation: storageSublocationVal,
            variants: variantsVal,
            ...row,
            category_name: finalCategoryName,
          }),
        });
        return;
      } catch (err: any) {
        try { await client.query('ROLLBACK'); } catch { /* already aborted */ }
        if (err.code === '23505' && err.constraint === 'uq_pmi_property_code') {
          return res.status(409).json({ status: 'ERROR', code: 'ITEM_CODE_DUPLICATE', message: 'item code already exists for this property' });
        }
        if (err.code === '23505' && err.constraint === 'uq_pmi_property_barcode') {
          return res.status(409).json({ status: 'ERROR', code: 'BARCODE_DUPLICATE', message: 'barcode already exists for this property' });
        }
        throw err;
      } finally {
        client.release();
      }
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: statusCode === 500 ? 'Internal server error' : err.message
      });
    }
  };
}

/**
 * Handler produksi untuk DELETE /api/pos/menu/items/:id (soft-deactivate is_active = FALSE).
 * Mempertahankan barcode dan photo_storage_key produk.
 */
export function createPosMenuItemDeactivateHandler(deps: PosMenuItemPatchDeps) {
  return async (req: any, res: any) => {
    try {
      const itemId = Number(req.params?.id);
      const propertyIdRaw = req.query?.property_id || req.body?.property_id;
      if (!itemId) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid item id' });
      }
      if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
      }
      const propertyId = Number(propertyIdRaw);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
      }
      await deps.assertPropertyScope(req, propertyId);
      const updateResult = await deps.pool.query(
        `UPDATE pos_menu_items
            SET is_active = FALSE,
                is_deleted = TRUE,
                deleted_at = NOW(),
                item_code = NULL,
                barcode = NULL,
                category_id = NULL
          WHERE id = $1 AND property_id = $2
          RETURNING id`,
        [itemId, propertyId]
      );
      if ((updateResult.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: `menu item ${itemId} not found for property ${propertyId}` });
      }
      await deps.pool
        .query(
          `DELETE FROM stock_balances WHERE property_id = $1 AND product_id = $2 AND COALESCE(quantity, 0) = 0`,
          [propertyId, itemId]
        )
        .catch(() => {});
      res.json({ status: 'OK', message: 'Produk berhasil dihapus tanpa menghilangkan riwayat penjualan' });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: statusCode === 500 ? 'Internal server error' : err.message
      });
    }
  };
}

/**
 * Handler produksi untuk POST /api/pos/menu/items/bulk-delete.
 * Menghapus banyak produk sekaligus (soft-delete) berdasarkan daftar item_ids.
 */
export function createPosMenuItemsBulkDeleteHandler(deps: PosMenuItemPatchDeps) {
  return async (req: any, res: any) => {
    try {
      const propertyIdRaw = req.body?.property_id ?? req.query?.property_id;
      const rawIds = Array.isArray(req.body?.item_ids) ? req.body.item_ids : [];
      const itemIds = rawIds
        .map((id: any) => Number(id))
        .filter((id: number) => Number.isInteger(id) && id > 0);

      if (itemIds.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'Pilih minimal 1 produk untuk dihapus.',
        });
      }
      if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
      }
      const propertyId = Number(propertyIdRaw);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
      }
      await deps.assertPropertyScope(req, propertyId);

      const updateResult = await deps.pool.query(
        `UPDATE pos_menu_items
            SET is_active = FALSE,
                is_deleted = TRUE,
                deleted_at = NOW(),
                item_code = NULL,
                barcode = NULL,
                category_id = NULL
          WHERE property_id = $1
            AND id = ANY($2::int[])
          RETURNING id`,
        [propertyId, itemIds]
      );

      await deps.pool
        .query(
          `DELETE FROM stock_balances
            WHERE property_id = $1
              AND product_id = ANY($2::int[])
              AND COALESCE(quantity, 0) = 0`,
          [propertyId, itemIds]
        )
        .catch(() => {});

      const deletedCount = updateResult.rowCount ?? 0;
      res.json({
        status: 'OK',
        deleted_count: deletedCount,
        message: `${deletedCount} produk berhasil dihapus dari Master Barang & Produk.`,
      });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: statusCode === 500 ? 'Internal server error' : err.message,
      });
    }
  };
}

/**
 * Handler produksi untuk POST /api/pos/menu/items/bulk-import.
 * Mendukung import massal (.xlsx) untuk 4 tipe produk:
 * - FINISHED_GOOD (Produk Jadi + Varian)
 * - SEMI_FINISHED (Produk Setengah Jadi)
 * - RAW_MATERIAL (Bahan Baku)
 * - OPERATIONAL_ITEM (Item Operasional HK/Hotel)
 */
export function createPosMenuItemsBulkImportHandler(deps: PosMenuItemCreateDeps) {
  return async (req: any, res: any) => {
    try {
      const body = req.body || {};
      const propertyId = Number(body.property_id ?? req.query?.property_id);
      if (!Number.isInteger(propertyId) || propertyId <= 0) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'property_id wajib berupa bilangan bulat positif',
        });
      }
      await deps.assertPropertyScope(req, propertyId);

      const rawItems = Array.isArray(body.items) ? body.items : Array.isArray(body.rows) ? body.rows : null;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'items wajib berupa array non-kosong',
        });
      }
      if (rawItems.length > 500) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'Maksimal 500 baris produk per sekali proses import',
        });
      }

      const rawMode = String(body.import_mode || body.mode || 'UPSERT').trim().toUpperCase();
      const importMode: 'UPSERT' | 'CREATE_ONLY' | 'UPDATE_ONLY' =
        rawMode === 'CREATE_ONLY' ? 'CREATE_ONLY' : rawMode === 'UPDATE_ONLY' ? 'UPDATE_ONLY' : 'UPSERT';

      const client = await deps.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [propertyId]);

        let createdCount = 0;
        let updatedCount = 0;
        let skippedCount = 0;
        let stockLocationsBoundCount = 0;
        let stockMovementsCount = 0;
        const batchTs = Date.now().toString(36).toUpperCase();
        const createdByUserId = req.user?.id && Number.isInteger(Number(req.user.id)) ? Number(req.user.id) : null;
        const seenCodesInBatch = new Set<string>();
        const seenNamesInBatch = new Set<string>();
        const errors: Array<{ row_index: number; name: string; message: string }> = [];

        for (let idx = 0; idx < rawItems.length; idx++) {
          const item = rawItems[idx] || {};
          const rowIndex = Number(item.row_index ?? idx + 1);
          const rawName = typeof item.name === 'string' ? item.name.replace(/\s+/g, ' ').trim() : '';
          if (!rawName) {
            errors.push({ row_index: rowIndex, name: '-', message: 'Nama produk wajib diisi' });
            continue;
          }
          if (rawName.length > 100) {
            errors.push({ row_index: rowIndex, name: rawName, message: 'Nama produk maksimal 100 karakter' });
            continue;
          }

          const ptParsed = parseProductTypeInput(item.product_type || 'FINISHED_GOOD');
          const productTypeVal: ProductType =
            ptParsed.ok && ptParsed.provided && ptParsed.value ? ptParsed.value : 'FINISHED_GOOD';

          const isFinishedGood = productTypeVal === 'FINISHED_GOOD';
          const effectiveSellablePos =
            typeof item.is_sellable_pos === 'boolean' ? item.is_sellable_pos : isFinishedGood;

          const rawUnitStr =
            typeof item.base_unit === 'string' && item.base_unit.trim() ? item.base_unit.trim() : 'PCS';
          const matchedUnit =
            matchCanonicalUnitByText(rawUnitStr) ||
            getCanonicalUnitByCode(rawUnitStr) ||
            getCanonicalUnitByCode('PCS')!;
          const canonicalCode = matchedUnit.code;
          const baseUnitLabel = matchedUnit.label_id;

          const rawLocationCodeInput =
            typeof item.location_code === 'string' && item.location_code.trim() !== ''
              ? item.location_code.trim()
              : null;

          let stockQtyVal: number | null = null;
          if (item.stock_qty !== undefined && item.stock_qty !== null && String(item.stock_qty).trim() !== '') {
            const sqNum = Number(item.stock_qty);
            if (Number.isFinite(sqNum) && sqNum >= 0) {
              stockQtyVal = sqNum;
            }
          }

          const rawNotes =
            typeof item.notes === 'string' && item.notes.trim() !== ''
              ? item.notes.trim().slice(0, 500)
              : typeof item.description === 'string' && item.description.trim() !== ''
                ? item.description.trim().slice(0, 500)
                : null;

          const rawTrackInput = item.track_stock !== undefined ? item.track_stock : item.track_inventory;
          const trackStockVal =
            rawLocationCodeInput !== null || (stockQtyVal !== null && stockQtyVal > 0)
              ? true
              : typeof rawTrackInput === 'boolean'
                ? rawTrackInput
                : typeof rawTrackInput === 'string' && rawTrackInput.trim() !== ''
                  ? !['TIDAK', 'NO', 'FALSE', '0', 'NONAKTIF', 'NON-STOK'].includes(rawTrackInput.trim().toUpperCase())
                  : isFinishedGood && canonicalCode === 'PORSI'
                    ? false
                    : true;

          const parsedVariants = isFinishedGood ? parseVariantsInput(item.variants) : { ok: true as const, provided: true as const, value: [] as ProductVariantItem[] };
          const variantsVal: ProductVariantItem[] =
            parsedVariants.ok && parsedVariants.provided ? parsedVariants.value : [];

          let priceVal: number | null = null;
          if (item.price !== undefined && item.price !== null && String(item.price).trim() !== '') {
            const pNum = Math.round(Number(item.price));
            if (Number.isFinite(pNum) && pNum >= 0) {
              priceVal = pNum;
            }
          }
          if (priceVal === null && isFinishedGood && variantsVal.length > 0) {
            priceVal = variantsVal[0].price;
          }
          if (priceVal === null && effectiveSellablePos) {
            priceVal = 0;
          }

          let costPriceVal: number | null = null;
          if (item.cost_price !== undefined && item.cost_price !== null && String(item.cost_price).trim() !== '') {
            const cNum = Number(item.cost_price);
            if (Number.isFinite(cNum) && cNum >= 0) {
              costPriceVal = cNum;
            }
          }

          const rawCodeCandidate = item.item_code !== undefined && item.item_code !== null ? item.item_code : item.sku;
          const rawCode =
            typeof rawCodeCandidate === 'string' && rawCodeCandidate.trim() !== ''
              ? rawCodeCandidate.trim().slice(0, 50).toUpperCase()
              : null;
          const rawBarcode =
            typeof item.barcode === 'string' && item.barcode.trim() !== ''
              ? item.barcode.trim().slice(0, 100)
              : null;
          const rawSublocation =
            typeof item.storage_sublocation === 'string' && item.storage_sublocation.trim() !== ''
              ? item.storage_sublocation.trim().slice(0, 100)
              : null;
          const rawCategoryName =
            typeof item.category_name === 'string' && item.category_name.trim() !== ''
              ? item.category_name.trim().slice(0, 100)
              : null;

          const normalizedNameKey = rawName.toLowerCase();
          if ((rawCode && seenCodesInBatch.has(rawCode)) || seenNamesInBatch.has(normalizedNameKey)) {
            skippedCount++;
            continue;
          }
          if (rawCode) seenCodesInBatch.add(rawCode);
          seenNamesInBatch.add(normalizedNameKey);

          await client.query(`SAVEPOINT sp_import_${idx}`);
          try {
            // Free up item_code / barcode on any soft-deleted rows so unique constraints never block re-imports
            if (rawCode) {
              await client.query(
                `UPDATE pos_menu_items
                    SET item_code = LEFT(item_code || '-DEL-' || id::text, 50)
                  WHERE property_id = $1
                    AND COALESCE(is_deleted, FALSE) = TRUE
                    AND UPPER(BTRIM(item_code)) = $2`,
                [propertyId, rawCode]
              );
            }
            if (rawBarcode) {
              await client.query(
                `UPDATE pos_menu_items
                    SET barcode = NULL
                  WHERE property_id = $1
                    AND COALESCE(is_deleted, FALSE) = TRUE
                    AND BTRIM(barcode) = $2`,
                [propertyId, rawBarcode]
              );
            }

            // 1. Check if item exists by item_code or normalized name among non-deleted items
            let existingItem: any = null;
            if (rawCode) {
              const codeRes = await client.query(
                `SELECT * FROM pos_menu_items WHERE property_id = $1 AND COALESCE(is_deleted, FALSE) = FALSE AND UPPER(BTRIM(item_code)) = $2 LIMIT 1`,
                [propertyId, rawCode]
              );
              if ((codeRes.rowCount ?? 0) > 0) {
                existingItem = codeRes.rows[0];
              }
            }
            if (!existingItem) {
              const nameRes = await client.query(
                `SELECT * FROM pos_menu_items
                  WHERE property_id = $1
                    AND COALESCE(is_deleted, FALSE) = FALSE
                    AND LOWER(REGEXP_REPLACE(BTRIM(name), '\\s+', ' ', 'g')) = LOWER($2)
                  ORDER BY
                    CASE
                      WHEN $4::text IS NOT NULL AND UPPER(BTRIM(COALESCE(item_code, ''))) = $4 THEN 0
                      WHEN $4::text IS NOT NULL AND UPPER(BTRIM(COALESCE(item_code, ''))) LIKE 'HK%' THEN 1
                      WHEN COALESCE(product_type, 'FINISHED_GOOD') = $3 THEN 2
                      ELSE 3
                    END,
                    id ASC
                  LIMIT 1`,
                [propertyId, rawName, productTypeVal, rawCode]
              );
              if ((nameRes.rowCount ?? 0) > 0) {
                existingItem = nameRes.rows[0];
              }
            }

            // 2. Enforce import_mode rules before mutating categories or items
            // Note: If CREATE_ONLY is chosen, but the existing item has NO stock_balances at the target location yet,
            // allow binding its opening stock in step 4 instead of silently skipping its stock!
            const isCreateOnlyExisting = Boolean(existingItem && importMode === 'CREATE_ONLY');
            if (!existingItem && importMode === 'UPDATE_ONLY') {
              skippedCount++;
              await client.query(`RELEASE SAVEPOINT sp_import_${idx}`);
              continue;
            }

            // 3. Resolve or create Category strictly per product_type (with safe savepoint fallback)
            let categoryId: number | null = null;
            if (rawCategoryName) {
              const findCat = await client.query(
                `SELECT id, product_type
                   FROM pos_menu_categories
                  WHERE property_id = $1
                    AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
                  ORDER BY CASE WHEN COALESCE(product_type, 'FINISHED_GOOD') = $3 THEN 0 ELSE 1 END, id ASC`,
                [propertyId, rawCategoryName, productTypeVal]
              );
              const exactTypeMatch = findCat.rows.find(
                (r: any) => (r.product_type || 'FINISHED_GOOD') === productTypeVal
              );
              if (exactTypeMatch) {
                categoryId = Number(exactTypeMatch.id);
              } else {
                await client.query(`SAVEPOINT sp_cat_${idx}`);
                try {
                  const newCat = await client.query(
                    `INSERT INTO pos_menu_categories (property_id, name, product_type) VALUES ($1, $2, $3) RETURNING id`,
                    [propertyId, rawCategoryName, productTypeVal]
                  );
                  categoryId = Number(newCat.rows[0].id);
                  await client.query(`RELEASE SAVEPOINT sp_cat_${idx}`);
                } catch {
                  await client.query(`ROLLBACK TO SAVEPOINT sp_cat_${idx}`);
                  if (findCat.rows.length > 0) {
                    categoryId = Number(findCat.rows[0].id);
                  }
                }
              }
            }

            let targetProductId: number;
            if (existingItem) {
              // Update existing product safely
              targetProductId = Number(existingItem.id);
              const lockStatus = await checkProductBaseUnitLockStatus(client, propertyId, targetProductId, {
                forMutation: false,
              });
              const hasExistingCanonical = Boolean(existingItem.canonical_base_unit_code);
              const nextBaseUnit =
                lockStatus.isLocked || hasExistingCanonical
                  ? existingItem.base_unit || baseUnitLabel
                  : baseUnitLabel;
              const nextCanonicalUnit =
                lockStatus.isLocked || hasExistingCanonical
                  ? existingItem.canonical_base_unit_code || canonicalCode
                  : canonicalCode;

              // Check if rawCode is already taken by a different non-deleted product
              let safeCodeToSet = rawCode;
              if (rawCode) {
                const dupCodeCheck = await client.query(
                  `SELECT id FROM pos_menu_items WHERE property_id = $1 AND UPPER(BTRIM(item_code)) = $2 AND id <> $3 LIMIT 1`,
                  [propertyId, rawCode, targetProductId]
                );
                if ((dupCodeCheck.rowCount ?? 0) > 0) {
                  safeCodeToSet = existingItem.item_code || null;
                }
              }

              await client.query(
                `UPDATE pos_menu_items
                    SET name = $1,
                        category_id = COALESCE($2, category_id),
                        item_code = COALESCE($3, item_code),
                        barcode = COALESCE($4, barcode),
                        price = $5,
                        is_sellable_pos = $6,
                        product_type = $7,
                        base_unit = $8,
                        canonical_base_unit_code = $9,
                        track_stock = $10,
                        track_inventory = $10,
                        storage_sublocation = COALESCE($11, storage_sublocation),
                        variants = $12::jsonb,
                        average_cost = CASE WHEN $13::numeric IS NOT NULL AND $13::numeric > 0 AND COALESCE(average_cost, 0) = 0 THEN $13::numeric ELSE average_cost END,
                        last_cost = CASE WHEN $13::numeric IS NOT NULL AND $13::numeric > 0 THEN $13::numeric ELSE last_cost END,
                        description = COALESCE($14, description),
                        is_active = TRUE,
                        is_deleted = FALSE
                  WHERE id = $15 AND property_id = $16`,
                [
                  rawName,
                  categoryId,
                  safeCodeToSet,
                  rawBarcode,
                  priceVal,
                  effectiveSellablePos,
                  productTypeVal,
                  nextBaseUnit,
                  nextCanonicalUnit,
                  trackStockVal,
                  rawSublocation,
                  JSON.stringify(variantsVal),
                  costPriceVal,
                  rawNotes,
                  targetProductId,
                  propertyId,
                ]
              );
              if (rawSublocation) {
                await client.query(
                  `UPDATE stock_balances SET storage_sublocation = $1 WHERE property_id = $2 AND product_id = $3`,
                  [rawSublocation, propertyId, targetProductId]
                );
              }
              if (!isCreateOnlyExisting) {
                updatedCount++;
              }
            } else {
              const generatedCode =
                rawCode || `PRD-${Date.now().toString().slice(-4)}-${idx + 1}`;
              const insertItemRes = await client.query(
                `INSERT INTO pos_menu_items (
                   property_id, category_id, item_code, barcode, name,
                   price, is_active, is_sellable_pos, product_type, product_kind,
                   base_unit, canonical_base_unit_code, track_stock, track_inventory,
                   storage_sublocation, variants, average_cost, last_cost, description
                 ) VALUES (
                   $1, $2, $3, $4, $5,
                   $6, TRUE, $7, $8, 'STANDARD',
                   $9, $10, $11, $11,
                   $12, $13::jsonb, COALESCE($14::numeric, 0), COALESCE($14::numeric, 0), $15
                 )
                 RETURNING id`,
                [
                  propertyId,
                  categoryId,
                  generatedCode,
                  rawBarcode,
                  rawName,
                  priceVal,
                  effectiveSellablePos,
                  productTypeVal,
                  baseUnitLabel,
                  canonicalCode,
                  trackStockVal,
                  rawSublocation,
                  JSON.stringify(variantsVal),
                  costPriceVal,
                  rawNotes,
                ]
              );
              targetProductId = Number(insertItemRes.rows[0].id);
              createdCount++;
            }

            // 4. Bind to Stock Location(s) & Record Opening Balance / Stock Addition if location_code or stock_qty provided
            const resolvedLocationIds: number[] = [];
            if (rawLocationCodeInput) {
              const tokens = rawLocationCodeInput
                .split(/[,;/]+/)
                .map((t: string) => t.trim())
                .filter(Boolean);

              for (const token of tokens) {
                const locSearchRes = await client.query(
                  `SELECT id, is_active
                     FROM stock_locations
                    WHERE property_id = $1
                      AND (UPPER(BTRIM(code)) = UPPER($2) OR LOWER(BTRIM(name)) = LOWER($2))
                    LIMIT 1`,
                  [propertyId, token]
                );
                if ((locSearchRes.rowCount ?? 0) > 0) {
                  const foundLoc = locSearchRes.rows[0];
                  if (!foundLoc.is_active) {
                    await client.query(`UPDATE stock_locations SET is_active = TRUE WHERE id = $1 AND property_id = $2`, [
                      foundLoc.id,
                      propertyId,
                    ]);
                  }
                  resolvedLocationIds.push(Number(foundLoc.id));
                } else {
                  const cleanCode = token
                    .toUpperCase()
                    .replace(/[^A-Z0-9_-]/g, '')
                    .slice(0, 35);
                  if (cleanCode.length >= 2) {
                    const baseDefaultName =
                      cleanCode === 'RCP'
                        ? 'Receptionis'
                        : cleanCode === 'KCH'
                          ? 'Housekeeping / Kitchen'
                          : cleanCode === 'GDG'
                            ? 'Gudang Utama'
                            : token.slice(0, 90);
                    const nameCollisionRes = await client.query(
                      `SELECT id, is_active
                         FROM stock_locations
                        WHERE property_id = $1
                          AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
                        LIMIT 1`,
                      [propertyId, baseDefaultName]
                    );
                    if ((nameCollisionRes.rowCount ?? 0) > 0) {
                      const existingByName = nameCollisionRes.rows[0];
                      if (!existingByName.is_active) {
                        await client.query(`UPDATE stock_locations SET is_active = TRUE WHERE id = $1 AND property_id = $2`, [
                          existingByName.id,
                          propertyId,
                        ]);
                      }
                      resolvedLocationIds.push(Number(existingByName.id));
                    } else {
                      const defaultLocType =
                        cleanCode === 'RCP'
                          ? 'POS_OUTLET'
                          : cleanCode === 'KCH'
                            ? 'HK_PANTRY'
                            : productTypeVal === 'OPERATIONAL_ITEM'
                              ? 'HK_PANTRY'
                              : productTypeVal === 'FINISHED_GOOD'
                                ? 'POS_OUTLET'
                                : 'WAREHOUSE';
                      const newLocRes = await client.query(
                        `INSERT INTO stock_locations (property_id, code, name, location_type, is_active)
                         VALUES ($1, $2, $3, $4, TRUE)
                         RETURNING id`,
                        [propertyId, cleanCode, baseDefaultName, defaultLocType]
                      );
                      if ((newLocRes.rowCount ?? 0) > 0) {
                        resolvedLocationIds.push(Number(newLocRes.rows[0].id));
                      }
                    }
                  }
                }
              }
            } else if (stockQtyVal !== null && stockQtyVal > 0) {
              const fallbackLocRes = await client.query(
                `SELECT id FROM stock_locations WHERE property_id = $1 AND is_active = TRUE ORDER BY id ASC LIMIT 1`,
                [propertyId]
              );
              if ((fallbackLocRes.rowCount ?? 0) > 0) {
                resolvedLocationIds.push(Number(fallbackLocRes.rows[0].id));
              }
            }

            const uniqueLocIds = Array.from(new Set(resolvedLocationIds));
            if (uniqueLocIds.length > 0) {
              await client
                .query(
                  `UPDATE pos_menu_items
                      SET default_location_id = CASE WHEN $4 = TRUE THEN $1 ELSE COALESCE(default_location_id, $1) END
                    WHERE id = $2 AND property_id = $3`,
                  [uniqueLocIds[0], targetProductId, propertyId, Boolean(rawLocationCodeInput)]
                )
                .catch(() => {});
            }
            for (const locId of uniqueLocIds) {
              const qtyDeltaNum = stockQtyVal !== null && stockQtyVal > 0 ? stockQtyVal : 0;
              const qtyDeltaFormatted = qtyDeltaNum.toFixed(3);
              const unitCostFormatted =
                costPriceVal !== null && costPriceVal >= 0 ? costPriceVal.toFixed(2) : null;

              if (qtyDeltaNum > 0) {
                // Compute Moving Average Cost before adding new stock
                if (costPriceVal !== null && costPriceVal > 0) {
                  const prevStockRes = await client.query(
                    `SELECT COALESCE((SELECT SUM(quantity) FROM stock_balances WHERE property_id = $1 AND product_id = $2), 0) AS prev_qty,
                            COALESCE(average_cost, 0) AS prev_avg
                       FROM pos_menu_items
                      WHERE id = $2 AND property_id = $1`,
                    [propertyId, targetProductId]
                  );
                  const prevQty = parseFloat(prevStockRes.rows[0]?.prev_qty || '0') || 0;
                  const prevAvg = parseFloat(prevStockRes.rows[0]?.prev_avg || '0') || 0;
                  const nextAvg =
                    prevQty > 0 && prevAvg > 0
                      ? (prevQty * prevAvg + qtyDeltaNum * costPriceVal) / (prevQty + qtyDeltaNum)
                      : costPriceVal;
                  await client.query(
                    `UPDATE pos_menu_items
                        SET average_cost = $1,
                            last_cost = $2
                      WHERE id = $3 AND property_id = $4`,
                    [nextAvg.toFixed(2), costPriceVal.toFixed(2), targetProductId, propertyId]
                  );
                }

                // Check whether an OPENING_BALANCE already exists for (property_id, product_id, location_id)
                const priorObRes = await client.query(
                  `SELECT so.id
                     FROM stock_operations so
                     JOIN stock_movements sm ON sm.operation_id = so.id
                    WHERE so.property_id = $1
                      AND so.operation_type = 'OPENING_BALANCE'
                      AND sm.product_id = $2
                      AND sm.location_id = $3
                    LIMIT 1`,
                  [propertyId, targetProductId, locId]
                );
                const hasPriorOb = (priorObRes.rowCount ?? 0) > 0;
                const opType = hasPriorOb ? 'STOCK_ADJUSTMENT' : 'OPENING_BALANCE';
                const opKey = `IMP-${hasPriorOb ? 'ADJ' : 'OB'}-P${propertyId}-I${targetProductId}-L${locId}-${batchTs}-${idx}`;
                const opNotes =
                  rawNotes ||
                  (hasPriorOb
                    ? 'Penambahan stok otomatis dari Import Excel'
                    : 'Saldo awal persediaan dari Import Excel');
                const opMeta = hasPriorOb
                  ? JSON.stringify({ reason_code: 'CORRECTION', source: 'EXCEL_IMPORT' })
                  : JSON.stringify({ source: 'EXCEL_IMPORT' });
                const fp = crypto
                  .createHash('sha256')
                  .update(`${propertyId}:${opType}:${targetProductId}:${locId}:${qtyDeltaFormatted}:${opKey}`)
                  .digest('hex');

                const opInsRes = await client.query(
                  `INSERT INTO stock_operations (
                     property_id, operation_type, operation_key, payload_fingerprint, notes, metadata, created_by, created_at
                   ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, NOW())
                   RETURNING id`,
                  [propertyId, opType, opKey, fp, opNotes, opMeta, createdByUserId]
                );
                const opId = opInsRes.rows[0].id;

                await client.query(
                  `INSERT INTO stock_movements (
                     operation_id, property_id, product_id, location_id,
                     quantity_delta, base_unit_code, unit_cost, created_at
                   ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
                  [opId, propertyId, targetProductId, locId, qtyDeltaFormatted, canonicalCode, unitCostFormatted]
                );

                await client.query(
                  `INSERT INTO stock_balances (
                     property_id, product_id, location_id, quantity, storage_sublocation, updated_at
                   ) VALUES ($1, $2, $3, $4, $5, NOW())
                   ON CONFLICT (property_id, product_id, location_id)
                   DO UPDATE SET
                     quantity = stock_balances.quantity + EXCLUDED.quantity,
                     storage_sublocation = COALESCE(EXCLUDED.storage_sublocation, stock_balances.storage_sublocation),
                     updated_at = NOW()`,
                  [propertyId, targetProductId, locId, qtyDeltaFormatted, rawSublocation]
                );
                stockMovementsCount++;
                stockLocationsBoundCount++;
              } else {
                // stock_qty is 0 or empty, but location_code was specified -> ensure row exists in stock_balances for Stok & Mutasi
                await client.query(
                  `INSERT INTO stock_balances (
                     property_id, product_id, location_id, quantity, storage_sublocation, updated_at
                   ) VALUES ($1, $2, $3, 0.000, $4, NOW())
                   ON CONFLICT (property_id, product_id, location_id)
                   DO UPDATE SET
                     storage_sublocation = COALESCE(EXCLUDED.storage_sublocation, stock_balances.storage_sublocation),
                     updated_at = NOW()`,
                  [propertyId, targetProductId, locId, rawSublocation]
                );
                stockLocationsBoundCount++;
              }
            }

            await client.query(`RELEASE SAVEPOINT sp_import_${idx}`);
          } catch (rowErr: any) {
            await client.query(`ROLLBACK TO SAVEPOINT sp_import_${idx}`);
            errors.push({
              row_index: rowIndex,
              name: rawName,
              message: rowErr?.message || 'Gagal menyimpan baris produk',
            });
          }
        }

        await client.query('COMMIT');
        return res.status(200).json({
          status: 'OK',
          data: {
            import_mode: importMode,
            created_count: createdCount,
            updated_count: updatedCount,
            skipped_count: skippedCount,
            stock_locations_bound_count: stockLocationsBoundCount,
            stock_movements_count: stockMovementsCount,
            failed_count: errors.length,
            errors,
          },
        });
      } catch (txErr) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore
        }
        throw txErr;
      } finally {
        client.release();
      }
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: statusCode === 500 ? 'Internal server error' : err.message,
      });
    }
  };
}
