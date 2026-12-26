import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BedDouble,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Info,
  LayoutGrid,
  ListOrdered,
  RotateCcw,
  Sparkles,
  Utensils,
  X
} from 'lucide-react';
import { pricingApi } from './pricingApi';
import { roomMasterApi } from './roomMasterApi';
import AiRateAdvisorModal from './AiRateAdvisorModal';
import type {
  RatePlan,
  RateCalendarMatrix,
  RateCalendarDay,
  BulkRateOverridePreviewResult,
  RateInventoryMatrixResponse,
  IndonesianHoliday
} from './pricingApi';
import type { RoomType } from './roomMasterTypes';

interface Props {
  propertyId: number | null;
  roomTypes?: RoomType[];
  initialRatePlanId?: number | null;
  onChanged: (message: string) => void;
  onRoomTypesReordered?: (roomTypes: RoomType[]) => void;
  onOpenRatePlans?: () => void;
}

function formatIDR(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(amount);
}

function formatNumberID(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0
  }).format(Math.round(amount));
}

function toLocalDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysLocal(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return toLocalDateString(dt);
}

function enumerateDatesLocal(startDate: string, endDate: string): string[] {
  const result: string[] = [];
  if (!startDate || !endDate || startDate >= endDate) return result;
  let curr = startDate;
  let safety = 0;
  while (curr < endDate && safety < 400) {
    result.push(curr);
    curr = addDaysLocal(curr, 1);
    safety++;
  }
  return result;
}

function formatShortDateID(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${String(d).padStart(2, '0')} ${shortMonths[m - 1] || ''} ${y}`;
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
];

const DOW_LABELS = [
  { dow: 1, name: 'Senin', short: 'Sen' },
  { dow: 2, name: 'Selasa', short: 'Sel' },
  { dow: 3, name: 'Rabu', short: 'Rab' },
  { dow: 4, name: 'Kamis', short: 'Kam' },
  { dow: 5, name: 'Jumat', short: 'Jum' },
  { dow: 6, name: 'Sabtu', short: 'Sab' },
  { dow: 7, name: 'Minggu', short: 'Min' }
];

export default function RateCalendarView({
  propertyId,
  roomTypes = [],
  initialRatePlanId,
  onChanged,
  onRoomTypesReordered,
  onOpenRatePlans
}: Props) {
  // View Mode: 'matrix' (Channel Manager style grid) or 'monthly' (single plan calendar)
  const [viewMode, setViewMode] = useState<'matrix' | 'monthly'>('matrix');

  // Filter & Range State for Matrix View
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState<number | 'ALL'>('ALL');
  const [matrixStartDate, setMatrixStartDate] = useState<string>(() => toLocalDateString(new Date()));
  const [matrixDaysSpan, setMatrixDaysSpan] = useState<number>(14);
  const [matrixData, setMatrixData] = useState<RateInventoryMatrixResponse | null>(null);
  const [loadingGrid, setLoadingGrid] = useState<boolean>(false);
  const [gridError, setGridError] = useState<string | null>(null);

  // Inline Edits State: key = `${ratePlanId}|${date}` -> numeric value
  const [editedCells, setEditedCells] = useState<Record<string, number>>({});
  const [focusedCellKey, setFocusedCellKey] = useState<string | null>(null);
  const [savingBatch, setSavingBatch] = useState<boolean>(false);

  // Room Type Reorder Modal & In-flight State
  const [showOrderModal, setShowOrderModal] = useState<boolean>(false);
  const [reorderingTypes, setReorderingTypes] = useState<boolean>(false);

  // AI Rate Advisor Modal & National Holiday Badges
  const [showAiAdvisorModal, setShowAiAdvisorModal] = useState<boolean>(false);
  const [holidaysMap, setHolidaysMap] = useState<Record<string, IndonesianHoliday>>({});

  // Reset to BAR per Room Type & Rate Plan State
  const [confirmResetGroup, setConfirmResetGroup] = useState<RateInventoryMatrixResponse['room_types'][number] | null>(null);
  const [resettingRoomTypeId, setResettingRoomTypeId] = useState<number | null>(null);
  const [confirmResetPlan, setConfirmResetPlan] = useState<{ plan: RatePlan; roomTypeName: string } | null>(null);
  const [resettingRatePlanId, setResettingRatePlanId] = useState<number | null>(null);

  // Single-Plan Monthly Calendar State
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(initialRatePlanId || null);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const today = useMemo(() => new Date(), []);
  const [currentYear, setCurrentYear] = useState<number>(() => today.getFullYear());
  const [currentMonth, setCurrentMonth] = useState<number>(() => today.getMonth());
  const [matrix, setMatrix] = useState<RateCalendarMatrix | null>(null);
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [matrixError, setMatrixError] = useState<string | null>(null);

  // Single Date Override Modal
  const [selectedDay, setSelectedDay] = useState<RateCalendarDay | null>(null);
  const [selectedDayPlan, setSelectedDayPlan] = useState<{ id: number; name: string } | null>(null);
  const [singleRateInput, setSingleRateInput] = useState<number>(0);
  const [singleReasonInput, setSingleReasonInput] = useState<string>('');
  const [submittingSingle, setSubmittingSingle] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);

  // Bulk Update Modal State (Step 1 = Form, Step 2 = Preview)
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkStep, setBulkStep] = useState<1 | 2>(1);
  const [bulkStartDate, setBulkStartDate] = useState<string>(() => toLocalDateString(new Date()));
  const [bulkEndDate, setBulkEndDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return toLocalDateString(d);
  });
  const [bulkSelectedDows, setBulkSelectedDows] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
  const [bulkExcludedDates, setBulkExcludedDates] = useState<string[]>([]);
  const [excludeRangeFrom, setExcludeRangeFrom] = useState<string>('');
  const [excludeRangeTo, setExcludeRangeTo] = useState<string>('');
  const [showQuickDatePicker, setShowQuickDatePicker] = useState<boolean>(false);
  const [bulkSelectedPlanIds, setBulkSelectedPlanIds] = useState<number[]>([]);
  const [bulkOverrideRate, setBulkOverrideRate] = useState<number>(0);
  const [bulkReason, setBulkReason] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewResult, setPreviewResult] = useState<BulkRateOverridePreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [applyingBulk, setApplyingBulk] = useState(false);

  const matrixEndDate = useMemo(
    () => addDaysLocal(matrixStartDate, matrixDaysSpan),
    [matrixStartDate, matrixDaysSpan]
  );

  // Load Rate Plans
  const loadRatePlans = useCallback(async () => {
    if (!propertyId) return;
    setLoadingPlans(true);
    try {
      const data = await pricingApi.listRatePlans(propertyId);
      const activeOnly = data.filter((p) => p.is_active);
      setRatePlans(activeOnly);

      if (activeOnly.length > 0) {
        if (!selectedPlanId || !activeOnly.some((p) => p.id === selectedPlanId)) {
          setSelectedPlanId(activeOnly[0].id);
        }
      } else {
        setSelectedPlanId(null);
      }
    } catch (err: any) {
      console.error('Failed to load rate plans:', err);
    } finally {
      setLoadingPlans(false);
    }
  }, [propertyId, selectedPlanId]);

  useEffect(() => {
    void loadRatePlans();
  }, [loadRatePlans]);

  // Load Multi-Room-Type Rate & Inventory Matrix
  const loadRateInventoryGrid = useCallback(async () => {
    if (!propertyId) {
      setMatrixData(null);
      return;
    }
    setLoadingGrid(true);
    setGridError(null);
    try {
      const res = await pricingApi.getRateInventoryMatrix(propertyId, matrixStartDate, matrixEndDate);
      setMatrixData(res);
    } catch (err: any) {
      console.error('Failed to load rate inventory matrix:', err);
      setGridError(err.message || 'Gagal memuat matriks harga & ketersediaan.');
    } finally {
      setLoadingGrid(false);
    }
  }, [propertyId, matrixStartDate, matrixEndDate]);

  useEffect(() => {
    void loadRateInventoryGrid();
  }, [loadRateInventoryGrid]);

  // Load National Holidays (Setneg/SKB 3 Menteri) for active matrix dates
  useEffect(() => {
    let active = true;
    pricingApi
      .getHolidays(matrixStartDate, matrixEndDate)
      .then((hols) => {
        if (!active) return;
        const map: Record<string, IndonesianHoliday> = {};
        for (const h of hols) {
          map[h.date] = h;
        }
        setHolidaysMap(map);
      })
      .catch((err) => {
        console.error('Gagal memuat daftar libur nasional:', err);
      });
    return () => {
      active = false;
    };
  }, [matrixStartDate, matrixEndDate]);

  // Filtered Rate Plans by selectedRoomTypeId
  const filteredRatePlans = useMemo(() => {
    if (selectedRoomTypeId === 'ALL') return ratePlans;
    return ratePlans.filter((p) => p.room_type_id === selectedRoomTypeId);
  }, [ratePlans, selectedRoomTypeId]);

  useEffect(() => {
    if (filteredRatePlans.length > 0) {
      if (!selectedPlanId || !filteredRatePlans.some((p) => p.id === selectedPlanId)) {
        setSelectedPlanId(filteredRatePlans[0].id);
      }
    }
  }, [filteredRatePlans, selectedPlanId]);

  // Monthly Calendar Date Range
  const monthDateRange = useMemo(() => {
    const start = new Date(currentYear, currentMonth, 1);
    const end = new Date(currentYear, currentMonth + 1, 1);
    return {
      startDate: toLocalDateString(start),
      endDate: toLocalDateString(end)
    };
  }, [currentYear, currentMonth]);

  const loadMatrix = useCallback(async () => {
    if (!propertyId || !selectedPlanId || viewMode !== 'monthly') {
      return;
    }
    setLoadingMatrix(true);
    setMatrixError(null);
    try {
      const data = await pricingApi.getRateCalendar(
        propertyId,
        selectedPlanId,
        monthDateRange.startDate,
        monthDateRange.endDate
      );
      setMatrix(data);
    } catch (err: any) {
      setMatrixError(err.message || 'Gagal memuat kalender tarif.');
    } finally {
      setLoadingMatrix(false);
    }
  }, [propertyId, selectedPlanId, monthDateRange.startDate, monthDateRange.endDate, viewMode]);

  useEffect(() => {
    void loadMatrix();
  }, [loadMatrix]);

  // Visible Room Type Groups in Matrix
  const visibleMatrixGroups = useMemo(() => {
    if (!matrixData) return [];
    if (selectedRoomTypeId === 'ALL') return matrixData.room_types;
    return matrixData.room_types.filter((g) => g.room_type_id === selectedRoomTypeId);
  }, [matrixData, selectedRoomTypeId]);

  // Total available inventory per date across visible groups
  const totalAvailableByDate = useMemo(() => {
    const totals: Record<string, number> = {};
    if (!matrixData) return totals;
    for (const d of matrixData.dates) {
      let sum = 0;
      for (const g of visibleMatrixGroups) {
        sum += Number(g.availability_by_date[d.date] ?? 0);
      }
      totals[d.date] = sum;
    }
    return totals;
  }, [matrixData, visibleMatrixGroups]);

  // Inline Cell Editing Handlers
  const pendingChangesCount = Object.keys(editedCells).length;

  function handleInlinePriceChange(ratePlanId: number, dateStr: string, originalEffectiveRate: number, rawValue: string) {
    const digitsOnly = rawValue.replace(/[^\d]/g, '');
    const key = `${ratePlanId}|${dateStr}`;
    if (!digitsOnly) {
      setEditedCells((prev) => ({ ...prev, [key]: 0 }));
      return;
    }
    const parsed = parseInt(digitsOnly, 10);
    if (isNaN(parsed)) return;

    setEditedCells((prev) => {
      const next = { ...prev };
      if (parsed === Math.round(originalEffectiveRate)) {
        delete next[key];
      } else {
        next[key] = parsed;
      }
      return next;
    });
  }

  function handleDiscardInlineChanges() {
    setEditedCells({});
    setFocusedCellKey(null);
  }

  async function handleSaveInlineChanges() {
    if (!propertyId || pendingChangesCount === 0) return;

    const changes = Object.entries(editedCells).map(([key, val]) => {
      const [pidStr, dateStr] = key.split('|');
      return {
        rate_plan_id: Number(pidStr),
        date: dateStr,
        override_rate: val,
        reason: 'Update via Matriks Harga'
      };
    });

    const invalid = changes.find((c) => !c.override_rate || c.override_rate <= 0);
    if (invalid) {
      setGridError(`Harga pada tanggal ${invalid.date} harus lebih besar dari 0.`);
      return;
    }

    setSavingBatch(true);
    setGridError(null);
    try {
      const res = await pricingApi.batchSaveInlineRates(propertyId, { changes });
      setEditedCells({});
      setFocusedCellKey(null);
      onChanged(res.message || `${changes.length} perubahan tarif berhasil disimpan.`);
      await loadRateInventoryGrid();
      if (viewMode === 'monthly') {
        await loadMatrix();
      }
    } catch (err: any) {
      setGridError(err.message || 'Gagal menyimpan perubahan matriks tarif.');
    } finally {
      setSavingBatch(false);
    }
  }

  // Room Type Reordering inside Matrix or Modal
  async function handleMoveRoomType(roomTypeId: number, delta: number) {
    if (!propertyId || reorderingTypes) return;
    const orderedIds = (matrixData?.room_types || []).map((g) => g.room_type_id);
    const idx = orderedIds.indexOf(roomTypeId);
    if (idx < 0) return;
    const targetIdx = Math.max(0, Math.min(orderedIds.length - 1, idx + delta));
    if (targetIdx === idx) return;

    const nextIds = [...orderedIds];
    nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, roomTypeId);

    setReorderingTypes(true);
    try {
      const updatedTypes = await roomMasterApi.reorderRoomTypes(propertyId, {
        property_id: propertyId,
        room_type_ids: nextIds
      });
      if (onRoomTypesReordered) {
        onRoomTypesReordered(updatedTypes);
      } else {
        onChanged('Urutan tampilan tipe kamar diperbarui.');
      }
      await loadRateInventoryGrid();
    } catch (err: any) {
      setGridError(err.message || 'Gagal menyimpan urutan tipe kamar.');
    } finally {
      setReorderingTypes(false);
    }
  }

  // Matrix Date Navigation
  function handleShiftMatrixDates(days: number) {
    setMatrixStartDate((curr) => addDaysLocal(curr, days));
  }

  function handleMatrixToday() {
    setMatrixStartDate(toLocalDateString(new Date()));
  }

  // Monthly Navigation
  function handlePrevMonth() {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  }

  function handleNextMonth() {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  }

  function handleTodayMonth() {
    const now = new Date();
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
  }

  // Single Date Override Modal Handlers
  function handleOpenSingleDayModal(day: RateCalendarDay, plan: { id: number; name: string }) {
    setSelectedDay(day);
    setSelectedDayPlan(plan);
    setSingleRateInput(day.effective_rate);
    setSingleReasonInput(day.reason || '');
    setSingleError(null);
  }

  async function handleSaveSingleOverride() {
    const targetPlanId = selectedDayPlan?.id || selectedPlanId;
    if (!propertyId || !targetPlanId || !selectedDay) return;
    if (singleRateInput <= 0) {
      setSingleError('Harga override harus lebih besar dari 0.');
      return;
    }

    setSubmittingSingle(true);
    setSingleError(null);
    try {
      const endDateStr = addDaysLocal(selectedDay.date, 1);
      await pricingApi.upsertRateOverride(propertyId, targetPlanId, {
        start_date: selectedDay.date,
        end_date: endDateStr,
        override_rate: singleRateInput,
        days_of_week: null,
        reason: singleReasonInput.trim() || undefined,
        replace_existing: true
      });

      onChanged(`Tarif override untuk ${selectedDay.date} berhasil disimpan.`);
      setSelectedDay(null);
      setSelectedDayPlan(null);
      void loadRateInventoryGrid();
      void loadMatrix();
    } catch (err: any) {
      setSingleError(err.message || 'Gagal menyimpan override tarif.');
    } finally {
      setSubmittingSingle(false);
    }
  }

  async function handleResetSingleOverride(dayToReset?: RateCalendarDay) {
    const targetDay = dayToReset || selectedDay;
    if (!propertyId || !targetDay || !targetDay.override_id) return;
    setSubmittingSingle(true);
    setSingleError(null);
    try {
      await pricingApi.deleteRateOverride(propertyId, targetDay.override_id, targetDay.date);
      onChanged(`Tarif tanggal ${targetDay.date} dikembalikan ke tarif dasar.`);
      if (!dayToReset) {
        setSelectedDay(null);
        setSelectedDayPlan(null);
      }
      void loadRateInventoryGrid();
      void loadMatrix();
    } catch (err: any) {
      setSingleError(err.message || 'Gagal mereset override.');
    } finally {
      setSubmittingSingle(false);
    }
  }

  async function handleResetRoomTypeOverrides(group: RateInventoryMatrixResponse['room_types'][number]) {
    if (!propertyId) return;
    setResettingRoomTypeId(group.room_type_id);
    try {
      // Discard any unsaved inline edits for this room type's rate plans
      const planIds = new Set(group.rate_plans.map((rp) => rp.rate_plan.id));
      setEditedCells((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const k of Object.keys(next)) {
          const [pidStr] = k.split('|');
          if (planIds.has(Number(pidStr))) {
            delete next[k];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      const res = await pricingApi.resetRoomTypeRateOverrides(propertyId, group.room_type_id);
      onChanged(res.message || `Semua tarif pada tipe kamar ${group.name} berhasil direset ke BAR.`);
      setConfirmResetGroup(null);
      void loadRateInventoryGrid();
      void loadMatrix();
    } catch (err: any) {
      alert(err.message || 'Gagal mereset tarif tipe kamar ke BAR.');
    } finally {
      setResettingRoomTypeId(null);
    }
  }

  async function handleResetRatePlanOverrides(plan: RatePlan, roomTypeName: string) {
    if (!propertyId) return;
    setResettingRatePlanId(plan.id);
    try {
      // Discard any unsaved inline edits for this specific rate plan
      setEditedCells((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const k of Object.keys(next)) {
          const [pidStr] = k.split('|');
          if (Number(pidStr) === plan.id) {
            delete next[k];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      const res = await pricingApi.resetRatePlanRateOverrides(propertyId, plan.id);
      onChanged(res.message || `Semua tarif paket ${plan.name} (${roomTypeName}) berhasil direset ke BAR.`);
      setConfirmResetPlan(null);
      void loadRateInventoryGrid();
      void loadMatrix();
    } catch (err: any) {
      alert(err.message || 'Gagal mereset tarif paket ke BAR.');
    } finally {
      setResettingRatePlanId(null);
    }
  }

  // Bulk Modal Actions
  function handleOpenBulkModal(preselectedPlanIds?: number[], defaultRate?: number) {
    setShowBulkModal(true);
    setBulkStep(1);
    setPreviewResult(null);
    setPreviewError(null);
    setBulkStartDate(matrixStartDate || toLocalDateString(new Date()));
    setBulkEndDate(addDaysLocal(matrixStartDate || toLocalDateString(new Date()), 14));
    setBulkSelectedDows([1, 2, 3, 4, 5, 6, 7]);
    setBulkExcludedDates([]);
    setExcludeRangeFrom('');
    setExcludeRangeTo('');
    setShowQuickDatePicker(false);
    const initialPlans =
      preselectedPlanIds && preselectedPlanIds.length > 0
        ? preselectedPlanIds
        : selectedPlanId
          ? [selectedPlanId]
          : ratePlans.slice(0, 1).map((p) => p.id);
    setBulkSelectedPlanIds(initialPlans);
    setBulkOverrideRate(defaultRate || matrix?.rate_plan.base_rate || ratePlans[0]?.base_rate || 500000);
    setBulkReason('');
  }

  function handleToggleDow(dow: number) {
    if (bulkSelectedDows.includes(dow)) {
      if (bulkSelectedDows.length === 1) return;
      setBulkSelectedDows(bulkSelectedDows.filter((d) => d !== dow));
    } else {
      setBulkSelectedDows([...bulkSelectedDows, dow].sort((a, b) => a - b));
    }
  }

  function handleTogglePlan(planId: number) {
    if (bulkSelectedPlanIds.includes(planId)) {
      if (bulkSelectedPlanIds.length === 1) return;
      setBulkSelectedPlanIds(bulkSelectedPlanIds.filter((id) => id !== planId));
    } else {
      setBulkSelectedPlanIds([...bulkSelectedPlanIds, planId]);
    }
  }

  // Date Exclusion Helpers
  const stayDatesInBulkWindow = useMemo(
    () => enumerateDatesLocal(bulkStartDate, bulkEndDate),
    [bulkStartDate, bulkEndDate]
  );

  function handleAddExclusionRange() {
    if (!excludeRangeFrom) return;
    const end = excludeRangeTo && excludeRangeTo >= excludeRangeFrom ? excludeRangeTo : excludeRangeFrom;
    // Note: in user mental model for exclusion "Feb 6 s/d Feb 8", both Feb 6 and Feb 8 are excluded nights!
    const endExclusive = addDaysLocal(end, 1);
    const datesToAdd = enumerateDatesLocal(excludeRangeFrom, endExclusive).filter(
      (d) => d >= bulkStartDate && d < bulkEndDate
    );
    if (datesToAdd.length === 0) {
      setPreviewError('Tanggal pengecualian harus berada di dalam rentang Tanggal Mulai s/d Tanggal Selesai.');
      return;
    }
    setPreviewError(null);
    setBulkExcludedDates((prev) => Array.from(new Set([...prev, ...datesToAdd])).sort());
    setExcludeRangeFrom('');
    setExcludeRangeTo('');
  }

  function handleToggleExcludedDate(dateStr: string) {
    setBulkExcludedDates((prev) =>
      prev.includes(dateStr) ? prev.filter((d) => d !== dateStr) : [...prev, dateStr].sort()
    );
  }

  async function handleFetchPreview() {
    if (!propertyId) return;
    if (bulkSelectedPlanIds.length === 0) {
      setPreviewError('Pilih setidaknya satu Paket Tarif.');
      return;
    }
    if (bulkStartDate >= bulkEndDate) {
      setPreviewError('Tanggal mulai harus sebelum tanggal selesai.');
      return;
    }
    if (bulkOverrideRate <= 0) {
      setPreviewError('Harga override harus lebih besar dari 0.');
      return;
    }

    const validExcluded = bulkExcludedDates.filter((d) => d >= bulkStartDate && d < bulkEndDate);

    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const res = await pricingApi.previewBulkRateOverrides(propertyId, {
        rate_plan_ids: bulkSelectedPlanIds,
        start_date: bulkStartDate,
        end_date: bulkEndDate,
        days_of_week: bulkSelectedDows.length === 7 ? null : bulkSelectedDows,
        excluded_dates: validExcluded.length > 0 ? validExcluded : null,
        override_rate: bulkOverrideRate,
        reason: bulkReason.trim() || undefined
      });
      setPreviewResult(res);
      setBulkStep(2);
    } catch (err: any) {
      setPreviewError(err.message || 'Gagal memuat pratinjau bulk update.');
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleApplyBulk() {
    if (!propertyId || !previewResult) return;
    const validExcluded = bulkExcludedDates.filter((d) => d >= bulkStartDate && d < bulkEndDate);

    setApplyingBulk(true);
    setPreviewError(null);
    try {
      await pricingApi.applyBulkRateOverrides(propertyId, {
        rate_plan_ids: bulkSelectedPlanIds,
        start_date: bulkStartDate,
        end_date: bulkEndDate,
        days_of_week: bulkSelectedDows.length === 7 ? null : bulkSelectedDows,
        excluded_dates: validExcluded.length > 0 ? validExcluded : null,
        override_rate: bulkOverrideRate,
        reason: bulkReason.trim() || undefined,
        preview_token: previewResult.preview_token
      });

      onChanged('Perubahan kalender tarif berhasil diterapkan secara massal.');
      setShowBulkModal(false);
      void loadRateInventoryGrid();
      void loadMatrix();
    } catch (err: any) {
      if (err.code === 'RATE_CALENDAR_CHANGED' || err.status === 409) {
        setPreviewError(
          'Rate Calendar berubah sejak pratinjau dibuat. Silakan perbarui pratinjau sebelum menerapkan perubahan.'
        );
      } else {
        setPreviewError(err.message || 'Gagal menerapkan perubahan kalender tarif.');
      }
    } finally {
      setApplyingBulk(false);
    }
  }

  // Monthly Calendar Grid Helper
  const calendarGrid = useMemo(() => {
    if (!matrix || !matrix.days) return [];
    const firstOfMonth = new Date(currentYear, currentMonth, 1);
    let firstDowIso = firstOfMonth.getDay();
    if (firstDowIso === 0) firstDowIso = 7;

    const paddingCells: Array<{ isPadding: true; key: string }> = [];
    for (let i = 1; i < firstDowIso; i++) {
      paddingCells.push({ isPadding: true, key: `pad-lead-${i}` });
    }

    const dayCells = matrix.days.map((day) => ({
      isPadding: false,
      key: day.date,
      data: day
    }));

    const totalCells = paddingCells.length + dayCells.length;
    const trailingPadding = (7 - (totalCells % 7)) % 7;
    const trailingCells: Array<{ isPadding: true; key: string }> = [];
    for (let i = 0; i < trailingPadding; i++) {
      trailingCells.push({ isPadding: true, key: `pad-trail-${i}` });
    }

    return [...paddingCells, ...dayCells, ...trailingCells];
  }, [matrix, currentYear, currentMonth]);

  const todayStr = useMemo(() => toLocalDateString(new Date()), []);

  return (
    <div className="space-y-3">
      {/* COMPACT TOP CONTROL BAR */}
      <div className="bg-white rounded-xl shadow-sm border border-stone-200 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Room Type Filter + View Switcher + Date Navigator */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Room Type Filter */}
            <div className="flex items-center gap-1.5">
              <select
                value={selectedRoomTypeId}
                onChange={(e) => {
                  const val = e.target.value === 'ALL' ? 'ALL' : Number(e.target.value);
                  setSelectedRoomTypeId(val);
                }}
                aria-label="Filter Tipe Kamar"
                className="px-2.5 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-800 font-semibold focus:ring-2 focus:ring-emerald-600 focus:outline-none"
              >
                <option value="ALL">Semua Tipe Kamar ({matrixData?.room_types.length || roomTypes.length})</option>
                {(matrixData?.room_types || []).map((rt, idx) => (
                  <option key={rt.room_type_id} value={rt.room_type_id}>
                    #{idx + 1} {rt.name} ({rt.code})
                  </option>
                ))}
              </select>
            </div>

            {viewMode === 'matrix' ? (
              /* Matrix Date Range Navigator */
              <div className="flex items-center gap-1.5">
                <div className="flex items-center bg-stone-100 rounded-lg p-0.5 border border-stone-200">
                  <button
                    type="button"
                    onClick={() => handleShiftMatrixDates(-matrixDaysSpan)}
                    title={`Mundur ${matrixDaysSpan} Hari`}
                    className="p-1 text-stone-600 hover:text-stone-900 hover:bg-white rounded transition"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftMatrixDates(-1)}
                    title="Mundur 1 Hari"
                    className="p-1 text-stone-600 hover:text-stone-900 hover:bg-white rounded transition"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    type="date"
                    value={matrixStartDate}
                    onChange={(e) => {
                      if (e.target.value) setMatrixStartDate(e.target.value);
                    }}
                    className="px-2 py-0.5 text-xs font-bold text-stone-800 bg-white border border-stone-200 rounded mx-0.5 focus:outline-none focus:ring-1 focus:ring-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => handleShiftMatrixDates(1)}
                    title="Maju 1 Hari"
                    className="p-1 text-stone-600 hover:text-stone-900 hover:bg-white rounded transition"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftMatrixDates(matrixDaysSpan)}
                    title={`Maju ${matrixDaysSpan} Hari`}
                    className="p-1 text-stone-600 hover:text-stone-900 hover:bg-white rounded transition"
                  >
                    <ChevronsRight className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleMatrixToday}
                  className="px-2.5 py-1.5 text-xs font-semibold text-stone-700 bg-stone-100 hover:bg-stone-200 rounded-lg border border-stone-300 transition"
                >
                  Hari Ini
                </button>

                <select
                  value={matrixDaysSpan}
                  onChange={(e) => setMatrixDaysSpan(Number(e.target.value))}
                  aria-label="Rentang Hari Matriks"
                  className="px-2 py-1.5 text-xs font-semibold text-stone-700 bg-stone-50 border border-stone-300 rounded-lg focus:outline-none"
                >
                  <option value={10}>10 Hari</option>
                  <option value={14}>14 Hari</option>
                  <option value={21}>21 Hari</option>
                  <option value={30}>30 Hari</option>
                </select>
              </div>
            ) : (
              /* Monthly Single-Plan Controls */
              <div className="flex items-center gap-2">
                <select
                  value={selectedPlanId || ''}
                  onChange={(e) => setSelectedPlanId(Number(e.target.value))}
                  disabled={loadingPlans || filteredRatePlans.length === 0}
                  className="px-2.5 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-800 font-semibold focus:outline-none min-w-[200px]"
                >
                  {filteredRatePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} ({formatIDR(plan.base_rate)})
                    </option>
                  ))}
                </select>

                <div className="flex items-center bg-stone-100 rounded-lg p-0.5 border border-stone-200">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    className="p-1 text-stone-600 hover:text-stone-900 hover:bg-white rounded transition"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="px-2.5 py-0.5 text-xs font-bold text-stone-800 min-w-[115px] text-center">
                    {MONTH_NAMES[currentMonth]} {currentYear}
                  </div>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    className="p-1 text-stone-600 hover:text-stone-900 hover:bg-white rounded transition"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleTodayMonth}
                  className="px-2.5 py-1.5 text-xs font-semibold text-stone-700 bg-stone-100 hover:bg-stone-200 rounded-lg border border-stone-300 transition"
                >
                  Bulan Ini
                </button>
              </div>
            )}
          </div>

          {/* Right: View Toggle, Room Type Order Button, Bulk Update CTA */}
          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Toggle */}
            <div className="inline-flex rounded-lg bg-stone-100 p-0.5 border border-stone-200">
              <button
                type="button"
                onClick={() => setViewMode('matrix')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition ${
                  viewMode === 'matrix'
                    ? 'bg-white text-emerald-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Matriks Harga
              </button>
              <button
                type="button"
                onClick={() => setViewMode('monthly')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition ${
                  viewMode === 'monthly'
                    ? 'bg-white text-emerald-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                Bulanan
              </button>
            </div>

            {/* Room Type Order Modal Trigger */}
            <button
              type="button"
              onClick={() => setShowOrderModal(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-stone-700 bg-white hover:bg-stone-50 rounded-lg border border-stone-300 transition cursor-pointer"
              title="Atur urutan posisi tampilan tipe kamar (contoh: Deluxe 1, Standard 2)"
            >
              <ListOrdered className="w-3.5 h-3.5 text-emerald-800" />
              Susun Tipe Kamar
            </button>

            {/* AI Rate Advisor CTA */}
            <button
              type="button"
              onClick={() => setShowAiAdvisorModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold text-amber-950 bg-gradient-to-r from-amber-200 via-amber-300 to-amber-200 hover:from-amber-300 hover:to-amber-400 border border-amber-400/80 rounded-lg shadow-xs transition cursor-pointer"
              title="Analisa Libur Nasional (Setneg), Peak Season, Long Weekend, dan Rekomendasi Kenaikan/Penurunan Tarif Dinamis"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-800 fill-amber-400" />
              <span>Analisa AI &amp; Tarif</span>
            </button>

            {/* Bulk Update CTA */}
            <button
              type="button"
              onClick={() => handleOpenBulkModal()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-[#123524] hover:bg-emerald-950 rounded-lg shadow-sm transition cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              Bulk Update Tarif
            </button>
          </div>
        </div>

        {/* Compact Legend & Quick Actions Bar */}
        <div className="mt-2.5 pt-2 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-white border border-stone-300"></span>
              Tarif Dasar (BAR)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-amber-100 border border-amber-400"></span>
              Tarif Override Aktif
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-emerald-100 border border-emerald-600"></span>
              Diedit (Belum Disimpan)
            </span>
            <span className="text-stone-400 hidden sm:inline">•</span>
            <span className="hidden sm:inline text-stone-500">
              Klik kotak harga untuk ubah langsung, lalu klik <strong>Simpan Perubahan</strong>.
            </span>
          </div>

          <div className="flex items-center gap-3">
            {pendingChangesCount > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold">
                  {pendingChangesCount} sel diubah
                </span>
                <button
                  type="button"
                  onClick={handleDiscardInlineChanges}
                  disabled={savingBatch}
                  className="text-stone-600 hover:text-stone-900 underline font-semibold"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveInlineChanges()}
                  disabled={savingBatch}
                  className="px-2.5 py-0.5 rounded bg-emerald-800 text-white font-bold hover:bg-emerald-900"
                >
                  {savingBatch ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            )}
            {onOpenRatePlans && (
              <button
                type="button"
                onClick={onOpenRatePlans}
                className="text-emerald-800 hover:text-emerald-950 font-semibold underline"
              >
                Kelola Paket Tarif
              </button>
            )}
          </div>
        </div>
      </div>

      {/* VIEW 1: CHANNEL-MANAGER STYLE RATE & INVENTORY MATRIX */}
      {viewMode === 'matrix' ? (
        <div className="bg-white rounded-xl shadow-sm border border-stone-200 overflow-hidden relative">
          {gridError && (
            <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs flex items-center justify-between">
              <span>{gridError}</span>
              <button
                type="button"
                onClick={() => setGridError(null)}
                className="text-rose-600 hover:text-rose-900 font-bold"
              >
                ✕
              </button>
            </div>
          )}

          {loadingGrid && !matrixData ? (
            <div className="py-20 text-center text-stone-400">
              <div className="w-7 h-7 border-2 border-emerald-800 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <p className="text-xs font-medium">Memuat matriks tarif &amp; ketersediaan kamar...</p>
            </div>
          ) : !matrixData || visibleMatrixGroups.length === 0 ? (
            <div className="py-16 text-center text-stone-500 text-xs">
              Belum ada tipe kamar atau paket tarif aktif untuk ditampilkan.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs select-none">
                {/* DATE HEADER ROW */}
                <thead>
                  <tr className="bg-stone-50 border-b border-stone-200 text-stone-700">
                    <th className="sticky left-0 z-20 bg-stone-50 border-r border-stone-200 px-3 py-2 text-left min-w-[270px] max-w-[305px]">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                        Tipe Kamar &amp; Rate Plan
                      </div>
                      <div className="text-[10px] font-normal text-stone-400 mt-0.5">
                        Urutan sesuai prioritas tampilan
                      </div>
                    </th>
                    {matrixData.dates.map((d) => {
                      const [, mNum, dayNum] = d.date.split('-').map(Number);
                      const isWeekend = d.day_of_week >= 6;
                      const isToday = d.date === todayStr;
                      const holiday = holidaysMap[d.date];
                      const isCutiBersama = holiday?.type === 'JOINT_LEAVE';

                      return (
                        <th
                          key={d.date}
                          className={`min-w-[92px] px-1.5 py-1.5 text-center border-r border-stone-200/80 ${
                            isToday
                              ? 'bg-emerald-900/10 text-emerald-950'
                              : holiday
                                ? isCutiBersama
                                  ? 'bg-amber-50/90 text-amber-950 border-b-2 border-b-amber-400'
                                  : 'bg-rose-50/90 text-rose-950 border-b-2 border-b-rose-400'
                                : isWeekend
                                  ? 'bg-amber-50/70 text-amber-900'
                                  : 'bg-stone-50 text-stone-700'
                          }`}
                        >
                          <div className="flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-tight opacity-75">
                            <span>{d.day_name}</span>
                            {holiday && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isCutiBersama ? 'bg-amber-500' : 'bg-rose-500'
                                }`}
                                title={isCutiBersama ? 'Cuti Bersama' : 'Hari Libur Nasional'}
                              />
                            )}
                          </div>
                          <div
                            className={`text-sm font-extrabold leading-tight ${
                              isToday
                                ? 'text-emerald-900 underline decoration-2'
                                : holiday && !isCutiBersama
                                  ? 'text-rose-700'
                                  : ''
                            }`}
                          >
                            {String(dayNum).padStart(2, '0')}
                          </div>
                          <div className="text-[10px] font-medium opacity-70">
                            {SHORT_MONTHS[(mNum || 1) - 1]}
                          </div>
                          {holiday && (
                            <div
                              className={`mt-0.5 px-1 py-0.2 text-[9px] font-bold rounded truncate max-w-[86px] mx-auto cursor-help ${
                                isCutiBersama
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-rose-100 text-rose-900 border border-rose-300'
                              }`}
                              title={`${isCutiBersama ? 'Cuti Bersama' : 'Libur Nasional'} (Setneg): ${holiday.name}`}
                            >
                              {holiday.name}
                            </div>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody className="divide-y divide-stone-200/70">
                  {visibleMatrixGroups.map((group) => {
                    const fullOrderIdx = matrixData.room_types.findIndex(
                      (g) => g.room_type_id === group.room_type_id
                    );
                    const posNumber = fullOrderIdx >= 0 ? fullOrderIdx + 1 : 1;

                    return (
                      <FragmentRoomTypeGroup
                        key={group.room_type_id}
                        group={group}
                        posNumber={posNumber}
                        totalRoomTypes={matrixData.room_types.length}
                        dates={matrixData.dates}
                        todayStr={todayStr}
                        editedCells={editedCells}
                        focusedCellKey={focusedCellKey}
                        reorderingTypes={reorderingTypes}
                        resettingRoomTypeId={resettingRoomTypeId}
                        resettingRatePlanId={resettingRatePlanId}
                        onFocusCell={setFocusedCellKey}
                        onInlinePriceChange={handleInlinePriceChange}
                        onMoveRoomType={handleMoveRoomType}
                        onOpenBulkForPlan={(plan) => handleOpenBulkModal([plan.id], plan.base_rate)}
                        onOpenSingleDayModal={handleOpenSingleDayModal}
                        onResetSingleDay={(day) => void handleResetSingleOverride(day)}
                        onRequestResetGroup={(grp) => setConfirmResetGroup(grp)}
                        onRequestResetPlan={(plan, rName) => setConfirmResetPlan({ plan, roomTypeName: rName })}
                      />
                    );
                  })}

                  {/* BOTTOM FOOTER ROW: AVAILABLE INVENTORY SUMMARY */}
                  <tr className="bg-stone-100 border-t-2 border-stone-300 font-bold text-stone-800">
                    <td className="sticky left-0 z-10 bg-stone-100 border-r border-stone-300 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="uppercase tracking-wider text-[11px] font-extrabold text-stone-700">
                          Total Kamar Tersedia
                        </span>
                        <span className="text-[10px] font-semibold text-stone-500">Siap Jual</span>
                      </div>
                    </td>
                    {matrixData.dates.map((d) => {
                      const avail = totalAvailableByDate[d.date] ?? 0;
                      return (
                        <td
                          key={d.date}
                          className={`px-1.5 py-2 text-center border-r border-stone-200 text-xs font-extrabold ${
                            avail === 0 ? 'text-rose-600 bg-rose-50/70' : 'text-stone-800'
                          }`}
                        >
                          {avail}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* FLOATING SAVE BAR WHEN INLINE CELLS ARE EDITED */}
          {pendingChangesCount > 0 && (
            <div className="sticky bottom-0 z-30 bg-[#123524] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-lg border-t border-emerald-700">
              <div className="flex items-center gap-2 text-xs">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                <span>
                  <strong>{pendingChangesCount} tarif harian</strong> telah diubah pada matriks.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDiscardInlineChanges}
                  disabled={savingBatch}
                  className="px-3 py-1 text-xs font-semibold text-stone-200 hover:text-white hover:bg-emerald-900 rounded-lg transition"
                >
                  Batal / Reset
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveInlineChanges()}
                  disabled={savingBatch}
                  className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950 rounded-lg shadow-sm transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  {savingBatch ? 'Menyimpan...' : `Simpan Perubahan (${pendingChangesCount})`}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* VIEW 2: MONTHLY SINGLE-PLAN CALENDAR GRID */
        <div className="bg-white rounded-xl shadow-sm border border-stone-200 overflow-hidden">
          <div className="grid grid-cols-7 bg-stone-50 border-b border-stone-200 text-center text-xs font-bold text-stone-600 uppercase py-2.5">
            {DOW_LABELS.map((d) => (
              <div key={d.dow} className={d.dow >= 6 ? 'text-amber-800' : ''}>
                <span className="hidden sm:inline">{d.name}</span>
                <span className="sm:hidden">{d.short}</span>
              </div>
            ))}
          </div>

          {loadingMatrix ? (
            <div className="py-20 text-center text-stone-400">
              <div className="w-7 h-7 border-2 border-emerald-800 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <p className="text-xs font-medium">Memuat data kalender tarif...</p>
            </div>
          ) : matrixError ? (
            <div className="p-8 text-center text-rose-600">
              <p className="text-xs font-medium">{matrixError}</p>
              <button
                type="button"
                onClick={() => void loadMatrix()}
                className="mt-2 px-3 py-1 text-xs font-semibold bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-lg"
              >
                Coba Lagi
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-7 divide-x divide-y divide-stone-100">
              {calendarGrid.map((cell) => {
                if (cell.isPadding || !cell.data) {
                  return (
                    <div
                      key={cell.key}
                      className="bg-stone-50/50 min-h-[82px] p-2 select-none"
                    />
                  );
                }

                const day = cell.data;
                const dateObj = new Date(day.date);
                const dayNumber = dateObj.getDate();
                const isWeekend = day.day_of_week >= 6;
                const isTodayDate = day.date === todayStr;

                return (
                  <div
                    key={cell.key}
                    onClick={() =>
                      handleOpenSingleDayModal(day, {
                        id: matrix?.rate_plan.id || selectedPlanId || 0,
                        name: matrix?.rate_plan.name || 'Paket Tarif'
                      })
                    }
                    className={`min-h-[82px] p-2 transition cursor-pointer group relative flex flex-col justify-between ${
                      isWeekend ? 'bg-amber-50/20' : 'bg-white'
                    } hover:bg-emerald-50/60`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-xs font-bold w-6 h-6 flex items-center justify-center rounded-full ${
                          isTodayDate
                            ? 'bg-emerald-800 text-white font-black'
                            : isWeekend
                              ? 'text-amber-800'
                              : 'text-stone-700'
                        }`}
                      >
                        {dayNumber}
                      </span>

                      {day.is_overridden && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                          Override
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 text-right">
                      {day.is_overridden ? (
                        <div>
                          <div className="text-[10px] text-stone-400 line-through">
                            {formatIDR(day.base_rate)}
                          </div>
                          <div className="text-xs font-black text-amber-700">
                            {formatIDR(day.effective_rate)}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs font-bold text-stone-800 group-hover:text-emerald-800">
                          {formatIDR(day.effective_rate)}
                        </div>
                      )}
                    </div>

                    {day.reason && (
                      <div
                        className="text-[10px] text-stone-500 truncate mt-1 bg-stone-100 px-1 py-0.5 rounded"
                        title={day.reason}
                      >
                        {day.reason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL: SUSUN URUTAN TIPE KAMAR */}
      {showOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
                  <ListOrdered className="w-4 h-4 text-emerald-800" />
                  Susun Urutan Tipe Kamar
                </h3>
                <p className="text-[11px] text-stone-500">
                  Atur posisi tipe kamar (contoh: posisi #1 tampil paling atas di Matriks &amp; Kalender)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderModal(false)}
                className="p-1 text-stone-400 hover:text-stone-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 max-h-[65vh] overflow-y-auto space-y-1.5">
              {(matrixData?.room_types || []).map((rt, idx) => (
                <div
                  key={rt.room_type_id}
                  className="flex items-center justify-between px-3 py-2 rounded-lg border border-stone-200 bg-stone-50/70 hover:bg-white transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-emerald-900/10 text-emerald-900 text-xs font-extrabold shrink-0">
                      #{idx + 1}
                    </span>
                    <div className="truncate">
                      <div className="text-xs font-bold text-stone-900 truncate">{rt.name}</div>
                      <div className="text-[10px] text-stone-500">
                        Kode: {rt.code} • {rt.total_active_rooms} kamar aktif
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={reorderingTypes || idx === 0}
                      onClick={() => void handleMoveRoomType(rt.room_type_id, -1)}
                      title="Naikkan ke atas"
                      className="p-1.5 rounded-md border border-stone-200 bg-white text-stone-700 hover:bg-emerald-50 hover:border-emerald-300 disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={reorderingTypes || idx === (matrixData?.room_types.length || 1) - 1}
                      onClick={() => void handleMoveRoomType(rt.room_type_id, 1)}
                      title="Turunkan ke bawah"
                      className="p-1.5 rounded-md border border-stone-200 bg-white text-stone-700 hover:bg-emerald-50 hover:border-emerald-300 disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowOrderModal(false)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-[#123524] hover:bg-emerald-950 rounded-lg"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: SINGLE DATE OVERRIDE */}
      {selectedDay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-stone-900">Detail &amp; Override Tarif Harian</h3>
                <p className="text-xs text-stone-500">
                  {selectedDay.day_name}, {formatShortDateID(selectedDay.date)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedDay(null);
                  setSelectedDayPlan(null);
                }}
                className="p-1 text-stone-400 hover:text-stone-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              {singleError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">
                  {singleError}
                </div>
              )}

              <div className="bg-stone-50 rounded-xl p-3 border border-stone-200 space-y-1 text-xs text-stone-600">
                <div className="flex justify-between">
                  <span>Paket Tarif:</span>
                  <strong className="text-stone-900">{selectedDayPlan?.name || matrix?.rate_plan.name}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Tarif Dasar (BAR):</span>
                  <strong className="text-stone-900">{formatIDR(selectedDay.base_rate)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Tarif Berlaku Saat Ini:</span>
                  <strong className={selectedDay.is_overridden ? 'text-amber-700 font-bold' : 'text-emerald-800 font-bold'}>
                    {formatIDR(selectedDay.effective_rate)}
                  </strong>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
                  Tarif Baru (Rp)
                </label>
                <input
                  type="number"
                  min="0"
                  step="10000"
                  value={singleRateInput || ''}
                  onChange={(e) => setSingleRateInput(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  className="w-full px-3 py-2 text-sm font-bold text-stone-900 bg-white border border-stone-300 rounded-lg focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
                  Alasan / Catatan Override
                </label>
                <input
                  type="text"
                  value={singleReasonInput}
                  onChange={(e) => setSingleReasonInput(e.target.value)}
                  placeholder="Contoh: High Season, Libur Nasional"
                  className="w-full px-3 py-2 text-xs text-stone-800 bg-white border border-stone-300 rounded-lg focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-2">
              {selectedDay.is_overridden ? (
                <button
                  type="button"
                  onClick={() => void handleResetSingleOverride()}
                  disabled={submittingSingle}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 border border-rose-300 rounded-lg transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset ke BAR
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDay(null);
                    setSelectedDayPlan(null);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-200 rounded-lg transition"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveSingleOverride()}
                  disabled={submittingSingle}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-[#123524] hover:bg-emerald-950 rounded-lg shadow-sm transition"
                >
                  {submittingSingle ? 'Menyimpan...' : 'Simpan Override'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: KONFIRMASI RESET SEMUA KE BAR PER TIPE KAMAR */}
      {confirmResetGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 bg-rose-50/70 border-b border-rose-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-100 text-rose-700 rounded-xl">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Reset ke BAR: {confirmResetGroup.name}
                  </h3>
                  <p className="text-[11px] text-stone-500">
                    Kembalikan seluruh harga override ke tarif dasar standar (BAR)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmResetGroup(null)}
                className="p-1 text-stone-400 hover:text-stone-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-stone-600">
              <p>
                Anda akan menghapus semua penyesuaian harga khusus (override) untuk tipe kamar{' '}
                <strong className="text-stone-900">{confirmResetGroup.name}</strong>.
              </p>
              <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1">
                <div className="text-[11px] font-semibold text-stone-700">Rincian Paket Tarif:</div>
                <div className="space-y-0.5 text-[11px]">
                  {confirmResetGroup.rate_plans.map((rp) => (
                    <div key={rp.rate_plan.id} className="flex justify-between text-stone-600">
                      <span>• {rp.rate_plan.name}</span>
                      <span className="font-bold text-emerald-950">BAR: {formatIDR(rp.rate_plan.base_rate)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-rose-700 font-medium">
                Setelah direset, seluruh tanggal akan otomatis kembali menggunakan harga dasar standar masing-masing paket tarif di atas.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={resettingRoomTypeId !== null}
                onClick={() => setConfirmResetGroup(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-200 rounded-lg transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={resettingRoomTypeId !== null}
                onClick={() => void handleResetRoomTypeOverrides(confirmResetGroup)}
                className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg shadow-sm transition"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${resettingRoomTypeId !== null ? 'animate-spin' : ''}`} />
                {resettingRoomTypeId !== null ? 'Mereset...' : 'Ya, Reset Semua ke BAR'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: KONFIRMASI RESET KE BAR PER RATE PLAN */}
      {confirmResetPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 bg-rose-50/70 border-b border-rose-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-100 text-rose-700 rounded-xl">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Reset ke BAR: {confirmResetPlan.plan.name}
                  </h3>
                  <p className="text-[11px] text-stone-500">
                    {confirmResetPlan.roomTypeName} • Tarif Dasar: {formatIDR(confirmResetPlan.plan.base_rate)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmResetPlan(null)}
                className="p-1 text-stone-400 hover:text-stone-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-stone-600">
              <p>
                Anda akan menghapus seluruh penyesuaian tarif khusus (override) untuk paket{' '}
                <strong className="text-stone-900">{confirmResetPlan.plan.name}</strong> pada tipe kamar{' '}
                <strong className="text-stone-900">{confirmResetPlan.roomTypeName}</strong>.
              </p>
              <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-stone-600">Tarif Dasar Standar (BAR):</span>
                  <span className="font-bold text-emerald-900 text-sm">{formatIDR(confirmResetPlan.plan.base_rate)}</span>
                </div>
                <div className="text-[11px] text-stone-500">
                  Paket lain pada tipe kamar ini tidak akan terpengaruh.
                </div>
              </div>
              <p className="text-[11px] text-rose-700 font-medium">
                Setelah direset, seluruh tanggal akan otomatis kembali menggunakan harga dasar standar di atas ({formatIDR(confirmResetPlan.plan.base_rate)}).
              </p>
            </div>

            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={resettingRatePlanId !== null}
                onClick={() => setConfirmResetPlan(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-200 rounded-lg transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={resettingRatePlanId !== null}
                onClick={() => void handleResetRatePlanOverrides(confirmResetPlan.plan, confirmResetPlan.roomTypeName)}
                className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg shadow-sm transition"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${resettingRatePlanId !== null ? 'animate-spin' : ''}`} />
                {resettingRatePlanId !== null ? 'Mereset...' : 'Ya, Reset Paket ke BAR'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: BULK UPDATE WITH DATE EXCLUSIONS (PENGECUALIAN TANGGAL) */}
      {showBulkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between flex-shrink-0">
              <div>
                <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  Bulk Update Tarif &amp; Pengecualian Tanggal
                </h3>
                <p className="text-[11px] text-stone-500">
                  {bulkStep === 1
                    ? 'Langkah 1 dari 2: Tentukan rentang periode, pengecualian tanggal, dan tarif baru'
                    : 'Langkah 2 dari 2: Pratinjau perubahan sebelum diterapkan'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="p-1 text-stone-400 hover:text-stone-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {previewError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-start justify-between gap-2">
                  <span>{previewError}</span>
                  <button
                    type="button"
                    onClick={() => setPreviewError(null)}
                    className="text-rose-600 font-bold"
                  >
                    ✕
                  </button>
                </div>
              )}

              {bulkStep === 1 ? (
                <div className="space-y-4">
                  {/* Date Range */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-stone-700 uppercase tracking-wider mb-1">
                        Tanggal Mulai Menginap
                      </label>
                      <input
                        type="date"
                        value={bulkStartDate}
                        onChange={(e) => setBulkStartDate(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg font-semibold focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-stone-700 uppercase tracking-wider mb-1">
                        Tanggal Selesai (Batas Akhir)
                      </label>
                      <input
                        type="date"
                        value={bulkEndDate}
                        onChange={(e) => setBulkEndDate(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg font-semibold focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* PENGECUALIAN TANGGAL (DATE EXCLUSIONS) */}
                  <div className="p-3.5 bg-amber-50/50 border border-amber-200/90 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <label className="block text-xs font-bold text-stone-800">
                          Pengecualian Tanggal (Opsional — Lewati Tanggal Tertentu)
                        </label>
                        <p className="text-[11px] text-stone-500">
                          Contoh: Bulk 1 Jan – 1 Mar, kecualikan tanggal 6, 7, 8 Feb agar harga tanggal tersebut tidak ikut berubah.
                        </p>
                      </div>
                      {stayDatesInBulkWindow.length > 0 && stayDatesInBulkWindow.length <= 95 && (
                        <button
                          type="button"
                          onClick={() => setShowQuickDatePicker((v) => !v)}
                          className="px-2.5 py-1 text-[11px] font-bold text-emerald-900 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg transition"
                        >
                          {showQuickDatePicker ? 'Tutup Pilih Cepat' : 'Pilih Cepat dari Daftar Tanggal'}
                        </button>
                      )}
                    </div>

                    {/* Input tambah tanggal tunggal / rentang pengecualian */}
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[135px]">
                        <span className="block text-[10px] font-semibold text-stone-600 mb-0.5">
                          Dari Tanggal Dikecualikan
                        </span>
                        <input
                          type="date"
                          min={bulkStartDate}
                          max={addDaysLocal(bulkEndDate, -1)}
                          value={excludeRangeFrom}
                          onChange={(e) => {
                            setExcludeRangeFrom(e.target.value);
                            if (!excludeRangeTo || excludeRangeTo < e.target.value) {
                              setExcludeRangeTo(e.target.value);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-700"
                        />
                      </div>
                      <div className="flex-1 min-w-[135px]">
                        <span className="block text-[10px] font-semibold text-stone-600 mb-0.5">
                          Sampai Tanggal (Inklusif)
                        </span>
                        <input
                          type="date"
                          min={excludeRangeFrom || bulkStartDate}
                          max={addDaysLocal(bulkEndDate, -1)}
                          value={excludeRangeTo}
                          onChange={(e) => setExcludeRangeTo(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-700"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddExclusionRange}
                        disabled={!excludeRangeFrom}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-40 rounded-lg transition"
                      >
                        + Kecualikan Tanggal
                      </button>
                    </div>

                    {/* Interactive Quick Date Grid for clicking dates directly */}
                    {showQuickDatePicker && stayDatesInBulkWindow.length > 0 && (
                      <div className="p-2.5 bg-white rounded-lg border border-stone-200 max-h-36 overflow-y-auto">
                        <div className="text-[10px] font-semibold text-stone-500 mb-1.5">
                          Klik tanggal di bawah untuk menandai / membatalkan pengecualian:
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {stayDatesInBulkWindow.map((dStr) => {
                            const isExcluded = bulkExcludedDates.includes(dStr);
                            const [, m, day] = dStr.split('-').map(Number);
                            return (
                              <button
                                key={dStr}
                                type="button"
                                onClick={() => handleToggleExcludedDate(dStr)}
                                className={`px-2 py-1 rounded text-[11px] font-semibold border transition ${
                                  isExcluded
                                    ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
                                    : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
                                }`}
                              >
                                {String(day).padStart(2, '0')} {SHORT_MONTHS[(m || 1) - 1]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Active Excluded Date Chips */}
                    {bulkExcludedDates.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-rose-800">
                            {bulkExcludedDates.length} tanggal dikecualikan (dilewati):
                          </span>
                          <button
                            type="button"
                            onClick={() => setBulkExcludedDates([])}
                            className="text-stone-500 hover:text-rose-700 underline font-semibold"
                          >
                            Hapus Semua Pengecualian
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                          {bulkExcludedDates.map((dStr) => (
                            <span
                              key={dStr}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-900 border border-rose-300"
                            >
                              {formatShortDateID(dStr)}
                              <button
                                type="button"
                                onClick={() => handleToggleExcludedDate(dStr)}
                                className="hover:text-rose-600 ml-0.5"
                                title="Hapus pengecualian tanggal ini"
                              >
                                ✕
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Day of Week Selector */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-bold text-stone-700 uppercase tracking-wider">
                        Hari Berlaku
                      </label>
                      <div className="flex gap-2 text-[11px] font-semibold text-emerald-800">
                        <button
                          type="button"
                          onClick={() => setBulkSelectedDows([1, 2, 3, 4, 5, 6, 7])}
                          className="hover:underline"
                        >
                          Semua Hari
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() => setBulkSelectedDows([1, 2, 3, 4, 5])}
                          className="hover:underline"
                        >
                          Hari Kerja
                        </button>
                        <span>•</span>
                        <button
                          type="button"
                          onClick={() => setBulkSelectedDows([6, 7])}
                          className="hover:underline"
                        >
                          Akhir Pekan
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {DOW_LABELS.map((d) => {
                        const isSelected = bulkSelectedDows.includes(d.dow);
                        return (
                          <button
                            key={d.dow}
                            type="button"
                            onClick={() => handleToggleDow(d.dow)}
                            className={`py-1.5 text-xs font-bold rounded-lg border transition text-center ${
                              isSelected
                                ? 'bg-[#123524] text-white border-emerald-950 shadow-sm'
                                : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'
                            }`}
                          >
                            {d.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Rate Plans Multi-Selection */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-bold text-stone-700 uppercase tracking-wider">
                        Pilih Paket Tarif ({bulkSelectedPlanIds.length} dipilih)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          if (bulkSelectedPlanIds.length === ratePlans.length) {
                            setBulkSelectedPlanIds(ratePlans.slice(0, 1).map((p) => p.id));
                          } else {
                            setBulkSelectedPlanIds(ratePlans.map((p) => p.id));
                          }
                        }}
                        className="text-[11px] font-semibold text-emerald-800 hover:underline"
                      >
                        {bulkSelectedPlanIds.length === ratePlans.length ? 'Pilih Satu' : 'Pilih Semua Paket'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto p-1.5 bg-stone-50 rounded-xl border border-stone-200">
                      {ratePlans.map((plan) => {
                        const isSelected = bulkSelectedPlanIds.includes(plan.id);
                        return (
                          <div
                            key={plan.id}
                            onClick={() => handleTogglePlan(plan.id)}
                            className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition select-none ${
                              isSelected
                                ? 'bg-emerald-50/90 border-emerald-400 text-stone-900 font-semibold'
                                : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-100'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {}}
                              className="rounded text-emerald-800 focus:ring-emerald-600 w-3.5 h-3.5"
                            />
                            <div className="truncate flex-1">
                              <div className="truncate">{plan.name}</div>
                              <div className="text-[10px] text-stone-400">BAR: {formatIDR(plan.base_rate)}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Override Rate & Reason */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-stone-700 uppercase tracking-wider mb-1">
                        Tarif Baru (Rp)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="10000"
                        value={bulkOverrideRate || ''}
                        onChange={(e) => setBulkOverrideRate(Math.max(0, parseInt(e.target.value, 10) || 0))}
                        placeholder="Contoh: 650000"
                        className="w-full px-3 py-1.5 text-sm font-black text-stone-900 bg-white border border-stone-300 rounded-lg focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-stone-700 uppercase tracking-wider mb-1">
                        Alasan / Catatan Override
                      </label>
                      <input
                        type="text"
                        value={bulkReason}
                        onChange={(e) => setBulkReason(e.target.value)}
                        placeholder="Contoh: Tarif Q1 / Promo Awal Tahun"
                        className="w-full px-3 py-1.5 text-xs text-stone-800 bg-white border border-stone-300 rounded-lg focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* STEP 2: PREVIEW TABLE & SUMMARY */
                <div className="space-y-4">
                  {previewResult && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-center">
                          <div className="text-lg font-black text-stone-900">
                            {previewResult.affected_dates_count}
                          </div>
                          <div className="text-[10px] font-semibold text-stone-500 uppercase">
                            Total Perubahan
                          </div>
                        </div>
                        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-center">
                          <div className="text-lg font-black text-amber-800">
                            {previewResult.replacements_count}
                          </div>
                          <div className="text-[10px] font-semibold text-amber-700 uppercase">
                            Timpa Override
                          </div>
                        </div>
                        <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
                          <div className="text-lg font-black text-emerald-800">
                            {previewResult.affected_dates_count - previewResult.replacements_count}
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-700 uppercase">
                            Override Baru
                          </div>
                        </div>
                        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-center">
                          <div className="text-lg font-black text-rose-800">
                            {previewResult.excluded_dates_count ?? bulkExcludedDates.length}
                          </div>
                          <div className="text-[10px] font-semibold text-rose-700 uppercase">
                            Hari Dikecualikan
                          </div>
                        </div>
                      </div>

                      {bulkExcludedDates.length > 0 && (
                        <div className="px-3 py-2 bg-rose-50/70 border border-rose-200 rounded-lg text-[11px] text-rose-900">
                          <strong>Pengecualian Aktif:</strong> Tanggal{' '}
                          {bulkExcludedDates.map((d) => formatShortDateID(d)).join(', ')} dilewati dan{' '}
                          <strong>tidak akan berubah</strong>.
                        </div>
                      )}

                      <div className="border border-stone-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-stone-100 text-stone-700 font-bold sticky top-0 border-b border-stone-200">
                            <tr>
                              <th className="p-2">Tanggal</th>
                              <th className="p-2">Paket Tarif</th>
                              <th className="p-2 text-right">Tarif Saat Ini</th>
                              <th className="p-2 text-right">Tarif Baru</th>
                              <th className="p-2 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-100">
                            {previewResult.breakdown.map((item, idx) => (
                              <tr
                                key={idx}
                                className={
                                  item.status === 'REPLACE'
                                    ? 'bg-amber-50/40'
                                    : item.status === 'NEW'
                                      ? 'bg-emerald-50/30'
                                      : 'bg-white'
                                }
                              >
                                <td className="p-2 whitespace-nowrap font-medium text-stone-800">
                                  {item.stay_date} <span className="text-stone-400">({item.day_name})</span>
                                </td>
                                <td className="p-2 font-medium text-stone-700 truncate max-w-[160px]">
                                  {item.rate_plan_name}
                                </td>
                                <td className="p-2 text-right text-stone-400 line-through">
                                  {formatIDR(item.current_effective_rate)}
                                </td>
                                <td className="p-2 text-right font-bold text-stone-900">
                                  {formatIDR(item.proposed_rate)}
                                </td>
                                <td className="p-2 text-center">
                                  {item.status === 'REPLACE' ? (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                                      GANTI
                                    </span>
                                  ) : item.status === 'NEW' ? (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                      BARU
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-stone-100 text-stone-500">
                                      TETAP
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between flex-shrink-0">
              {bulkStep === 2 ? (
                <button
                  type="button"
                  onClick={() => setBulkStep(1)}
                  disabled={applyingBulk}
                  className="px-3.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-200 rounded-lg transition"
                >
                  Kembali ke Formulir
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-200 rounded-lg transition"
                >
                  Batal
                </button>
              )}

              {bulkStep === 1 ? (
                <button
                  type="button"
                  onClick={() => void handleFetchPreview()}
                  disabled={loadingPreview}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#123524] hover:bg-emerald-950 rounded-lg shadow-sm transition"
                >
                  {loadingPreview ? 'Memuat Pratinjau...' : 'Pratinjau Perubahan →'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleApplyBulk()}
                  disabled={applyingBulk}
                  className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#123524] hover:bg-emerald-950 rounded-lg shadow-sm transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  {applyingBulk ? 'Menerapkan...' : 'Terapkan Perubahan Massal'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: AI RATE ADVISOR & NATIONAL HOLIDAY PRICING */}
      <AiRateAdvisorModal
        isOpen={showAiAdvisorModal}
        onClose={() => setShowAiAdvisorModal(false)}
        propertyId={propertyId}
        initialStartDate={matrixStartDate}
        initialEndDate={matrixEndDate}
        roomTypes={roomTypes}
        onApplied={(msg) => {
          onChanged(msg);
          void loadRateInventoryGrid();
          void loadMatrix();
        }}
      />
    </div>
  );
}

/* SUB-COMPONENT: ROOM TYPE GROUP ROWS IN MATRIX */
interface GroupRowProps {
  group: RateInventoryMatrixResponse['room_types'][number];
  posNumber: number;
  totalRoomTypes: number;
  dates: RateInventoryMatrixResponse['dates'];
  todayStr: string;
  editedCells: Record<string, number>;
  focusedCellKey: string | null;
  reorderingTypes: boolean;
  resettingRoomTypeId?: number | null;
  resettingRatePlanId?: number | null;
  onFocusCell: (key: string | null) => void;
  onInlinePriceChange: (ratePlanId: number, dateStr: string, originalRate: number, rawVal: string) => void;
  onMoveRoomType: (roomTypeId: number, delta: number) => void;
  onOpenBulkForPlan: (plan: RatePlan) => void;
  onOpenSingleDayModal: (day: RateCalendarDay, plan: { id: number; name: string }) => void;
  onResetSingleDay: (day: RateCalendarDay) => void;
  onRequestResetGroup?: (group: RateInventoryMatrixResponse['room_types'][number]) => void;
  onRequestResetPlan?: (plan: RatePlan, roomTypeName: string) => void;
}

function FragmentRoomTypeGroup({
  group,
  posNumber,
  totalRoomTypes,
  dates,
  todayStr,
  editedCells,
  focusedCellKey,
  reorderingTypes,
  resettingRoomTypeId,
  resettingRatePlanId,
  onFocusCell,
  onInlinePriceChange,
  onMoveRoomType,
  onOpenBulkForPlan,
  onOpenSingleDayModal,
  onResetSingleDay,
  onRequestResetGroup,
  onRequestResetPlan
}: GroupRowProps) {
  // Check if room type has any active override or unsaved inline edits across its rate plans
  const hasActiveOverrideOrEdits = useMemo(() => {
    return group.rate_plans.some((rp) => {
      const pid = rp.rate_plan.id;
      return dates.some((d) => {
        const cellKey = `${pid}|${d.date}`;
        return (cellKey in editedCells) || Boolean(rp.days[d.date]?.override_id);
      });
    });
  }, [group, dates, editedCells]);

  const isRoomResetting = resettingRoomTypeId === group.room_type_id;
  return (
    <>
      {/* ROW 1: ROOM TYPE HEADER + DAILY AVAILABLE INVENTORY COUNT */}
      <tr className="bg-stone-100/95 border-y border-stone-200/90">
        <td className="sticky left-0 z-10 bg-stone-100 border-r border-stone-200 px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-emerald-900/10 text-emerald-950 text-[10px] font-extrabold shrink-0"
                title={`Urutan Tampilan #${posNumber}`}
              >
                #{posNumber}
              </span>
              <BedDouble className="w-3.5 h-3.5 text-stone-600 shrink-0" />
              <span className="font-extrabold text-stone-900 truncate text-xs" title={group.name}>
                {group.name}
              </span>
              <span
                className="px-1.5 py-0.2 rounded-full bg-stone-200/90 text-stone-700 text-[10px] font-bold shrink-0"
                title="Total kamar fisik aktif"
              >
                {group.total_active_rooms}
              </span>
            </div>

            {/* Quick Up/Down Order Buttons and Reset BAR per Room Type */}
            <div className="flex items-center gap-1 shrink-0">
              {hasActiveOverrideOrEdits && onRequestResetGroup && (
                <button
                  type="button"
                  disabled={isRoomResetting}
                  onClick={() => onRequestResetGroup(group)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded shadow-xs transition disabled:opacity-50"
                  title={`Reset semua tarif pada tipe kamar ${group.name} ke BAR`}
                >
                  <RotateCcw className={`w-2.5 h-2.5 ${isRoomResetting ? 'animate-spin' : ''}`} />
                  <span>Reset BAR</span>
                </button>
              )}
              <button
                type="button"
                disabled={reorderingTypes || posNumber <= 1}
                onClick={() => onMoveRoomType(group.room_type_id, -1)}
                title="Naikkan urutan tipe kamar"
                className="p-0.5 rounded text-stone-500 hover:text-emerald-900 hover:bg-stone-200 disabled:opacity-25 disabled:pointer-events-none"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={reorderingTypes || posNumber >= totalRoomTypes}
                onClick={() => onMoveRoomType(group.room_type_id, 1)}
                title="Turunkan urutan tipe kamar"
                className="p-0.5 rounded text-stone-500 hover:text-emerald-900 hover:bg-stone-200 disabled:opacity-25 disabled:pointer-events-none"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>
          </div>
        </td>

        {dates.map((d) => {
          const avail = group.availability_by_date[d.date] ?? group.total_active_rooms;
          const isZero = avail <= 0;
          return (
            <td
              key={d.date}
              className={`px-1.5 py-1.5 text-center border-r border-stone-200/70 font-bold text-xs ${
                isZero
                  ? 'text-rose-600 bg-rose-50/60 font-extrabold'
                  : 'text-stone-700 bg-stone-100/70'
              }`}
              title={`Kamar tersedia (${group.name}) pada ${d.date}: ${avail} kamar`}
            >
              {avail}
            </td>
          );
        })}
      </tr>

      {/* SUB-ROWS: RATE PLANS FOR THIS ROOM TYPE */}
      {group.rate_plans.length === 0 ? (
        <tr className="bg-white">
          <td
            colSpan={dates.length + 1}
            className="px-3 py-2 text-[11px] text-stone-400 italic"
          >
            Belum ada paket tarif (Rate Plan) aktif untuk tipe kamar ini.
          </td>
        </tr>
      ) : (
        group.rate_plans.map(({ rate_plan: plan, days }) => {
          const planHasOverrideOrEdits = dates.some((d) => {
            const cellKey = `${plan.id}|${d.date}`;
            return (cellKey in editedCells) || Boolean(days[d.date]?.override_id);
          });
          const isPlanResetting = resettingRatePlanId === plan.id;

          return (
          <tr key={plan.id} className="bg-white hover:bg-stone-50/60 transition-colors">
            {/* Sticky Left Rate Plan Label */}
            <td className="sticky left-0 z-10 bg-white border-r border-stone-200 px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span
                      className="font-semibold text-stone-800 truncate text-[11px]"
                      title={`${plan.name} (${plan.code})`}
                    >
                      {plan.name}
                    </span>
                  </div>
                  <div className="flex items-center flex-wrap gap-1.5 text-[10px] text-stone-400 mt-0.5">
                    <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-stone-100 text-stone-600 font-semibold">
                      <Utensils className="w-2.5 h-2.5" />
                      {plan.meal_plan_code || plan.meal_plan || 'RO'}
                    </span>
                    <span>BAR: {formatNumberID(plan.base_rate)}</span>
                    {planHasOverrideOrEdits && onRequestResetPlan && (
                      <button
                        type="button"
                        disabled={isPlanResetting}
                        onClick={() => onRequestResetPlan(plan, group.name)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 hover:text-rose-800 border border-rose-200 rounded transition disabled:opacity-50"
                        title={`Reset semua override pada paket ${plan.name} ke BAR (${formatIDR(plan.base_rate)})`}
                      >
                        <RotateCcw className={`w-2.5 h-2.5 ${isPlanResetting ? 'animate-spin' : ''}`} />
                        <span>Reset BAR</span>
                      </button>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenBulkForPlan(plan)}
                  title="Bulk update khusus paket tarif ini"
                  className="p-1 rounded text-stone-400 hover:text-emerald-800 hover:bg-emerald-50 shrink-0 transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </button>
              </div>
            </td>

            {/* Daily Editable Price Cells */}
            {dates.map((d) => {
              const dayData = days[d.date];
              if (!dayData) {
                return <td key={d.date} className="border-r border-stone-100 p-1" />;
              }

              const cellKey = `${plan.id}|${d.date}`;
              const isEdited = Object.prototype.hasOwnProperty.call(editedCells, cellKey);
              const isFocused = focusedCellKey === cellKey;
              const currentVal = isEdited ? editedCells[cellKey] : dayData.effective_rate;
              const isWeekend = d.day_of_week >= 6;
              const isToday = d.date === todayStr;

              return (
                <td
                  key={d.date}
                  className={`p-1 border-r border-stone-200/60 relative group/cell ${
                    isToday
                      ? 'bg-emerald-50/20'
                      : isWeekend
                        ? 'bg-amber-50/15'
                        : ''
                  }`}
                >
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={
                        isFocused
                          ? currentVal === 0
                            ? ''
                            : String(Math.round(currentVal))
                          : formatNumberID(currentVal)
                      }
                      onFocus={(e) => {
                        onFocusCell(cellKey);
                        e.currentTarget.select();
                      }}
                      onBlur={() => onFocusCell(null)}
                      onChange={(e) =>
                        onInlinePriceChange(plan.id, d.date, dayData.effective_rate, e.target.value)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        } else if (e.key === 'Escape') {
                          onInlinePriceChange(
                            plan.id,
                            d.date,
                            dayData.effective_rate,
                            String(Math.round(dayData.effective_rate))
                          );
                          e.currentTarget.blur();
                        }
                      }}
                      title={
                        dayData.is_overridden
                          ? `Override Aktif: ${formatIDR(dayData.effective_rate)} (BAR: ${formatIDR(dayData.base_rate)})${
                              dayData.reason ? ` • ${dayData.reason}` : ''
                            }`
                          : `Tarif Standar (BAR): ${formatIDR(dayData.base_rate)}`
                      }
                      className={`w-full px-1.5 py-1 text-right text-[11px] rounded border transition focus:outline-none ${
                        isEdited
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-extrabold ring-1 ring-emerald-500/40'
                          : dayData.is_overridden
                            ? 'bg-amber-50/70 border-amber-300 text-amber-950 font-bold hover:border-amber-400'
                            : 'bg-white border-stone-200/90 text-stone-800 font-medium hover:border-stone-300'
                      } focus:bg-white focus:border-emerald-700 focus:ring-1 focus:ring-emerald-700`}
                    />

                    {/* Subtle action buttons on cell hover (Detail / Reset Override) */}
                    {!isFocused && dayData.is_overridden && !isEdited && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onResetSingleDay(dayData);
                        }}
                        title={`Reset ke BAR (${formatIDR(dayData.base_rate)})`}
                        className="opacity-0 group-hover/cell:opacity-100 absolute left-1 top-1/2 -translate-y-1/2 p-0.5 rounded bg-amber-100/90 text-amber-900 hover:bg-rose-100 hover:text-rose-800 transition"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                      </button>
                    )}
                    {!isFocused && !dayData.is_overridden && !isEdited && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSingleDayModal(dayData, { id: plan.id, name: plan.name });
                        }}
                        title="Edit detail & alasan override"
                        className="opacity-0 group-hover/cell:opacity-100 absolute left-1 top-1/2 -translate-y-1/2 p-0.5 rounded bg-stone-100 text-stone-500 hover:text-stone-900 transition"
                      >
                        <Info className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                </td>
              );
            })}
          </tr>
          );
        })
      )}
    </>
  );
}
