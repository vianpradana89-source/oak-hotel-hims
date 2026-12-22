/**
 * API Client untuk Master Resep & Bill of Materials (BOM) Bahan Baku POS (MP-04C)
 * OAK HIMS - Integrated Management System
 */

import { authenticatedFetch } from '../../lib/authenticatedFetch';

export interface PosProductUom {
  id: number;
  code: string;
  name: string;
  category: string;
}

export interface PosRecipeIngredient {
  id: number;
  product_id: number;
  ingredient_product_id: number;
  ingredient_name: string;
  ingredient_item_code: string | null;
  ingredient_base_unit: string | null;
  quantity: string;
  uom_id: number | null;
  uom_code: string | null;
  uom_name: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface PosProductRecipeResponse {
  product_id: number;
  product_name: string;
  is_recipe_active?: boolean;
  ingredients: PosRecipeIngredient[];
}

export interface SaveRecipeIngredientPayload {
  ingredient_product_id: number;
  quantity: number | string;
  uom_id?: number | null;
  notes?: string | null;
}

export interface RawMaterialCandidate {
  id: number;
  name: string;
  item_code: string | null;
  base_unit: string | null;
  canonical_base_unit_code: string | null;
  product_type: string | null;
  is_raw_material: boolean;
  track_stock: boolean;
}

let cachedUomsList: PosProductUom[] | null = null;
const cachedCandidatesByProp: Record<number, { ts: number; data: RawMaterialCandidate[] }> = {};
const CACHE_TTL_MS = 60_000;

export function getCachedPosProductUoms(): PosProductUom[] {
  return cachedUomsList || [];
}

export function getCachedRawMaterialCandidates(propertyId?: number): RawMaterialCandidate[] {
  const pid = propertyId && propertyId > 0 ? propertyId : 1;
  return cachedCandidatesByProp[pid]?.data || [];
}

/**
 * Mengambil daftar satuan ukur (UOM) kanonik
 */
export async function fetchPosProductUoms(forceRefresh = false): Promise<PosProductUom[]> {
  if (!forceRefresh && cachedUomsList && cachedUomsList.length > 0) {
    return cachedUomsList;
  }
  const res = await authenticatedFetch('/api/pos/uoms');
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Gagal memuat daftar satuan ukur (UOM)');
  }
  const json = await res.json();
  const list = json.data || [];
  if (Array.isArray(list) && list.length > 0) {
    cachedUomsList = list;
  }
  return list;
}

/**
 * Mengambil daftar produk kandidat bahan baku (raw materials)
 */
export async function fetchRawMaterialCandidates(
  propertyId?: number,
  excludeProductId?: number,
  forceRefresh = false
): Promise<RawMaterialCandidate[]> {
  const pid = propertyId && propertyId > 0 ? propertyId : 1;
  const cached = cachedCandidatesByProp[pid];
  if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS && cached.data.length > 0) {
    return excludeProductId ? cached.data.filter((c) => c.id !== excludeProductId) : cached.data;
  }
  const params = new URLSearchParams();
  if (propertyId && propertyId > 0) params.set('property_id', String(propertyId));
  const query = params.toString() ? `?${params.toString()}` : '';
  const res = await authenticatedFetch(`/api/pos/raw-materials${query}`);
  if (!res.ok) {
    if (cached && cached.data.length > 0) {
      return excludeProductId ? cached.data.filter((c) => c.id !== excludeProductId) : cached.data;
    }
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Gagal memuat daftar kandidat bahan baku');
  }
  const json = await res.json();
  const list: RawMaterialCandidate[] = json.data || [];
  if (Array.isArray(list)) {
    cachedCandidatesByProp[pid] = { ts: Date.now(), data: list };
  }
  return excludeProductId ? list.filter((c) => c.id !== excludeProductId) : list;
}

/**
 * Mengambil daftar formula resep (BOM) untuk suatu produk
 */
export async function fetchProductRecipe(productId: number, propertyId?: number): Promise<PosProductRecipeResponse> {
  const query = propertyId ? `?property_id=${propertyId}` : '';
  const res = await authenticatedFetch(`/api/pos/products/${productId}/recipe${query}`);
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Gagal memuat resep produk');
  }
  const json = await res.json();
  return json.data || { product_id: productId, product_name: '', ingredients: [] };
}

/**
 * Menyimpan / memperbarui komponen bahan baku pada resep produk
 */
export async function saveRecipeIngredient(
  productId: number,
  payload: SaveRecipeIngredientPayload,
  propertyId?: number
): Promise<PosRecipeIngredient> {
  const query = propertyId ? `?property_id=${propertyId}` : '';
  const res = await authenticatedFetch(`/api/pos/products/${productId}/recipe${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Gagal menyimpan komponen resep');
  }
  const json = await res.json();
  return json.data;
}

/**
 * Mengubah status aktif/nonaktif formula resep produk
 */
export async function toggleProductRecipeStatus(
  productId: number,
  is_recipe_active: boolean,
  propertyId?: number
): Promise<{ product_id: number; is_recipe_active: boolean; message: string }> {
  const query = propertyId ? `?property_id=${propertyId}` : '';
  const res = await authenticatedFetch(`/api/pos/products/${productId}/recipe/toggle${query}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_recipe_active, is_active: is_recipe_active }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Gagal mengubah status aktif formula resep');
  }
  const json = await res.json();
  const d = json.data || {};
  return {
    product_id: d.product_id ?? d.productId ?? productId,
    is_recipe_active: typeof d.is_recipe_active === 'boolean' ? d.is_recipe_active : is_recipe_active,
    message: d.message || '',
  };
}

/**
 * Menghapus komponen resep berdasarkan recipeId
 */
export async function deleteRecipeIngredient(recipeId: number, propertyId?: number): Promise<void> {
  const query = propertyId ? `?property_id=${propertyId}` : '';
  const res = await authenticatedFetch(`/api/pos/recipes/${recipeId}${query}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Gagal menghapus komponen resep');
  }
}
