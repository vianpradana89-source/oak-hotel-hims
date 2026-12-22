import { useState, useEffect, useRef, useMemo } from 'react';
import type {
  QuotationDraft,
  QuotationDraftItem,
  QuotationAdjustmentType,
} from './quotationDraft';
import {
  createQuotationDraftItem,
  calculateQuotationDraftTotals,
  calculateQuotationItemDiscount,
} from './quotationDraft';
import { formatHotelCurrency } from './GuestDocumentContent';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

function formatThousandDots(val: number | string | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';
  const digits = String(val).replace(/\D/g, '');
  if (!digits) return '0';
  return Number(digits).toLocaleString('id-ID');
}

function parseThousandDots(raw: string): number {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) ? num : 0;
}

function formatIndoDateShort(dateStr: string): string {
  try {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('id-ID', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return dateStr;
  }
}

interface RoomTypeOption {
  id: number;
  code: string;
  name: string;
  base_rate: number;
  is_active?: boolean;
}

interface RatePlanOption {
  id: number;
  room_type_id: number;
  code: string;
  name: string;
  meal_plan: string;
  base_rate: number;
  is_active?: boolean;
  inclusion?: string;
}

interface NightlyBreakdownItem {
  stay_date: string;
  day_of_week: number;
  final_room_rate: number;
  base_rate: number;
}

interface QuoteCacheItem {
  nights: number;
  room_subtotal: number;
  effective_average_nightly_rate: number;
  nightly_breakdown: NightlyBreakdownItem[];
  has_varying_rates: boolean;
}

interface AvailableRoom {
  id: number;
  room_number: string;
  floor: string | null;
  name: string | null;
}

interface AvailableRoomTypeGroup {
  id: number;
  code: string;
  name: string;
  rooms: AvailableRoom[];
}

export interface QuotationEditorProps {
  draft: QuotationDraft;
  onChange: (draft: QuotationDraft) => void;
  propertyId?: number;
  authFetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

export default function QuotationEditor({ draft, onChange, propertyId, authFetch }: QuotationEditorProps) {
  const fetchFn = authFetch || authenticatedFetch;

  // Master Room Types & Rate Plans
  const [roomTypes, setRoomTypes] = useState<RoomTypeOption[]>([]);
  const [ratePlans, setRatePlans] = useState<RatePlanOption[]>([]);
  const [masterLoading, setMasterLoading] = useState<boolean>(false);

  // Active autocomplete popover index (which item row is currently active)
  const [activeAutocompleteIndex, setActiveAutocompleteIndex] = useState<number | null>(null);

  // Cache for price quotes: key = `${propertyId}_${roomTypeId}_${ratePlanId}_${checkIn}_${checkOut}`
  const [quotesCache, setQuotesCache] = useState<Record<string, QuoteCacheItem>>({});
  const [quotesLoading, setQuotesLoading] = useState<boolean>(false);

  // Ref for handling clicks outside
  const autocompleteContainerRef = useRef<HTMLDivElement | null>(null);

  // Available physical rooms for Pro Forma mode
  const [showRoomPicker, setShowRoomPicker] = useState<boolean>(false);
  const [availableRoomsData, setAvailableRoomsData] = useState<AvailableRoomTypeGroup[] | null>(null);
  const [availableRoomsLoading, setAvailableRoomsLoading] = useState<boolean>(false);
  const [availableRoomsError, setAvailableRoomsError] = useState<string | null>(null);

  // Auto-close room picker when switching back to quotation mode
  useEffect(() => {
    if (draft.docType !== 'proforma') {
      setShowRoomPicker(false);
    }
  }, [draft.docType]);

  const fetchAvailableRooms = async () => {
    if (!propertyId || !draft.checkIn || !draft.checkOut || draft.checkIn >= draft.checkOut) {
      return;
    }
    setAvailableRoomsLoading(true);
    setAvailableRoomsError(null);
    try {
      const res = await fetchFn(
        `/api/bookings/create-availability?property_id=${propertyId}&check_in=${draft.checkIn}&check_out=${draft.checkOut}&stay_type=OVERNIGHT`
      );
      if (res.ok) {
        const json = await res.json();
        const roomTypesList: AvailableRoomTypeGroup[] = Array.isArray(json?.data?.room_types)
          ? json.data.room_types
          : [];
        setAvailableRoomsData(roomTypesList);
      } else {
        const errJson = await res.json().catch(() => null);
        setAvailableRoomsError(errJson?.message || 'Gagal memuat ketersediaan kamar.');
      }
    } catch (err: any) {
      setAvailableRoomsError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setAvailableRoomsLoading(false);
    }
  };

  useEffect(() => {
    if (
      draft.checkIn &&
      draft.checkOut &&
      draft.checkIn < draft.checkOut &&
      propertyId
    ) {
      fetchAvailableRooms();
    }
  }, [draft.checkIn, draft.checkOut, propertyId]);

  const selectedRooms = useMemo(() => {
    if (!draft.roomNumber) return [];
    return draft.roomNumber
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }, [draft.roomNumber]);

  const toggleRoomSelection = (roomNum: string) => {
    const current = draft.roomNumber
      ? draft.roomNumber.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const index = current.indexOf(roomNum);
    let updated: string[];
    if (index >= 0) {
      updated = current.filter((r) => r !== roomNum);
    } else {
      updated = [...current, roomNum];
    }
    updateDraftField('roomNumber', updated.join(', '));
  };

  // Click outside & Escape listener
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        autocompleteContainerRef.current &&
        !autocompleteContainerRef.current.contains(event.target as Node)
      ) {
        setActiveAutocompleteIndex(null);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setActiveAutocompleteIndex(null);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Fetch Master Room Types and Rate Plans on mount or when propertyId changes
  useEffect(() => {
    if (!propertyId) return;
    let cancelled = false;

    async function loadMasterData() {
      setMasterLoading(true);
      try {
        const [rtRes, rpRes] = await Promise.all([
          fetchFn(`/api/room-types?property_id=${propertyId}&active=true`),
          fetchFn(`/api/pricing/rate-plans?property_id=${propertyId}&is_active=true`),
        ]);

        if (!cancelled && rtRes.ok) {
          const rtJson = await rtRes.json();
          const rts: RoomTypeOption[] = Array.isArray(rtJson?.data)
            ? rtJson.data
            : Array.isArray(rtJson)
            ? rtJson
            : [];
          setRoomTypes(rts.filter((r) => r.is_active !== false));
        }

        if (!cancelled && rpRes.ok) {
          const rpJson = await rpRes.json();
          const rps: RatePlanOption[] = Array.isArray(rpJson)
            ? rpJson
            : Array.isArray(rpJson?.data)
            ? rpJson.data
            : [];
          setRatePlans(rps.filter((p) => p.is_active !== false));
        }
      } catch (err) {
        console.error('Gagal memuat master tipe kamar atau rate plan untuk quotation:', err);
      } finally {
        if (!cancelled) setMasterLoading(false);
      }
    }

    loadMasterData();

    return () => {
      cancelled = true;
    };
  }, [propertyId, fetchFn]);

  // Valid stay dates check
  const hasValidDates = Boolean(
    draft.checkIn &&
    draft.checkOut &&
    draft.checkIn < draft.checkOut
  );

  const stayNightsCount = useMemo(() => {
    if (!hasValidDates || !draft.checkIn || !draft.checkOut) return 0;
    try {
      const dIn = new Date(draft.checkIn + 'T00:00:00');
      const dOut = new Date(draft.checkOut + 'T00:00:00');
      const diffMs = dOut.getTime() - dIn.getTime();
      const n = Math.round(diffMs / (1000 * 60 * 60 * 24));
      return n > 0 ? n : 1;
    } catch {
      return 1;
    }
  }, [hasValidDates, draft.checkIn, draft.checkOut]);

  // Fetch quotes for room types when autocomplete is active and dates are valid
  useEffect(() => {
    if (!propertyId || !hasValidDates || activeAutocompleteIndex === null || roomTypes.length === 0) {
      return;
    }

    const checkIn = draft.checkIn!;
    const checkOut = draft.checkOut!;
    const activeItem = draft.items[activeAutocompleteIndex];
    const query = (activeItem?.description || '').trim().toLowerCase();

    // Matching room types for current input
    const matchingRts = roomTypes.filter(
      (rt) => !query || rt.name.toLowerCase().includes(query) || rt.code.toLowerCase().includes(query)
    );

    // Collect pairs needing quote
    const pairsToQuote: { rt: RoomTypeOption; plan: RatePlanOption }[] = [];
    for (const rt of matchingRts) {
      const plans = ratePlans.filter((p) => p.room_type_id === rt.id && p.is_active !== false);
      const effectivePlans = plans.length > 0 ? plans : [
        { id: 0, room_type_id: rt.id, code: 'STD', name: 'Room Only', meal_plan: 'EP', base_rate: rt.base_rate, is_active: true }
      ];
      for (const plan of effectivePlans) {
        const cacheKey = `${propertyId}_${rt.id}_${plan.id || 0}_${checkIn}_${checkOut}`;
        if (!quotesCache[cacheKey]) {
          pairsToQuote.push({ rt, plan });
        }
      }
    }

    if (pairsToQuote.length === 0) return;

    let cancelled = false;
    setQuotesLoading(true);

    (async () => {
      try {
        const results: Record<string, QuoteCacheItem> = {};
        await Promise.all(
          pairsToQuote.map(async ({ rt, plan }) => {
            const cacheKey = `${propertyId}_${rt.id}_${plan.id || 0}_${checkIn}_${checkOut}`;
            try {
              const res = await fetchFn('/api/pricing/quote', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  property_id: propertyId,
                  room_type_id: rt.id,
                  rate_plan_id: plan.id > 0 ? plan.id : undefined,
                  check_in: checkIn,
                  check_out: checkOut,
                  stay_type: 'OVERNIGHT',
                }),
              });
              if (!res.ok) return;
              const json = await res.json();
              const quoteData = json.data || json;
              const breakdown: NightlyBreakdownItem[] = (quoteData.nightly_breakdown || []).map((n: any) => ({
                stay_date: n.stay_date,
                day_of_week: n.day_of_week,
                final_room_rate: Number(n.final_room_rate || n.base_rate || 0),
                base_rate: Number(n.base_rate || 0),
              }));
              const distinctRates = new Set(breakdown.map((n) => n.final_room_rate));
              const hasVaryingRates = distinctRates.size > 1;
              const nights = quoteData.nights || breakdown.length || 1;
              const roomSubtotal = Number(quoteData.room_subtotal || breakdown.reduce((acc, b) => acc + b.final_room_rate, 0));
              const effectiveAvg = nights > 0 ? Math.round(roomSubtotal / nights) : (plan.base_rate || rt.base_rate);

              results[cacheKey] = {
                nights,
                room_subtotal: roomSubtotal,
                effective_average_nightly_rate: effectiveAvg,
                nightly_breakdown: breakdown,
                has_varying_rates: hasVaryingRates,
              };
            } catch {
              // ignore single quote error
            }
          })
        );

        if (!cancelled && Object.keys(results).length > 0) {
          setQuotesCache((prev) => ({ ...prev, ...results }));
        }
      } finally {
        if (!cancelled) setQuotesLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [propertyId, hasValidDates, activeAutocompleteIndex, draft.checkIn, draft.checkOut, draft.items, roomTypes, ratePlans, quotesCache, fetchFn]);

  // Handler: Select single rate or uniform rate
  const handleSelectSingleRate = (
    itemIndex: number,
    rt: RoomTypeOption,
    plan: RatePlanOption,
    ratePerNight: number,
    nights: number
  ) => {
    const mealLabel =
      plan.meal_plan === 'EP' || plan.code.toUpperCase().includes('RO')
        ? 'ROOM ONLY'
        : 'WITH BREAKFAST';

    const itemDescription = `${rt.name} — ${plan.name}`;
    const finalNote = plan.inclusion?.trim() ? plan.inclusion.trim() : mealLabel;
    const finalQty = nights > 0 ? nights : 1;
    const finalUnit = 'malam';

    const updatedItems = draft.items.map((it, i) =>
      i === itemIndex
        ? {
            ...it,
            description: itemDescription,
            qty: finalQty,
            unit: finalUnit,
            unitPrice: ratePerNight,
            note: finalNote,
          }
        : it
    );

    let nextRoomNumber = draft.roomNumber;
    if (draft.docType === 'proforma' && !nextRoomNumber?.trim()) {
      const availableRooms =
        availableRoomsData?.find(
          (g) => g.id === rt.id || g.code.toUpperCase() === rt.code.toUpperCase()
        )?.rooms || [];
      if (availableRooms.length > 0) {
        nextRoomNumber = availableRooms[0].room_number;
      }
    }

    onChange({
      ...draft,
      items: updatedItems,
      roomNumber: nextRoomNumber,
    });

    setActiveAutocompleteIndex(null);
  };

  // Handler: Select Average Daily Rate (ADR) - 1 row with detailed breakdown note
  const handleSelectAverageDailyRate = (
    itemIndex: number,
    rt: RoomTypeOption,
    plan: RatePlanOption,
    quote: QuoteCacheItem
  ) => {
    const breakdownDetails = quote.nightly_breakdown
      .map((b) => `${formatIndoDateShort(b.stay_date)}: ${formatHotelCurrency(b.final_room_rate)}`)
      .join(', ');

    const itemDescription = `${rt.name} — ${plan.name}`;
    const finalNote = `Rata-rata ${quote.nights} Malam: ${formatHotelCurrency(quote.effective_average_nightly_rate)}/malam (${breakdownDetails})`;
    const finalQty = quote.nights > 0 ? quote.nights : 1;
    const finalUnit = 'malam';

    const updatedItems = draft.items.map((it, i) =>
      i === itemIndex
        ? {
            ...it,
            description: itemDescription,
            qty: finalQty,
            unit: finalUnit,
            unitPrice: quote.effective_average_nightly_rate,
            note: finalNote,
          }
        : it
    );

    let nextRoomNumber = draft.roomNumber;
    if (draft.docType === 'proforma' && !nextRoomNumber?.trim()) {
      const availableRooms =
        availableRoomsData?.find(
          (g) => g.id === rt.id || g.code.toUpperCase() === rt.code.toUpperCase()
        )?.rooms || [];
      if (availableRooms.length > 0) {
        nextRoomNumber = availableRooms[0].room_number;
      }
    }

    onChange({
      ...draft,
      items: updatedItems,
      roomNumber: nextRoomNumber,
    });

    setActiveAutocompleteIndex(null);
  };

  // Handler: Select Itemized Nights - Splice row into N rows (one per stay date)
  const handleSelectItemizedNights = (
    itemIndex: number,
    rt: RoomTypeOption,
    plan: RatePlanOption,
    quote: QuoteCacheItem
  ) => {
    const newItemsList = [...draft.items];
    const generatedRows: QuotationDraftItem[] = quote.nightly_breakdown.map((b) =>
      createQuotationDraftItem({
        description: `${rt.name} - ${formatIndoDateShort(b.stay_date)}`,
        qty: 1,
        unit: 'malam',
        unitPrice: b.final_room_rate,
        discountType: 'amount',
        discountValue: 0,
        note: `${plan.name} (Tarif tgl ${formatIndoDateShort(b.stay_date)})`,
      })
    );

    // Replace single row with itemized rows
    newItemsList.splice(itemIndex, 1, ...generatedRows);

    let nextRoomNumber = draft.roomNumber;
    if (draft.docType === 'proforma' && !nextRoomNumber) {
      const availableForRt = availableRoomsData?.find(
        (g) => g.id === rt.id || g.code.toUpperCase() === rt.code.toUpperCase()
      )?.rooms;
      if (availableForRt && availableForRt.length > 0) {
        nextRoomNumber = availableForRt[0].room_number;
      }
    }

    onChange({
      ...draft,
      items: newItemsList,
      roomNumber: nextRoomNumber,
    });

    setActiveAutocompleteIndex(null);
  };
  // Update helpers ensuring immutable updates
  const updateDraftField = <K extends keyof QuotationDraft>(key: K, value: QuotationDraft[K]) => {
    onChange({
      ...draft,
      [key]: value,
    });
  };

  const updateItem = (index: number, patch: Partial<QuotationDraftItem>) => {
    const newItems = draft.items.map((item, idx) => {
      if (idx !== index) return item;
      return {
        ...item,
        ...patch,
      };
    });
    onChange({
      ...draft,
      items: newItems,
    });
  };

  const removeItem = (index: number) => {
    const newItems = draft.items.filter((_, idx) => idx !== index);
    onChange({
      ...draft,
      items: newItems,
    });
  };

  const addItem = () => {
    const newItem = createQuotationDraftItem();
    onChange({
      ...draft,
      items: [...draft.items, newItem],
    });
  };

  // Live financial totals calculation
  const totals = useMemo(() => calculateQuotationDraftTotals(draft), [draft]);

  return (
    <div className="space-y-4 text-stone-800 text-xs sm:text-sm">
      {/* 1. Format Dokumen & Mode Header */}
      <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
            Format Dokumen
          </span>
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${
              draft.mode === 'reservation'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-stone-100 text-stone-700'
            }`}
          >
            {draft.mode === 'reservation' ? 'Sumber: Reservasi' : 'Sumber: Manual'}
          </span>
        </div>

        {/* Format Selector Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onChange({
                ...draft,
                docType: 'quotation',
                showFinancialSummary: false,
                showPaymentInstructions: false,
              });
            }}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              draft.docType !== 'proforma'
                ? 'border-emerald-600 bg-emerald-50/60 ring-1 ring-emerald-600 text-emerald-950 shadow-xs'
                : 'border-stone-200 bg-stone-50/40 text-stone-700 hover:bg-stone-50'
            }`}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold text-stone-900">Quotation / Penawaran Tarif</span>
              {draft.docType !== 'proforma' && (
                <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
              )}
            </div>
            <p className="text-[11px] text-stone-500 leading-snug">
              Informasi tipe kamar &amp; tarif per satuan tanpa total kalkulasi dan tanpa nomor kamar (katalog penawaran awal).
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              onChange({
                ...draft,
                docType: 'proforma',
                showFinancialSummary: true,
                showPaymentInstructions: true,
              });
            }}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              draft.docType === 'proforma'
                ? 'border-emerald-600 bg-emerald-50/60 ring-1 ring-emerald-600 text-emerald-950 shadow-xs'
                : 'border-stone-200 bg-stone-50/40 text-stone-700 hover:bg-stone-50'
            }`}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold text-stone-900">Pro Forma Invoice</span>
              {draft.docType === 'proforma' && (
                <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
              )}
            </div>
            <p className="text-[11px] text-stone-500 leading-snug">
              Tagihan sementara pemesanan teralokasi: mencantumkan nomor kamar, total tagihan, dan rekening transfer.
            </p>
          </button>
        </div>

        {/* Display Options Toggles */}
        <div className="pt-2 border-t border-stone-100 flex flex-wrap gap-4 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              className="rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
              checked={draft.showFinancialSummary ?? draft.docType === 'proforma'}
              onChange={(e) => updateDraftField('showFinancialSummary', e.target.checked)}
            />
            <span className="text-stone-700 font-medium">Tampilkan Ringkasan &amp; Total Tagihan</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              className="rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
              checked={draft.showPaymentInstructions ?? draft.docType === 'proforma'}
              onChange={(e) => updateDraftField('showPaymentInstructions', e.target.checked)}
            />
            <span className="text-stone-700 font-medium">Tampilkan Rekening Transfer Bank</span>
          </label>
        </div>
      </div>

      {/* Customer Section + Quotation Meta - side by side on large screens */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {/* Left card: Informasi Pelanggan */}
        <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
          <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider border-b border-stone-100 pb-2">
            Informasi Pelanggan
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Nama Tamu / Perusahaan <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="Contoh: PT. Maju Bersama / Bpk. Bambang"
                value={draft.customerName}
                onChange={(e) => updateDraftField('customerName', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="Nama PIC jika perwakilan"
                value={draft.contactPerson || ''}
                onChange={(e) => updateDraftField('contactPerson', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Telepon
              </label>
              <input
                type="text"
                className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="08xxxxxxxxxx"
                value={draft.phone || ''}
                onChange={(e) => updateDraftField('phone', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Email
              </label>
              <input
                type="email"
                className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="kontak@email.com"
                value={draft.email || ''}
                onChange={(e) => updateDraftField('email', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Alamat
              </label>
              <input
                type="text"
                className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="Kota / Alamat lengkap"
                value={draft.address || ''}
                onChange={(e) => updateDraftField('address', e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Right card: Detail Penawaran */}
        <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
          <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider border-b border-stone-100 pb-2">
            Detail Penawaran
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Nomor Quotation
              </label>
              <input
                type="text"
                className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="Opsional / Draft manual"
                value={draft.quotationNumber || ''}
                onChange={(e) => updateDraftField('quotationNumber', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Tanggal Quotation <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                value={draft.quotationDate || ''}
                onChange={(e) => updateDraftField('quotationDate', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Referensi / BID
              </label>
              <input
                type="text"
                className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="Contoh: BID-2026-0012"
                value={draft.reference || ''}
                onChange={(e) => updateDraftField('reference', e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Berlaku Sampai
              </label>
              <input
                type="date"
                className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                value={draft.validUntil || ''}
                onChange={(e) => updateDraftField('validUntil', e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600 mb-1">
                Perihal
              </label>
              <input
                type="text"
                className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                placeholder="Contoh: Penawaran Harga Kamar Rombongan"
                value={draft.subject || ''}
                onChange={(e) => updateDraftField('subject', e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 4. Stay Information (Optional) */}
      <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
        <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider border-b border-stone-100 pb-2">
          Informasi Menginap <span className="text-stone-400 font-normal lowercase">(opsional)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Check-in
            </label>
            <input
              type="date"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              value={draft.checkIn || ''}
              onChange={(e) => updateDraftField('checkIn', e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Check-out
            </label>
            <input
              type="date"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              value={draft.checkOut || ''}
              onChange={(e) => updateDraftField('checkOut', e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Jumlah Tamu (Pax)
            </label>
            <input
              type="number"
              min="1"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="-"
              value={draft.guestCount ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                updateDraftField('guestCount', val === '' ? null : Math.max(1, Number(val)));
              }}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-stone-600">
                Nomor Kamar
              </label>
              <div className="flex items-center gap-1.5">
                {draft.docType !== 'proforma' && (
                  <span className="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                    Disembunyikan di cetak
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowRoomPicker((prev) => !prev)}
                  className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${
                    showRoomPicker
                      ? 'bg-emerald-700 text-white border-emerald-800 shadow-xs'
                      : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                  }`}
                  title="Cek dan pilih kamar fisik yang tersedia di tanggal ini"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                  </svg>
                  {showRoomPicker ? 'Tutup Pilihan' : 'Pilih Kamar Tersedia'}
                </button>
              </div>
            </div>
            <div className="relative">
              <input
                type="text"
                className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600 pr-6"
                placeholder={draft.docType !== 'proforma' ? 'Opsional (tidak dicetak pada penawaran tarif)' : 'Contoh: 101, 102 (atau klik tombol di atas)'}
                value={draft.roomNumber || ''}
                onChange={(e) => updateDraftField('roomNumber', e.target.value)}
              />
              {draft.docType === 'proforma' && Boolean(draft.roomNumber) && (
                <button
                  type="button"
                  onClick={() => updateDraftField('roomNumber', '')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 text-xs font-bold leading-none"
                  title="Hapus nomor kamar"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Tipe Kamar
            </label>
            <input
              type="text"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="Contoh: Deluxe King"
              value={draft.roomType || ''}
              onChange={(e) => updateDraftField('roomType', e.target.value)}
            />
          </div>

          {/* Pro Forma Available Room Picker Panel */}
          {draft.docType === 'proforma' && showRoomPicker && (
            <div className="sm:col-span-2 bg-stone-50 border border-emerald-300 rounded-lg p-3 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between pb-1.5 border-b border-stone-200">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                    <svg className="w-3.5 h-3.5 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                    </svg>
                    <span>PILIH NOMOR KAMAR TERSEDIA (PRO FORMA)</span>
                  </div>
                  <div className="text-[11px] text-stone-500">
                    {draft.checkIn && draft.checkOut && draft.checkIn < draft.checkOut ? (
                      <span>
                        Periode: <strong className="text-stone-700">{formatIndoDateShort(draft.checkIn)}</strong> s/d <strong className="text-stone-700">{formatIndoDateShort(draft.checkOut)}</strong>
                      </span>
                    ) : (
                      <span className="text-amber-700 font-medium">
                        Tentukan tanggal Check-in dan Check-out di atas terlebih dahulu.
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {draft.checkIn && draft.checkOut && draft.checkIn < draft.checkOut && (
                    <button
                      type="button"
                      onClick={fetchAvailableRooms}
                      disabled={availableRoomsLoading}
                      className="p-1 text-stone-500 hover:text-emerald-700 hover:bg-stone-100 rounded transition-colors"
                      title="Muat ulang ketersediaan kamar"
                    >
                      <svg className={`w-3.5 h-3.5 ${availableRoomsLoading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowRoomPicker(false)}
                    className="p-1 text-stone-400 hover:text-stone-600 rounded transition-colors text-xs font-bold leading-none"
                    title="Tutup panel pemilih kamar"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Panel Content */}
              {!draft.checkIn || !draft.checkOut || draft.checkIn >= draft.checkOut ? (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5">
                  ⚠️ Silakan tentukan tanggal <strong>Check-in</strong> dan <strong>Check-out</strong> yang valid di atas agar sistem dapat menampilkan nomor kamar yang benar-benar kosong.
                </div>
              ) : availableRoomsLoading ? (
                <div className="flex items-center justify-center py-4 text-xs text-stone-500 gap-2">
                  <div className="w-4 h-4 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                  <span>Memeriksa ketersediaan kamar dari database...</span>
                </div>
              ) : availableRoomsError ? (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2.5 flex items-center justify-between">
                  <span>{availableRoomsError}</span>
                  <button
                    type="button"
                    onClick={fetchAvailableRooms}
                    className="underline text-red-800 font-medium ml-2"
                  >
                    Coba lagi
                  </button>
                </div>
              ) : availableRoomsData ? (
                <div className="space-y-2">
                  {availableRoomsData.length === 0 || availableRoomsData.every((rt) => rt.rooms.length === 0) ? (
                    <div className="text-xs text-stone-600 bg-white border border-stone-200 rounded p-3 text-center">
                      Semua kamar telah terisi (penuh) atau sedang dalam pemeliharaan pada periode ini.
                    </div>
                  ) : (
                    availableRoomsData.map((rt) => {
                      const isMatchingItem = draft.items.some(
                        (it) =>
                          it.description.toLowerCase().includes(rt.name.toLowerCase()) ||
                          it.description.toLowerCase().includes(rt.code.toLowerCase())
                      );
                      return (
                        <div key={rt.id} className="bg-white border border-stone-200 rounded p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-xs font-semibold text-stone-700">
                            <span className="flex items-center gap-1.5">
                              <span>{rt.name}</span>
                              <span className="text-[10px] font-normal text-stone-400">({rt.code})</span>
                              {isMatchingItem && (
                                <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.5 rounded font-medium">
                                  Cocok dengan Item
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] font-normal text-stone-500">
                              {rt.rooms.length} kamar tersedia
                            </span>
                          </div>
                          {rt.rooms.length === 0 ? (
                            <p className="text-[11px] text-stone-400 italic">Tidak ada kamar tersedia untuk tipe ini.</p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {rt.rooms.map((room) => {
                                const isSelected = selectedRooms.includes(room.room_number);
                                return (
                                  <button
                                    key={room.id}
                                    type="button"
                                    onClick={() => toggleRoomSelection(room.room_number)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-all ${
                                      isSelected
                                        ? 'bg-emerald-700 text-white border border-emerald-800 shadow-xs ring-1 ring-emerald-600'
                                        : 'bg-stone-50 hover:bg-emerald-50 text-stone-800 border border-stone-200 hover:border-emerald-300'
                                    }`}
                                  >
                                    {isSelected && <span>✓</span>}
                                    <span>Kamar {room.room_number}</span>
                                    {room.floor && (
                                      <span className={`text-[10px] ${isSelected ? 'text-emerald-200' : 'text-stone-400'}`}>
                                        (Lt. {room.floor})
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {/* Selected Rooms Summary Footer */}
                  <div className="flex items-center justify-between pt-1 border-t border-stone-200 text-xs text-stone-600">
                    <div>
                      {selectedRooms.length > 0 ? (
                        <span>
                          Terpilih: <strong className="text-emerald-800 font-semibold">{selectedRooms.join(', ')}</strong> ({selectedRooms.length} kamar)
                        </span>
                      ) : (
                        <span className="text-stone-400 italic">Belum ada kamar yang dipilih.</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {selectedRooms.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateDraftField('roomNumber', '')}
                          className="text-stone-500 hover:text-red-600 text-xs underline"
                        >
                          Kosongkan
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowRoomPicker(false)}
                        className="bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1 rounded text-xs font-medium shadow-xs"
                      >
                        Selesai
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

       {/* 5. Line Items */}
       <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
         <div className="border-b border-stone-100 pb-2 space-y-1.5">
           <span className="text-xs font-semibold text-stone-700 uppercase tracking-wider">
             Item Penawaran ({draft.items.length})
           </span>
           {draft.docType !== 'proforma' && (
             <div className="p-2 rounded bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900 leading-snug">
               <strong>Format Penawaran Tarif:</strong> Dokumen cetak/PDF akan menampilkan tabel tarif per satuan (tanpa kolom Qty &amp; Subtotal). Gunakan kolom <em>Catatan baris item</em> untuk menambahkan fasilitas kamar.
             </div>
           )}
         </div>

         {draft.items.length === 0 ? (
           <div className="text-center py-6 text-xs text-stone-400 bg-stone-50 rounded border border-dashed border-stone-200">
              Belum ada item penawaran. Klik &quot;+ Tambah Item&quot; untuk menambahkan item.
           </div>
         ) : (
           <div className="space-y-2.5">
             {draft.items.map((item, index) => {
               const { grossTotal, discountAmount: itemDiscAmt, netTotal: itemTotal } =
                 calculateQuotationItemDiscount(item);
               const itemDiscType: QuotationAdjustmentType =
                 item.discountType === 'percent' ? 'percent' : 'amount';
               const itemDiscVal = Number(item.discountValue || 0);
               return (
                 <div
                   key={item.id}
                   className="p-2.5 rounded-lg border border-stone-200 bg-stone-50/50 space-y-2"
                 >
                   {/* Header: Item Index & Delete Button */}
                   <div className="flex items-center justify-between text-xs">
                     <span className="font-semibold text-stone-500">#{index + 1}</span>
                     <button
                       type="button"
                       onClick={() => removeItem(index)}
                       className="text-rose-600 hover:text-rose-800 font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
                     >
                       Hapus
                     </button>
                   </div>

                   {/* Main Fields Row: Deskripsi, Qty, Satuan, Harga Satuan */}
                   <div className="grid grid-cols-12 sm:grid-cols-[minmax(0,1fr)_64px_84px_150px] gap-2">
                     {/* 1. Deskripsi Item with Smart Rate Calendar Autocomplete */}
                     <div
                       className="col-span-12 sm:col-auto min-w-0 relative"
                       ref={activeAutocompleteIndex === index ? autocompleteContainerRef : undefined}
                     >
                       <div className="relative">
                         <input
                           type="text"
                           className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 placeholder-stone-400 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600 bg-white pr-6"
                           placeholder="Deskripsi item * (Ketik tipe kamar cth: Deluxe)"
                           value={item.description}
                           onFocus={() => setActiveAutocompleteIndex(index)}
                           onChange={(e) => {
                             updateItem(index, { description: e.target.value });
                             setActiveAutocompleteIndex(index);
                           }}
                         />
                         <button
                           type="button"
                           tabIndex={-1}
                           onClick={() =>
                             setActiveAutocompleteIndex(activeAutocompleteIndex === index ? null : index)
                           }
                           className="absolute right-1 top-1/2 -translate-y-1/2 text-stone-400 hover:text-emerald-700 text-[11px] px-1 py-0.5 rounded cursor-pointer"
                           title="Buka Referensi Tarif Kamar & Paket"
                         >
                           ▾
                         </button>
                       </div>

                       {/* Autocomplete Popover */}
                       {activeAutocompleteIndex === index && (
                         <div className="absolute top-full left-0 mt-1 z-50 w-full sm:w-[460px] max-h-84 overflow-y-auto bg-white rounded-lg shadow-xl border border-stone-200 p-2.5 space-y-2 text-xs">
                           {/* Popover Header */}
                           <div className="flex items-center justify-between pb-1.5 border-b border-stone-100">
                             <div className="flex items-center gap-1.5">
                               <span className="font-bold text-stone-700 text-[11px] uppercase tracking-wider">
                                 Referensi Tarif Kamar &amp; Paket
                               </span>
                               {quotesLoading && (
                                 <span className="text-[10px] text-emerald-600 animate-pulse font-medium">
                                   • Memuat tarif kalender...
                                 </span>
                               )}
                             </div>
                             <button
                               type="button"
                               onClick={() => setActiveAutocompleteIndex(null)}
                               className="text-stone-400 hover:text-stone-600 font-bold text-xs p-0.5 rounded cursor-pointer"
                               title="Tutup"
                             >
                               ✕
                             </button>
                           </div>

                           {/* Date Context Banner */}
                           {hasValidDates ? (
                             <div className="p-2 rounded bg-emerald-50 border border-emerald-200/80 text-[11px] text-emerald-900 leading-snug flex items-center justify-between">
                               <div>
                                 <span className="font-semibold">📅 Periode:</span> {draft.checkIn} s.d.{' '}
                                 {draft.checkOut}
                                 <span className="ml-1 text-emerald-700 font-bold">
                                   ({stayNightsCount} malam)
                                 </span>
                               </div>
                               <span className="text-[10px] bg-emerald-200/70 text-emerald-800 px-1.5 py-0.5 rounded font-medium">
                                 Tarif Kalender
                               </span>
                             </div>
                           ) : (
                             <div className="p-2 rounded bg-amber-50 border border-amber-200/80 text-[11px] text-amber-900 leading-snug">
                               💡 <strong>Tips:</strong> Pilih tanggal <em>Check-in</em> &amp; <em>Check-out</em> pada
                               bagian <strong>Informasi Menginap</strong> di atas untuk melihat tarif otomatis sesuai kalender
                               (weekday/weekend){draft.docType === 'proforma' ? ' serta ketersediaan nomor kamar' : ''}. Menampilkan <strong>Tarif Dasar (Base Rate)</strong>:
                             </div>
                           )}

                           {/* Master Room Types Suggestions */}
                           {masterLoading ? (
                             <div className="py-4 text-center text-stone-400 text-xs">
                               Memuat master tipe kamar...
                             </div>
                           ) : (() => {
                             const itemQuery = (item.description || '').trim().toLowerCase();
                             const matchingRts = roomTypes.filter(
                               (rt) =>
                                 !itemQuery ||
                                 rt.name.toLowerCase().includes(itemQuery) ||
                                 rt.code.toLowerCase().includes(itemQuery)
                             );

                             if (matchingRts.length === 0) {
                               return (
                                 <div className="py-4 text-center text-stone-400 text-xs">
                                   Tidak ada tipe kamar yang sesuai dengan &quot;{item.description}&quot;.
                                 </div>
                               );
                             }

                             return (
                               <div className="space-y-2">
                                 {matchingRts.map((rt) => {
                                   const rtPlans = ratePlans.filter(
                                     (p) => p.room_type_id === rt.id && p.is_active !== false
                                   );
                                   const effectivePlans: RatePlanOption[] =
                                     rtPlans.length > 0
                                       ? rtPlans
                                       : [
                                           {
                                             id: 0,
                                             room_type_id: rt.id,
                                             code: 'STD',
                                             name: 'Room Only (Tarif Dasar)',
                                             meal_plan: 'EP',
                                             base_rate: rt.base_rate,
                                             is_active: true,
                                           },
                                         ];

                                   return (
                                     <div
                                       key={rt.id}
                                       className="rounded-lg border border-stone-200 bg-stone-50/40 p-2 space-y-1.5"
                                     >
                                       {/* Room Type Header */}
                                       <div className="flex items-center justify-between">
                                         <span className="font-bold text-stone-900 text-xs">
                                           {rt.name}
                                         </span>
                                         <span className="text-[10px] font-mono text-stone-400">
                                           {rt.code}
                                         </span>
                                       </div>

                                       {/* Available physical room numbers for this room type */}
                                        <div className="pt-1 pb-0.5 border-t border-stone-200/60">
                                           {!hasValidDates ? (
                                             <span className="text-[10px] text-amber-700 italic">
                                               ⚠️ Tentukan tanggal Check-in &amp; Check-out di atas untuk melihat ketersediaan nomor kamar.
                                             </span>
                                           ) : availableRoomsLoading ? (
                                             <span className="text-[10px] text-stone-400 animate-pulse">
                                               • Memeriksa ketersediaan nomor kamar...
                                             </span>
                                           ) : (() => {
                                             const availableForRt =
                                               availableRoomsData?.find(
                                                 (g) =>
                                                   g.id === rt.id ||
                                                   g.code.toUpperCase() === rt.code.toUpperCase()
                                               )?.rooms || [];

                                             if (availableForRt.length === 0) {
                                               return (
                                                 <span className="text-[10px] text-rose-600 font-medium bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                                                   ⚠️ Tidak ada kamar fisik tersedia (Penuh)
                                                 </span>
                                               );
                                             }

                                             return (
                                               <div className="flex flex-wrap items-center gap-1">
                                                 <span className="text-[10px] text-stone-600 font-medium">
                                                   Kamar Tersedia ({availableForRt.length}):
                                                 </span>
                                                 {availableForRt.map((r) => {
                                                   const isSelected = selectedRooms.includes(r.room_number);
                                                   return (
                                                     <button
                                                       key={r.id}
                                                       type="button"
                                                       onClick={(e) => {
                                                         e.stopPropagation();
                                                         toggleRoomSelection(r.room_number);
                                                       }}
                                                       className={`text-[10px] px-2 py-0.5 rounded font-bold border transition-colors cursor-pointer ${
                                                         isSelected
                                                           ? 'bg-emerald-700 text-white border-emerald-800 shadow-xs ring-1 ring-emerald-600'
                                                           : 'bg-white hover:bg-emerald-50 text-stone-800 border-stone-300 hover:border-emerald-500'
                                                       }`}
                                                       title={`Klik untuk ${isSelected ? 'membatalkan' : 'mengalokasikan'} Kamar ${r.room_number}`}
                                                     >
                                                       {isSelected ? '✓ ' : ''}Kamar {r.room_number}
                                                       {r.floor ? ` (Lt. ${r.floor})` : ''}
                                                     </button>
                                                   );
                                                 })}
                                               </div>
                                             );
                                           })()}
                                        </div>

                                       {/* Plans under this Room Type */}
                                       <div className="space-y-1.5">
                                         {effectivePlans.map((plan) => {
                                           const cacheKey = `${propertyId}_${rt.id}_${plan.id || 0}_${draft.checkIn}_${draft.checkOut}`;
                                           const quote = hasValidDates ? quotesCache[cacheKey] : null;

                                           const isBreakfast =
                                             plan.meal_plan === 'BB' ||
                                             plan.code.toUpperCase().includes('BF') ||
                                             plan.name.toLowerCase().includes('breakfast');

                                           const hasVaryingRates = quote ? quote.has_varying_rates : false;
                                           const effectiveRate = quote
                                             ? quote.effective_average_nightly_rate
                                             : plan.base_rate > 0
                                             ? plan.base_rate
                                             : rt.base_rate;

                                           return (
                                             <div
                                               key={plan.id}
                                               className="p-2 rounded bg-white border border-stone-200/90 hover:border-emerald-500 transition-colors shadow-2xs space-y-1.5"
                                             >
                                               <div className="flex items-center justify-between gap-1">
                                                 <div className="flex items-center gap-1.5">
                                                   <span className="font-semibold text-stone-800 text-[11px]">
                                                     {plan.name}
                                                   </span>
                                                   <span
                                                     className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                                                       isBreakfast
                                                         ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                                         : 'bg-stone-100 text-stone-700 border border-stone-200'
                                                     }`}
                                                   >
                                                     {isBreakfast ? 'With Breakfast' : 'Room Only'}
                                                   </span>
                                                 </div>

                                                 {!hasVaryingRates && (
                                                   <span className="font-bold text-emerald-800 font-mono text-xs">
                                                     {formatHotelCurrency(effectiveRate)}
                                                     <span className="text-[10px] font-normal text-stone-500">
                                                       {' '}
                                                       /malam
                                                     </span>
                                                   </span>
                                                 )}
                                               </div>

                                               {/* Multi-night varying rates (Weekday vs Weekend) */}
                                               {hasVaryingRates && quote ? (
                                                 <div className="space-y-1.5 pt-1 border-t border-stone-100">
                                                   <div className="flex items-center justify-between text-[11px]">
                                                      <span className="font-medium text-rose-700 bg-rose-50 border border-rose-200 px-1 rounded text-[10px]">
                                                        ⚠️ Tarif Berbeda (Weekday vs Weekend)
                                                      </span>
                                                      <span className="font-mono text-stone-600 text-[11px]">
                                                        Rata-rata:{' '}
                                                        <strong className="text-emerald-800">
                                                          {formatHotelCurrency(
                                                            quote.effective_average_nightly_rate
                                                          )}
                                                        </strong>
                                                        /malam
                                                      </span>
                                                   </div>

                                                   {/* Date pills breakdown */}
                                                   <div className="flex flex-wrap gap-1">
                                                     {quote.nightly_breakdown.map((b) => (
                                                       <span
                                                         key={b.stay_date}
                                                         className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 text-[10px] font-mono border border-stone-200"
                                                       >
                                                         <span>{formatIndoDateShort(b.stay_date)}:</span>
                                                         <strong className="text-stone-900">
                                                           {formatHotelCurrency(b.final_room_rate)}
                                                         </strong>
                                                       </span>
                                                     ))}
                                                   </div>

                                                   {/* Action Buttons: 2 Options */}
                                                   <div className="grid grid-cols-2 gap-1.5 pt-1">
                                                     <button
                                                       type="button"
                                                       onClick={() =>
                                                         handleSelectAverageDailyRate(
                                                           index,
                                                           rt,
                                                           plan,
                                                           quote
                                                         )
                                                       }
                                                       className="p-1.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-medium text-left transition-colors cursor-pointer"
                                                     >
                                                       <div className="font-bold text-emerald-950">
                                                         Rata-rata (1 Baris)
                                                       </div>
                                                       <div className="text-[10px] text-emerald-700 leading-tight">
                                                         {formatHotelCurrency(
                                                           quote.effective_average_nightly_rate
                                                         )}
                                                         /malam + rincian
                                                       </div>
                                                     </button>

                                                     <button
                                                       type="button"
                                                       onClick={() =>
                                                         handleSelectItemizedNights(
                                                           index,
                                                           rt,
                                                           plan,
                                                           quote
                                                         )
                                                       }
                                                       className="p-1.5 rounded bg-stone-100 hover:bg-stone-200 text-stone-900 border border-stone-300 text-[11px] font-medium text-left transition-colors cursor-pointer"
                                                     >
                                                       <div className="font-bold text-stone-950">
                                                         Pecah per Malam
                                                       </div>
                                                       <div className="text-[10px] text-stone-600 leading-tight">
                                                         {quote.nights} baris terpisah per tanggal
                                                       </div>
                                                     </button>
                                                   </div>
                                                 </div>
                                               ) : (
                                                 /* Single rate or uniform rate */
                                                 <div className="flex items-center justify-end pt-1">
                                                   <button
                                                     type="button"
                                                     onClick={() =>
                                                       handleSelectSingleRate(
                                                         index,
                                                         rt,
                                                         plan,
                                                         effectiveRate,
                                                         stayNightsCount
                                                       )
                                                     }
                                                     className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] shadow-xs transition-colors cursor-pointer"
                                                   >
                                                     Pilih Tarif Ini
                                                   </button>
                                                 </div>
                                               )}
                                             </div>
                                           );
                                         })}
                                       </div>
                                     </div>
                                   );
                                 })}
                               </div>
                             );
                           })()}
                         </div>
                       )}
                     </div>

                     {/* 2. Qty */}
                     <div className="col-span-3 sm:col-auto min-w-0">
                       <input
                         type="number"
                         min="0"
                         step="1"
                         className="w-full min-w-0 rounded border border-stone-300 px-2 py-1.5 text-xs text-stone-800 placeholder-stone-400 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600 bg-white text-center"
                         placeholder="Qty"
                         value={item.qty}
                         onChange={(e) => {
                           const val = e.target.value;
                           updateItem(index, {
                             qty: val === '' ? 0 : Math.max(0, Number(val)),
                           });
                         }}
                       />
                     </div>

                     {/* 3. Satuan */}
                     <div className="col-span-4 sm:col-auto min-w-0">
                       <input
                         type="text"
                         className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 placeholder-stone-400 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600 bg-white"
                         placeholder="Satuan"
                         value={item.unit}
                         onChange={(e) => updateItem(index, { unit: e.target.value })}
                       />
                     </div>

                     {/* 4. Harga Satuan */}
                     <div className="col-span-5 sm:col-auto min-w-0">
                       <div className="relative flex items-stretch rounded border border-stone-300 bg-white focus-within:ring-1 focus-within:ring-emerald-600 focus-within:border-emerald-600 overflow-hidden">
                         <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-r border-stone-200 select-none">
                           Rp
                         </span>
                         <input
                           type="text"
                           inputMode="numeric"
                           className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                           placeholder="Harga"
                           value={formatThousandDots(item.unitPrice)}
                           onChange={(e) => {
                             updateItem(index, {
                               unitPrice: parseThousandDots(e.target.value),
                             });
                           }}
                         />
                       </div>
                     </div>
                   </div>

                   {/* Second Row: Diskon Item + Catatan Baris Item */}
                   <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                     <div className="sm:col-span-5 flex items-center gap-1.5">
                       <span className="text-[11px] font-medium text-stone-500 whitespace-nowrap">
                         Diskon Item:
                       </span>
                       <select
                         className="rounded border border-stone-300 px-1.5 py-1 text-xs text-stone-700 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                         value={itemDiscType}
                         onChange={(e) => {
                           const nextType = e.target.value as QuotationAdjustmentType;
                           updateItem(index, {
                             discountType: nextType,
                             discountValue:
                               nextType === 'percent' && itemDiscVal > 100
                                 ? Math.min(100, itemDiscVal)
                                 : itemDiscVal,
                           });
                         }}
                       >
                         <option value="amount">Rp</option>
                         <option value="percent">%</option>
                       </select>
                       <div className="relative flex-1 flex items-stretch rounded border border-stone-300 bg-white focus-within:ring-1 focus-within:ring-emerald-600 overflow-hidden">
                         {itemDiscType === 'amount' ? (
                           <input
                             type="text"
                             inputMode="numeric"
                             className="w-full min-w-0 px-2 py-1 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                             placeholder="0"
                             value={formatThousandDots(itemDiscVal)}
                             onChange={(e) =>
                               updateItem(index, {
                                 discountValue: parseThousandDots(e.target.value),
                               })
                             }
                           />
                         ) : (
                           <input
                             type="number"
                             min="0"
                             max="100"
                             step="0.5"
                             className="w-full min-w-0 px-2 py-1 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                             placeholder="0"
                             value={itemDiscVal}
                             onChange={(e) => {
                               const num = e.target.value === '' ? 0 : Number(e.target.value);
                               updateItem(index, {
                                 discountValue: Math.min(100, Math.max(0, num)),
                               });
                             }}
                           />
                         )}
                       </div>
                     </div>

                     <div className="sm:col-span-7">
                       <input
                         type="text"
                         className="w-full min-w-0 rounded border border-stone-200 px-2.5 py-1 text-xs text-stone-600 placeholder-stone-400 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
                          placeholder="Catatan baris item / rincian tarif (opsional)..."
                         value={item.note || ''}
                         onChange={(e) => updateItem(index, { note: e.target.value })}
                       />
                     </div>
                   </div>

                   {/* Subtotal Row */}
                   <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-200/60 text-xs">
                     <div className="flex items-center gap-2 text-[11px] text-stone-500">
                       <span>Subtotal Item:</span>
                       {itemDiscAmt > 0 && (
                         <span className="text-rose-600 font-medium">
                           (Harga {formatHotelCurrency(grossTotal)} - Diskon {formatHotelCurrency(itemDiscAmt)})
                         </span>
                       )}
                     </div>
                     <span className="font-semibold text-stone-800 font-mono">
                       {formatHotelCurrency(itemTotal)}
                     </span>
                   </div>
                 </div>
               );
             })}
           </div>
         )}

         {/* Add Item button at bottom, after all items */}
         <div className="flex justify-end pt-2">
           <button
             type="button"
             onClick={addItem}
             className="inline-flex items-center gap-1 px-3 py-1.5 border border-emerald-600 text-xs font-medium rounded text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-colors"
           >
             <span>+</span> Tambah Item
           </button>
         </div>
       </div>

       {/* 6. Adjustments */}
      <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
        <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider border-b border-stone-100 pb-2">
          Penyesuaian (Diskon, Service &amp; Pajak)
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
           {/* Discount */}
           <div className="p-3 rounded-lg border border-stone-200 bg-stone-50/50 space-y-1.5">
             <div className="text-xs font-medium text-stone-700">Diskon</div>
             <select
               className="w-full rounded border border-stone-300 px-2 py-1.5 text-xs text-stone-800 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
               value={draft.discountType}
               onChange={(e) => {
                 const nextType = e.target.value as QuotationAdjustmentType;
                 if (nextType === 'percent' && draft.discountValue > 100) {
                   onChange({
                     ...draft,
                     discountType: nextType,
                     discountValue: Math.min(100, draft.discountValue),
                   });
                 } else {
                   updateDraftField('discountType', nextType);
                 }
               }}
             >
               <option value="amount">Nominal</option>
               <option value="percent">Persen (%)</option>
             </select>
             <div className="relative flex items-stretch rounded border border-stone-300 bg-white focus-within:ring-1 focus-within:ring-emerald-600 focus-within:border-emerald-600 overflow-hidden">
               {draft.discountType === 'amount' && (
                 <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-r border-stone-200 select-none">
                   Rp
                 </span>
               )}
               {draft.discountType === 'amount' ? (
                 <input
                   type="text"
                   inputMode="numeric"
                   className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                   value={formatThousandDots(draft.discountValue)}
                   onChange={(e) => updateDraftField('discountValue', parseThousandDots(e.target.value))}
                 />
               ) : (
                 <input
                   type="number"
                   min="0"
                   max={100}
                   step="0.1"
                   className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                   value={draft.discountValue}
                   onChange={(e) => {
                     const val = e.target.value;
                     const num = val === '' ? 0 : Number(val);
                     updateDraftField('discountValue', Math.min(100, Math.max(0, num)));
                   }}
                 />
               )}
               {draft.discountType === 'percent' && (
                 <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-l border-stone-200 select-none">
                   %
                 </span>
               )}
             </div>
             <div className="text-[11px] font-medium text-rose-600">
               Nilai diskon: - {formatHotelCurrency(totals.discountAmount)}
             </div>
           </div>

           {/* Service */}
           <div className="p-3 rounded-lg border border-stone-200 bg-stone-50/50 space-y-1.5">
             <div className="text-xs font-medium text-stone-700">Service</div>
             <select
               className="w-full rounded border border-stone-300 px-2 py-1.5 text-xs text-stone-800 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
               value={draft.serviceType}
               onChange={(e) => {
                 const nextType = e.target.value as QuotationAdjustmentType;
                 if (nextType === 'percent' && draft.serviceValue > 100) {
                   onChange({
                     ...draft,
                     serviceType: nextType,
                     serviceValue: Math.min(100, draft.serviceValue),
                   });
                 } else {
                   updateDraftField('serviceType', nextType);
                 }
               }}
             >
               <option value="amount">Nominal</option>
               <option value="percent">Persen (%)</option>
             </select>
             <div className="relative flex items-stretch rounded border border-stone-300 bg-white focus-within:ring-1 focus-within:ring-emerald-600 focus-within:border-emerald-600 overflow-hidden">
               {draft.serviceType === 'amount' && (
                 <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-r border-stone-200 select-none">
                   Rp
                 </span>
               )}
               {draft.serviceType === 'amount' ? (
                 <input
                   type="text"
                   inputMode="numeric"
                   className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                   value={formatThousandDots(draft.serviceValue)}
                   onChange={(e) => updateDraftField('serviceValue', parseThousandDots(e.target.value))}
                 />
               ) : (
                 <input
                   type="number"
                   min="0"
                   max={100}
                   step="0.1"
                   className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                   value={draft.serviceValue}
                   onChange={(e) => {
                     const val = e.target.value;
                     const num = val === '' ? 0 : Number(val);
                     updateDraftField('serviceValue', Math.min(100, Math.max(0, num)));
                   }}
                 />
               )}
               {draft.serviceType === 'percent' && (
                 <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-l border-stone-200 select-none">
                   %
                 </span>
               )}
             </div>
             <div className="text-[11px] font-medium text-stone-600">
               Nilai service: + {formatHotelCurrency(totals.serviceAmount)}
             </div>
           </div>

           {/* Tax */}
           <div className="p-3 rounded-lg border border-stone-200 bg-stone-50/50 space-y-1.5">
             <div className="text-xs font-medium text-stone-700">Pajak</div>
             <select
               className="w-full rounded border border-stone-300 px-2 py-1.5 text-xs text-stone-800 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
               value={draft.taxType}
               onChange={(e) => {
                 const nextType = e.target.value as QuotationAdjustmentType;
                 if (nextType === 'percent' && draft.taxValue > 100) {
                   onChange({
                     ...draft,
                     taxType: nextType,
                     taxValue: Math.min(100, draft.taxValue),
                   });
                 } else {
                   updateDraftField('taxType', nextType);
                 }
               }}
             >
               <option value="amount">Nominal</option>
               <option value="percent">Persen (%)</option>
             </select>
             <div className="relative flex items-stretch rounded border border-stone-300 bg-white focus-within:ring-1 focus-within:ring-emerald-600 focus-within:border-emerald-600 overflow-hidden">
               {draft.taxType === 'amount' && (
                 <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-r border-stone-200 select-none">
                   Rp
                 </span>
               )}
               {draft.taxType === 'amount' ? (
                 <input
                   type="text"
                   inputMode="numeric"
                   className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                   value={formatThousandDots(draft.taxValue)}
                   onChange={(e) => updateDraftField('taxValue', parseThousandDots(e.target.value))}
                 />
               ) : (
                 <input
                   type="number"
                   min="0"
                   max={100}
                   step="0.1"
                   className="w-full min-w-0 px-2 py-1.5 text-xs text-stone-800 bg-transparent focus:outline-none font-mono"
                   value={draft.taxValue}
                   onChange={(e) => {
                     const val = e.target.value;
                     const num = val === '' ? 0 : Number(val);
                     updateDraftField('taxValue', Math.min(100, Math.max(0, num)));
                   }}
                 />
               )}
               {draft.taxType === 'percent' && (
                 <span className="inline-flex items-center px-2 text-xs font-medium text-stone-500 bg-stone-100 border-l border-stone-200 select-none">
                   %
                 </span>
               )}
             </div>
             <div className="text-[11px] font-medium text-stone-600">
               Nilai pajak: + {formatHotelCurrency(totals.taxAmount)}
             </div>
           </div>
        </div>
      </div>

      {/* 7. Live Total Summary */}
      <div className="bg-stone-50 border border-stone-300 rounded-lg p-3 sm:p-4 shadow-sm">
        <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider mb-2">
          Ringkasan Total
        </div>
        <div className="space-y-1.5 text-xs">
          <div className="flex justify-between py-1 border-b border-stone-200">
            <span className="text-stone-600">Subtotal</span>
            <span className="font-mono font-medium text-stone-800">
              {formatHotelCurrency(totals.subtotal)}
            </span>
          </div>
          {totals.discountAmount > 0 ? (
            <div className="flex justify-between py-1 border-b border-stone-200 text-rose-600">
              <span>Diskon</span>
              <span className="font-mono font-medium">
                - {formatHotelCurrency(totals.discountAmount)}
              </span>
            </div>
          ) : null}
          {totals.serviceAmount > 0 ? (
            <div className="flex justify-between py-1 border-b border-stone-200 text-stone-700">
              <span>Service</span>
              <span className="font-mono font-medium">
                + {formatHotelCurrency(totals.serviceAmount)}
              </span>
            </div>
          ) : null}
          {totals.taxAmount > 0 ? (
            <div className="flex justify-between py-1 border-b border-stone-200 text-stone-700">
              <span>Pajak</span>
              <span className="font-mono font-medium">
                + {formatHotelCurrency(totals.taxAmount)}
              </span>
            </div>
          ) : null}
          <div className="flex justify-between pt-2 text-sm sm:text-base font-bold text-stone-900">
            <span>Grand Total</span>
            <span className="font-mono text-emerald-800">
              {formatHotelCurrency(totals.grandTotal)}
            </span>
          </div>
        </div>

        {!(draft.showFinancialSummary ?? draft.docType === 'proforma') && (
          <div className="mt-2.5 p-2.5 rounded bg-stone-100 border border-stone-200 text-[11px] text-stone-600 leading-relaxed">
            <span className="font-semibold text-stone-800">Status Cetak:</span> Ringkasan finansial dan Grand Total saat ini <strong>disembunyikan</strong> dari cetakan / PDF Quotation. Calon tamu hanya menerima daftar pilihan kamar dan tarif per satuan.
          </div>
        )}
      </div>

      {/* 8. Notes & Terms */}
      <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
        <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider border-b border-stone-100 pb-2">
          Catatan &amp; Ketentuan
        </div>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Catatan
            </label>
            <textarea
              rows={2}
              className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="Catatan khusus untuk pelanggan..."
              value={draft.notes || ''}
              onChange={(e) => updateDraftField('notes', e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Syarat &amp; Ketentuan
            </label>
            <textarea
              rows={2}
              className="w-full rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="Kebijakan pembatalan, pembayaran DP, dll..."
              value={draft.terms || ''}
              onChange={(e) => updateDraftField('terms', e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* 9. Payment Instructions */}
      <div className="bg-white border border-stone-200 rounded-lg p-3 sm:p-4 shadow-sm space-y-3">
        <div className="text-xs font-semibold text-stone-700 uppercase tracking-wider border-b border-stone-100 pb-2">
          Instruksi Pembayaran
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Nama Bank
            </label>
            <input
              type="text"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="Contoh: Bank Mandiri / BCA"
              value={draft.bankName || ''}
              onChange={(e) => updateDraftField('bankName', e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Nama Rekening
            </label>
            <input
              type="text"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="Atas Nama (A/N)"
              value={draft.bankAccountName || ''}
              onChange={(e) => updateDraftField('bankAccountName', e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-stone-600 mb-1">
              Nomor Rekening
            </label>
            <input
              type="text"
              className="w-full min-w-0 rounded border border-stone-300 px-2.5 py-1.5 text-xs text-stone-800 focus:outline-none focus:ring-1 focus:ring-emerald-600 focus:border-emerald-600"
              placeholder="Nomor Rekening Bank"
              value={draft.bankAccountNumber || ''}
              onChange={(e) => updateDraftField('bankAccountNumber', e.target.value)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
