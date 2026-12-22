import React, { useEffect, useState, useRef } from 'react';
import { Utensils, Plus, Minus, Check, Printer } from 'lucide-react';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

export interface BreakfastSelectionItem {
  product_id: number;
  item_code?: string;
  name: string;
  quantity: number;
  unit_hpp?: number;
}

export interface BreakfastPaxSelection {
  pax_index: number;
  pax_label: string;
  pax_type: 'INCLUDED' | 'EXTRA_ADULT' | 'EXTRA_CHILD';
  main_product_id: number | null;
  main_name?: string | null;
  drink_product_id: number | null;
  drink_name?: string | null;
  included_side_ids: number[];
}

export interface BreakfastPackageMeta {
  pax_selections?: BreakfastPaxSelection[];
  extra_adults?: number;
  extra_children?: number;
  adult_rate?: number;
  child_rate?: number;
  extra_charge_total?: number;
}

export interface CatalogItem {
  id?: number;
  product_id: number;
  item_code: string;
  name: string;
  category?: string;
  category_name?: string;
  price?: number;
  variants?: any[];
  unit_hpp: number;
  is_breakfast_package_option: boolean;
  breakfast_option_role: 'MAIN' | 'AUTO_SIDE' | 'DRINK' | 'RATE_CARD';
}

interface BreakfastPackageSelectorProps {
  propertyId: number;
  value: BreakfastSelectionItem[];
  onChange: (next: BreakfastSelectionItem[], nextMeta?: BreakfastPackageMeta) => void;
  meta?: BreakfastPackageMeta | null;
  isIncludedBreakfastPlan?: boolean;
  includedPaxCount?: number;
  nights?: number;
  compact?: boolean;
  onSaveDirect?: (items: BreakfastSelectionItem[], meta?: BreakfastPackageMeta | null) => Promise<void>;
  savingDirect?: boolean;
  printContext?: {
    roomNumber?: string | null;
    roomTypeName?: string | null;
    guestName?: string | null;
    bid?: string | null;
    checkIn?: string | null;
    checkOut?: string | null;
  };
}

let cachedCatalogByProperty: Record<number, CatalogItem[]> = {};

export function invalidateBreakfastCatalogCache(propertyId?: number) {
  if (propertyId) {
    delete cachedCatalogByProperty[propertyId];
  } else {
    cachedCatalogByProperty = {};
  }
}

export function isBreakfastRatePlan(
  plan?: {
    name?: string | null;
    code?: string | null;
    meal_plan?: string | null;
    meal_plan_code?: string | null;
    breakfast_included?: boolean | null;
  } | null,
  ratePlanLabel?: string | null
): boolean {
  if (plan) {
    if (plan.breakfast_included === true) return true;
    const mp = String(plan.meal_plan_code || plan.meal_plan || '').trim().toUpperCase();
    if (['WB', 'BB', 'HB', 'FB', 'AI'].includes(mp)) return true;
    const nm = String(plan.name || '').trim().toUpperCase();
    const cd = String(plan.code || '').trim().toUpperCase();
    if (/- BF\b|\bWITH BREAKFAST\b|\bBREAKFAST\b/.test(nm) || /_BF\b|-BF\b/.test(cd)) return true;
  }
  if (ratePlanLabel) {
    const lbl = String(ratePlanLabel).trim().toUpperCase();
    if (/- BF\b|\bWITH BREAKFAST\b|\bBREAKFAST\b|\bWB\b|\bBB\b/.test(lbl)) return true;
  }
  return false;
}

function cleanDisplayDishName(rawName: string): string {
  return String(rawName || '')
    .replace(/^BF\s+/i, '')
    .trim();
}

export const BreakfastPackageSelector: React.FC<BreakfastPackageSelectorProps> = ({
  propertyId,
  value,
  onChange,
  meta = null,
  isIncludedBreakfastPlan = true,
  includedPaxCount,
  nights = 1,
  onSaveDirect,
  savingDirect = false,
  printContext,
}) => {
  const propId = Number(propertyId) || 1;
  const [catalog, setCatalog] = useState<CatalogItem[]>(cachedCatalogByProperty[propId] || []);
  const [loading, setLoading] = useState<boolean>(!cachedCatalogByProperty[propId]);
  const [savedNotice, setSavedNotice] = useState(false);

  const effectiveIncludedPax = isIncludedBreakfastPlan
    ? includedPaxCount !== undefined && includedPaxCount > 0
      ? includedPaxCount
      : 2
    : 0;

  const [localItems, setLocalItems] = useState<BreakfastSelectionItem[]>(Array.isArray(value) ? value : []);
  const [extraAdults, setExtraAdults] = useState<number>(Math.max(0, Number(meta?.extra_adults || 0)));
  const [extraChildren, setExtraChildren] = useState<number>(Math.max(0, Number(meta?.extra_children || 0)));

  const userEditedRef = useRef(false);
  const prevIncludedPaxRef = useRef<number>(effectiveIncludedPax);
  const lastSyncKeyRef = useRef<string>('');

  useEffect(() => {
    let active = true;
    if (!cachedCatalogByProperty[propId]) {
      setLoading(true);
    }
    authenticatedFetch(`/api/reservations/breakfast-catalog?property_id=${propId}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Failed'))))
      .then((data) => {
        if (!active) return;
        const rawList: any[] = Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.items)
          ? data.items
          : [];
        const mapped: CatalogItem[] = rawList.map((it: any) => ({
          id: Number(it.id || it.product_id),
          product_id: Number(it.product_id || it.id),
          item_code: String(it.item_code || ''),
          name: String(it.name || ''),
          category_name: String(it.category_name || 'BREAKFAST'),
          price: Number(it.price || 0),
          variants: Array.isArray(it.variants) ? it.variants : [],
          unit_hpp: Number(it.unit_hpp || 0),
          is_breakfast_package_option: Boolean(it.is_breakfast_package_option),
          breakfast_option_role:
            it.breakfast_option_role === 'AUTO_SIDE' ||
            it.breakfast_option_role === 'DRINK' ||
            it.breakfast_option_role === 'RATE_CARD'
              ? it.breakfast_option_role
              : 'MAIN',
        }));
        cachedCatalogByProperty[propId] = mapped;
        setCatalog(mapped);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [propId]);

  const activeOptions = catalog.filter(
    (c) => c.is_breakfast_package_option && c.breakfast_option_role !== 'RATE_CARD'
  );
  const sideOptions = activeOptions.filter((c) => c.breakfast_option_role === 'AUTO_SIDE');

  const rateCardItem = catalog.find(
    (c) => c.breakfast_option_role === 'RATE_CARD' || c.name.trim().toUpperCase() === 'BREAKFAST'
  );
  const adultRate = (() => {
    const v = rateCardItem?.variants?.find((vr: any) => /adult|dewasa/i.test(String(vr.name || '')));
    return v && Number(v.price) > 0 ? Number(v.price) : Number(meta?.adult_rate || 40000);
  })();
  const childRate = (() => {
    const v = rateCardItem?.variants?.find((vr: any) => /child|anak/i.test(String(vr.name || '')));
    return v && Number(v.price) > 0 ? Number(v.price) : Number(meta?.child_rate || 30000);
  })();

  const buildMeta = (nextAdults: number, nextChildren: number): BreakfastPackageMeta => {
    const mult = Math.max(1, Number(nights) || 1);
    return {
      extra_adults: nextAdults,
      extra_children: nextChildren,
      adult_rate: adultRate,
      child_rate: childRate,
      extra_charge_total: (nextAdults * adultRate + nextChildren * childRate) * mult,
    };
  };

  // Sync from parent props when switching reservations (never overwrite active user edits)
  useEffect(() => {
    const incomingKey = JSON.stringify({
      v: value || [],
      ea: meta?.extra_adults || 0,
      ec: meta?.extra_children || 0,
    });
    if (!userEditedRef.current && incomingKey !== lastSyncKeyRef.current) {
      lastSyncKeyRef.current = incomingKey;
      setLocalItems(Array.isArray(value) ? value : []);
      setExtraAdults(Math.max(0, Number(meta?.extra_adults || 0)));
      setExtraChildren(Math.max(0, Number(meta?.extra_children || 0)));
    }
  }, [value, meta]);

  // Handle transitions of Rate Plan (RO <-> With Breakfast, or 2 Pax <-> 3 Pax Triple)
  useEffect(() => {
    if (catalog.length === 0) return;
    const prevInc = prevIncludedPaxRef.current;
    prevIncludedPaxRef.current = effectiveIncludedPax;
    const mult = Math.max(1, Number(nights) || 1);
    const totalPax = effectiveIncludedPax + extraAdults + extraChildren;

    if (totalPax === 0) {
      // Switched to Room Only with 0 Extra -> clear items if any
      if (localItems.length > 0 && prevInc > 0) {
        setLocalItems([]);
        onChange([], buildMeta(0, 0));
      }
      return;
    }

    // If switched into a With Breakfast plan (or changed between 2 Pax and 3 Pax Triple),
    // or initial mount on a NEW reservation draft (!onSaveDirect && !printContext?.bid) with empty items:
    const isExistingReservation = Boolean(onSaveDirect || printContext?.bid);
    if (
      sideOptions.length > 0 &&
      ((!isExistingReservation && effectiveIncludedPax > 0 && localItems.length === 0 && !userEditedRef.current) ||
        (prevInc !== effectiveIncludedPax && effectiveIncludedPax > 0))
    ) {
      const targetSideQty = totalPax * mult;
      const nonSides = localItems.filter(
        (it) =>
          !sideOptions.some(
            (s) =>
              s.product_id === Number(it.product_id) ||
              s.name.trim().toUpperCase() === String(it.name || '').trim().toUpperCase()
          )
      );
      const seededSides: BreakfastSelectionItem[] = sideOptions.map((s) => ({
        product_id: s.product_id,
        item_code: s.item_code,
        name: s.name,
        quantity: targetSideQty,
        unit_hpp: s.unit_hpp,
      }));
      const nextList = [...nonSides, ...seededSides];
      setLocalItems(nextList);
      onChange(nextList, buildMeta(extraAdults, extraChildren));
    }
  }, [catalog.length, effectiveIncludedPax, nights]);

  const getQty = (catItem: CatalogItem): number => {
    const match = localItems.find(
      (v) =>
        (catItem.product_id > 0 && Number(v.product_id) === Number(catItem.product_id)) ||
        String(v.name || '').trim().toUpperCase() === String(catItem.name || '').trim().toUpperCase()
    );
    return match ? Math.max(0, Number(match.quantity) || 0) : 0;
  };

  const setQty = (catItem: CatalogItem, nextQty: number) => {
    userEditedRef.current = true;
    const cleanQty = Math.max(0, Math.round(nextQty));
    const filtered = localItems.filter(
      (v) =>
        !(
          (catItem.product_id > 0 && Number(v.product_id) === Number(catItem.product_id)) ||
          String(v.name || '').trim().toUpperCase() === String(catItem.name || '').trim().toUpperCase()
        )
    );
    if (cleanQty > 0) {
      filtered.push({
        product_id: catItem.product_id,
        item_code: catItem.item_code,
        name: catItem.name,
        quantity: cleanQty,
        unit_hpp: catItem.unit_hpp,
      });
    }
    setLocalItems(filtered);
    onChange(filtered, buildMeta(extraAdults, extraChildren));
  };

  const handleUpdateExtraPax = (type: 'ADULT' | 'CHILD', nextCount: number) => {
    userEditedRef.current = true;
    const clean = Math.max(0, Math.round(nextCount));
    const prevCount = type === 'ADULT' ? extraAdults : extraChildren;
    const delta = clean - prevCount;
    const nextAdults = type === 'ADULT' ? clean : extraAdults;
    const nextChildren = type === 'CHILD' ? clean : extraChildren;
    if (type === 'ADULT') setExtraAdults(clean);
    else setExtraChildren(clean);

    const nextTotalPax = effectiveIncludedPax + nextAdults + nextChildren;
    if (nextTotalPax === 0) {
      setLocalItems([]);
      onChange([], buildMeta(0, 0));
      return;
    }

    let nextItems = [...localItems];
    if (delta !== 0 && sideOptions.length > 0) {
      const mult = Math.max(1, Number(nights) || 1);
      for (const side of sideOptions) {
        const curQty = getQty(side);
        const updatedQty = Math.max(0, curQty + delta * mult);
        nextItems = nextItems.filter(
          (v) =>
            !(
              (side.product_id > 0 && Number(v.product_id) === Number(side.product_id)) ||
              String(v.name || '').trim().toUpperCase() === String(side.name || '').trim().toUpperCase()
            )
        );
        if (updatedQty > 0) {
          nextItems.push({
            product_id: side.product_id,
            item_code: side.item_code,
            name: side.name,
            quantity: updatedQty,
            unit_hpp: side.unit_hpp,
          });
        }
      }
      setLocalItems(nextItems);
    }

    onChange(nextItems, buildMeta(nextAdults, nextChildren));
  };

  const multNights = Math.max(1, Number(nights) || 1);
  const extraChargeTotal = (extraAdults * adultRate + extraChildren * childRate) * multNights;
  const showMenuGrid = isIncludedBreakfastPlan || extraAdults > 0 || extraChildren > 0;

  const handleDirectSave = async () => {
    if (!onSaveDirect) return;
    await onSaveDirect(localItems, buildMeta(extraAdults, extraChildren));
    userEditedRef.current = false;
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handlePrintThermal = () => {
    const printWin = window.open('', '_blank', 'width=380,height=640');
    if (!printWin) return;
    const roomStr = printContext?.roomNumber
      ? `Kamar ${printContext.roomNumber}${printContext.roomTypeName ? ` (${printContext.roomTypeName})` : ''}`
      : printContext?.roomTypeName || '-';
    const guestStr = printContext?.guestName || '-';
    const bidStr = printContext?.bid || '-';
    const dateStr =
      printContext?.checkIn && printContext?.checkOut
        ? `${String(printContext.checkIn).slice(0, 10)} s/d ${String(printContext.checkOut).slice(0, 10)}`
        : new Date().toLocaleDateString('id-ID');
    const totalPax = effectiveIncludedPax + extraAdults + extraChildren;
    const rowsHtml =
      localItems.length > 0
        ? localItems
            .map(
              (it) =>
                `<tr>
                  <td style="padding:3px 0;font-weight:700;">${it.quantity}x</td>
                  <td style="padding:3px 4px;">${it.name}</td>
                </tr>`
            )
            .join('')
        : `<tr><td colspan="2" style="padding:4px 0;">Paket Breakfast (${totalPax} Pax)</td></tr>`;

    printWin.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Struk Breakfast - ${roomStr}</title>
  <style>
    @page { size: 58mm auto; margin: 2mm; }
    body {
      font-family: 'Courier New', Courier, monospace;
      width: 54mm;
      margin: 0 auto;
      padding: 4px;
      font-size: 11px;
      color: #000;
    }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .line { border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    .meta td { padding: 1.5px 0; vertical-align: top; }
    @media print {
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="center bold" style="font-size:13px;">OAK LAWANG HOTEL</div>
  <div class="center bold">KUPON PESANAN BREAKFAST</div>
  <div class="line"></div>
  <table class="meta">
    <tr><td style="width:36%;">Kamar</td><td>: <b>${roomStr}</b></td></tr>
    <tr><td>Tamu</td><td>: ${guestStr}</td></tr>
    <tr><td>Booking</td><td>: ${bidStr}</td></tr>
    <tr><td>Tanggal</td><td>: ${dateStr}</td></tr>
    <tr><td>Jml Pax</td><td>: <b>${totalPax} Pax</b></td></tr>
  </table>
  <div class="line"></div>
  <div class="bold" style="margin-bottom:3px;">MENU SARAPAN:</div>
  <table>${rowsHtml}</table>
  <div class="line"></div>
  ${
    extraChargeTotal > 0
      ? `<div class="bold" style="margin-bottom:4px;">Extra Breakfast: Rp ${extraChargeTotal.toLocaleString('id-ID')}</div><div class="line"></div>`
      : ''
  }
  <div class="center" style="font-size:10px;margin-top:4px;">
    Serahkan struk ini kepada petugas Resto saat jam sarapan pagi.
  </div>
  <div class="no-print center" style="margin-top:12px;">
    <button onclick="window.print()" style="padding:6px 14px;font-weight:bold;cursor:pointer;">🖨️ Print Sekarang</button>
  </div>
  <script>setTimeout(() => { window.print(); }, 250);</script>
</body>
</html>`);
    printWin.document.close();
  };

  return (
    <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 space-y-2">
      {/* Compact Header + Extra Breakfast Counters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-500 text-white">
            <Utensils className="w-3.5 h-3.5" />
          </span>
          <span className="text-xs font-bold text-amber-950">Menu Breakfast</span>
          {extraChargeTotal > 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-700 text-white">
              +Rp {extraChargeTotal.toLocaleString('id-ID')}
            </span>
          )}
        </div>

        {/* Extra Breakfast Adult & Child Inline Stepper */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-amber-300">
            <span className="font-semibold text-amber-950">
              Extra Adult <span className="text-stone-500">({Math.round(adultRate / 1000)}k)</span>:
            </span>
            <button
              type="button"
              onClick={() => handleUpdateExtraPax('ADULT', extraAdults - 1)}
              disabled={extraAdults <= 0}
              className="w-5 h-5 rounded flex items-center justify-center border border-slate-300 bg-stone-50 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="w-5 text-center font-bold text-slate-900">{extraAdults}</span>
            <button
              type="button"
              onClick={() => handleUpdateExtraPax('ADULT', extraAdults + 1)}
              className="w-5 h-5 rounded flex items-center justify-center bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-amber-300">
            <span className="font-semibold text-amber-950">
              Child <span className="text-stone-500">({Math.round(childRate / 1000)}k)</span>:
            </span>
            <button
              type="button"
              onClick={() => handleUpdateExtraPax('CHILD', extraChildren - 1)}
              disabled={extraChildren <= 0}
              className="w-5 h-5 rounded flex items-center justify-center border border-slate-300 bg-stone-50 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="w-5 text-center font-bold text-slate-900">{extraChildren}</span>
            <button
              type="button"
              onClick={() => handleUpdateExtraPax('CHILD', extraChildren + 1)}
              className="w-5 h-5 rounded flex items-center justify-center bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Menu Grid ONLY shown when Rate Plan is With Breakfast OR Extra Adult/Child > 0 */}
      {showMenuGrid && (
        <>
          {loading ? (
            <div className="text-xs text-amber-700 py-1.5">Memuat menu...</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {activeOptions.map((item) => {
                const qty = getQty(item);
                const active = qty > 0;
                return (
                  <div
                    key={item.product_id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border transition ${
                      active
                        ? 'bg-emerald-50/90 border-emerald-400'
                        : 'bg-white/95 border-amber-200/80'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-800 truncate">{item.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setQty(item, qty - 1)}
                        disabled={qty <= 0}
                        className="w-6 h-6 rounded-md flex items-center justify-center border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        value={qty}
                        onChange={(e) => setQty(item, Number(e.target.value) || 0)}
                        className="w-9 text-center text-xs font-bold text-slate-900 bg-white border border-slate-300 rounded-md py-0.5"
                      />
                      <button
                        type="button"
                        onClick={() => setQty(item, qty + 1)}
                        className="w-6 h-6 rounded-md flex items-center justify-center border border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Compact Footer: Summary + Print Thermal + Save */}
      {(showMenuGrid || (onSaveDirect && userEditedRef.current) || savedNotice) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-200/80">
          <div className="text-[11px] text-amber-950 font-medium truncate max-w-full">
            {savedNotice ? (
              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                <Check className="w-3.5 h-3.5" /> Tersimpan!
              </span>
            ) : localItems.length > 0 ? (
              <span>
                📋 {localItems.map((it) => `${it.quantity}x ${cleanDisplayDishName(it.name)}`).join(', ')}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            {localItems.length > 0 && (
              <button
                type="button"
                onClick={handlePrintThermal}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Struk</span>
              </button>
            )}
            {onSaveDirect && (
              <button
                type="button"
                onClick={handleDirectSave}
                disabled={savingDirect}
                className="px-3 py-1 rounded-lg text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50 transition cursor-pointer"
              >
                {savingDirect ? 'Menyimpan...' : 'Simpan Menu'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
