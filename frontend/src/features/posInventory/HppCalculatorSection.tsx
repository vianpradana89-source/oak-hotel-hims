import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Calculator,
  Sparkles,
  Image as ImageIcon,
  Trash2,
  Plus,
  RefreshCw,
  Download,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Search,
  MapPin,
  UtensilsCrossed,
  Package,
  Flame,
  ExternalLink,
  Copy,
  Save,
  History,
  Sliders,
  Target,
  BarChart3,
  X,
  ChefHat,
  ArrowRight,
} from 'lucide-react';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

export interface HppIngredientRow {
  id: string;
  product_id?: number | null;
  name: string;
  usage_qty: string;
  usage_unit: string;
  purchase_price: string;
  purchase_qty: string;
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
  dismissed_similar?: boolean;
}

export interface HppFixedCostRow {
  id: string;
  name: string;
  monthly_amount: string;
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
  sources: Array<{
    source_name: string;
    price: number;
    badge?: 'Termurah' | 'Referensi' | 'Gudang Hotel' | null;
    url?: string | null;
  }>;
  hotel_last_cost?: number | null;
  source_origin?: 'COMMODITY' | 'MASTER_PRODUCT';
  product_id?: number | null;
  product_type?: 'RAW_MATERIAL' | 'SEMI_FINISHED' | 'FINISHED_GOOD' | null;
  item_code?: string | null;
}

interface CatalogProductCandidate {
  id: number;
  name: string;
  item_code?: string | null;
  category_name?: string | null;
  product_type?: string | null;
  base_unit?: string | null;
  canonical_base_unit_code?: string | null;
  price?: number | null;
  cost_price?: number | null;
  last_cost?: number | null;
  average_cost?: number | null;
}

interface StockLocationOption {
  id: number;
  code: string;
  name: string;
  location_type: string;
  is_active: boolean;
}

const CLIENT_INGREDIENT_STOPWORDS = new Set([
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

function extractClientTokens(rawName: string): string[] {
  return String(rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !CLIENT_INGREDIENT_STOPWORDS.has(w));
}

function findClientMasterMatch(
  rawIngName: string,
  catalogProducts: CatalogProductCandidate[]
): {
  matchType: 'EXACT' | 'SIMILAR' | 'NEW';
  item: CatalogProductCandidate | null;
} {
  const ingLower = String(rawIngName || '').trim().toLowerCase();
  if (!ingLower) return { matchType: 'NEW', item: null };

  const rawMaterials = catalogProducts.filter((cp) =>
    ['RAW_MATERIAL', 'SEMI_FINISHED'].includes(String(cp.product_type || ''))
  );

  const exact = rawMaterials.find(
    (cp) => String(cp.name || '').trim().toLowerCase() === ingLower
  );
  if (exact) {
    return { matchType: 'EXACT', item: exact };
  }

  const ingTokens = extractClientTokens(ingLower);
  if (ingTokens.length === 0) return { matchType: 'NEW', item: null };

  let bestSimilar: CatalogProductCandidate | null = null;
  let bestScore = 0;

  for (const cp of rawMaterials) {
    const sLower = String(cp.name || '').trim().toLowerCase();
    if (!sLower) continue;
    const sTokens = extractClientTokens(sLower);
    if (sTokens.length === 0) continue;

    if (
      (sLower.length >= 4 && ingLower.startsWith(sLower + ' ')) ||
      (ingLower.length >= 4 && sLower.startsWith(ingLower + ' '))
    ) {
      const score = Math.min(sLower.length, ingLower.length) + 20;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = cp;
      }
      continue;
    }

    if (ingTokens.join(' ') === sTokens.join(' ')) {
      const score = 30;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = cp;
      }
      continue;
    }

    if (sTokens.length === 1 && sTokens[0].length >= 4 && ingTokens.includes(sTokens[0])) {
      const score = 15 + sTokens[0].length;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = cp;
      }
    } else if (ingTokens.length === 1 && ingTokens[0].length >= 4 && sTokens.includes(ingTokens[0])) {
      const score = 15 + ingTokens[0].length;
      if (score > bestScore) {
        bestScore = score;
        bestSimilar = cp;
      }
    } else if (ingTokens[0] === sTokens[0] && ingTokens[0].length >= 5) {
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
          bestSimilar = cp;
        }
      }
    }
  }

  if (bestSimilar) {
    return { matchType: 'SIMILAR', item: bestSimilar };
  }
  return { matchType: 'NEW', item: null };
}

interface Props {
  propertyId: number;
  onSavedToCatalog?: () => void;
}

const USAGE_UNITS = ['gram', 'kg', 'ml', 'liter', 'butir', 'pcs', 'sdm', 'sdt', 'lembar', 'ikat', 'porsi'];
const PURCHASE_UNITS = ['kg', 'gram', 'liter', 'ml', 'butir', 'pcs', 'ikat', 'pack', 'bungkus', 'porsi'];

function formatIDR(val: number | string | null | undefined): string {
  const n = Math.round(Number(val) || 0);
  return 'Rp ' + n.toLocaleString('id-ID');
}

function computeClientIngredientRow(row: HppIngredientRow): {
  subtotal: number;
  unit_error: boolean;
  unit_note: string | null;
} {
  const uQty = Math.max(0, parseFloat(String(row.usage_qty)) || 0);
  const pPrice = Math.max(0, parseFloat(String(row.purchase_price)) || 0);
  const pQty = Math.max(0.0001, parseFloat(String(row.purchase_qty)) || 1);
  const uUnit = String(row.usage_unit || 'gram').toLowerCase().trim();
  const pUnit = String(row.purchase_unit || 'kg').toLowerCase().trim();

  if (uQty === 0 || pPrice === 0) {
    return { subtotal: 0, unit_error: false, unit_note: row.unit_note || null };
  }

  const weightUnits: Record<string, number> = { gram: 1, gr: 1, g: 1, kg: 1000, ons: 100 };
  const volumeUnits: Record<string, number> = { ml: 1, liter: 1000, l: 1000, sdm: 15, sdt: 5 };
  const countUnits: Record<string, number> = {
    butir: 1,
    pcs: 1,
    lembar: 1,
    ikat: 1,
    pack: 1,
    bungkus: 1,
    porsi: 1,
  };

  if (uUnit === pUnit) {
    return { subtotal: Math.round((uQty / pQty) * pPrice), unit_error: false, unit_note: null };
  }
  if (weightUnits[uUnit] && weightUnits[pUnit]) {
    const sub = Math.round(((uQty * weightUnits[uUnit]) / (pQty * weightUnits[pUnit])) * pPrice);
    return { subtotal: sub, unit_error: false, unit_note: null };
  }
  if (volumeUnits[uUnit] && volumeUnits[pUnit]) {
    const sub = Math.round(((uQty * volumeUnits[uUnit]) / (pQty * volumeUnits[pUnit])) * pPrice);
    return { subtotal: sub, unit_error: false, unit_note: null };
  }
  if ((volumeUnits[uUnit] && weightUnits[pUnit]) || (weightUnits[uUnit] && volumeUnits[pUnit])) {
    const uBase = uQty * (volumeUnits[uUnit] || weightUnits[uUnit] || 1);
    const pBase = pQty * (weightUnits[pUnit] || volumeUnits[pUnit] || 1000);
    return {
      subtotal: Math.round((uBase / pBase) * pPrice),
      unit_error: false,
      unit_note: 'Satuan pakai diubah dari ml ke gram (anggap 1 ml ≈ 1 gram) — sesuaikan kalau perlu.',
    };
  }
  if (countUnits[uUnit] && countUnits[pUnit]) {
    return { subtotal: Math.round((uQty / pQty) * pPrice), unit_error: false, unit_note: null };
  }

  return {
    subtotal: 0,
    unit_error: true,
    unit_note: `Satuan pakai "${uUnit}" tidak bisa dihitung dari "${pUnit}". Isi beli per ${uUnit}, mis. beli 30 ${uUnit}.`,
  };
}

export default function HppCalculatorSection({ propertyId, onSavedToCatalog }: Props) {
  const [activeMode, setActiveMode] = useState<'FNB' | 'MARKET'>('FNB');
  const [worksheetName, setWorksheetName] = useState<string>('OAK Lawang');
  const [savedWorksheets, setSavedWorksheets] = useState<any[]>([]);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);

  // Catalog items for autocomplete / master product lookup
  const [catalogProducts, setCatalogProducts] = useState<CatalogProductCandidate[]>([]);
  const [showPickProductModal, setShowPickProductModal] = useState<boolean>(false);
  const [pickProductSearch, setPickProductSearch] = useState<string>('');
  const [showSemiFinishedModal, setShowSemiFinishedModal] = useState<boolean>(false);
  const [masterItemSearch, setMasterItemSearch] = useState<string>('');
  const [masterItemTypeFilter, setMasterItemTypeFilter] = useState<
    'ALL' | 'RAW_MATERIAL' | 'SEMI_FINISHED' | 'FINISHED_GOOD'
  >('ALL');

  // Input Data (Left Panel - F&B Mode)
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [productName, setProductName] = useState<string>('');
  const [categoryName, setCategoryName] = useState<string>('');
  const [outputType, setOutputType] = useState<'FINISHED_GOOD' | 'SEMI_FINISHED'>('FINISHED_GOOD');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const [aiAnalyzing, setAiAnalyzing] = useState<boolean>(false);
  const [aiToastApplied, setAiToastApplied] = useState<boolean>(false);
  const [aiEngineLabel, setAiEngineLabel] = useState<string>('');
  const [productNameFromAi, setProductNameFromAi] = useState<boolean>(false);
  const [imageAnalyzedForProduct, setImageAnalyzedForProduct] = useState<string | null>(null);
  const [unitWarningToastCount, setUnitWarningToastCount] = useState<number>(0);

  const [calcMode, setCalcMode] = useState<'PER_PCS' | 'PER_BATCH'>('PER_PCS');
  const [batchYield, setBatchYield] = useState<string>('1');

  const [variableRows, setVariableRows] = useState<HppIngredientRow[]>([
    {
      id: 'init-1',
      name: '',
      usage_qty: '0',
      usage_unit: 'gram',
      purchase_price: '0',
      purchase_qty: '1',
      purchase_unit: 'kg',
      subtotal: 0,
    },
  ]);

  // Fixed Cost Allocation
  const [fixedAllocationMode, setFixedAllocationMode] = useState<'EQUAL_SPLIT' | 'PRODUCT_ONLY'>('PRODUCT_ONLY');
  const [monthlyTargetUnits, setMonthlyTargetUnits] = useState<string>('1000');
  const [fixedCostRows, setFixedCostRows] = useState<HppFixedCostRow[]>([
    { id: 'fc-1', name: 'sewa tempat / gas dapur', monthly_amount: '2000000' },
    { id: 'fc-2', name: 'gaji karyawan', monthly_amount: '3000000' },
  ]);

  // Right Panel Results State
  const [hasCalculated, setHasCalculated] = useState<boolean>(false);
  const [sellingPriceInput, setSellingPriceInput] = useState<string>('');
  const [sensitivityPct, setSensitivityPct] = useState<number>(25);
  const [showAiPriceTiers, setShowAiPriceTiers] = useState<boolean>(false);
  const [projectionTab, setProjectionTab] = useState<'TARGET_PROFIT' | 'EST_SOLD'>('TARGET_PROFIT');
  const [targetMonthlyProfitInput, setTargetMonthlyProfitInput] = useState<string>('5000000');
  const [estDailySoldInput, setEstDailySoldInput] = useState<string>('20');
  const [openDaysPerMonth, setOpenDaysPerMonth] = useState<string>('30');
  const [bepViewMode, setBepViewMode] = useState<'CHART' | 'TABLE'>('CHART');
  const [savingCatalog, setSavingCatalog] = useState<boolean>(false);
  const savingCatalogLockRef = useRef<boolean>(false);
  const [saveSuccessBanner, setSaveSuccessBanner] = useState<string | null>(null);
  const [warehouseLocations, setWarehouseLocations] = useState<StockLocationOption[]>([]);
  const [targetLocationId, setTargetLocationId] = useState<string>('');

  // Market Price LIVE State (Video 3)
  const [marketRegion, setMarketRegion] = useState<'JAWA' | 'NASIONAL'>('JAWA');
  const [marketCategoryFilter, setMarketCategoryFilter] = useState<string>('ALL');
  const [marketSearch, setMarketSearch] = useState<string>('');
  const [marketItems, setMarketItems] = useState<MarketPriceCommodity[]>([]);
  const [marketSyncDate, setMarketSyncDate] = useState<string>('');
  const [marketLoading, setMarketLoading] = useState<boolean>(false);
  const [marketSyncing, setMarketSyncing] = useState<boolean>(false);
  const [marketSyncBanner, setMarketSyncBanner] = useState<string | null>(null);
  const [selectedCommodity, setSelectedCommodity] = useState<MarketPriceCommodity | null>(null);
  const [impactSelectedWorksheetId, setImpactSelectedWorksheetId] = useState<string>('MANUAL');
  const [impactManualHpp, setImpactManualHpp] = useState<string>('');
  const [deletingWorksheetId, setDeletingWorksheetId] = useState<number | null>(null);

  // Load catalog products, worksheets & active warehouse locations
  const loadCatalogAndWorksheets = useCallback(async () => {
    try {
      const [menuRes, wsRes, locRes] = await Promise.all([
        authenticatedFetch(`/api/pos/menu?property_id=${propertyId}&status=active&scope=master`),
        authenticatedFetch(`/api/pos/hpp-calculator/worksheets?property_id=${propertyId}`),
        authenticatedFetch(`/api/pos/stock-locations?property_id=${propertyId}`),
      ]);
      const menuJson = await menuRes.json().catch(() => null);
      if (Array.isArray(menuJson?.data?.items)) {
        setCatalogProducts(menuJson.data.items);
      }
      const wsJson = await wsRes.json().catch(() => null);
      if (Array.isArray(wsJson?.items)) {
        setSavedWorksheets(wsJson.items);
      }
      const locJson = await locRes.json().catch(() => null);
      const rawLocs: StockLocationOption[] = Array.isArray(locJson?.data?.locations)
        ? locJson.data.locations
        : Array.isArray(locJson?.data?.items)
        ? locJson.data.items
        : Array.isArray(locJson?.locations)
        ? locJson.locations
        : Array.isArray(locJson?.items)
        ? locJson.items
        : [];
      const validLocs = rawLocs.filter(
        (l) => l.is_active !== false && l.location_type !== 'ROOM_MINIBAR'
      );
      setWarehouseLocations(validLocs);
      setTargetLocationId((prev) => {
        if (prev && validLocs.some((l) => String(l.id) === prev)) return prev;
        const kch =
          validLocs.find(
            (l) =>
              String(l.code || '').toUpperCase() === 'KCH' ||
              String(l.location_type || '').toUpperCase() === 'KITCHEN'
          ) ||
          validLocs.find((l) => String(l.location_type || '').toUpperCase() === 'WAREHOUSE') ||
          validLocs[0];
        return kch ? String(kch.id) : '';
      });
    } catch {
      // ignore
    }
  }, [propertyId]);

  const loadMarketPrices = useCallback(async () => {
    try {
      setMarketLoading(true);
      const qs = new URLSearchParams({
        property_id: String(propertyId || 1),
        region: marketRegion,
      });
      const res = await authenticatedFetch(`/api/pos/hpp-calculator/market-prices?${qs.toString()}`);
      const json = await res.json();
      if (Array.isArray(json.items)) {
        setMarketItems(json.items);
        setMarketSyncDate(json.last_sync_date || new Date().toISOString().slice(0, 10));
        if (!selectedCommodity && json.items.length > 0) {
          setSelectedCommodity(json.items[0]);
        }
      }
    } catch {
      // ignore
    } finally {
      setMarketLoading(false);
    }
  }, [propertyId, marketRegion, selectedCommodity]);

  const handleSyncMarketPrices = async (targetCommodityId?: string) => {
    try {
      setMarketSyncing(true);
      setMarketSyncBanner(null);
      const res = await authenticatedFetch('/api/pos/hpp-calculator/market-prices/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId || 1,
          region: marketRegion,
          commodity_id: targetCommodityId || undefined,
        }),
      });
      const json = await res.json();
      if (Array.isArray(json.items)) {
        setMarketItems(json.items);
        setMarketSyncDate(json.last_sync_date || new Date().toISOString().slice(0, 10));
        if (selectedCommodity) {
          const updatedSelected = json.items.find((it: MarketPriceCommodity) => it.id === selectedCommodity.id);
          if (updatedSelected) setSelectedCommodity(updatedSelected);
        } else if (json.items.length > 0) {
          setSelectedCommodity(json.items[0]);
        }
        setMarketSyncBanner(
          `Harga pasar berhasil diperbarui (${json.items.length} item: Komoditas Pasar & Master Produk • ${
            json.ai_synced ? 'Sinkronisasi AI Live + SP2KP/PIHPS/Tokopedia/Shopee' : 'Indeks Pasar + Gudang Hotel'
          }).`
        );
      }
    } catch {
      // ignore
    } finally {
      setMarketSyncing(false);
    }
  };

  const handleDeleteWorksheet = async (id: number) => {
    try {
      setDeletingWorksheetId(id);
      const res = await authenticatedFetch(
        `/api/pos/hpp-calculator/worksheets/${id}?property_id=${propertyId}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        setSavedWorksheets((prev) => prev.filter((w) => Number(w.id) !== Number(id)));
      } else {
        alert('Gagal menghapus riwayat perhitungan HPP.');
      }
    } catch {
      alert('Gagal menghapus riwayat perhitungan HPP.');
    } finally {
      setDeletingWorksheetId(null);
    }
  };

  useEffect(() => {
    void loadCatalogAndWorksheets();
    void loadMarketPrices();
  }, [loadCatalogAndWorksheets, loadMarketPrices]);

  // Computed Variable Rows with Subtotals & Unit Warnings
  const computedVariableRows = useMemo(() => {
    return variableRows.map((row) => {
      const res = computeClientIngredientRow(row);
      return {
        ...row,
        subtotal: res.subtotal,
        unit_error: res.unit_error,
        unit_note: res.unit_note ?? row.unit_note ?? null,
      };
    });
  }, [variableRows]);

  const unitErrorCount = useMemo(
    () => computedVariableRows.filter((r) => r.unit_error).length,
    [computedVariableRows]
  );

  const totalBatchVariableCost = useMemo(
    () => computedVariableRows.reduce((acc, r) => acc + (r.unit_error ? 0 : r.subtotal), 0),
    [computedVariableRows]
  );

  const effectiveYield = useMemo(() => {
    if (calcMode === 'PER_PCS') return 1;
    return Math.max(1, parseFloat(batchYield) || 1);
  }, [calcMode, batchYield]);

  const variableCostPerUnit = useMemo(
    () => Math.round(totalBatchVariableCost / effectiveYield),
    [totalBatchVariableCost, effectiveYield]
  );

  const totalMonthlyFixedCost = useMemo(
    () =>
      fixedCostRows.reduce((acc, r) => acc + Math.max(0, parseFloat(String(r.monthly_amount)) || 0), 0),
    [fixedCostRows]
  );

  const targetUnitsNum = useMemo(
    () => Math.max(1, parseInt(monthlyTargetUnits, 10) || 1000),
    [monthlyTargetUnits]
  );

  const fixedCostPerUnit = useMemo(() => {
    const divisor =
      fixedAllocationMode === 'EQUAL_SPLIT'
        ? targetUnitsNum * Math.max(1, savedWorksheets.length || 1)
        : targetUnitsNum;
    return Math.round(totalMonthlyFixedCost / Math.max(1, divisor));
  }, [totalMonthlyFixedCost, targetUnitsNum, fixedAllocationMode, savedWorksheets.length]);

  const totalHppPerProduct = variableCostPerUnit + fixedCostPerUnit;

  const variableSharePct =
    totalHppPerProduct > 0 ? Math.round((variableCostPerUnit / totalHppPerProduct) * 100) : 100;
  const fixedSharePct = Math.max(0, 100 - variableSharePct);

  // Quick Margin Prices (Margin 30%, 40%, 50% -> Harga Jual = HPP / (1 - Margin))
  const margin30Price = useMemo(
    () => Math.ceil(totalHppPerProduct / 0.7 / 100) * 100,
    [totalHppPerProduct]
  );
  const margin40Price = useMemo(
    () => Math.ceil(totalHppPerProduct / 0.6 / 100) * 100,
    [totalHppPerProduct]
  );
  const margin50Price = useMemo(
    () => Math.ceil(totalHppPerProduct / 0.5 / 100) * 100,
    [totalHppPerProduct]
  );

  const currentSellingPrice = Math.max(0, parseFloat(sellingPriceInput) || 0);
  const profitPerProduct = currentSellingPrice - totalHppPerProduct;
  const currentMarginPct =
    currentSellingPrice > 0
      ? Math.round(((currentSellingPrice - totalHppPerProduct) / currentSellingPrice) * 1000) / 10
      : 0;

  // Sensitivity Analysis (+X% raw material cost)
  const sensitivityDeltaCost = Math.round(variableCostPerUnit * (sensitivityPct / 100));
  const sensitivityNewHpp = totalHppPerProduct + sensitivityDeltaCost;
  const sensitivityHppIncreasePct =
    totalHppPerProduct > 0
      ? Math.round((sensitivityDeltaCost / totalHppPerProduct) * 1000) / 10
      : 0;
  const sensitivityNewMarginPct =
    currentSellingPrice > 0
      ? Math.round(((currentSellingPrice - sensitivityNewHpp) / currentSellingPrice) * 1000) / 10
      : null;

  // BEP & Monthly Profit Projection
  const contributionMarginPerUnit = Math.max(1, currentSellingPrice - variableCostPerUnit);
  const bepUnitsPerMonth =
    currentSellingPrice > variableCostPerUnit
      ? Math.ceil(totalMonthlyFixedCost / contributionMarginPerUnit)
      : 0;
  const daysOpen = Math.max(1, parseInt(openDaysPerMonth, 10) || 30);
  const bepUnitsPerDay = Math.ceil(bepUnitsPerMonth / daysOpen);

  const targetMonthlyProfit = Math.max(0, parseFloat(targetMonthlyProfitInput) || 0);
  const requiredUnitsForTargetProfit =
    currentSellingPrice > variableCostPerUnit
      ? Math.ceil((totalMonthlyFixedCost + targetMonthlyProfit) / contributionMarginPerUnit)
      : targetUnitsNum;
  const requiredUnitsPerDay = Math.ceil(requiredUnitsForTargetProfit / daysOpen);

  const estDailyUnits = Math.max(1, parseInt(estDailySoldInput, 10) || 20);
  const projectedMonthlyUnits =
    projectionTab === 'TARGET_PROFIT' ? requiredUnitsForTargetProfit : estDailyUnits * daysOpen;
  const projectedMonthlyRevenue = projectedMonthlyUnits * currentSellingPrice;
  const projectedMonthlyVarCost = projectedMonthlyUnits * variableCostPerUnit;
  const projectedMonthlyNetProfit =
    projectedMonthlyRevenue - projectedMonthlyVarCost - totalMonthlyFixedCost;

  // Online Delivery Auto Markup (20% commission)
  const onlineCommissionMarkupPrice =
    currentSellingPrice > 0 ? Math.ceil(currentSellingPrice / 0.8 / 500) * 500 : 0;

  // Handlers
  const handleSelectImage = (file: File | null | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setImagePreviewUrl(dataUrl);
      setImageBase64(dataUrl);
      setImageAnalyzedForProduct(null);
      if (productNameFromAi) {
        setProductName('');
        setCategoryName('');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeWithAi = async () => {
    const trimmedName = productName.trim();
    if (!trimmedName && !imageBase64) {
      alert('Silakan ketik Nama Produk atau pilih Gambar Produk terlebih dahulu.');
      return;
    }
    try {
      setAiAnalyzing(true);
      setAiToastApplied(false);
      // If the user manually changed the product name away from the previously analyzed photo's dish,
      // analyze the newly typed product name directly so old photo does not override the new dish name.
      const isNameChangedFromPhoto =
        Boolean(trimmedName) &&
        Boolean(imageAnalyzedForProduct) &&
        trimmedName.toUpperCase() !== imageAnalyzedForProduct!.toUpperCase();
      const effectiveImageBase64 = isNameChangedFromPhoto ? null : imageBase64;
      if (isNameChangedFromPhoto) {
        setImagePreviewUrl(null);
        setImageBase64(null);
        setImageAnalyzedForProduct(null);
        if (imageInputRef.current) imageInputRef.current.value = '';
      }

      const res = await authenticatedFetch('/api/pos/hpp-calculator/ai-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          product_name: trimmedName,
          category_name: categoryName.trim(),
          output_type: outputType,
          image_base64: effectiveImageBase64,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        throw new Error(json.message || 'Gagal menganalisis HPP dengan AI');
      }
      const detectedName = String(json.product_name || trimmedName || '').trim();
      if (detectedName) {
        setProductName(detectedName);
        if (!trimmedName) {
          setProductNameFromAi(true);
        }
      }
      if (json.category_name) {
        setCategoryName(json.category_name);
      }
      if (effectiveImageBase64 && detectedName) {
        setImageAnalyzedForProduct(detectedName);
      }
      setAiEngineLabel(
        json.ai_engine === 'GEMINI_VISION'
          ? 'Gemini Vision AI'
          : json.ai_engine === 'GEMINI_TEXT'
          ? 'Gemini AI'
          : 'AI Resep F&B'
      );
      if (Array.isArray(json.ingredients) && json.ingredients.length > 0) {
        const mapped: HppIngredientRow[] = json.ingredients.map((ing: any, idx: number) => ({
          id: `ai-${Date.now()}-${idx}`,
          product_id: ing.product_id || null,
          name: String(ing.name || '').toUpperCase(),
          usage_qty: String(ing.usage_qty ?? 0),
          usage_unit: String(ing.usage_unit || 'gram'),
          purchase_price: String(ing.purchase_price ?? 0),
          purchase_qty: String(ing.purchase_qty ?? 1),
          purchase_unit: String(ing.purchase_unit || 'kg'),
          subtotal: Number(ing.subtotal || 0),
          unit_error: Boolean(ing.unit_error),
          unit_note: ing.unit_note || null,
          source_badge: ing.source_badge || 'Harga Pasar AI',
          master_match_type: ing.master_match_type || undefined,
          matched_master_id: ing.matched_master_id || null,
          matched_master_name: ing.matched_master_name ? String(ing.matched_master_name).toUpperCase() : null,
          matched_master_code: ing.matched_master_code || null,
          matched_master_cost: ing.matched_master_cost || null,
          matched_master_unit: ing.matched_master_unit || null,
          dismissed_similar: false,
        }));
        setVariableRows(mapped);
        const warnCnt = mapped.filter((m) => m.unit_error || m.unit_note).length;
        setUnitWarningToastCount(warnCnt);
        setAiToastApplied(true);
        setHasCalculated(true);
      }
    } catch (err: any) {
      alert(err?.message || 'Gagal menganalisis dengan AI');
    } finally {
      setAiAnalyzing(false);
    }
  };

  const handleUpdateIngredient = (id: string, patch: Partial<HppIngredientRow>) => {
    setVariableRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...patch, unit_note: undefined } : r))
    );
  };

  const handleAddIngredientRow = () => {
    setVariableRows((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}-${prev.length}`,
        name: '',
        usage_qty: '0',
        usage_unit: 'gram',
        purchase_price: '0',
        purchase_qty: '1',
        purchase_unit: 'kg',
        subtotal: 0,
      },
    ]);
  };

  const handleRemoveIngredientRow = (id: string) => {
    setVariableRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
  };

  const handleSaveToCatalog = async () => {
    if (savingCatalogLockRef.current || savingCatalog) return;
    if (!productName.trim()) {
      alert('Nama Produk wajib diisi sebelum menyimpan ke Katalog Produk.');
      return;
    }

    // Check if any ingredient has an unresolved SIMILAR match in Master Bahan Baku
    const unresolvedSimilars = computedVariableRows
      .filter((r) => r.name.trim() && !r.dismissed_similar)
      .map((r) => {
        const m = findClientMasterMatch(r.name, catalogProducts);
        if (m.matchType === 'SIMILAR' && m.item) {
          return { row: r, master: m.item };
        }
        if (r.master_match_type === 'SIMILAR' && r.matched_master_id && r.matched_master_name) {
          return {
            row: r,
            master: {
              id: r.matched_master_id,
              name: r.matched_master_name,
              item_code: r.matched_master_code,
            } as CatalogProductCandidate,
          };
        }
        return null;
      })
      .filter((x): x is { row: (typeof computedVariableRows)[0]; master: CatalogProductCandidate } => Boolean(x));

    let rowsToSave = computedVariableRows;
    if (unresolvedSimilars.length > 0) {
      const listText = unresolvedSimilars
        .map((s) => `• "${s.row.name}" → mirip dengan Master "${s.master.name}"`)
        .join('\n');
      const useExisting = window.confirm(
        `Ditemukan ${unresolvedSimilars.length} bahan baku yang mirip dengan data yang sudah ada di Master Produk:\n\n${listText}\n\nKlik OK untuk otomatis menggunakan bahan yang sudah ada di Master (agar tidak membuat item ganda di gudang).\nKlik Cancel jika ingin tetap membuat item bahan baku baru secara terpisah.`
      );
      if (useExisting) {
        const simMap = new Map(unresolvedSimilars.map((s) => [s.row.id, s.master]));
        rowsToSave = computedVariableRows.map((r) => {
          const matchedMaster = simMap.get(r.id);
          if (!matchedMaster) return r;
          return {
            ...r,
            product_id: matchedMaster.id,
            name: String(matchedMaster.name || '').toUpperCase(),
            master_match_type: 'EXACT',
          };
        });
        setVariableRows((prev) =>
          prev.map((r) => {
            const matchedMaster = simMap.get(r.id);
            if (!matchedMaster) return r;
            return {
              ...r,
              product_id: matchedMaster.id,
              name: String(matchedMaster.name || '').toUpperCase(),
              master_match_type: 'EXACT',
              dismissed_similar: true,
            };
          })
        );
      }
    }

    try {
      savingCatalogLockRef.current = true;
      setSavingCatalog(true);
      setSaveSuccessBanner(null);
      const effectiveSellPrice = currentSellingPrice > 0 ? currentSellingPrice : margin50Price;
      const chosenWarehouse = warehouseLocations.find((l) => String(l.id) === targetLocationId);
      const res = await authenticatedFetch('/api/pos/hpp-calculator/save-to-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: propertyId,
          worksheet_name: worksheetName,
          product_id: selectedProductId,
          product_name: productName.trim(),
          category_name: categoryName.trim() || null,
          output_type: outputType,
          calc_mode: calcMode,
          batch_yield: effectiveYield,
          target_location_id: targetLocationId ? Number(targetLocationId) : null,
          variable_items: rowsToSave.map((r) => ({
            id: r.id,
            product_id: r.product_id || null,
            name: String(r.name || '').trim().toUpperCase(),
            usage_qty: parseFloat(r.usage_qty) || 0,
            usage_unit: r.usage_unit,
            purchase_price: parseFloat(r.purchase_price) || 0,
            purchase_qty: parseFloat(r.purchase_qty) || 1,
            purchase_unit: r.purchase_unit,
            subtotal: r.subtotal,
          })),
          fixed_allocation_mode: fixedAllocationMode,
          monthly_target_units: targetUnitsNum,
          fixed_cost_items: fixedCostRows.map((f) => ({
            id: f.id,
            name: f.name,
            monthly_amount: parseFloat(f.monthly_amount) || 0,
          })),
          variable_cost_per_unit: variableCostPerUnit,
          fixed_cost_per_unit: fixedCostPerUnit,
          total_hpp: totalHppPerProduct,
          selling_price: effectiveSellPrice,
          save_to_master_catalog: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.status === 'ERROR') {
        throw new Error(json.message || 'Gagal menyimpan ke Katalog Produk');
      }
      if (json.product_id) {
        setSelectedProductId(Number(json.product_id));
      }
      const warehouseLabel = chosenWarehouse
        ? ` Bahan baku terdaftar ke gudang ${chosenWarehouse.code} — ${chosenWarehouse.name}.`
        : '';
      setSaveSuccessBanner(
        json.is_update
          ? `Data produk & resep BOM "${productName.trim()}" berhasil diperbarui di Katalog Produk (tanpa duplikasi)! HPP ${formatIDR(totalHppPerProduct)} • Harga Jual ${formatIDR(effectiveSellPrice)}.${warehouseLabel}`
          : `Berhasil disimpan ke Master Barang & Produk! "${productName.trim()}" (Produk Jadi) memiliki HPP ${formatIDR(totalHppPerProduct)} dan Harga Jual ${formatIDR(effectiveSellPrice)}.${warehouseLabel}`
      );
      await loadCatalogAndWorksheets();
      onSavedToCatalog?.();
    } catch (err: any) {
      alert(err?.message || 'Gagal menyimpan ke Katalog Produk');
    } finally {
      savingCatalogLockRef.current = false;
      setSavingCatalog(false);
    }
  };

  const handleExportXlsx = () => {
    const escapeCsv = (val: any) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Produk', productName || '-'],
      ['Tipe Output', outputType === 'FINISHED_GOOD' ? 'Produk Jadi' : 'Setengah Jadi'],
      ['Biaya Variabel / Produk', variableCostPerUnit],
      ['Alokasi Biaya Tetap / Produk', fixedCostPerUnit],
      ['Total HPP / Produk', totalHppPerProduct],
      ['Harga Jual / Produk', currentSellingPrice || margin50Price],
      [],
      ['Bahan Baku', 'Takaran Pakai', 'Satuan Pakai', 'Harga Beli', 'Jumlah Beli', 'Satuan Beli', 'Subtotal (Rp)'],
      ...computedVariableRows.map((r) => [
        r.name,
        r.usage_qty,
        r.usage_unit,
        r.purchase_price,
        r.purchase_qty,
        r.purchase_unit,
        r.subtotal,
      ]),
    ];
    const csvContent = '\uFEFF' + lines.map((row) => row.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HPP-${(productName || 'Menu-FnB').replace(/\s+/g, '-')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Filtered Market Commodities
  const filteredMarketCommodities = useMemo(() => {
    return marketItems.filter((item) => {
      if (marketCategoryFilter === 'POPULAR' && !item.is_popular) return false;
      if (marketCategoryFilter === 'COMMODITY' && item.source_origin !== 'COMMODITY') return false;
      if (marketCategoryFilter === 'MASTER_ALL' && item.source_origin !== 'MASTER_PRODUCT') return false;
      if (
        ['RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD'].includes(marketCategoryFilter) &&
        (item.source_origin !== 'MASTER_PRODUCT' || item.product_type !== marketCategoryFilter)
      ) {
        return false;
      }
      if (
        !['ALL', 'POPULAR', 'COMMODITY', 'MASTER_ALL', 'RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD'].includes(
          marketCategoryFilter
        ) &&
        item.category !== marketCategoryFilter
      ) {
        return false;
      }
      if (marketSearch.trim() !== '') {
        const q = marketSearch.trim().toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.primary_source.toLowerCase().includes(q) ||
          String(item.item_code || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [marketItems, marketCategoryFilter, marketSearch]);

  const handleUseMarketPriceInCalculator = (commodity: MarketPriceCommodity) => {
    const priceToUse = marketRegion === 'JAWA' ? commodity.java_price : commodity.national_price;
    const isPer250g = commodity.unit.includes('250g');
    const isPer50pcs = commodity.unit.includes('50 pcs');
    const pQty = isPer250g ? '250' : isPer50pcs ? '50' : '1';
    const pUnit = isPer250g ? 'gram' : isPer50pcs ? 'pcs' : commodity.unit.includes('liter') ? 'liter' : 'kg';
    const uUnit = pUnit === 'liter' ? 'ml' : pUnit === 'pcs' ? 'pcs' : 'gram';
    const uQty = pUnit === 'pcs' ? '1' : '50';

    setVariableRows((prev) => {
      const emptyIdx = prev.findIndex((r) => !r.name.trim());
      const newRow: HppIngredientRow = {
        id: `mkt-${Date.now()}`,
        product_id: commodity.product_id || null,
        name: commodity.name.toUpperCase(),
        usage_qty: uQty,
        usage_unit: uUnit,
        purchase_price: String(priceToUse),
        purchase_qty: pQty,
        purchase_unit: pUnit,
        subtotal: 0,
        source_badge: commodity.primary_source,
      };
      if (emptyIdx >= 0) {
        const clone = [...prev];
        clone[emptyIdx] = newRow;
        return clone;
      }
      return [...prev, newRow];
    });
    setActiveMode('FNB');
    setHasCalculated(true);
  };

  return (
    <div className="space-y-5 pb-20">
      {/* Top Floating Toast Notifications (Matching Video 1 & Video 2) */}
      {(unitWarningToastCount > 0 || aiToastApplied) && (
        <div className="fixed top-16 right-6 z-50 space-y-2 max-w-sm w-full pointer-events-auto">
          {unitWarningToastCount > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 shadow-lg flex items-start justify-between gap-2.5 text-xs">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-amber-900">
                    {unitWarningToastCount} bahan perlu dicek satuannya
                  </div>
                  <div className="text-amber-800/90 mt-0.5 leading-relaxed">
                    Lihat catatan kuning di bawah bahan tersebut, lalu sesuaikan takaran/satuannya.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUnitWarningToastCount(0)}
                className="text-amber-700 hover:text-amber-950 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {aiToastApplied && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 shadow-lg flex items-start justify-between gap-2.5 text-xs">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-emerald-900">
                    Saran Diterapkan {aiEngineLabel ? `(${aiEngineLabel})` : ''}
                  </div>
                  <div className="text-emerald-800/90 mt-0.5 leading-relaxed">
                    Komponen biaya untuk <strong>{productName}</strong> telah diisi oleh AI. Silakan periksa kembali.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAiToastApplied(false)}
                className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-[#1b4332]">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">Kalkulator HPP Otomatis</h2>
              <p className="text-xs text-slate-500">
                Analisis profitabilitas produk F&amp;B, hitung biaya bahan baku (BOM) dengan AI (Teks &amp; Gambar), dan pantau Harga Pasar LIVE.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-emerald-700" />
              <span>Riwayat ({savedWorksheets.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void loadCatalogAndWorksheets();
                void loadMarketPrices();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Worksheet Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-3 border-t border-slate-100">
          <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">
            Pilih Worksheet:
          </span>
          <div className="flex-1 flex items-center gap-2">
            <input
              type="text"
              value={worksheetName}
              onChange={(e) => setWorksheetName(e.target.value)}
              className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50/70 text-slate-800"
            />
            {savedWorksheets.length > 0 && (
              <select
                value=""
                onChange={(e) => {
                  const ws = savedWorksheets.find((w) => String(w.id) === e.target.value);
                  if (ws) {
                    setWorksheetName(ws.worksheet_name || 'OAK Lawang');
                    setSelectedProductId(ws.product_id || null);
                    setProductName(ws.product_name || '');
                    setCategoryName(ws.category_name || '');
                    setOutputType(ws.output_type === 'SEMI_FINISHED' ? 'SEMI_FINISHED' : 'FINISHED_GOOD');
                    if (Array.isArray(ws.variable_items) && ws.variable_items.length > 0) {
                      setVariableRows(
                        ws.variable_items.map((vi: any, idx: number) => ({
                          id: `ws-${idx}`,
                          product_id: vi.product_id || null,
                          name: String(vi.name || '').toUpperCase(),
                          usage_qty: String(vi.usage_qty ?? 0),
                          usage_unit: String(vi.usage_unit || 'gram'),
                          purchase_price: String(vi.purchase_price ?? 0),
                          purchase_qty: String(vi.purchase_qty ?? 1),
                          purchase_unit: String(vi.purchase_unit || 'kg'),
                          subtotal: Number(vi.subtotal || 0),
                        }))
                      );
                    }
                    setSellingPriceInput(ws.selling_price ? String(Math.round(Number(ws.selling_price))) : '');
                    setHasCalculated(true);
                  }
                }}
                className="px-3 py-1.5 text-xs rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 font-semibold cursor-pointer"
              >
                <option value="">Buka Perhitungan Tersimpan...</option>
                {savedWorksheets.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.product_name} — HPP {formatIDR(w.total_hpp)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {saveSuccessBanner && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{saveSuccessBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveSuccessBanner(null)}
            className="text-emerald-700 hover:text-emerald-950 font-bold cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mode Switcher Card (Focused specifically on F&B & Harga Pasar LIVE) */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="text-xs font-bold text-slate-800 mb-1">Pilih Mode Bisnis F&amp;B</div>
        <p className="text-[11px] text-slate-500 mb-3">
          Pilih mode perhitungan HPP Resep F&amp;B atau pantau Harga Pasar Bahan Baku secara langsung.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setActiveMode('FNB')}
            className={`flex items-center justify-between px-4 py-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeMode === 'FNB'
                ? 'bg-emerald-50/90 border-emerald-600 text-emerald-950 ring-1 ring-emerald-600 shadow-2xs'
                : 'bg-slate-50/60 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <UtensilsCrossed className="w-4 h-4 text-emerald-700" />
              <div>
                <div className="text-xs font-extrabold">Bisnis Ritel / F&amp;B (Resep &amp; Menu)</div>
                <div className="text-[10px] text-slate-500">
                  Kalkulator HPP Makanan, Minuman &amp; Bahan Setengah Jadi dengan AI
                </div>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-700 text-white">
              F&amp;B
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMode('MARKET')}
            className={`flex items-center justify-between px-4 py-3 rounded-xl border text-left transition-all cursor-pointer ${
              activeMode === 'MARKET'
                ? 'bg-emerald-50/90 border-emerald-600 text-emerald-950 ring-1 ring-emerald-600 shadow-2xs'
                : 'bg-slate-50/60 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-4 h-4 text-emerald-700" />
              <div>
                <div className="text-xs font-extrabold">Harga Pasar Bahan Baku</div>
                <div className="text-[10px] text-slate-500">
                  Referensi SP2KP Kemendag, PIHPS, Tokopedia, Shopee &amp; Gudang Hotel
                </div>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white uppercase tracking-wider">
              LIVE
            </span>
          </button>
        </div>
      </div>

      {/* ===================================================================
          MODE 1: BISNIS RITEL / F&B (Video 1 & Video 2)
         =================================================================== */}
      {activeMode === 'FNB' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT PANEL: INPUT DATA & BOM */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Input Data</h3>
              <p className="text-[11px] text-slate-500">
                Lengkapi rincian produk dan biaya untuk mendapatkan hasil analisis HPP &amp; harga jual.
              </p>
            </div>

            {/* Nama Produk + Pilih dari Inventory */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Nama Produk</label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={productName}
                    onChange={(e) => {
                      setProductName(e.target.value);
                      setProductNameFromAi(false);
                    }}
                    placeholder="Ketik nama menu (cth: MIE AYAM / BAKSO) atau pilih dari inventory..."
                    className="w-full pl-3.5 pr-20 py-2.5 text-xs font-semibold rounded-xl border border-emerald-500/80 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPickProductModal(true)}
                    className="absolute right-2 px-2.5 py-1 rounded-lg text-[11px] font-bold text-emerald-800 hover:bg-emerald-50 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Pilih</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Kategori Produk <span className="font-normal text-slate-400">(opsional)</span>
                </label>
                <input
                  type="text"
                  value={categoryName}
                  onChange={(e) => setCategoryName(e.target.value)}
                  placeholder="Cth: Makanan Utama, Minuman, Snack, Bahan Olahan"
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50/50 text-slate-800"
                />
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Dipakai saat produk baru disimpan ke Master Barang &amp; Produk.
                </div>
              </div>

              {/* Lokasi Gudang Tujuan (Khusus Bahan Baku) */}
              <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200/80 space-y-1.5">
                <label className="block text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Lokasi Gudang Tujuan (Khusus Bahan Baku)</span>
                </label>
                <select
                  value={targetLocationId}
                  onChange={(e) => setTargetLocationId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                >
                  {warehouseLocations.length === 0 ? (
                    <option value="">Otomatis (Gudang Dapur / Utama)</option>
                  ) : (
                    warehouseLocations.map((loc) => (
                      <option key={loc.id} value={String(loc.id)}>
                        {loc.code} — {loc.name} ({loc.location_type})
                      </option>
                    ))
                  )}
                </select>
                <div className="text-[10px] text-emerald-800/90 leading-relaxed">
                  Saat disimpan, <strong>hanya Bahan Baku</strong> yang didaftarkan ke gudang ini (dengan harga &amp; satuan beli, mis. Kg/Liter). <strong>Nama Produk utama</strong> hanya masuk ke Katalog Produk Jadi (tidak masuk stok gudang).
                </div>
              </div>

              {/* Tipe Output Produk */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Tipe Output Produk
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setOutputType('FINISHED_GOOD')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                      outputType === 'FINISHED_GOOD'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Produk Jadi
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutputType('SEMI_FINISHED')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                      outputType === 'SEMI_FINISHED'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Setengah Jadi
                  </button>
                </div>
                <div className="text-[10px] text-slate-400 mt-1">
                  {outputType === 'FINISHED_GOOD'
                    ? 'Produk akhir yang siap dijual ke tamu di POS Resto / Minibar.'
                    : 'Bahan setengah jadi (bumbu dasar, kaldu, adonan) yang bisa dipakai di resep lain.'}
                </div>
              </div>

              {/* Gambar Produk (Opsional) + AI Button (Video 1 & Video 2) */}
              <div className="space-y-2.5 pt-1">
                <label className="block text-xs font-bold text-slate-700">
                  Gambar Produk (Opsional)
                </label>
                <div className="flex items-center gap-3">
                  {imagePreviewUrl ? (
                    <img
                      src={imagePreviewUrl}
                      alt="Preview Hidangan"
                      className="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0 shadow-2xs"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => handleSelectImage(e.target.files?.[0])}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => imageInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        Pilih Gambar
                      </button>
                      {imagePreviewUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setImagePreviewUrl(null);
                            setImageBase64(null);
                            if (imageInputRef.current) imageInputRef.current.value = '';
                          }}
                          className="text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      Gambar akan membantu AI memberikan saran komponen biaya resep yang lebih akurat.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={aiAnalyzing}
                  onClick={() => void handleAnalyzeWithAi()}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className={`w-4 h-4 ${aiAnalyzing ? 'animate-spin' : ''}`} />
                  <span>
                    {aiAnalyzing ? 'Menganalisis Resep AI...' : 'Bantu Analisis HPP dengan AI'}
                  </span>
                </button>
              </div>
            </div>

            {/* Mode Perhitungan HPP */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-bold text-slate-800">Mode Perhitungan HPP</div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    checked={calcMode === 'PER_PCS'}
                    onChange={() => setCalcMode('PER_PCS')}
                    className="text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Per Pcs (Satuan / Porsi)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    checked={calcMode === 'PER_BATCH'}
                    onChange={() => setCalcMode('PER_BATCH')}
                    className="text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Per Resep (Batch)</span>
                </label>
                {calcMode === 'PER_BATCH' && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500">Hasil per Batch:</span>
                    <input
                      type="number"
                      min="1"
                      value={batchYield}
                      onChange={(e) => setBatchYield(e.target.value)}
                      className="w-20 px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold"
                    />
                    <span className="text-slate-500">porsi</span>
                  </div>
                )}
              </div>
            </div>

            {/* Biaya Variabel (Variable Cost / Bahan Baku) */}
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-extrabold text-slate-900">
                    Biaya Variabel (Variable Cost)
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Rincikan semua bahan yang digunakan untuk membuat satu produk jadi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportXlsx}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export .xlsx</span>
                </button>
              </div>

              {/* Column Headers */}
              <div className="hidden sm:grid sm:grid-cols-[minmax(130px,1.35fr)_minmax(112px,1.05fr)_minmax(225px,2.25fr)_auto] gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1">
                <div>Bahan Baku</div>
                <div>Takaran / Pcs</div>
                <div>Detail Pembelian Bahan (Harga / Jml / Unit)</div>
                <div className="text-right">Subtotal</div>
              </div>

              {/* Ingredient Rows */}
              <div className="space-y-2.5">
                {computedVariableRows.map((row) => (
                  <div key={row.id} className="space-y-1">
                    <div className="grid grid-cols-1 sm:grid-cols-[minmax(130px,1.35fr)_minmax(112px,1.05fr)_minmax(225px,2.25fr)_auto] gap-2 items-center">
                      {/* Nama Bahan (Wajib Huruf Besar / UPPERCASE) */}
                      <div className="relative">
                        <input
                          type="text"
                          list="hpp-stock-materials-list"
                          value={row.name.toUpperCase()}
                          title={row.name.toUpperCase()}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            const matched = catalogProducts.find(
                              (cp) => cp.name.toLowerCase() === val.toLowerCase()
                            );
                            if (matched) {
                              const cCost = Number(
                                matched.cost_price ?? matched.last_cost ?? matched.average_cost ?? 0
                              );
                              handleUpdateIngredient(row.id, {
                                name: String(matched.name || val).toUpperCase(),
                                product_id: matched.id,
                                ...(cCost > 0 ? { purchase_price: String(Math.round(cCost)) } : {}),
                              });
                            } else {
                              handleUpdateIngredient(row.id, { name: val });
                            }
                          }}
                          placeholder="NAMA BAHAN / PILIH DARI STOK..."
                          className="w-full px-3 py-2 text-xs font-semibold uppercase rounded-xl border border-slate-200 bg-white text-slate-800"
                        />
                      </div>

                      {/* Takaran / Pcs */}
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={row.usage_qty}
                          onChange={(e) =>
                            handleUpdateIngredient(row.id, { usage_qty: e.target.value })
                          }
                          className="w-14 px-2 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-800 tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <select
                          value={row.usage_unit}
                          onChange={(e) =>
                            handleUpdateIngredient(row.id, { usage_unit: e.target.value })
                          }
                          className="flex-1 min-w-[58px] px-1.5 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
                        >
                          {USAGE_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Detail Pembelian Bahan */}
                      <div className="flex items-center gap-1">
                        <div className="relative flex-1 min-w-[112px]">
                          <span className="text-[10px] font-semibold text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                            Rp
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.purchase_price}
                            onChange={(e) =>
                              handleUpdateIngredient(row.id, { purchase_price: e.target.value })
                            }
                            className="w-full pl-7 pr-2.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-800 tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                        </div>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={row.purchase_qty}
                          onChange={(e) =>
                            handleUpdateIngredient(row.id, { purchase_qty: e.target.value })
                          }
                          className="w-11 px-1.5 py-2 text-xs text-center rounded-xl border border-slate-200 bg-white text-slate-800 tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <select
                          value={row.purchase_unit}
                          onChange={(e) =>
                            handleUpdateIngredient(row.id, { purchase_unit: e.target.value })
                          }
                          className="w-16 px-1.5 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
                        >
                          {PURCHASE_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Subtotal & Delete */}
                      <div className="flex items-center justify-end gap-1.5">
                        {row.unit_error ? (
                          <span className="px-2 py-1 rounded-lg text-[10px] font-extrabold bg-rose-100 text-rose-700 border border-rose-200 whitespace-nowrap">
                            Error Unit
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                            {formatIDR(row.subtotal)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveIngredientRow(row.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                          title="Hapus baris bahan"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Inline Yellow Unit Note / Error Banner (Matching Video 1 & Video 2) */}
                    {row.unit_note && (
                      <div className="px-3 py-1.5 rounded-lg bg-amber-50/90 border border-amber-200/80 text-[11px] text-amber-800">
                        {row.unit_note}
                      </div>
                    )}

                    {/* Master Bahan Baku Detection & Anti-Duplicate Notification */}
                    {row.name.trim() !== '' && (() => {
                      const clientMatch = findClientMasterMatch(row.name, catalogProducts);
                      const effectiveType =
                        clientMatch.matchType !== 'NEW'
                          ? clientMatch.matchType
                          : row.master_match_type || 'NEW';
                      const masterItem =
                        clientMatch.item ||
                        (row.matched_master_id && row.matched_master_name
                          ? ({
                              id: row.matched_master_id,
                              name: row.matched_master_name,
                              item_code: row.matched_master_code,
                              cost_price: row.matched_master_cost,
                              base_unit: row.matched_master_unit,
                            } as CatalogProductCandidate)
                          : null);

                      if (effectiveType === 'EXACT' && masterItem) {
                        return (
                          <div className="px-2.5 py-1 rounded-lg bg-emerald-50/70 border border-emerald-200/70 text-[10px] text-emerald-800 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1 font-semibold">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span>
                                Sudah terdaftar di Master Bahan Baku:{' '}
                                <strong>{masterItem.name}</strong>
                                {masterItem.item_code ? ` (${masterItem.item_code})` : ''} — tidak akan dibuat duplikat
                              </span>
                            </span>
                          </div>
                        );
                      }

                      if (effectiveType === 'SIMILAR' && masterItem && !row.dismissed_similar) {
                        const masterCost = Number(
                          masterItem.cost_price ?? masterItem.last_cost ?? masterItem.average_cost ?? 0
                        );
                        return (
                          <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-2xs">
                            <div className="flex items-start gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-bold">Mirip dengan Master Produk: </span>
                                <strong className="underline">{masterItem.name}</strong>
                                {masterItem.item_code ? ` (${masterItem.item_code})` : ''}
                                {masterCost > 0
                                  ? ` • Harga Beli ${formatIDR(masterCost)}/${masterItem.base_unit || 'Kg'}`
                                  : ''}
                                <span className="block text-[10px] text-amber-800">
                                  Gunakan bahan yang sudah ada agar tidak menjadi 2 item dobel di gudang?
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  const uRaw = String(
                                    masterItem.canonical_base_unit_code || masterItem.base_unit || ''
                                  ).toLowerCase();
                                  const nextPUnit = uRaw.includes('liter') || uRaw === 'l'
                                    ? 'liter'
                                    : uRaw.includes('ml')
                                    ? 'ml'
                                    : uRaw.includes('gram') || uRaw === 'g'
                                    ? 'gram'
                                    : uRaw.includes('pcs') || uRaw.includes('butir')
                                    ? 'pcs'
                                    : row.purchase_unit;
                                  handleUpdateIngredient(row.id, {
                                    product_id: masterItem.id,
                                    name: String(masterItem.name || '').toUpperCase(),
                                    ...(masterCost >= 100
                                      ? {
                                          purchase_price: String(Math.round(masterCost)),
                                          purchase_qty: '1',
                                          purchase_unit: nextPUnit,
                                        }
                                      : {}),
                                    master_match_type: 'EXACT',
                                    dismissed_similar: true,
                                  });
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-extrabold cursor-pointer"
                              >
                                Gunakan &quot;{masterItem.name}&quot;
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateIngredient(row.id, { dismissed_similar: true })
                                }
                                className="px-2 py-1 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-[10px] font-semibold cursor-pointer"
                              >
                                Buat Baru
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return null;
                    })()}
                  </div>
                ))}
              </div>

              <datalist id="hpp-stock-materials-list">
                {catalogProducts.map((cp) => (
                  <option key={cp.id} value={cp.name.toUpperCase()} />
                ))}
              </datalist>

              {/* Add Component Button */}
              <button
                type="button"
                onClick={handleAddIngredientRow}
                className="w-full py-3 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/30 hover:bg-emerald-50/70 text-emerald-800 text-xs font-bold flex flex-col items-center justify-center gap-0.5 transition cursor-pointer"
              >
                <Plus className="w-4 h-4 text-emerald-600" />
                <span>Tambah Komponen Bahan Baku</span>
                <span className="text-[9px] font-semibold uppercase tracking-wider text-emerald-600/80">
                  Masukkan data bahan baku baru di bawah
                </span>
              </button>

              {/* Ambil Item dari Master Produk */}
              <button
                type="button"
                onClick={() => {
                  setMasterItemSearch('');
                  setMasterItemTypeFilter('ALL');
                  setShowSemiFinishedModal(true);
                }}
                className="w-full py-2.5 px-4 rounded-xl border border-dashed border-amber-300 bg-amber-50/40 hover:bg-amber-50 text-amber-900 text-xs font-bold flex items-center gap-2.5 transition cursor-pointer"
              >
                <Package className="w-4 h-4 text-amber-600 shrink-0" />
                <div className="text-left">
                  <div>Ambil Item dari Master Produk</div>
                  <div className="text-[9px] font-semibold uppercase tracking-wider text-amber-700/80">
                    Pilih dari Produk Jadi, Setengah Jadi, dan Bahan Baku di Master Produk
                  </div>
                </div>
              </button>
            </div>

            {/* Alokasi Biaya Tetap per Produk */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div>
                <h4 className="text-xs font-extrabold text-slate-900">
                  Alokasi Biaya Tetap per Produk
                </h4>
                <p className="text-[11px] text-slate-500">
                  Alokasikan sebagian dari total biaya bulanan operasional F&amp;B ke setiap porsi yang dijual.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setFixedAllocationMode('EQUAL_SPLIT')}
                  className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                    fixedAllocationMode === 'EQUAL_SPLIT'
                      ? 'bg-amber-50/70 border-amber-400 text-amber-950 ring-1 ring-amber-400'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-bold">Bagi Rata</div>
                  <div className="text-[10px] text-slate-500">Dibagi ke semua produk di worksheet</div>
                </button>

                <button
                  type="button"
                  onClick={() => setFixedAllocationMode('PRODUCT_ONLY')}
                  className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                    fixedAllocationMode === 'PRODUCT_ONLY'
                      ? 'bg-amber-50/70 border-amber-400 text-amber-950 ring-1 ring-amber-400'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-bold">Produk Ini Saja</div>
                  <div className="text-[10px] text-slate-500">Hanya dibagi target produk ini</div>
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/80 space-y-1">
                <label className="block text-xs font-bold text-slate-800">
                  Target Penjualan Produk Ini (Unit/Bulan)
                </label>
                <input
                  type="number"
                  min="1"
                  value={monthlyTargetUnits}
                  onChange={(e) => setMonthlyTargetUnits(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-200 bg-white text-slate-900"
                />
                <div className="text-[10px] text-slate-500">
                  Target penjualan HANYA untuk produk yang sedang dihitung ini.
                </div>
              </div>

              {/* Fixed Cost Rows */}
              <div className="space-y-2">
                <div className="grid grid-cols-12 gap-2 text-[10px] font-bold text-slate-500 px-1">
                  <div className="col-span-6">Nama Biaya</div>
                  <div className="col-span-6 text-right pr-7">Total Biaya (per bulan)</div>
                </div>
                {fixedCostRows.map((fc) => (
                  <div key={fc.id} className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-6">
                      <input
                        type="text"
                        value={fc.name}
                        onChange={(e) =>
                          setFixedCostRows((prev) =>
                            prev.map((item) =>
                              item.id === fc.id ? { ...item, name: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Nama Biaya (cth: Gas / Listrik)"
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800"
                      />
                    </div>
                    <div className="col-span-6 flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        value={fc.monthly_amount}
                        onChange={(e) =>
                          setFixedCostRows((prev) =>
                            prev.map((item) =>
                              item.id === fc.id ? { ...item, monthly_amount: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Total Biaya Bulanan (Rp)"
                        className="flex-1 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setFixedCostRows((prev) => prev.filter((item) => item.id !== fc.id))
                        }
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    setFixedCostRows((prev) => [
                      ...prev,
                      { id: `fc-${Date.now()}`, name: '', monthly_amount: '0' },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-900 pt-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Biaya</span>
                </button>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setHasCalculated(true)}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Calculator className="w-4 h-4" />
                  <span>Hitung HPP &amp; Saran Harga</span>
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT PANEL: HASIL PERHITUNGAN, SIMULASI MARGIN, SENSITIVITAS & GRAFIK BEP */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Hasil Perhitungan</h3>
                  <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Bisnis Ritel/F&amp;B
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHistoryModal(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Riwayat</span>
                </button>
              </div>

              {!hasCalculated && totalHppPerProduct === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                    <ChefHat className="w-6 h-6" />
                  </div>
                  <div className="text-xs font-bold text-slate-700">Belum Ada Perhitungan</div>
                  <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                    Isi detail produk dan komponen biaya di sebelah kiri, lalu klik &quot;Hitung HPP&quot; untuk melihat simulasi margin.
                  </p>
                </div>
              ) : (
                <>
                  {/* 1. Rincian HPP per Produk */}
                  <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-3">
                    <div className="text-xs font-extrabold text-slate-800">
                      Rincian HPP per Produk
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-600">
                          <span className="w-2 h-2 rounded-full bg-emerald-600" />
                          <span>Biaya Variabel per Produk</span>
                        </span>
                        <span className="font-extrabold text-slate-900">
                          {formatIDR(variableCostPerUnit)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-600">
                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                          <span>Alokasi Biaya Tetap</span>
                        </span>
                        <span className="font-extrabold text-slate-900">
                          {formatIDR(fixedCostPerUnit)}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 pl-3.5">
                        Total biaya tetap {formatIDR(totalMonthlyFixedCost)} ÷ {targetUnitsNum.toLocaleString('id-ID')} unit
                      </div>
                    </div>

                    {unitErrorCount > 0 && (
                      <div className="text-[11px] font-semibold text-rose-600">
                        {unitErrorCount} bahan bersatuan tidak cocok (Error Unit) dihitung Rp 0 — perbaiki satuannya.
                      </div>
                    )}

                    {/* Progress Bar Variabel vs Tetap */}
                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full bg-amber-400 overflow-hidden flex">
                        <div
                          className="h-full bg-emerald-600 transition-all"
                          style={{ width: `${variableSharePct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-bold">
                        <span className="text-emerald-700">Variabel {variableSharePct}%</span>
                        <span className="text-amber-700">Biaya Tetap {fixedSharePct}%</span>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-600 text-white flex items-center justify-between">
                      <span className="text-xs font-bold">Total HPP per Produk</span>
                      <span className="text-base font-extrabold">{formatIDR(totalHppPerProduct)}</span>
                    </div>
                  </div>

                  {/* 2. Harga Jual per Produk */}
                  <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
                    <div>
                      <div className="text-xs font-extrabold text-slate-800">
                        Harga Jual per Produk
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Harga yang Anda pasang ke pembeli / tamu hotel
                      </div>
                    </div>

                    <div className="relative">
                      <span className="text-xs font-bold text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2">
                        Rp
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="100"
                        value={sellingPriceInput}
                        onChange={(e) => setSellingPriceInput(e.target.value)}
                        placeholder="0"
                        className="w-full pl-9 pr-3.5 py-2.5 text-sm font-extrabold rounded-xl border border-slate-200 bg-white text-slate-900"
                      />
                    </div>

                    <div className="text-[10px] text-slate-500">
                      Atau pilih cepat berdasarkan margin:
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {[
                        { label: 'Margin 30%', price: margin30Price },
                        { label: 'Margin 40%', price: margin40Price },
                        { label: 'Margin 50%', price: margin50Price },
                      ].map((m) => {
                        const active = currentSellingPrice === m.price && m.price > 0;
                        return (
                          <button
                            key={m.label}
                            type="button"
                            onClick={() => setSellingPriceInput(String(m.price))}
                            className={`p-2 rounded-xl border text-center transition cursor-pointer ${
                              active
                                ? 'bg-emerald-50 border-emerald-600 text-emerald-900 ring-1 ring-emerald-600'
                                : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <div className="text-[10px] text-slate-500">{m.label}</div>
                            <div className="text-[11px] font-extrabold mt-0.5">
                              {formatIDR(m.price)}
                            </div>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setShowAiPriceTiers((v) => !v)}
                        className="p-2 rounded-xl border border-emerald-300 bg-emerald-50/60 hover:bg-emerald-100 text-emerald-800 text-center transition cursor-pointer"
                      >
                        <div className="text-[10px] font-bold">Saran</div>
                        <div className="text-[11px] font-extrabold mt-0.5 flex items-center justify-center gap-0.5">
                          <Sparkles className="w-3 h-3" />
                          <span>AI</span>
                        </div>
                      </button>
                    </div>

                    {currentSellingPrice > 0 ? (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                        <div>
                          <div className="text-[10px] text-slate-400">Untung per produk</div>
                          <div
                            className={`text-sm font-extrabold ${
                              profitPerProduct >= 0 ? 'text-slate-900' : 'text-rose-600'
                            }`}
                          >
                            {formatIDR(profitPerProduct)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-slate-400">Margin</div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-extrabold text-slate-900">
                              {currentMarginPct}%
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                currentMarginPct >= 35
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : currentMarginPct >= 20
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {currentMarginPct >= 35
                                ? 'Sehat'
                                : currentMarginPct >= 20
                                ? 'Cukup'
                                : 'Tipis'}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        Harga minimum agar tidak rugi:{' '}
                        <strong className="text-slate-800">{formatIDR(totalHppPerProduct)}</strong>
                      </div>
                    )}

                    {/* AI 3-Tier Price Suggestions */}
                    {showAiPriceTiers && (
                      <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2">
                        <div className="text-[11px] font-bold text-emerald-950 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                          <span>3 Tingkatan Rekomendasi Harga AI:</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            {
                              tier: 'Kompetitif',
                              price: Math.ceil((totalHppPerProduct * 1.45) / 500) * 500,
                              desc: 'Kantin / Paket Hemat',
                            },
                            {
                              tier: 'Standar Resto',
                              price: Math.ceil((totalHppPerProduct * 1.85) / 500) * 500,
                              desc: 'Resto Hotel Reguler',
                            },
                            {
                              tier: 'Premium',
                              price: Math.ceil((totalHppPerProduct * 2.3) / 500) * 500,
                              desc: 'Room Service / Dine-in',
                            },
                          ].map((t) => (
                            <button
                              key={t.tier}
                              type="button"
                              onClick={() => setSellingPriceInput(String(t.price))}
                              className="p-2 rounded-lg bg-white border border-emerald-200 hover:border-emerald-600 text-left cursor-pointer"
                            >
                              <div className="text-[10px] font-bold text-emerald-800">{t.tier}</div>
                              <div className="text-xs font-extrabold text-slate-900 mt-0.5">
                                {formatIDR(t.price)}
                              </div>
                              <div className="text-[9px] text-slate-400">{t.desc}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 3. Analisis Sensitivitas Harga (Video 1 & Video 2) */}
                  <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-amber-600" />
                      <div>
                        <div className="text-xs font-extrabold text-slate-800">
                          Analisis Sensitivitas Harga
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Simulasi dampak kenaikan Biaya Bahan Baku terhadap HPP &amp; margin Anda.
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="text-slate-600">Biaya Bahan Baku naik:</span>
                        <span className="text-amber-700">+{sensitivityPct}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={sensitivityPct}
                        onChange={(e) => setSensitivityPct(Number(e.target.value))}
                        className="w-full accent-emerald-600 cursor-pointer"
                      />
                      <div className="flex justify-between text-[9px] text-slate-400">
                        <span>0%</span>
                        <span>25%</span>
                        <span>50%</span>
                        <span>75%</span>
                        <span>100%</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-bold pt-1">
                      <span className="text-slate-500">Dampak ke HPP</span>
                      <span className="text-rose-600">
                        +{formatIDR(sensitivityDeltaCost)} (+{sensitivityHppIncreasePct}%)
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] text-slate-400">HPP Sekarang</div>
                        <div className="font-extrabold text-slate-900 mt-0.5">
                          {formatIDR(totalHppPerProduct)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200">
                        <div className="text-[10px] text-rose-500">
                          HPP Baru (+{sensitivityPct}%)
                        </div>
                        <div className="font-extrabold text-rose-700 mt-0.5">
                          {formatIDR(sensitivityNewHpp)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                        <div className="text-[10px] text-amber-700">Harga Jual Minimum</div>
                        <div className="font-extrabold text-amber-900 mt-0.5">
                          {formatIDR(sensitivityNewHpp)}
                        </div>
                        <div className="text-[9px] text-amber-700/80">agar tidak rugi</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] text-slate-400">
                          Margin dengan Harga Jual Saat Ini
                        </div>
                        <div className="font-extrabold text-emerald-700 mt-0.5">
                          {sensitivityNewMarginPct !== null
                            ? `${sensitivityNewMarginPct}%`
                            : 'Set harga jual dulu'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 4. Target & Proyeksi Penjualan + Grafik BEP (Video 1 & Video 2) */}
                  <div className="p-4 rounded-2xl border border-slate-200 space-y-3.5">
                    <div className="flex items-center gap-2">
                      <Target className="w-4 h-4 text-purple-600" />
                      <div className="text-xs font-extrabold text-slate-800">
                        Target &amp; Proyeksi Penjualan
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setProjectionTab('TARGET_PROFIT')}
                        className={`py-2 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          projectionTab === 'TARGET_PROFIT'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <div>Target untung</div>
                        <div className="text-[9px] font-normal opacity-85">harus jual berapa?</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setProjectionTab('EST_SOLD')}
                        className={`py-2 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          projectionTab === 'EST_SOLD'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <div>Perkiraan laku</div>
                        <div className="text-[9px] font-normal opacity-85">untungnya berapa?</div>
                      </button>
                    </div>

                    <div className="grid grid-cols-12 gap-2.5">
                      <div className="col-span-8">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {projectionTab === 'TARGET_PROFIT'
                            ? 'Target untung / bulan (Rp)'
                            : 'Perkiraan laku / hari (produk)'}
                        </label>
                        {projectionTab === 'TARGET_PROFIT' ? (
                          <input
                            type="number"
                            min="0"
                            step="100000"
                            value={targetMonthlyProfitInput}
                            onChange={(e) => setTargetMonthlyProfitInput(e.target.value)}
                            placeholder="Contoh: 5000000"
                            className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200"
                          />
                        ) : (
                          <input
                            type="number"
                            min="1"
                            value={estDailySoldInput}
                            onChange={(e) => setEstDailySoldInput(e.target.value)}
                            placeholder="Contoh: 20"
                            className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200"
                          />
                        )}
                      </div>
                      <div className="col-span-4">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          Buka / bulan
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="31"
                          value={openDaysPerMonth}
                          onChange={(e) => setOpenDaysPerMonth(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-bold rounded-xl border border-slate-200"
                        />
                      </div>
                    </div>

                    {currentSellingPrice > 0 && (
                      <>
                        <div className="grid grid-cols-2 gap-2.5 text-xs">
                          <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200">
                            <div className="text-[10px] text-indigo-700">Harus terjual</div>
                            <div className="font-extrabold text-indigo-950 mt-0.5">
                              {requiredUnitsPerDay} produk/hari
                            </div>
                            <div className="text-[10px] text-indigo-600">
                              {projectedMonthlyUnits.toLocaleString('id-ID')}/bulan
                            </div>
                          </div>
                          <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                            <div className="text-[10px] text-emerald-700">Laba bersih/bulan</div>
                            <div className="font-extrabold text-emerald-900 mt-0.5">
                              {formatIDR(projectedMonthlyNetProfit)}
                            </div>
                            <div className="text-[10px] text-emerald-600">
                              ≈ {formatIDR(Math.round(projectedMonthlyNetProfit / daysOpen))}/hari
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] space-y-1 text-slate-600 border-t border-slate-100 pt-2">
                          <div className="flex justify-between">
                            <span>Omzet</span>
                            <span className="font-bold text-slate-800">
                              {formatIDR(projectedMonthlyRevenue)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Biaya variabel ({formatIDR(variableCostPerUnit)}/produk)</span>
                            <span className="text-rose-600">
                              - {formatIDR(projectedMonthlyVarCost)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Biaya tetap / bulan</span>
                            <span className="text-rose-600">
                              - {formatIDR(totalMonthlyFixedCost)}
                            </span>
                          </div>
                          <div className="flex justify-between font-bold text-amber-800 pt-0.5">
                            <span>Titik impas (BEP)</span>
                            <span>
                              {bepUnitsPerMonth} produk/bulan • {bepUnitsPerDay}/hari
                            </span>
                          </div>
                        </div>

                        {/* Grafik BEP & Proyeksi Laba Card (Matching Video 1) */}
                        <div className="rounded-2xl overflow-hidden border border-indigo-200 bg-white">
                          <div className="p-3.5 bg-gradient-to-r from-indigo-700 to-purple-700 text-white space-y-3">
                            <div className="flex items-center justify-between">
                              <div>
                                <div className="text-xs font-extrabold">
                                  Grafik BEP &amp; Proyeksi Laba
                                </div>
                                <div className="text-[10px] text-indigo-200">
                                  Visual titik impas &amp; simulasi keuntungan bulanan
                                </div>
                              </div>
                              <div className="flex items-center gap-1 bg-indigo-900/50 p-0.5 rounded-lg text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => setBepViewMode('CHART')}
                                  className={`px-2 py-1 rounded-md font-bold cursor-pointer ${
                                    bepViewMode === 'CHART'
                                      ? 'bg-white text-indigo-900'
                                      : 'text-indigo-200'
                                  }`}
                                >
                                  Grafik
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setBepViewMode('TABLE')}
                                  className={`px-2 py-1 rounded-md font-bold cursor-pointer ${
                                    bepViewMode === 'TABLE'
                                      ? 'bg-white text-indigo-900'
                                      : 'text-indigo-200'
                                  }`}
                                >
                                  Tabel
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[10px]">
                              <div className="p-2 rounded-xl bg-white/10 border border-white/15">
                                <div className="text-indigo-200 uppercase font-semibold">
                                  TITIK IMPAS (BEP)
                                </div>
                                <div className="text-xs font-extrabold mt-0.5">
                                  {bepUnitsPerMonth} produk
                                </div>
                                <div className="text-[9px] text-indigo-200">
                                  {formatIDR(bepUnitsPerMonth * currentSellingPrice)}
                                </div>
                              </div>
                              <div className="p-2 rounded-xl bg-white/10 border border-white/15">
                                <div className="text-indigo-200 uppercase font-semibold">
                                  TARGET LABA
                                </div>
                                <div className="text-xs font-extrabold mt-0.5">
                                  {projectedMonthlyUnits} produk
                                </div>
                                <div className="text-[9px] text-indigo-200">
                                  {formatIDR(projectedMonthlyNetProfit)}/bln
                                </div>
                              </div>
                              <div className="p-2 rounded-xl bg-white/10 border border-white/15">
                                <div className="text-indigo-200 uppercase font-semibold">
                                  MARGIN KONTRIBUSI
                                </div>
                                <div className="text-xs font-extrabold mt-0.5">
                                  {formatIDR(contributionMarginPerUnit)}
                                </div>
                                <div className="text-[9px] text-indigo-200">per produk</div>
                              </div>
                            </div>
                          </div>

                          <div className="p-3.5 space-y-3">
                            <div className="space-y-1">
                              <div className="flex justify-between text-[10px] font-semibold text-slate-600">
                                <span>Jarak BEP ke Target Penjualan</span>
                                <span>
                                  {bepUnitsPerMonth} dari {projectedMonthlyUnits} produk
                                </span>
                              </div>
                              <div className="h-2 rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500" />
                              <div className="flex justify-between text-[9px] font-bold">
                                <span className="text-rose-600">← Zona Rugi</span>
                                <span className="text-amber-700">BEP ({bepUnitsPerMonth} unit)</span>
                                <span className="text-emerald-700">Zona Untung →</span>
                              </div>
                            </div>

                            {bepViewMode === 'CHART' ? (
                              <svg viewBox="0 0 320 140" className="w-full h-36">
                                {/* Axes */}
                                <line x1="35" y1="115" x2="300" y2="115" stroke="#cbd5e1" strokeWidth="1" />
                                <line x1="35" y1="15" x2="35" y2="115" stroke="#cbd5e1" strokeWidth="1" />
                                {/* Total Cost Line (starts at Fixed Cost y=80 to y=35) */}
                                <line
                                  x1="35"
                                  y1="80"
                                  x2="290"
                                  y2="40"
                                  stroke="#f43f5e"
                                  strokeWidth="1.8"
                                  strokeDasharray="3 2"
                                />
                                {/* Revenue Line (starts at y=115 to y=20) */}
                                <line
                                  x1="35"
                                  y1="115"
                                  x2="290"
                                  y2="20"
                                  stroke="#4f46e5"
                                  strokeWidth="2"
                                />
                                {/* BEP Intersection Point */}
                                <circle cx="172" cy="58" r="4" fill="#f59e0b" stroke="#fff" strokeWidth="1.5" />
                                <text x="155" y="48" fontSize="8" fill="#b45309" fontWeight="bold">
                                  BEP ({bepUnitsPerMonth})
                                </text>
                              </svg>
                            ) : (
                              <div className="text-[11px] space-y-1">
                                {[0.5, 1, 1.5, 2].map((mult) => {
                                  const u = Math.round(bepUnitsPerMonth * mult);
                                  const rev = u * currentSellingPrice;
                                  const cost = totalMonthlyFixedCost + u * variableCostPerUnit;
                                  const prof = rev - cost;
                                  return (
                                    <div
                                      key={mult}
                                      className="flex items-center justify-between py-1 border-b border-slate-100"
                                    >
                                      <span className="font-semibold text-slate-700">{u} unit</span>
                                      <span
                                        className={`font-bold ${
                                          prof >= 0 ? 'text-emerald-700' : 'text-rose-600'
                                        }`}
                                      >
                                        {prof >= 0 ? `+${formatIDR(prof)}` : formatIDR(prof)}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}

                    {/* Channel Comparison: POS Kasir vs Online Delivery */}
                    <div className="space-y-2 pt-1">
                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-slate-800">
                            Toko Fisik / POS Kasir Hotel
                          </div>
                          <div className="text-[10px] text-slate-400">Komisi 0%</div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-extrabold text-slate-900">
                            {formatIDR(currentSellingPrice || margin50Price)}
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-700">
                            Laba +{formatIDR((currentSellingPrice || margin50Price) - totalHppPerProduct)}
                          </div>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-slate-800">
                            GoFood / GrabFood / ShopeeFood
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Komisi 20% • Auto Markup
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-extrabold text-indigo-700">
                            {formatIDR(
                              onlineCommissionMarkupPrice ||
                                Math.ceil((margin50Price / 0.8) / 500) * 500
                            )}
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-700">
                            Net Toko {formatIDR(currentSellingPrice || margin50Price)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Save to Catalog Button */}
                    <button
                      type="button"
                      disabled={savingCatalog}
                      onClick={() => void handleSaveToCatalog()}
                      className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" />
                      <span>
                        {savingCatalog
                          ? 'Menyimpan ke Katalog Produk...'
                          : 'Simpan ke Katalog Produk'}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          MODE 2: HARGA PASAR BAHAN BAKU [LIVE] (Video 3)
         =================================================================== */}
      {activeMode === 'MARKET' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT PANEL: DIREKTORI HARGA PASAR BAHAN BAKU */}
          <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Input Data &amp; Direktori Harga Pasar</h3>
              <p className="text-[11px] text-slate-500">
                Pantau harga komoditas pasar &amp; seluruh item Master Barang &amp; Produk (Bahan Baku, Setengah Jadi, Produk Jadi) dengan referensi SP2KP Kemendag / Siskaperbapo, PIHPS Nasional, Tokopedia, dan Shopee.
              </p>
            </div>

            {/* Green Sync Banner (Matching Video 3) */}
            <div className="p-3.5 rounded-xl bg-emerald-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BarChart3 className="w-5 h-5 text-emerald-200" />
                <div>
                  <div className="text-xs font-extrabold flex items-center gap-1.5">
                    <span>Harga Pasar &amp; Master Produk</span>
                    <span className="px-1.5 py-0.2 rounded text-[9px] bg-emerald-800 text-emerald-100 uppercase">
                      SYNC
                    </span>
                  </div>
                  <div className="text-[10px] text-emerald-100">
                    Data pasar terakhir: {marketSyncDate} • {marketItems.length} item dipantau (SP2KP, PIHPS, Tokopedia, Shopee &amp; Master HIMS)
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSyncMarketPrices()}
                disabled={marketLoading || marketSyncing}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3 h-3 ${marketLoading || marketSyncing ? 'animate-spin' : ''}`} />
                <span>{marketSyncing ? 'Sync Live...' : 'Sync Harga Live'}</span>
              </button>
            </div>

            {marketSyncBanner && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-semibold flex items-center justify-between">
                <span>{marketSyncBanner}</span>
                <button
                  type="button"
                  onClick={() => setMarketSyncBanner(null)}
                  className="text-emerald-700 hover:text-emerald-950 font-bold cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Region Selector */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <MapPin className="w-4 h-4 text-emerald-700" />
                <span className="text-slate-600 font-semibold">Lokasimu:</span>
                <select
                  value={marketRegion}
                  onChange={(e) => setMarketRegion(e.target.value as 'JAWA' | 'NASIONAL')}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-800"
                >
                  <option value="JAWA">Jawa (Jatim / Malang)</option>
                  <option value="NASIONAL">Nasional</option>
                </select>
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMarketRegion('NASIONAL')}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                    marketRegion === 'NASIONAL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  Nasional
                </button>
                <button
                  type="button"
                  onClick={() => setMarketRegion('JAWA')}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                    marketRegion === 'JAWA' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  Jawa
                </button>
              </div>
            </div>

            {/* Category & Master Product Source Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'ALL', label: 'Semua' },
                { key: 'RAW_MATERIAL', label: 'Bahan Baku (Master)' },
                { key: 'SEMI_FINISHED', label: 'Setengah Jadi (Master)' },
                { key: 'FINISHED_GOOD', label: 'Produk Jadi (Master)' },
                { key: 'COMMODITY', label: 'Komoditas Pokok' },
                { key: 'Makanan & F&B', label: 'Makanan & F&B' },
                { key: 'Packaging', label: 'Packaging' },
                { key: 'POPULAR', label: 'Populer' },
              ].map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setMarketCategoryFilter(cat.key)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                    marketCategoryFilter === cat.key
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-900 shadow-2xs'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={marketSearch}
                onChange={(e) => setMarketSearch(e.target.value)}
                placeholder="Cari bahan baku, setengah jadi, produk jadi, atau komoditas..."
                className="w-full pl-9 pr-8 py-2 text-xs rounded-xl border border-emerald-500/80 bg-white text-slate-800 focus:outline-none"
              />
              {marketSearch && (
                <button
                  type="button"
                  onClick={() => setMarketSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{filteredMarketCommodities.length} item ditemukan</span>
              <span>Update: {marketSyncDate}</span>
            </div>

            {/* Commodity & Master Product List */}
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto pr-1">
              {filteredMarketCommodities.map((item) => {
                const isSelected = selectedCommodity?.id === item.id;
                const displayPrice =
                  marketRegion === 'JAWA' ? item.java_price : item.national_price;
                const typeBadge =
                  item.source_origin === 'MASTER_PRODUCT'
                    ? item.product_type === 'RAW_MATERIAL'
                      ? { label: 'Bahan Baku', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
                      : item.product_type === 'SEMI_FINISHED'
                      ? { label: 'Setengah Jadi', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                      : { label: 'Produk Jadi', cls: 'bg-sky-50 text-sky-800 border-sky-200' }
                    : { label: 'Komoditas Pasar', cls: 'bg-slate-100 text-slate-700 border-slate-200' };

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedCommodity(item)}
                    className={`w-full py-3 px-3.5 text-left flex items-center justify-between gap-2 rounded-xl transition cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/90 border border-emerald-500'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-extrabold text-slate-900">{item.name}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${typeBadge.cls}`}
                        >
                          {typeBadge.label}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {item.item_code ? `${item.item_code} • ` : ''}
                        {item.unit} • {item.primary_source}
                        {item.hotel_last_cost && item.hotel_last_cost > 0
                          ? ` • Master HIMS: ${formatIDR(item.hotel_last_cost)}`
                          : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-extrabold text-slate-900">
                        {formatIDR(displayPrice)}
                      </div>
                      <div
                        className={`text-[10px] font-bold flex items-center justify-end gap-0.5 ${
                          item.change_pct > 0
                            ? 'text-rose-600'
                            : item.change_pct < 0
                            ? 'text-emerald-600'
                            : 'text-slate-400'
                        }`}
                      >
                        {item.change_pct > 0 ? (
                          <>
                            <TrendingUp className="w-3 h-3" />
                            <span>+{item.change_pct}%</span>
                          </>
                        ) : item.change_pct < 0 ? (
                          <>
                            <TrendingDown className="w-3 h-3" />
                            <span>{item.change_pct}%</span>
                          </>
                        ) : (
                          <span>stabil</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="text-[10px] text-center text-slate-400 pt-2 border-t border-slate-100">
              Data harga dikumpulkan dari SP2KP Kemendag / Siskaperbapo, PIHPS Nasional, Tokopedia, Shopee &amp; Master Produk HIMS.
            </div>
          </div>

          {/* RIGHT PANEL: DETAIL HARGA (Video 3) */}
          <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
            {!selectedCommodity ? (
              <div className="py-20 text-center text-slate-400 text-xs">
                Pilih bahan di panel kiri untuk melihat riwayat harga, perbandingan wilayah, &amp; rekomendasi beli.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-500">Detail Harga &amp; Referensi Pasar</div>
                    <div className="text-[10px] text-slate-400">
                      {selectedCommodity.category}
                      {selectedCommodity.item_code ? ` • SKU: ${selectedCommodity.item_code}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={marketSyncing}
                    onClick={() => void handleSyncMarketPrices(selectedCommodity.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-bold cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className={`w-3 h-3 text-emerald-700 ${marketSyncing ? 'animate-spin' : ''}`} />
                    <span>{marketSyncing ? 'Syncing AI...' : 'Update Referensi AI'}</span>
                  </button>
                </div>

                {/* Main Price Highlight Card */}
                <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-xs font-bold text-slate-800">
                        {selectedCommodity.name}
                      </div>
                      <div className="text-2xl font-black text-emerald-800 mt-0.5">
                        {formatIDR(
                          marketRegion === 'JAWA'
                            ? selectedCommodity.java_price
                            : selectedCommodity.national_price
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {selectedCommodity.unit}
                        {selectedCommodity.hotel_last_cost && selectedCommodity.hotel_last_cost > 0 ? (
                          <span className="ml-2 font-bold text-amber-900">
                            • Harga Master Hotel: {formatIDR(selectedCommodity.hotel_last_cost)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                        selectedCommodity.change_pct > 0
                          ? 'bg-rose-100 text-rose-700'
                          : selectedCommodity.change_pct < 0
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {selectedCommodity.change_pct > 0
                        ? `+${selectedCommodity.change_pct}%`
                        : selectedCommodity.change_pct < 0
                        ? `${selectedCommodity.change_pct}%`
                        : 'Stabil'}
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-600 space-y-0.5 pt-1">
                    <div>
                      Sumber: <strong>{selectedCommodity.primary_source}</strong> • Update:{' '}
                      {marketSyncDate}
                    </div>
                    <div>
                      Rentang: {formatIDR(selectedCommodity.min_price)} —{' '}
                      {formatIDR(selectedCommodity.max_price)}
                    </div>
                    <div className="text-amber-800 font-medium pt-0.5">
                      💡 {selectedCommodity.trend_note}
                    </div>
                  </div>
                </div>

                {/* Action Recommendation Banner */}
                <div
                  className={`p-3.5 rounded-xl border flex items-start gap-2.5 text-xs ${
                    selectedCommodity.action_type === 'BUY_NOW'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : selectedCommodity.action_type === 'WAIT'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-blue-50 border-blue-200 text-blue-900'
                  }`}
                >
                  <Flame className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-extrabold">{selectedCommodity.action_title}</div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      {selectedCommodity.action_desc}
                    </div>
                  </div>
                </div>

                {selectedCommodity.seasonal_warning && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5 text-xs">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-extrabold">
                        {selectedCommodity.seasonal_warning.title}
                      </div>
                      <div className="text-[11px] opacity-90 mt-0.5">
                        {selectedCommodity.seasonal_warning.desc}
                      </div>
                    </div>
                  </div>
                )}

                {/* Riwayat Harga (7-Bar Chart Matching Video 3) */}
                <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-extrabold text-slate-800">Riwayat Harga</span>
                    <span className="text-[10px] text-slate-400">
                      {selectedCommodity.history_points.length} titik data
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-2 items-end h-28 pt-4">
                    {(() => {
                      const prices = selectedCommodity.history_points.map((p) => p.price);
                      const minP = Math.min(...prices) * 0.92;
                      const maxP = Math.max(...prices) * 1.02;
                      return selectedCommodity.history_points.map((pt, idx) => {
                        const isLast = idx === selectedCommodity.history_points.length - 1;
                        const heightPct = Math.max(
                          25,
                          Math.min(100, Math.round(((pt.price - minP) / Math.max(1, maxP - minP)) * 100))
                        );
                        return (
                          <div
                            key={pt.date_label}
                            className="flex flex-col items-center gap-1 h-full justify-end"
                          >
                            <div
                              title={`${pt.date_label}: ${formatIDR(pt.price)}`}
                              style={{ height: `${heightPct}%` }}
                              className={`w-full rounded-t-lg transition-all ${
                                isLast ? 'bg-emerald-600' : 'bg-emerald-300/80'
                              }`}
                            />
                            <span className="text-[9px] text-slate-400 font-medium">
                              {pt.date_label}
                            </span>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>

                {/* Perbandingan Wilayah */}
                <div className="p-4 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="text-xs font-extrabold text-slate-800">Perbandingan Wilayah</div>
                  <div className="grid grid-cols-2 gap-2">
                    {selectedCommodity.regional_prices.map((rp, idx) => (
                      <div
                        key={rp.region}
                        className={`p-2.5 rounded-xl border text-xs ${
                          idx === 0 || (marketRegion === 'JAWA' && rp.region.includes('Jawa'))
                            ? 'bg-emerald-50/50 border-emerald-500'
                            : 'bg-slate-50/60 border-slate-200'
                        }`}
                      >
                        <div className="text-[10px] text-slate-500">{rp.region}</div>
                        <div className="font-extrabold text-slate-900 mt-0.5">
                          {formatIDR(rp.price)}
                        </div>
                        <div className="text-[9px] text-slate-400">{rp.updated_at}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Perbandingan Harga Antar Sumber (SP2KP, PIHPS, Tokopedia, Shopee, Gudang Hotel) */}
                <div className="p-4 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="text-xs font-extrabold text-slate-800">
                    Perbandingan Harga Antar Sumber
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {selectedCommodity.sources.map((src) => (
                      <div
                        key={src.source_name}
                        className="py-2 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-700">{src.source_name}</span>
                          {src.badge && (
                            <span
                              className={`px-2 py-0.2 rounded-full text-[9px] font-bold ${
                                src.badge === 'Termurah'
                                  ? 'bg-emerald-600 text-white'
                                  : src.badge === 'Gudang Hotel'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-teal-600 text-white'
                              }`}
                            >
                              {src.badge}
                            </span>
                          )}
                          {src.url && (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-700 hover:text-emerald-950 inline-flex items-center gap-0.5 text-[10px] font-semibold"
                              title={`Buka ${src.source_name}`}
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        <span className="font-extrabold text-slate-900">
                          {formatIDR(src.price)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Estimasi Dampak ke HPP */}
                <div className="p-4 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="text-xs font-extrabold text-slate-800">
                    Estimasi Dampak ke HPP
                  </div>
                  <select
                    value={impactSelectedWorksheetId}
                    onChange={(e) => setImpactSelectedWorksheetId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
                  >
                    <option value="MANUAL">Input HPP manual</option>
                    {savedWorksheets.map((w) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.product_name} (HPP {formatIDR(w.total_hpp)})
                      </option>
                    ))}
                  </select>
                  {impactSelectedWorksheetId === 'MANUAL' && (
                    <input
                      type="number"
                      min="0"
                      value={impactManualHpp}
                      onChange={(e) => setImpactManualHpp(e.target.value)}
                      placeholder="HPP produk (Rp)"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                    />
                  )}
                </div>

                {/* Action Buttons */}
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleUseMarketPriceInCalculator(selectedCommodity)}
                    className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Gunakan Harga Ini di Kalkulator HPP</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const text = `${selectedCommodity.name} (${selectedCommodity.unit}): Jawa ${formatIDR(
                        selectedCommodity.java_price
                      )} | Nasional ${formatIDR(selectedCommodity.national_price)} (${
                        selectedCommodity.primary_source
                      })`;
                      void navigator.clipboard?.writeText(text);
                      alert('Rincian harga berhasil disalin ke clipboard!');
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin Rincian Harga</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom Sticky Summary Bar (Matching Video 1 & Video 2) */}
      {activeMode === 'FNB' && (
        <div className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-xs border-t border-slate-200 px-6 py-3 flex items-center justify-between shadow-lg">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-800">
              <Calculator className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-400">
                TOTAL HPP HASIL HITUNG{' '}
                {totalHppPerProduct > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800">
                    Selesai
                  </span>
                )}
              </div>
              <div className="text-sm font-black text-slate-900">
                {totalHppPerProduct > 0 ? formatIDR(totalHppPerProduct) : 'Siap Dihitung'}
              </div>
            </div>
          </div>

          {productName.trim() && (
            <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-xs font-bold text-slate-700">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>{productName.toUpperCase()}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setHasCalculated(true)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
          >
            {hasCalculated ? 'Hitung Ulang HPP' : 'Hitung HPP & Saran'}
          </button>
        </div>
      )}

      {/* Modal: Pick Existing Product from Catalog */}
      {showPickProductModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowPickProductModal(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#123524] text-white flex items-center justify-between shrink-0">
              <h3 className="text-sm font-bold">Pilih Produk dari Katalog HIMS</h3>
              <button
                type="button"
                onClick={() => setShowPickProductModal(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-100 bg-slate-50/60 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pickProductSearch}
                  onChange={(e) => setPickProductSearch(e.target.value)}
                  placeholder="Cari nama produk atau kode SKU..."
                  autoFocus
                  className="w-full pl-8 pr-8 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
                {pickProductSearch && (
                  <button
                    type="button"
                    onClick={() => setPickProductSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="p-4 flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
              {(() => {
                const q = pickProductSearch.trim().toLowerCase();
                const filtered = catalogProducts.filter((cp) => {
                  if (!q) return true;
                  return (
                    cp.name.toLowerCase().includes(q) ||
                    String(cp.item_code || '').toLowerCase().includes(q) ||
                    String(cp.category_name || '').toLowerCase().includes(q)
                  );
                });
                if (filtered.length === 0) {
                  return (
                    <div className="py-8 text-center text-slate-400">
                      Tidak ada produk yang cocok dengan pencarian.
                    </div>
                  );
                }
                return filtered.map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    onClick={() => {
                      setSelectedProductId(cp.id);
                      setProductName(cp.name);
                      setCategoryName(cp.category_name || '');
                      if (cp.price && Number(cp.price) > 0) {
                        setSellingPriceInput(String(Math.round(Number(cp.price))));
                      }
                      setShowPickProductModal(false);
                    }}
                    className="w-full py-2.5 px-3 text-left hover:bg-emerald-50 flex items-center justify-between rounded-lg cursor-pointer"
                  >
                    <div>
                      <div className="font-bold text-slate-800">{cp.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {cp.category_name || 'Tanpa Kategori'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-emerald-800">
                        {cp.price ? formatIDR(cp.price) : '-'}
                      </div>
                      {Number(cp.cost_price ?? cp.last_cost ?? cp.average_cost ?? 0) > 0 && (
                        <div className="text-[10px] text-slate-400">
                          HPP: {formatIDR(cp.cost_price ?? cp.last_cost ?? cp.average_cost)}
                        </div>
                      )}
                    </div>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Ambil Item dari Master Produk (Produk Jadi, Setengah Jadi, dan Bahan Baku) */}
      {showSemiFinishedModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowSemiFinishedModal(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#123524] text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold">Ambil Item dari Master Produk</h3>
                <p className="text-[11px] text-emerald-100/80 mt-0.5">
                  Pilih dari Bahan Baku, Setengah Jadi, atau Produk Jadi di Master Produk
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSemiFinishedModal(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search Input & Type Filter Pills */}
            <div className="p-3.5 border-b border-slate-100 bg-slate-50/70 space-y-2.5 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={masterItemSearch}
                  onChange={(e) => setMasterItemSearch(e.target.value)}
                  placeholder="Cari nama bahan baku, setengah jadi, produk jadi, atau SKU..."
                  autoFocus
                  className="w-full pl-8 pr-8 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
                {masterItemSearch && (
                  <button
                    type="button"
                    onClick={() => setMasterItemSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'ALL', label: 'Semua Item' },
                  { key: 'RAW_MATERIAL', label: 'Bahan Baku' },
                  { key: 'SEMI_FINISHED', label: 'Setengah Jadi' },
                  { key: 'FINISHED_GOOD', label: 'Produk Jadi' },
                ].map((tab) => {
                  const active = masterItemTypeFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setMasterItemTypeFilter(tab.key as any)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        active
                          ? 'bg-[#123524] text-white shadow-2xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
              {(() => {
                const q = masterItemSearch.trim().toLowerCase();
                const masterCandidates = catalogProducts.filter((cp) => {
                  const pType = String(cp.product_type || 'FINISHED_GOOD').toUpperCase();
                  if (!['RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED_GOOD'].includes(pType)) {
                    return false;
                  }
                  if (masterItemTypeFilter !== 'ALL' && pType !== masterItemTypeFilter) {
                    return false;
                  }
                  if (q) {
                    return (
                      cp.name.toLowerCase().includes(q) ||
                      String(cp.item_code || '').toLowerCase().includes(q) ||
                      String(cp.category_name || '').toLowerCase().includes(q)
                    );
                  }
                  return true;
                });

                if (masterCandidates.length === 0) {
                  return (
                    <div className="py-8 text-center text-slate-400">
                      Tidak ada item Master Produk yang cocok dengan pencarian.
                    </div>
                  );
                }

                return masterCandidates.map((cp) => {
                  const pType = String(cp.product_type || 'FINISHED_GOOD').toUpperCase();
                  const typeBadge =
                    pType === 'RAW_MATERIAL'
                      ? { label: 'Bahan Baku', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
                      : pType === 'SEMI_FINISHED'
                      ? { label: 'Setengah Jadi', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                      : { label: 'Produk Jadi', cls: 'bg-sky-50 text-sky-800 border-sky-200' };

                  const rawCost = Number(cp.cost_price ?? cp.last_cost ?? cp.average_cost ?? 0);
                  const fallbackPrice = Number(cp.price ?? 0);
                  const costVal = Math.round(rawCost > 0 ? rawCost : fallbackPrice);
                  const unitRaw = String(cp.canonical_base_unit_code || cp.base_unit || 'Pcs').trim();
                  const unitLower = unitRaw.toLowerCase();

                  return (
                    <button
                      key={cp.id}
                      type="button"
                      onClick={() => {
                        const isKg = ['kg', 'kilogram', 'kilo'].includes(unitLower);
                        const isLiter = ['l', 'lt', 'ltr', 'liter'].includes(unitLower);
                        const isGram = ['g', 'gr', 'gram'].includes(unitLower);
                        const isMl = ['ml', 'mililiter'].includes(unitLower);

                        const nextPurchaseUnit = isKg
                          ? 'kg'
                          : isLiter
                          ? 'liter'
                          : isGram
                          ? 'gram'
                          : isMl
                          ? 'ml'
                          : PURCHASE_UNITS.includes(unitLower)
                          ? unitLower
                          : 'pcs';
                        const nextUsageUnit = isKg
                          ? 'gram'
                          : isLiter
                          ? 'ml'
                          : isGram
                          ? 'gram'
                          : isMl
                          ? 'ml'
                          : USAGE_UNITS.includes(unitLower)
                          ? unitLower
                          : 'pcs';
                        const nextUsageQty = isKg || isLiter ? '100' : isGram || isMl ? '50' : '1';

                        const newRow: HppIngredientRow = {
                          id: `mst-${Date.now()}`,
                          product_id: cp.id,
                          name: String(cp.name || '').toUpperCase(),
                          usage_qty: nextUsageQty,
                          usage_unit: nextUsageUnit,
                          purchase_price: String(costVal),
                          purchase_qty: '1',
                          purchase_unit: nextPurchaseUnit,
                          subtotal: 0,
                          source_badge: 'Master Produk HIMS',
                          master_match_type: pType === 'RAW_MATERIAL' || pType === 'SEMI_FINISHED' ? 'EXACT' : undefined,
                          matched_master_id: cp.id,
                          matched_master_name: String(cp.name || '').toUpperCase(),
                          matched_master_code: cp.item_code || null,
                        };

                        setVariableRows((prev) => {
                          const emptyIdx = prev.findIndex((r) => !r.name.trim());
                          if (emptyIdx >= 0) {
                            const clone = [...prev];
                            clone[emptyIdx] = newRow;
                            return clone;
                          }
                          return [...prev, newRow];
                        });
                        setShowSemiFinishedModal(false);
                      }}
                      className="w-full py-2.5 px-3 text-left hover:bg-amber-50/70 flex items-center justify-between gap-2 rounded-lg cursor-pointer transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-800">{cp.name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${typeBadge.cls}`}
                          >
                            {typeBadge.label}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {cp.item_code ? `${cp.item_code} • ` : ''}Satuan: {cp.base_unit || 'Pcs'}
                          {cp.category_name ? ` • ${cp.category_name}` : ''}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-extrabold text-amber-800">
                          {costVal > 0 ? formatIDR(costVal) : 'Rp 0'}
                        </span>
                        <div className="text-[9px] text-slate-400">
                          {rawCost > 0 ? 'Harga Beli / HPP' : fallbackPrice > 0 ? 'Harga Jual' : 'Belum ada harga'}
                        </div>
                      </div>
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Modal: History Worksheets */}
      {showHistoryModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowHistoryModal(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#123524] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Riwayat Perhitungan HPP Tersimpan</h3>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
              {savedWorksheets.length === 0 ? (
                <div className="py-8 text-center text-slate-400">
                  Belum ada riwayat perhitungan yang disimpan.
                </div>
              ) : (
                savedWorksheets.map((w) => (
                  <div
                    key={w.id}
                    className="py-3 px-2 flex items-center justify-between gap-2 hover:bg-slate-50 rounded-lg group"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setWorksheetName(w.worksheet_name || 'OAK Lawang');
                        setSelectedProductId(w.product_id || null);
                        setProductName(w.product_name || '');
                        setCategoryName(w.category_name || '');
                        setOutputType(
                          w.output_type === 'SEMI_FINISHED' ? 'SEMI_FINISHED' : 'FINISHED_GOOD'
                        );
                        if (Array.isArray(w.variable_items)) {
                          setVariableRows(
                            w.variable_items.map((vi: any, idx: number) => ({
                              id: `hist-${idx}`,
                              product_id: vi.product_id || null,
                              name: String(vi.name || '').toUpperCase(),
                              usage_qty: String(vi.usage_qty ?? 0),
                              usage_unit: String(vi.usage_unit || 'gram'),
                              purchase_price: String(vi.purchase_price ?? 0),
                              purchase_qty: String(vi.purchase_qty ?? 1),
                              purchase_unit: String(vi.purchase_unit || 'kg'),
                              subtotal: Number(vi.subtotal || 0),
                            }))
                          );
                        }
                        setSellingPriceInput(
                          w.selling_price ? String(Math.round(Number(w.selling_price))) : ''
                        );
                        setHasCalculated(true);
                        setShowHistoryModal(false);
                      }}
                      className="flex-1 text-left cursor-pointer"
                    >
                      <div className="font-bold text-slate-900">{w.product_name}</div>
                      <div className="text-[10px] text-slate-500">
                        HPP: <strong>{formatIDR(w.total_hpp)}</strong> • Harga Jual:{' '}
                        <strong>{formatIDR(w.selling_price)}</strong>
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={deletingWorksheetId === Number(w.id)}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteWorksheet(Number(w.id));
                      }}
                      title="Hapus riwayat perhitungan ini"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
