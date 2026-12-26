/**
 * Indonesian National Holidays & Joint Leave Registry
 * Sumber: SKB 3 Menteri (Menag, Menaker, MenPAN-RB) via Sekretariat Negara RI (setneg.go.id)
 */

export interface IndonesianHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  type: 'NATIONAL_HOLIDAY' | 'JOINT_LEAVE' | 'PEAK_CELEBRATION';
  source: string;
  is_high_season?: boolean;
  notes?: string;
}

export type SeasonCategory = 'PEAK' | 'HIGH' | 'REGULAR_WEEKEND' | 'LOW_SEASON' | 'NORMAL';

export interface AiRateRecommendationItem {
  date: string;
  day_of_week: number; // 1 = Monday, 7 = Sunday
  day_name: string;
  holiday_name: string | null;
  holiday_type: 'NATIONAL_HOLIDAY' | 'JOINT_LEAVE' | 'PEAK_CELEBRATION' | 'WEEKEND' | 'LOW_SEASON' | null;
  holiday_source: string | null;
  is_long_weekend: boolean;
  season_category: SeasonCategory;
  percent_change: number; // e.g. +50, +30, -10
  reason: string;
  plans: Array<{
    rate_plan_id: number;
    rate_plan_name: string;
    room_type_id: number;
    room_type_name: string;
    base_rate: number;
    current_rate: number;
    recommended_rate: number;
  }>;
}

/**
 * Daftar Hari Libur Nasional & Cuti Bersama Resmi RI
 * Divalidasi dengan rujukan SKB 3 Menteri / Setneg RI
 */
export const OFFICIAL_INDONESIAN_HOLIDAYS: Record<string, IndonesianHoliday> = {
  // === TAHUN 2026 ===
  '2026-01-01': { date: '2026-01-01', name: 'Tahun Baru 2026 Masehi', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-01-16': { date: '2026-01-16', name: 'Isra Mi\'raj Nabi Muhammad SAW', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-02-17': { date: '2026-02-17', name: 'Tahun Baru Imlek 2577 Kongzili', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-02-18': { date: '2026-02-18', name: 'Cuti Bersama Tahun Baru Imlek', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-03-20': { date: '2026-03-20', name: 'Hari Suci Nyepi (Tahun Baru Saka 1948)', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-03-21': { date: '2026-03-21', name: 'Hari Raya Idul Fitri 1447 H (Hari ke-1)', type: 'PEAK_CELEBRATION', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-03-22': { date: '2026-03-22', name: 'Hari Raya Idul Fitri 1447 H (Hari ke-2)', type: 'PEAK_CELEBRATION', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-03-23': { date: '2026-03-23', name: 'Cuti Bersama Hari Raya Idul Fitri 1447 H', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-03-24': { date: '2026-03-24', name: 'Cuti Bersama Hari Raya Idul Fitri 1447 H', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-04-03': { date: '2026-04-03', name: 'Wafat Yesus Kristus (Jumat Agung)', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-04-05': { date: '2026-04-05', name: 'Hari Paskah', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-05-01': { date: '2026-05-01', name: 'Hari Buruh Internasional', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-05-14': { date: '2026-05-14', name: 'Kenaikan Yesus Kristus', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-05-27': { date: '2026-05-27', name: 'Hari Raya Idul Adha 1447 H', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-05-31': { date: '2026-05-31', name: 'Hari Raya Waisak 2570 BE', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-06-01': { date: '2026-06-01', name: 'Hari Lahir Pancasila', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-06-16': { date: '2026-06-16', name: 'Tahun Baru Islam 1448 H', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-08-17': { date: '2026-08-17', name: 'Hari Kemerdekaan RI ke-81', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-08-25': { date: '2026-08-25', name: 'Maulid Nabi Muhammad SAW', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-12-24': { date: '2026-12-24', name: 'Cuti Bersama Hari Raya Natal', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-12-25': { date: '2026-12-25', name: 'Hari Raya Natal', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2026-12-31': { date: '2026-12-31', name: 'Malam Pergantian Tahun Baru 2027', type: 'PEAK_CELEBRATION', source: 'Kalender Pariwisata & Perayaan Nasional' },

  // === TAHUN 2027 ===
  '2027-01-01': { date: '2027-01-01', name: 'Tahun Baru 2027 Masehi', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-01-02': { date: '2027-01-02', name: 'Libur Akhir Pekan Tahun Baru', type: 'PEAK_CELEBRATION', source: 'Kalender Pariwisata & Libur Panjang' },
  '2027-01-03': { date: '2027-01-03', name: 'Libur Akhir Pekan Tahun Baru', type: 'PEAK_CELEBRATION', source: 'Kalender Pariwisata & Libur Panjang' },
  '2027-02-05': { date: '2027-02-05', name: 'Isra Mi\'raj Nabi Muhammad SAW', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-02-06': { date: '2027-02-06', name: 'Tahun Baru Imlek 2578 Kongzili', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-02-08': { date: '2027-02-08', name: 'Cuti Bersama Tahun Baru Imlek', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-09': { date: '2027-03-09', name: 'Hari Suci Nyepi (Tahun Baru Saka 1949)', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-10': { date: '2027-03-10', name: 'Hari Raya Idul Fitri 1448 H (Hari ke-1)', type: 'PEAK_CELEBRATION', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-11': { date: '2027-03-11', name: 'Hari Raya Idul Fitri 1448 H (Hari ke-2)', type: 'PEAK_CELEBRATION', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-12': { date: '2027-03-12', name: 'Cuti Bersama Hari Raya Idul Fitri 1448 H', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-15': { date: '2027-03-15', name: 'Cuti Bersama Hari Raya Idul Fitri 1448 H', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-26': { date: '2027-03-26', name: 'Wafat Yesus Kristus (Jumat Agung)', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-03-28': { date: '2027-03-28', name: 'Hari Paskah', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-05-01': { date: '2027-05-01', name: 'Hari Buruh Internasional', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-05-06': { date: '2027-05-06', name: 'Kenaikan Yesus Kristus', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-05-18': { date: '2027-05-18', name: 'Hari Raya Idul Adha 1448 H', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-05-20': { date: '2027-05-20', name: 'Hari Raya Waisak 2571 BE', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-06-01': { date: '2027-06-01', name: 'Hari Lahir Pancasila', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-06-06': { date: '2027-06-06', name: 'Tahun Baru Islam 1449 H', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-08-14': { date: '2027-08-14', name: 'Maulid Nabi Muhammad SAW', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-08-17': { date: '2027-08-17', name: 'Hari Kemerdekaan RI ke-82', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-12-24': { date: '2027-12-24', name: 'Cuti Bersama Hari Raya Natal', type: 'JOINT_LEAVE', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-12-25': { date: '2027-12-25', name: 'Hari Raya Natal', type: 'NATIONAL_HOLIDAY', source: 'SKB 3 Menteri / Setneg RI' },
  '2027-12-31': { date: '2027-12-31', name: 'Malam Pergantian Tahun Baru 2028', type: 'PEAK_CELEBRATION', source: 'Kalender Pariwisata & Perayaan Nasional' },
};

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

/**
 * Mendapatkan hari libur untuk tanggal tertentu
 */
export function getIndonesianHoliday(dateStr: string): IndonesianHoliday | null {
  return OFFICIAL_INDONESIAN_HOLIDAYS[dateStr] || null;
}

/**
 * Mendapatkan daftar seluruh libur di dalam rentang [startDate, endDate]
 */
export function getHolidaysInRange(startDate: string, endDate: string): IndonesianHoliday[] {
  const result: IndonesianHoliday[] = [];
  const start = startDate <= endDate ? startDate : endDate;
  const end = startDate <= endDate ? endDate : startDate;

  for (const [d, hol] of Object.entries(OFFICIAL_INDONESIAN_HOLIDAYS)) {
    if (d >= start && d <= end) {
      result.push(hol);
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Deteksi apakah sebuah tanggal merupakan bagian dari Long Weekend
 */
export function isLongWeekend(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dow = dt.getDay(); // 0 = Sun, 5 = Fri, 6 = Sat, 1 = Mon

  // Jika Jumat libur -> Long weekend (Jum-Sab-Min)
  if (dow === 5 && OFFICIAL_INDONESIAN_HOLIDAYS[dateStr]) return true;
  // Jika Senin libur -> Long weekend (Sab-Min-Sen)
  if (dow === 1 && OFFICIAL_INDONESIAN_HOLIDAYS[dateStr]) return true;
  // Jika hari Sabtu/Minggu berdekatan dengan Jumat/Senin libur
  if (dow === 6) {
    const prevDate = shiftDate(dateStr, -1);
    const nextNext = shiftDate(dateStr, 2);
    if (OFFICIAL_INDONESIAN_HOLIDAYS[prevDate] || OFFICIAL_INDONESIAN_HOLIDAYS[nextNext]) return true;
  }
  if (dow === 0) {
    const prevPrev = shiftDate(dateStr, -2);
    const nextDate = shiftDate(dateStr, 1);
    if (OFFICIAL_INDONESIAN_HOLIDAYS[prevPrev] || OFFICIAL_INDONESIAN_HOLIDAYS[nextDate]) return true;
  }
  return false;
}

function shiftDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export type PricingStrategyMode = 'MODERATE' | 'AGGRESSIVE' | 'VOLUME';

/**
 * Menghitung persentase perubahan harga yang disarankan AI
 */
export function calculateAiAdjustmentPercent(
  dateStr: string,
  season: SeasonCategory,
  strategy: PricingStrategyMode = 'MODERATE'
): number {
  switch (season) {
    case 'PEAK':
      if (strategy === 'AGGRESSIVE') return 75; // +75%
      if (strategy === 'VOLUME') return 35;     // +35%
      return 50;                                // +50% (Moderat)

    case 'HIGH':
      if (strategy === 'AGGRESSIVE') return 40; // +40%
      if (strategy === 'VOLUME') return 20;     // +20%
      return 30;                                // +30% (Moderat)

    case 'REGULAR_WEEKEND':
      if (strategy === 'AGGRESSIVE') return 20; // +20%
      if (strategy === 'VOLUME') return 10;     // +10%
      return 15;                                // +15% (Moderat)

    case 'LOW_SEASON':
      if (strategy === 'AGGRESSIVE') return 0;   // BAR normal
      if (strategy === 'VOLUME') return -20;     // -20% diskon agresif
      return -10;                                // -10% diskon standar

    case 'NORMAL':
    default:
      return 0; // Tetap BAR
  }
}

/**
 * Tentukan kategori musim dan reasoning untuk tanggal tertentu
 */
export function classifyDateSeason(dateStr: string): {
  season: SeasonCategory;
  holiday: IndonesianHoliday | null;
  isLongWeekend: boolean;
  reason: string;
} {
  const holiday = getIndonesianHoliday(dateStr);
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dow = dt.getDay(); // 0 = Sun, 5 = Fri, 6 = Sat
  const isWeekend = dow === 5 || dow === 6;
  const isLw = isLongWeekend(dateStr);

  // 1. Peak Season (New Year's Eve, Idul Fitri)
  if (
    dateStr.endsWith('-12-31') ||
    dateStr.endsWith('-01-01') ||
    holiday?.type === 'PEAK_CELEBRATION' ||
    (holiday?.name.toLowerCase().includes('idul fitri') && !holiday.name.toLowerCase().includes('cuti'))
  ) {
    return {
      season: 'PEAK',
      holiday,
      isLongWeekend: isLw,
      reason: holiday
        ? `Puncak perayaan libur nasional (${holiday.name}). Permintaan kamar sangat tinggi.`
        : 'Malam pergantian tahun baru (Peak Season pariwisata).',
    };
  }

  // 2. High Season (National Holidays, Joint Leave, Long Weekend)
  if (holiday) {
    return {
      season: 'HIGH',
      holiday,
      isLongWeekend: isLw,
      reason: isLw
        ? `Libur nasional ${holiday.name} bersambung dengan akhir pekan (Long Weekend). Lonjakan tamu keluarga.`
        : `Hari libur resmi ${holiday.name} (${holiday.source}). Potensi peningkatan okupansi.`,
    };
  }

  if (isLw) {
    return {
      season: 'HIGH',
      holiday: null,
      isLongWeekend: true,
      reason: 'Rangkaian libur panjang (Long Weekend) terhubung dengan tanggal merah nasional.',
    };
  }

  // 3. Regular Weekend (Jumat & Sabtu)
  if (isWeekend) {
    return {
      season: 'REGULAR_WEEKEND',
      holiday: null,
      isLongWeekend: false,
      reason: `Akhir pekan (${DAY_NAMES[dow]}). Permintaan liburan akhir pekan rutin.`,
    };
  }

  // 4. Low Season Weekdays (Senin-Kamis di bulan sepi: misal Januari akhir, Februari, Oktober)
  // Bulan 2 (Februari) dan 10 (Oktober) hari kerja biasa tanpa libur
  if ((m === 2 || m === 10 || (m === 1 && d > 10)) && dow >= 1 && dow <= 4) {
    return {
      season: 'LOW_SEASON',
      holiday: null,
      isLongWeekend: false,
      reason: 'Hari kerja reguler (Senin–Kamis) pada periode sepi. Disarankan diskon promo untuk memacu okupansi.',
    };
  }

  return {
    season: 'NORMAL',
    holiday: null,
    isLongWeekend: false,
    reason: 'Hari operasional normal. Tarif mengacu pada Best Available Rate (BAR) standar.',
  };
}

/**
 * Bulatkan tarif ke kelipatan Rp 5.000 atau Rp 10.000 agar rapi secara operasional hotel
 */
export function roundHotelRate(amount: number): number {
  if (amount <= 0) return 0;
  if (amount > 200000) {
    return Math.round(amount / 10000) * 10000;
  }
  return Math.round(amount / 5000) * 5000;
}
