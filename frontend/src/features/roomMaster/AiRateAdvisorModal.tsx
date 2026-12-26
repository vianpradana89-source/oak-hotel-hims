import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Sparkles,
  X,
  Calendar,
  TrendingUp,
  TrendingDown,
  Info,
  CheckSquare,
  Square,
  Flame,
  Zap,
  Target,
  Filter,
  Layers,
  ChevronDown,
  ChevronUp,
  CalendarDays
} from 'lucide-react';
import {
  pricingApi,
  type PricingStrategyMode,
  type AiRateRecommendationItem
} from './pricingApi';
import type { RoomType } from './roomMasterTypes';

interface AiRateAdvisorModalProps {
  isOpen: boolean;
  onClose: () => void;
  propertyId: number | null;
  initialStartDate?: string;
  initialEndDate?: string;
  roomTypes?: RoomType[];
  onApplied: (message: string) => void;
}

function formatIDR(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  }).format(amount);
}

function addDaysLocal(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export const AiRateAdvisorModal: React.FC<AiRateAdvisorModalProps> = ({
  isOpen,
  onClose,
  propertyId,
  initialStartDate,
  initialEndDate,
  roomTypes = [],
  onApplied
}) => {
  const today = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const [startDate, setStartDate] = useState<string>(initialStartDate || today);
  const [endDate, setEndDate] = useState<string>(initialEndDate || addDaysLocal(initialStartDate || today, 30));
  const [strategy, setStrategy] = useState<PricingStrategyMode>('MODERATE');
  const [selectedRoomTypeId, setSelectedRoomTypeId] = useState<number | 'ALL'>('ALL');

  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recommendations, setRecommendations] = useState<AiRateRecommendationItem[]>([]);
  const [selectedDates, setSelectedDates] = useState<Set<string>>(new Set());

  // Category quick filter
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'HOLIDAYS' | 'PEAK_HIGH' | 'LOW'>('ALL');
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  // Load recommendations
  const loadRecommendations = useCallback(async () => {
    if (!propertyId || !startDate || !endDate) return;
    setLoading(true);
    setError(null);
    try {
      const res = await pricingApi.getAiRateRecommendations(propertyId, {
        startDate,
        endDate,
        strategy,
        roomTypeId: selectedRoomTypeId === 'ALL' ? undefined : selectedRoomTypeId
      });
      setRecommendations(res.items || []);
      // Default: select all actionable recommendations
      setSelectedDates(new Set((res.items || []).map((i) => i.date)));
    } catch (err: any) {
      setError(err?.message || 'Gagal memuat rekomendasi AI');
    } finally {
      setLoading(false);
    }
  }, [propertyId, startDate, endDate, strategy, selectedRoomTypeId]);

  useEffect(() => {
    if (isOpen) {
      void loadRecommendations();
    }
  }, [isOpen, loadRecommendations]);

  // Filtered items based on Category tab
  const filteredItems = useMemo(() => {
    if (categoryFilter === 'ALL') return recommendations;
    if (categoryFilter === 'HOLIDAYS') {
      return recommendations.filter((i) => i.holiday_name !== null);
    }
    if (categoryFilter === 'PEAK_HIGH') {
      return recommendations.filter((i) => i.season_category === 'PEAK' || i.season_category === 'HIGH');
    }
    if (categoryFilter === 'LOW') {
      return recommendations.filter((i) => i.season_category === 'LOW_SEASON');
    }
    return recommendations;
  }, [recommendations, categoryFilter]);

  // Selection toggle helpers
  const handleToggleDate = (date: string) => {
    setSelectedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) {
        next.delete(date);
      } else {
        next.add(date);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedDates((prev) => {
      const next = new Set(prev);
      for (const item of filteredItems) {
        next.add(item.date);
      }
      return next;
    });
  };

  const handleDeselectAllFiltered = () => {
    setSelectedDates((prev) => {
      const next = new Set(prev);
      for (const item of filteredItems) {
        next.delete(item.date);
      }
      return next;
    });
  };

  const isAllFilteredSelected = useMemo(() => {
    if (filteredItems.length === 0) return false;
    return filteredItems.every((i) => selectedDates.has(i.date));
  }, [filteredItems, selectedDates]);

  // Quick Range Presets
  const handleSetQuickRange = (days: number) => {
    const start = startDate || today;
    const end = addDaysLocal(start, days);
    setEndDate(end);
  };

  // Calculate total changes that will be applied
  const totalChangesCount = useMemo(() => {
    let count = 0;
    for (const item of recommendations) {
      if (selectedDates.has(item.date)) {
        count += item.plans.length;
      }
    }
    return count;
  }, [recommendations, selectedDates]);

  // Apply Changes Handler
  const handleApplyRecommendations = async () => {
    if (!propertyId || totalChangesCount === 0) return;
    setApplying(true);
    setError(null);
    try {
      const changes: Array<{
        rate_plan_id: number;
        date: string;
        override_rate: number;
        reason: string;
      }> = [];

      for (const item of recommendations) {
        if (!selectedDates.has(item.date)) continue;
        for (const p of item.plans) {
          const reasonLabel = item.holiday_name
            ? `AI: ${item.holiday_name} (${item.percent_change > 0 ? '+' : ''}${item.percent_change}%)`
            : `AI: ${item.season_category} (${item.percent_change > 0 ? '+' : ''}${item.percent_change}%)`;

          changes.push({
            rate_plan_id: p.rate_plan_id,
            date: item.date,
            override_rate: p.recommended_rate,
            reason: reasonLabel
          });
        }
      }

      if (changes.length === 0) {
        setError('Tidak ada perubahan tarif yang dipilih.');
        return;
      }

      const res = await pricingApi.batchSaveInlineRates(propertyId, { changes });
      onApplied(
        res.message ||
          `Berhasil menerapkan rekomendasi AI untuk ${selectedDates.size} tanggal (${changes.length} perubahan tarif).`
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Gagal menerapkan rekomendasi tarif AI.');
    } finally {
      setApplying(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-stone-200 flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        
        {/* MODAL HEADER */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#0f2e1b] via-[#143527] to-[#1a4a34] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/30 flex items-center justify-center text-amber-300 shadow-inner">
              <Sparkles className="w-5 h-5 text-amber-300 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold tracking-wide text-white">
                  Analisa AI & Rekomendasi Tarif Dinamis
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-400 text-stone-950 uppercase tracking-wider">
                  SKB 3 MENTERI / SETNEG RI
                </span>
              </div>
              <p className="text-xs text-emerald-100/80 mt-0.5">
                Rekomendasi tarif dinamis berbasis kalender libur nasional resmi, cuti bersama, long weekend, dan pola okupansi.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* CONTROLS & FILTER TOOLBAR */}
        <div className="p-4 bg-stone-50 border-b border-stone-200 space-y-3 shrink-0">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            
            {/* 1. Date Window Selection */}
            <div className="md:col-span-5 space-y-1">
              <label className="text-[11px] font-bold text-stone-700 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-800" />
                <span>Rentang Tanggal Analisa</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full text-xs px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-medium focus:ring-1 focus:ring-emerald-700 focus:outline-none"
                />
                <span className="text-stone-400 text-xs font-bold">s/d</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full text-xs px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-medium focus:ring-1 focus:ring-emerald-700 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <span className="text-[10px] text-stone-500 font-medium">Preset:</span>
                <button
                  type="button"
                  onClick={() => handleSetQuickRange(14)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-stone-200/80 hover:bg-stone-300 text-stone-700 font-medium transition cursor-pointer"
                >
                  14 Hari
                </button>
                <button
                  type="button"
                  onClick={() => handleSetQuickRange(30)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-stone-200/80 hover:bg-stone-300 text-stone-700 font-medium transition cursor-pointer"
                >
                  30 Hari
                </button>
                <button
                  type="button"
                  onClick={() => handleSetQuickRange(60)}
                  className="text-[10px] px-2 py-0.5 rounded-md bg-stone-200/80 hover:bg-stone-300 text-stone-700 font-medium transition cursor-pointer"
                >
                  60 Hari
                </button>
              </div>
            </div>

            {/* 2. Strategy Selector */}
            <div className="md:col-span-4 space-y-1">
              <label className="text-[11px] font-bold text-stone-700 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-600" />
                <span>Gaya Strategi Tarif AI</span>
              </label>
              <div className="grid grid-cols-3 gap-1 p-0.5 bg-stone-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => setStrategy('MODERATE')}
                  className={`px-2 py-1.5 text-[11px] font-bold rounded-md transition cursor-pointer flex items-center justify-center gap-1 ${
                    strategy === 'MODERATE'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-stone-700 hover:text-stone-900'
                  }`}
                  title="Strategi seimbang antara okupansi kamar dan kenaikan pendapatan hotel."
                >
                  <Zap className="w-3 h-3 text-amber-300" />
                  <span>Moderat</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStrategy('AGGRESSIVE')}
                  className={`px-2 py-1.5 text-[11px] font-bold rounded-md transition cursor-pointer flex items-center justify-center gap-1 ${
                    strategy === 'AGGRESSIVE'
                      ? 'bg-rose-800 text-white shadow-xs'
                      : 'text-stone-700 hover:text-stone-900'
                  }`}
                  title="Memaksimalkan margin keuntungan pada hari libur puncak (Peak Season)."
                >
                  <Flame className="w-3 h-3 text-amber-300" />
                  <span>Agresif</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStrategy('VOLUME')}
                  className={`px-2 py-1.5 text-[11px] font-bold rounded-md transition cursor-pointer flex items-center justify-center gap-1 ${
                    strategy === 'VOLUME'
                      ? 'bg-blue-800 text-white shadow-xs'
                      : 'text-stone-700 hover:text-stone-900'
                  }`}
                  title="Fokus menjaga tingkat hunian kamar tetap tinggi dengan diskon promo pada hari kerja."
                >
                  <Target className="w-3 h-3 text-cyan-300" />
                  <span>Volume</span>
                </button>
              </div>
              <div className="text-[10px] text-stone-500 truncate">
                {strategy === 'MODERATE' && 'Kenaikan terukur: Peak +50%, High +30%, Akhir Pekan +15%, Low -10%'}
                {strategy === 'AGGRESSIVE' && 'Laba maksimal: Peak +75%, High +40%, Akhir Pekan +20%, Low BAR'}
                {strategy === 'VOLUME' && 'Okupansi tinggi: Peak +35%, High +20%, Akhir Pekan +10%, Low -20%'}
              </div>
            </div>

            {/* 3. Room Type Scope Filter */}
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] font-bold text-stone-700 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-stone-600" />
                <span>Cakupan Tipe Kamar</span>
              </label>
              <select
                value={selectedRoomTypeId}
                onChange={(e) =>
                  setSelectedRoomTypeId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))
                }
                className="w-full text-xs px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-medium focus:ring-1 focus:ring-emerald-700 focus:outline-none"
              >
                <option value="ALL">Semua Tipe Kamar ({roomTypes.length})</option>
                {roomTypes.map((rt) => (
                  <option key={rt.id} value={rt.id}>
                    {rt.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Quick Category Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-stone-600 mr-1 flex items-center gap-1">
                <Filter className="w-3.5 h-3.5" /> Filter:
              </span>
              <button
                type="button"
                onClick={() => setCategoryFilter('ALL')}
                className={`text-xs px-3 py-1 rounded-full font-bold transition cursor-pointer ${
                  categoryFilter === 'ALL'
                    ? 'bg-[#143527] text-white shadow-xs'
                    : 'bg-white text-stone-600 hover:bg-stone-200 border border-stone-300'
                }`}
              >
                Semua Tanggal ({recommendations.length})
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('HOLIDAYS')}
                className={`text-xs px-3 py-1 rounded-full font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  categoryFilter === 'HOLIDAYS'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'bg-white text-rose-800 hover:bg-rose-50 border border-rose-200'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                <span>Libur Nasional Setneg ({recommendations.filter((i) => i.holiday_name !== null).length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('PEAK_HIGH')}
                className={`text-xs px-3 py-1 rounded-full font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  categoryFilter === 'PEAK_HIGH'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-white text-amber-900 hover:bg-amber-50 border border-amber-200'
                }`}
              >
                <Zap className="w-3 h-3 text-amber-500" />
                <span>Peak & Long Weekend ({recommendations.filter((i) => i.season_category === 'PEAK' || i.season_category === 'HIGH').length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('LOW')}
                className={`text-xs px-3 py-1 rounded-full font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  categoryFilter === 'LOW'
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'bg-white text-blue-800 hover:bg-blue-50 border border-blue-200'
                }`}
              >
                <TrendingDown className="w-3 h-3 text-blue-500" />
                <span>Low Season Promo ({recommendations.filter((i) => i.season_category === 'LOW_SEASON').length})</span>
              </button>
            </div>

            {/* Checklist Bulk Toggle */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={isAllFilteredSelected ? handleDeselectAllFiltered : handleSelectAllFiltered}
                className="text-xs px-2.5 py-1 text-emerald-900 hover:text-emerald-950 font-bold bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-300 transition cursor-pointer flex items-center gap-1.5"
              >
                {isAllFilteredSelected ? (
                  <>
                    <Square className="w-3.5 h-3.5 text-stone-500" />
                    <span>Batal Pilih Semua</span>
                  </>
                ) : (
                  <>
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Centang Semua ({filteredItems.length})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* ERROR NOTIFICATION */}
        {error && (
          <div className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Info className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-rose-500 hover:text-rose-800 text-xs font-bold"
            >
              Tutup
            </button>
          </div>
        )}

        {/* MODAL BODY: RECOMMENDATIONS TABLE */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {loading ? (
            <div className="py-24 text-center">
              <div className="w-8 h-8 border-3 border-emerald-800 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-xs font-bold text-stone-700">Menganalisa Kalender & Hari Libur Nasional...</p>
              <p className="text-[11px] text-stone-400 mt-1">
                Menyinkronkan data SKB 3 Menteri, tanggal merah Setneg, dan menghitung penyesuaian tarif dinamis.
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-20 text-center text-stone-400">
              <CalendarDays className="w-10 h-10 mx-auto text-stone-300 mb-2" />
              <p className="text-sm font-bold text-stone-600">Tidak ada tanggal yang cocok dengan filter</p>
              <p className="text-xs text-stone-400 mt-1">
                Coba perpanjang rentang tanggal atau pilih filter kategori "Semua Tanggal".
              </p>
            </div>
          ) : (
            <div className="border border-stone-200 rounded-xl overflow-hidden shadow-2xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-stone-100 text-stone-700 font-bold border-b border-stone-200 uppercase text-[10px] tracking-wider select-none">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={isAllFilteredSelected}
                        onChange={isAllFilteredSelected ? handleDeselectAllFiltered : handleSelectAllFiltered}
                        className="rounded text-emerald-800 focus:ring-emerald-700 cursor-pointer"
                      />
                    </th>
                    <th className="w-36 px-3 py-2.5">Tanggal & Hari</th>
                    <th className="px-3 py-2.5">Keterangan Libur (Setneg) & Kategori</th>
                    <th className="w-24 px-3 py-2.5 text-center">Saran AI</th>
                    <th className="w-48 px-3 py-2.5">Contoh Dampak Tarif</th>
                    <th className="px-3 py-2.5">Alasan Analisa AI</th>
                    <th className="w-12 px-2 py-2.5 text-center">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 bg-white">
                  {filteredItems.map((item) => {
                    const isChecked = selectedDates.has(item.date);
                    const isExpanded = expandedDate === item.date;
                    const isHoliday = Boolean(item.holiday_name);

                    // Sample plan for preview (first plan or best available)
                    const samplePlan = item.plans[0];

                    return (
                      <React.Fragment key={item.date}>
                        <tr
                          className={`hover:bg-stone-50/80 transition-colors ${
                            isChecked ? 'bg-amber-50/20' : 'opacity-85'
                          } ${isHoliday ? 'border-l-4 border-l-rose-500' : ''}`}
                        >
                          {/* Checkbox */}
                          <td className="px-3 py-3 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleDate(item.date)}
                              className="rounded text-emerald-800 focus:ring-emerald-700 cursor-pointer"
                            />
                          </td>

                          {/* Date & DOW */}
                          <td className="px-3 py-3">
                            <div className="font-extrabold text-stone-900 flex items-center gap-1.5">
                              <span>{item.date}</span>
                              {item.is_long_weekend && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                  LW
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-stone-500 font-medium">
                              {item.day_name}
                            </div>
                          </td>

                          {/* Holiday Label & Season Badge */}
                          <td className="px-3 py-3">
                            {item.holiday_name ? (
                              <div className="space-y-0.5">
                                <div className="font-bold text-rose-900 text-xs flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />
                                  <span>{item.holiday_name}</span>
                                </div>
                                <div className="text-[10px] text-stone-500 font-medium">
                                  {item.holiday_source || 'SKB 3 Menteri / Setneg RI'}
                                </div>
                              </div>
                            ) : item.is_long_weekend ? (
                              <div className="font-bold text-amber-900 text-xs">
                                Rangkaian Long Weekend
                              </div>
                            ) : (
                              <div className="text-stone-600 text-xs">
                                {item.season_category === 'REGULAR_WEEKEND'
                                  ? 'Akhir Pekan Reguler'
                                  : 'Hari Kerja Biasa'}
                              </div>
                            )}

                            <div className="mt-1 flex items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide ${
                                  item.season_category === 'PEAK'
                                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                    : item.season_category === 'HIGH'
                                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                    : item.season_category === 'REGULAR_WEEKEND'
                                    ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                    : item.season_category === 'LOW_SEASON'
                                    ? 'bg-blue-100 text-blue-900 border border-blue-300'
                                    : 'bg-stone-100 text-stone-700'
                                }`}
                              >
                                {item.season_category}
                              </span>
                            </div>
                          </td>

                          {/* AI Percentage Change */}
                          <td className="px-3 py-3 text-center">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-black ${
                                item.percent_change > 0
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : item.percent_change < 0
                                  ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                  : 'bg-stone-100 text-stone-600'
                              }`}
                            >
                              {item.percent_change > 0 ? (
                                <TrendingUp className="w-3.5 h-3.5 text-emerald-700" />
                              ) : item.percent_change < 0 ? (
                                <TrendingDown className="w-3.5 h-3.5 text-blue-700" />
                              ) : null}
                              <span>
                                {item.percent_change > 0 ? `+${item.percent_change}%` : `${item.percent_change}%`}
                              </span>
                            </span>
                          </td>

                          {/* Rate Impact Sample */}
                          <td className="px-3 py-3">
                            {samplePlan ? (
                              <div className="space-y-0.5">
                                <div className="text-[10px] text-stone-500 truncate">
                                  {samplePlan.room_type_name} ({samplePlan.rate_plan_name}):
                                </div>
                                <div className="flex items-center gap-1.5 text-xs">
                                  <span className="text-stone-400 line-through">
                                    {formatIDR(samplePlan.base_rate)}
                                  </span>
                                  <span className="font-extrabold text-[#143527]">
                                    &rarr; {formatIDR(samplePlan.recommended_rate)}
                                  </span>
                                </div>
                                {item.plans.length > 1 && (
                                  <div className="text-[9px] text-stone-400 italic">
                                    + {item.plans.length - 1} paket tarif lainnya
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-stone-400">-</span>
                            )}
                          </td>

                          {/* AI Reason */}
                          <td className="px-3 py-3 text-stone-600 text-[11px] leading-relaxed">
                            {item.reason}
                          </td>

                          {/* Expand Details Button */}
                          <td className="px-2 py-3 text-center">
                            <button
                              type="button"
                              onClick={() => setExpandedDate(isExpanded ? null : item.date)}
                              className="p-1 rounded-md hover:bg-stone-200 text-stone-500 transition cursor-pointer"
                              title="Lihat rincian seluruh paket tarif pada tanggal ini"
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                        </tr>

                        {/* ACCORDION: DETAIL PER RATE PLAN */}
                        {isExpanded && (
                          <tr className="bg-stone-50/90 border-b border-stone-200">
                            <td colSpan={7} className="p-3 pl-12">
                              <div className="bg-white p-3 rounded-xl border border-stone-200 space-y-2">
                                <div className="text-xs font-bold text-stone-800 flex items-center justify-between">
                                  <span>Rincian Rekomendasi Tarif Seluruh Tipe Kamar ({item.date}):</span>
                                  <span className="text-[10px] text-stone-500">
                                    Penyesuaian AI: {item.percent_change > 0 ? `+${item.percent_change}%` : `${item.percent_change}%`}
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                  {item.plans.map((p) => (
                                    <div
                                      key={p.rate_plan_id}
                                      className="p-2 rounded-lg border border-stone-200 bg-stone-50/60 text-xs flex items-center justify-between gap-2"
                                    >
                                      <div className="truncate">
                                        <div className="font-extrabold text-stone-900 truncate">
                                          {p.room_type_name}
                                        </div>
                                        <div className="text-[10px] text-stone-500 truncate">
                                          {p.rate_plan_name} (BAR: {formatIDR(p.base_rate)})
                                        </div>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <div className="font-extrabold text-[#143527]">
                                          {formatIDR(p.recommended_rate)}
                                        </div>
                                        <div className="text-[9px] text-stone-400">
                                          Saat ini: {formatIDR(p.current_rate)}
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* MODAL FOOTER */}
        <div className="px-6 py-3.5 bg-stone-100 border-t border-stone-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-stone-600 flex items-center gap-2">
            <span className="font-extrabold text-stone-900">
              {selectedDates.size} dari {recommendations.length}
            </span>
            <span>tanggal dipilih</span>
            <span className="text-stone-300">•</span>
            <span className="font-bold text-emerald-900">
              Total {totalChangesCount} perubahan tarif
            </span>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={applying}
              className="px-4 py-2 text-xs font-bold text-stone-700 hover:text-stone-900 bg-white hover:bg-stone-50 border border-stone-300 rounded-xl transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void handleApplyRecommendations()}
              disabled={applying || totalChangesCount === 0}
              className="px-5 py-2 text-xs font-extrabold text-stone-950 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:from-amber-300 hover:to-amber-400 rounded-xl shadow-md transition disabled:opacity-50 cursor-pointer flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4 text-stone-950" />
              <span>
                {applying
                  ? 'Menerapkan ke Kalender...'
                  : `Terapkan Rekomendasi AI (${totalChangesCount})`}
              </span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};

export default AiRateAdvisorModal;

