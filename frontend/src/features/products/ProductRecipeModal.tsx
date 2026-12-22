import React, { useState, useEffect, useCallback } from 'react';
import type {
  PosRecipeIngredient,
  PosProductUom,
  RawMaterialCandidate,
} from './posProductRecipeApi';
import {
  fetchProductRecipe,
  fetchPosProductUoms,
  fetchRawMaterialCandidates,
  getCachedPosProductUoms,
  getCachedRawMaterialCandidates,
  saveRecipeIngredient,
  deleteRecipeIngredient,
  toggleProductRecipeStatus,
} from './posProductRecipeApi';
import { fetchProductFoodCostAnalysis } from '../posInventory/posFoodCostApi';
import type { ProductFoodCostAnalysis } from '../posInventory/posFoodCostApi';
import type { ProductItem } from './ProductMasterPage';

interface ProductRecipeModalProps {
  product: ProductItem | null;
  propertyId: number | null;
  isOpen: boolean;
  onClose: () => void;
  canEdit?: boolean;
}

export const ProductRecipeModal: React.FC<ProductRecipeModalProps> = ({
  product,
  propertyId,
  isOpen,
  onClose,
  canEdit = true,
}) => {
  const [ingredients, setIngredients] = useState<PosRecipeIngredient[]>([]);
  const [uoms, setUoms] = useState<PosProductUom[]>(() => getCachedPosProductUoms());
  const [candidates, setCandidates] = useState<RawMaterialCandidate[]>(() =>
    getCachedRawMaterialCandidates(propertyId || 1)
  );
  const [foodCost, setFoodCost] = useState<ProductFoodCostAnalysis | null>(null);
  const [isRecipeActive, setIsRecipeActive] = useState<boolean>(true);
  const [togglingRecipe, setTogglingRecipe] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Form input state
  const [selectedIngredientId, setSelectedIngredientId] = useState<string>('');
  const [ingredientSearchQuery, setIngredientSearchQuery] = useState<string>('');
  const [showIngredientSuggestions, setShowIngredientSuggestions] = useState<boolean>(false);
  const [quantityInput, setQuantityInput] = useState<string>('');
  const [selectedUomId, setSelectedUomId] = useState<string>('');
  const [notesInput, setNotesInput] = useState<string>('');

  const loadData = useCallback(async () => {
    if (!product) return;
    setLoading(true);
    setErrorMsg(null);
    const resolvedPropId =
      (propertyId && propertyId > 0 ? propertyId : null) ||
      (Number((product as any)?.property_id) > 0 ? Number((product as any).property_id) : null) ||
      1;

    // Seed dari cache jika sudah pernah dimuat
    const cachedUom = getCachedPosProductUoms();
    if (cachedUom.length > 0) setUoms(cachedUom);
    const cachedRaw = getCachedRawMaterialCandidates(resolvedPropId);
    if (cachedRaw.length > 0) setCandidates(cachedRaw);

    // 1. Muat daftar bahan baku resep produk ini terlebih dahulu dan langsung tampilkan (tanpa menunggu kandidat/HPP)
    try {
      const recipeRes = await fetchProductRecipe(product.id, resolvedPropId);
      setIngredients(recipeRes.ingredients || []);
      if (typeof recipeRes.is_recipe_active === 'boolean') {
        setIsRecipeActive(recipeRes.is_recipe_active);
      } else if (typeof (product as any)?.is_recipe_active === 'boolean') {
        setIsRecipeActive((product as any).is_recipe_active);
      } else {
        setIsRecipeActive(true);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal memuat formula resep');
    } finally {
      setLoading(false);
    }

    // 2. Muat UOM, kandidat bahan baku, dan analisis HPP di latar belakang tanpa memblokir tabel resep
    void fetchPosProductUoms()
      .then((list) => setUoms(list))
      .catch(() => {});

    void fetchRawMaterialCandidates(resolvedPropId, product.id)
      .then((list) => setCandidates(list))
      .catch((err: any) => {
        if (getCachedRawMaterialCandidates(resolvedPropId).length === 0) {
          setErrorMsg((prev) => prev || err?.message || 'Gagal memuat daftar kandidat bahan baku');
        }
      });

    void fetchProductFoodCostAnalysis(product.id, resolvedPropId)
      .then((fcRes) => setFoodCost(fcRes))
      .catch(() => setFoodCost(null));
  }, [product, propertyId]);

  useEffect(() => {
    if (isOpen && product) {
      loadData();
      setSelectedIngredientId('');
      setIngredientSearchQuery('');
      setShowIngredientSuggestions(false);
      setQuantityInput('');
      setSelectedUomId('');
      setNotesInput('');
      setSuccessMsg(null);
    }
  }, [isOpen, product, loadData]);

  // Handle ESC key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !product) return null;

  // Filter raw material candidates: exclude self
  const availableCandidates = candidates.filter((c) => c.id !== product.id);

  // Helper konversi lokal untuk preview di form
  const getLocalConversionFactor = (fromCodeRaw?: string | null, toCodeRaw?: string | null): number | null => {
    const norm = (s?: string | null) => {
      const u = String(s || '').trim().toUpperCase();
      if (['G', 'GR', 'GRAM', 'GRAMS'].includes(u)) return 'GRAM';
      if (['KG', 'KILO', 'KILOGRAM'].includes(u)) return 'KG';
      if (['ONS', 'ON'].includes(u)) return 'ONS';
      if (['ML', 'MILILITER', 'CC', 'MILI'].includes(u)) return 'ML';
      if (['L', 'LT', 'LTR', 'LITER', 'LITRE'].includes(u)) return 'LITER';
      return u;
    };
    const from = norm(fromCodeRaw);
    const to = norm(toCodeRaw);
    if (!from || !to || from === to) return 1;
    const w: Record<string, number> = { GRAM: 1, ONS: 100, KG: 1000 };
    const v: Record<string, number> = { ML: 1, LITER: 1000 };
    if (w[from] && w[to]) return w[from] / w[to];
    if (v[from] && v[to]) return v[from] / v[to];
    if (w[from] && v[to]) return w[from] / v[to];
    if (v[from] && w[to]) return v[from] / w[to];
    return null;
  };

  // When ingredient selection changes, auto-select practical recipe UOM (ML for LITER, GRAM for KG)
  const handleIngredientChange = (rawIdStr: string) => {
    setSelectedIngredientId(rawIdStr);
    const chosen = candidates.find((c) => c.id === Number(rawIdStr));
    if (chosen) {
      const label = `${chosen.item_code ? `[${chosen.item_code}] ` : ''}${chosen.name} (${chosen.canonical_base_unit_code || chosen.base_unit || 'UNIT'})`;
      setIngredientSearchQuery(label);
      setShowIngredientSuggestions(false);
      const baseCode = String(chosen.canonical_base_unit_code || chosen.base_unit || '').trim().toUpperCase();
      // Default takaran resep: jika Master Barang adalah LITER -> pilih ML; jika KG -> pilih GRAM
      const preferredRecipeCode =
        baseCode === 'LITER' || baseCode === 'LTR' || baseCode === 'L'
          ? 'ML'
          : baseCode === 'KG' || baseCode === 'KILOGRAM'
          ? 'GRAM'
          : baseCode;
      const matchedUom =
        uoms.find((u) => u.code.toUpperCase() === preferredRecipeCode) ||
        uoms.find((u) => u.code.toUpperCase() === baseCode);
      if (matchedUom) {
        setSelectedUomId(String(matchedUom.id));
      }
    } else {
      setIngredientSearchQuery('');
    }
  };

  const handleEditRow = (ing: PosRecipeIngredient) => {
    setSelectedIngredientId(String(ing.ingredient_product_id));
    const chosen = candidates.find((c) => c.id === Number(ing.ingredient_product_id));
    if (chosen) {
      setIngredientSearchQuery(
        `${chosen.item_code ? `[${chosen.item_code}] ` : ''}${chosen.name} (${chosen.canonical_base_unit_code || chosen.base_unit || 'UNIT'})`
      );
    } else {
      setIngredientSearchQuery(ing.ingredient_name);
    }
    setShowIngredientSuggestions(false);
    setQuantityInput(String(parseFloat(ing.quantity)));
    if (ing.uom_id) {
      setSelectedUomId(String(ing.uom_id));
    } else {
      const baseCode = String(ing.uom_code || ing.ingredient_base_unit || '').trim().toUpperCase();
      const matched = uoms.find((u) => u.code.toUpperCase() === baseCode);
      setSelectedUomId(matched ? String(matched.id) : '');
    }
    setNotesInput(ing.notes || '');
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleToggleRecipeStatus = async () => {
    if (!product || togglingRecipe) return;
    const nextStatus = !isRecipeActive;
    setTogglingRecipe(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const resolvedPropId =
      (propertyId && propertyId > 0 ? propertyId : null) ||
      (Number((product as any)?.property_id) > 0 ? Number((product as any).property_id) : null) ||
      1;
    try {
      const res = await toggleProductRecipeStatus(product.id, nextStatus, resolvedPropId);
      setIsRecipeActive(res.is_recipe_active);
      setSuccessMsg(
        res.is_recipe_active
          ? 'Formula resep berhasil diaktifkan. Penjualan POS akan memotong stok bahan baku resep.'
          : 'Formula resep berhasil dinonaktifkan. Penjualan POS tidak akan memotong stok bahan baku resep.'
      );
      if (product) {
        (product as any).is_recipe_active = res.is_recipe_active;
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal mengubah status aktif formula resep');
    } finally {
      setTogglingRecipe(false);
    }
  };

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIngredientId || !quantityInput) {
      setErrorMsg('Pilih bahan baku dan tentukan kuantitas per porsi');
      return;
    }

    const qty = parseFloat(quantityInput);
    if (isNaN(qty) || qty <= 0) {
      setErrorMsg('Kuantitas harus berupa angka positif lebih besar dari 0');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const resolvedPropId =
        (propertyId && propertyId > 0 ? propertyId : null) ||
        (Number((product as any)?.property_id) > 0 ? Number((product as any).property_id) : null) ||
        1;
      await saveRecipeIngredient(
        product.id,
        {
          ingredient_product_id: Number(selectedIngredientId),
          quantity: qty,
          uom_id: selectedUomId ? Number(selectedUomId) : undefined,
          notes: notesInput.trim() || undefined,
        },
        resolvedPropId
      );

      setSuccessMsg('Komponen bahan baku berhasil disimpan ke dalam resep');
      setSelectedIngredientId('');
      setIngredientSearchQuery('');
      setShowIngredientSuggestions(false);
      setQuantityInput('');
      setSelectedUomId('');
      setNotesInput('');
      await loadData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal menyimpan komponen resep');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (recipeId: number, ingredientName: string) => {
    if (!window.confirm(`Hapus bahan baku "${ingredientName}" dari resep ini?`)) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const resolvedPropId =
        (propertyId && propertyId > 0 ? propertyId : null) ||
        (Number((product as any)?.property_id) > 0 ? Number((product as any).property_id) : null) ||
        1;
      await deleteRecipeIngredient(recipeId, resolvedPropId);
      setSuccessMsg(`Bahan baku "${ingredientName}" berhasil dihapus dari resep`);
      await loadData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal menghapus komponen resep');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full border border-stone-200 max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in duration-200">
        {/* Header Modal - Forest Green / Warm Ivory */}
        <div className="shrink-0 px-6 py-4 bg-[#1b4332] text-white flex items-center justify-between border-b border-[#2d6a4f]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#2d6a4f] flex items-center justify-center text-amber-300 font-bold text-lg shadow-inner">
              🥗
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-bold text-white tracking-wide">
                  Formula Resep &amp; Bill of Materials (BOM)
                </h3>
                <span className="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-emerald-900/60 text-emerald-200 border border-emerald-500/30">
                  MP-04C
                </span>
              </div>
              <p className="text-xs text-emerald-100/80 mt-0.5">
                Konfigurasi komposisi bahan baku untuk menu <strong className="text-amber-200">{product.name}</strong> ({product.item_code || `PRD-${product.id}`})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-emerald-200 hover:text-white p-1.5 rounded-lg hover:bg-emerald-800/60 transition-colors cursor-pointer"
            aria-label="Tutup modal resep"
          >
            ✕
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 bg-[#fbfbf8]">
          {/* Alerts */}
          {errorMsg && (
            <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-2">
                <span className="text-base">⚠️</span>
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="font-bold text-rose-700 hover:text-rose-900 ml-3"
              >
                ✕
              </button>
            </div>
          )}

          {successMsg && (
            <div className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-2">
                <span className="text-base">✅</span>
                <span>{successMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setSuccessMsg(null)}
                className="font-bold text-emerald-700 hover:text-emerald-900 ml-3"
              >
                ✕
              </button>
            </div>
          )}

          {/* Info Banner */}
          <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-amber-900 text-xs flex items-start gap-2.5">
            <span className="text-base shrink-0 mt-0.5">ℹ️</span>
            <div>
              <p className="font-semibold text-amber-950">Aturan Pengurangan Stok Otomatis</p>
              <p className="text-amber-800/90 mt-0.5">
                Setiap kali menu <strong>{product.name}</strong> terjual di kasir POS, sistem secara otomatis
                memotong stok seluruh bahan baku terdaftar di bawah ini dari lokasi kasir/outlet sesuai takaran per porsi.
              </p>
            </div>
          </div>

          {/* Real-time Food Cost & Margin Preview */}
          {foodCost && (
            <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-2xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold text-stone-700 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🍳</span> Analisis Food Cost &amp; Margin HPP Real-time
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    foodCost.classification === 'LOW_COST'
                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                      : foodCost.classification === 'HEALTHY'
                      ? 'bg-blue-100 text-blue-900 border border-blue-300'
                      : foodCost.classification === 'OVER_COST'
                      ? 'bg-rose-100 text-rose-900 border border-rose-300'
                      : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  {foodCost.classification_label}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2.5 bg-stone-50 rounded-lg border border-stone-200">
                  <span className="text-[10px] text-stone-500 font-medium block">Harga Jual</span>
                  <span className="text-xs font-bold text-stone-800">
                    Rp {Math.round(foodCost.selling_price).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-2.5 bg-emerald-50/70 rounded-lg border border-emerald-200">
                  <span className="text-[10px] text-emerald-700 font-medium block">Total HPP (BOM)</span>
                  <span className="text-xs font-bold text-emerald-900 font-mono">
                    Rp {Math.round(foodCost.hpp).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-2.5 bg-blue-50/70 rounded-lg border border-blue-200">
                  <span className="text-[10px] text-blue-700 font-medium block">Gross Profit</span>
                  <span className="text-xs font-bold text-blue-900 font-mono">
                    Rp {Math.round(foodCost.gross_profit).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="p-2.5 bg-amber-50/70 rounded-lg border border-amber-200">
                  <span className="text-[10px] text-amber-800 font-medium block">Food Cost %</span>
                  <span className="text-xs font-black text-amber-950">
                    {foodCost.food_cost_percentage}%
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Form Tambah Bahan Baku */}
          {canEdit && (
            <div className="bg-white p-4 sm:p-5 rounded-xl border border-stone-200 shadow-xs">
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-900 mb-3 flex items-center gap-1.5">
                <span>➕</span> Tambah / Perbarui Bahan Baku Formula
              </h4>
              <form onSubmit={handleAddIngredient} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  {/* Pilihan Bahan Baku (Autocomplete Search >= 3 huruf) */}
                  <div className="sm:col-span-5 relative">
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                      Bahan Baku * <span className="font-normal text-gray-400">(Ketik min. 3 huruf)</span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={ingredientSearchQuery}
                        onChange={(e) => {
                          const val = e.target.value;
                          setIngredientSearchQuery(val);
                          if (selectedIngredientId) {
                            setSelectedIngredientId('');
                          }
                          setShowIngredientSuggestions(val.trim().length >= 3);
                        }}
                        onFocus={() => {
                          if (ingredientSearchQuery.trim().length >= 3 && !selectedIngredientId) {
                            setShowIngredientSuggestions(true);
                          }
                        }}
                        placeholder="Ketik min. 3 huruf bahan baku (cth: kopi, susu)..."
                        disabled={saving || loading}
                        className={`w-full text-xs border rounded-lg pl-3 pr-14 py-2 text-gray-800 focus:ring-2 focus:ring-emerald-600 focus:bg-white ${
                          selectedIngredientId
                            ? 'bg-emerald-50/50 border-emerald-400 font-semibold text-emerald-950'
                            : 'bg-stone-50 border-stone-300'
                        }`}
                      />
                      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                        {ingredientSearchQuery && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedIngredientId('');
                              setIngredientSearchQuery('');
                              setShowIngredientSuggestions(false);
                            }}
                            title="Bersihkan pencarian"
                            className="p-1 text-gray-400 hover:text-gray-700 rounded cursor-pointer text-xs"
                          >
                            ✕
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowIngredientSuggestions((prev) => !prev)}
                          title="Tampilkan daftar bahan baku"
                          className="p-1 text-gray-500 hover:text-emerald-800 rounded cursor-pointer text-[11px]"
                        >
                          ▼
                        </button>
                      </div>
                    </div>

                    {showIngredientSuggestions && (
                      <div className="absolute z-40 left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white border border-stone-300 rounded-xl shadow-xl divide-y divide-stone-100">
                        {(() => {
                          const q = ingredientSearchQuery.trim().toLowerCase();
                          const filtered =
                            q.length >= 3
                              ? availableCandidates.filter(
                                  (c) =>
                                    c.name.toLowerCase().includes(q) ||
                                    (c.item_code && c.item_code.toLowerCase().includes(q))
                                )
                              : availableCandidates.slice(0, 40);

                          if (q.length > 0 && q.length < 3) {
                            return (
                              <div className="px-3 py-2.5 text-[11px] text-gray-400 text-center">
                                Ketik minimal 3 huruf untuk menampilkan rekomendasi bahan baku...
                              </div>
                            );
                          }

                          if (filtered.length === 0) {
                            return (
                              <div className="px-3 py-3 text-xs text-gray-400 text-center">
                                Tidak ditemukan bahan baku untuk &ldquo;{ingredientSearchQuery}&rdquo;
                              </div>
                            );
                          }

                          return filtered.slice(0, 50).map((c) => {
                            const unitBadge = c.canonical_base_unit_code || c.base_unit || 'UNIT';
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => handleIngredientChange(String(c.id))}
                                className="w-full text-left px-3 py-2 hover:bg-emerald-50 transition-colors flex items-center justify-between gap-2 cursor-pointer text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-gray-900 truncate">{c.name}</div>
                                  {c.item_code && (
                                    <div className="text-[10px] font-mono text-gray-500">
                                      {c.item_code}
                                    </div>
                                  )}
                                </div>
                                <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-bold text-[10px]">
                                  {unitBadge}
                                </span>
                              </button>
                            );
                          });
                        })()}
                      </div>
                    )}
                  </div>

                  {/* Kuantitas */}
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                      Kuantitas per Porsi *
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      placeholder="Contoh: 18 atau 150"
                      value={quantityInput}
                      onChange={(e) => setQuantityInput(e.target.value)}
                      required
                      disabled={saving || loading}
                      className="w-full text-xs bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-gray-800 focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                    />
                  </div>

                  {/* Satuan Ukur (UOM) */}
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                      Satuan Ukur (UOM)
                    </label>
                    <select
                      value={selectedUomId}
                      onChange={(e) => setSelectedUomId(e.target.value)}
                      disabled={saving || loading}
                      className="w-full text-xs bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-gray-800 focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                    >
                      <option value="">— Gunakan Satuan Baku —</option>
                      {uoms.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Live Info Konversi Satuan Master (Liter -> ML, Kg -> Gram) */}
                {(() => {
                  const chosen = candidates.find((c) => c.id === Number(selectedIngredientId));
                  if (!chosen) return null;
                  const masterUnit = chosen.canonical_base_unit_code || chosen.base_unit || 'UNIT';
                  const chosenUom = uoms.find((u) => u.id === Number(selectedUomId));
                  const recipeUnit = chosenUom?.code || masterUnit;
                  const qtyNum = parseFloat(quantityInput) || 0;
                  const factor = getLocalConversionFactor(recipeUnit, masterUnit);
                  if (factor !== null && Math.abs(factor - 1) > 0.000001) {
                    const converted = qtyNum > 0 ? Number((qtyNum * factor).toFixed(4)) : factor;
                    return (
                      <div className="px-3 py-2 rounded-lg bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-900 flex items-center justify-between">
                        <span>
                          🔄 <strong>Konversi Otomatis Aktif:</strong> Satuan Master{' '}
                          <strong>{chosen.name}</strong> adalah <strong>{masterUnit}</strong>.{' '}
                          {qtyNum > 0 ? (
                            <>
                              Takaran <strong>{qtyNum} {recipeUnit}</strong> otomatis memotong{' '}
                              <strong>{converted.toLocaleString('id-ID')} {masterUnit}</strong> dari stok gudang &amp; HPP.
                            </>
                          ) : (
                            <>
                              1 {masterUnit} = {(1 / factor).toLocaleString('id-ID')} {recipeUnit}.
                            </>
                          )}
                        </span>
                      </div>
                    );
                  }
                  return null;
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  {/* Catatan */}
                  <div className="sm:col-span-9">
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                      Catatan / Petunjuk Racikan (Opsional)
                    </label>
                    <input
                      type="text"
                      placeholder="Contoh: Biji kopi giling halus (fine grind), seduh espresso 30ml"
                      value={notesInput}
                      onChange={(e) => setNotesInput(e.target.value)}
                      disabled={saving || loading}
                      maxLength={255}
                      className="w-full text-xs bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-gray-800 focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                    />
                  </div>

                  {/* Tombol Simpan */}
                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={saving || loading || !selectedIngredientId || !quantityInput}
                      className="w-full py-2 px-3 rounded-lg text-xs font-semibold text-white bg-[#1b4332] hover:bg-[#2d6a4f] active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                    >
                      {saving ? (
                        <span>Menyimpan...</span>
                      ) : (
                        <>
                          <span>💾</span> Simpan Bahan
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}

          {/* Daftar Komposisi Resep */}
          <div className="bg-white rounded-xl border border-stone-200 overflow-hidden shadow-xs">
            <div className="px-4 py-3 bg-stone-100/70 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center flex-wrap gap-2">
                <span className="font-bold text-xs uppercase tracking-wider text-gray-700">
                  Daftar Bahan Baku Formula ({ingredients.length})
                </span>
                {isRecipeActive ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Resep Aktif (Potong Stok Bahan)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    Resep Nonaktif (Bypass Pemotongan)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                {canEdit && (
                  <div
                    onClick={() => {
                      if (!togglingRecipe && !loading) {
                        void handleToggleRecipeStatus();
                      }
                    }}
                    title={
                      isRecipeActive
                        ? 'Klik untuk menonaktifkan formula resep (tidak memotong bahan saat terjual di POS)'
                        : 'Klik untuk mengaktifkan kembali formula resep (memotong bahan saat terjual di POS)'
                    }
                    className="flex items-center gap-2 pr-3 border-r border-stone-300 cursor-pointer select-none group"
                  >
                    <span className="text-[11px] font-medium text-stone-600 group-hover:text-stone-900 cursor-pointer">
                      Gunakan Resep:
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isRecipeActive}
                      disabled={togglingRecipe || loading}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleRecipeStatus();
                      }}
                      className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                        isRecipeActive ? 'bg-emerald-600' : 'bg-stone-300'
                      } ${togglingRecipe ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                          isRecipeActive ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                    <span
                      className={`text-[11px] font-bold min-w-8 cursor-pointer ${
                        isRecipeActive ? 'text-emerald-700' : 'text-stone-500'
                      }`}
                    >
                      {togglingRecipe ? '...' : isRecipeActive ? 'ON' : 'OFF'}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={loadData}
                  disabled={loading}
                  className="text-xs text-emerald-800 hover:text-emerald-950 font-medium cursor-pointer"
                >
                  🔄 Refresh
                </button>
              </div>
            </div>

            {/* Banner peringatan jika resep dimatikan (OFF) */}
            {!isRecipeActive && ingredients.length > 0 && (
              <div className="px-4 py-2.5 bg-amber-50/90 border-b border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <span className="text-amber-600 text-sm mt-0.5">⚠️</span>
                <div className="leading-relaxed">
                  <p className="font-semibold text-amber-900">
                    Formula Resep Sedang Dinonaktifkan (Mode OFF)
                  </p>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Saat produk ini terjual di kasir POS, sistem <strong>tidak akan memotong</strong> bahan baku di bawah ini. Semua daftar racikan formula tetap tersimpan utuh dan dapat Anda aktifkan kembali kapan saja dengan menekan tombol toggle di atas.
                  </p>
                </div>
              </div>
            )}

            {loading ? (
              <div className="py-12 text-center text-xs text-gray-500 flex flex-col items-center justify-center gap-2">
                <div className="w-5 h-5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                <span>Memuat data resep produk...</span>
              </div>
            ) : ingredients.length === 0 ? (
              <div className="py-12 px-4 text-center">
                <div className="w-12 h-12 rounded-full bg-stone-100 text-stone-400 flex items-center justify-center mx-auto text-xl mb-2">
                  🥣
                </div>
                <p className="text-xs font-semibold text-gray-700">Belum Ada Formula Resep</p>
                <p className="text-[11px] text-gray-400 mt-1 max-w-sm mx-auto">
                  Menu ini saat ini tidak memiliki formula bahan baku (BOM). Jika menu ini terjual, stok produk jadi atau ritel akan dipotong langsung jika pelacakan stok diaktifkan.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-stone-50 border-b border-stone-200 text-stone-600 font-semibold uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Kode / SKU</th>
                      <th className="py-2.5 px-3">Nama Bahan Baku</th>
                      <th className="py-2.5 px-3 text-right">Kebutuhan / Porsi</th>
                      <th className="py-2.5 px-3">Satuan (UOM) &amp; Konversi</th>
                      <th className="py-2.5 px-3 text-right">Est. HPP / Porsi</th>
                      <th className="py-2.5 px-3">Catatan Racikan</th>
                      {canEdit && <th className="py-2.5 px-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {ingredients.map((ing, idx) => {
                      const fcIng = foodCost?.ingredients?.find(
                        (f) => f.recipe_id === ing.id || f.ingredient_id === ing.ingredient_product_id
                      );
                      const recipeUnitCode = ing.uom_code || ing.ingredient_base_unit || 'UNIT';
                      const masterUnitCode =
                        (ing as any).ingredient_canonical_unit ||
                        ing.ingredient_base_unit ||
                        recipeUnitCode;
                      const qtyNum = parseFloat(ing.quantity) || 0;
                      const factor = getLocalConversionFactor(recipeUnitCode, masterUnitCode);
                      const isConverted = factor !== null && Math.abs(factor - 1) > 0.000001;
                      const convertedQty = isConverted
                        ? Number((qtyNum * factor!).toFixed(4))
                        : qtyNum;

                      return (
                        <tr key={ing.id} className="hover:bg-emerald-50/30 transition-colors">
                          <td className="py-2.5 px-3 text-gray-400 font-mono text-[11px]">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-medium text-gray-600 text-[11px]">
                            {ing.ingredient_item_code || `RAW-${ing.ingredient_product_id}`}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-gray-900">
                            <div>{ing.ingredient_name}</div>
                            <div className="text-[10px] text-gray-400 font-normal">
                              Satuan Master: {masterUnitCode}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-800">
                            {qtyNum.toLocaleString('id-ID', {
                              minimumFractionDigits: 0,
                              maximumFractionDigits: 4,
                            })}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              {recipeUnitCode}
                            </span>
                            {isConverted && (
                              <div className="text-[10px] text-emerald-700 font-medium mt-0.5">
                                Potong stok: {convertedQty.toLocaleString('id-ID')} {masterUnitCode}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-stone-800">
                            {fcIng ? `Rp ${Math.round(fcIng.subtotal_cost).toLocaleString('id-ID')}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-gray-500 italic text-[11px]">
                            {ing.notes || '—'}
                          </td>
                          {canEdit && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                              <button
                                type="button"
                                onClick={() => handleEditRow(ing)}
                                disabled={saving}
                                className="text-xs text-emerald-700 hover:text-emerald-900 font-semibold px-2 py-1 rounded hover:bg-emerald-50 transition-colors cursor-pointer"
                                title="Edit takaran atau satuan bahan baku ini"
                              >
                                ✏️ Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(ing.id, ing.ingredient_name)}
                                disabled={saving}
                                className="text-xs text-rose-600 hover:text-rose-800 font-semibold px-2 py-1 rounded hover:bg-rose-50 transition-colors cursor-pointer"
                                title="Hapus bahan baku dari resep"
                              >
                                🗑️ Hapus
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 px-6 py-3.5 bg-stone-100/90 border-t border-stone-200 flex items-center justify-between">
          <div className="text-[11px] text-stone-500">
            Total Bahan: <strong className="text-gray-800">{ingredients.length} item</strong>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50 transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};

export default ProductRecipeModal;
