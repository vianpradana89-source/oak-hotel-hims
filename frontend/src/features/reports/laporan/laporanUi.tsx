import React, { useEffect, useRef, useState } from 'react';
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconInbox,
  IconRefreshCw,
} from './LaporanIcons';

/**
 * Shared visual primitives for the 7-tab Laporan workspace.
 * Follows the OAK visual system: Forest Green / Warm Ivory / Muted Gold,
 * restrained decoration, high readability. No chart library — CSS bars only.
 */

export function formatIdr(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? n : 0);
}

export function formatDecimalIdr(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatNumber(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString('id-ID') : '0';
}

export interface DropdownOption<T extends string = string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export interface LaporanDropdownProps<T extends string = string> {
  value: T;
  options: DropdownOption<T>[];
  onChange: (val: T) => void;
  buttonLabel?: string;
  leadingIcon?: React.ReactNode;
  variant?: 'primary' | 'outline';
  align?: 'left' | 'right';
  className?: string;
}

export function LaporanDropdown<T extends string = string>({
  value,
  options,
  onChange,
  buttonLabel,
  leadingIcon,
  variant = 'primary',
  align = 'left',
  className = '',
}: LaporanDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const selectedOption = options.find((o) => o.value === value);
  const displayLabel = buttonLabel ?? selectedOption?.label ?? 'Pilih';

  const btnClass =
    variant === 'primary'
      ? 'bg-emerald-900 hover:bg-emerald-800 text-white border border-emerald-950 shadow-xs'
      : 'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 shadow-xs';

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2.5 transition-colors cursor-pointer min-w-[200px] ${btnClass}`}
      >
        <span className="flex items-center gap-2 truncate">
          {leadingIcon ?? selectedOption?.icon ?? null}
          <span className="truncate">{displayLabel}</span>
        </span>
        <IconChevronDown
          className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className={`absolute z-40 mt-1.5 min-w-[220px] max-h-72 overflow-y-auto rounded-xl bg-white border border-slate-200 shadow-lg p-1.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-50 text-emerald-900 font-bold'
                    : 'text-slate-700 hover:bg-slate-100 font-medium'
                }`}
              >
                <span className="w-4 h-4 flex items-center justify-center shrink-0">
                  {isSelected ? <IconCheck className="w-3.5 h-3.5 text-emerald-800" /> : null}
                </span>
                {opt.icon ? <span className="shrink-0 text-slate-500">{opt.icon}</span> : null}
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

type Accent = 'default' | 'emerald' | 'blue' | 'amber' | 'rose' | 'teal' | 'slate';

const ACCENT_STYLES: Record<Accent, { card: string; label: string; value: string; sub: string }> = {
  default: {
    card: 'bg-white border border-slate-200',
    label: 'text-slate-500',
    value: 'text-slate-800',
    sub: 'text-slate-400',
  },
  emerald: {
    card: 'bg-emerald-900 text-white border border-emerald-950',
    label: 'text-emerald-200',
    value: 'text-emerald-50',
    sub: 'text-emerald-300',
  },
  blue: {
    card: 'bg-white border border-blue-200 bg-blue-50/20',
    label: 'text-blue-800',
    value: 'text-blue-900',
    sub: 'text-slate-400',
  },
  amber: {
    card: 'bg-white border border-amber-200 bg-amber-50/20',
    label: 'text-amber-800',
    value: 'text-amber-900',
    sub: 'text-slate-400',
  },
  rose: {
    card: 'bg-white border border-rose-200 bg-rose-50/20',
    label: 'text-rose-800',
    value: 'text-rose-900',
    sub: 'text-slate-400',
  },
  teal: {
    card: 'bg-white border border-teal-200 bg-teal-50/20',
    label: 'text-teal-800',
    value: 'text-teal-900',
    sub: 'text-slate-400',
  },
  slate: {
    card: 'bg-white border border-slate-200',
    label: 'text-slate-500',
    value: 'text-slate-900',
    sub: 'text-slate-400',
  },
};

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  accent?: Accent;
  emphasis?: boolean;
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  sublabel,
  accent = 'default',
  emphasis = false,
}) => {
  const s = ACCENT_STYLES[accent];
  return (
    <div className={`${s.card} ${emphasis ? 'col-span-2 md:col-span-1' : ''} rounded-xl p-4 shadow-sm`}>
      <div className={`text-[11px] uppercase font-bold tracking-wide ${s.label}`}>{label}</div>
      <div className={`text-2xl font-extrabold mt-1 ${emphasis ? 'text-3xl' : ''} ${s.value}`}>{value}</div>
      {sublabel ? <div className={`text-[10px] mt-1 ${s.sub}`}>{sublabel}</div> : null}
    </div>
  );
};

export const SectionTitle: React.FC<{ title: string; hint?: string; right?: React.ReactNode }> = ({
  title,
  hint,
  right,
}) => (
  <div className="flex items-center justify-between gap-3">
    <div>
      <div className="text-xs font-bold uppercase tracking-wider text-slate-500">{title}</div>
      {hint ? <div className="text-[11px] text-slate-400 mt-0.5">{hint}</div> : null}
    </div>
    {right ?? null}
  </div>
);

export const EmptyState: React.FC<{ title: string; message?: string; icon?: React.ReactNode }> = ({
  title,
  message,
  icon,
}) => (
  <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center">
    <div className="flex justify-center text-slate-300 mb-1.5">
      {icon ?? <IconInbox className="w-6 h-6" />}
    </div>
    <div className="text-sm font-semibold text-slate-600">{title}</div>
    {message ? <div className="text-xs text-slate-400 mt-1">{message}</div> : null}
  </div>
);

export const LoadingState: React.FC<{ label?: string }> = ({ label = 'Memuat data...' }) => (
  <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center">
    <div className="text-emerald-700 font-semibold text-xs flex items-center justify-center gap-2">
      <IconRefreshCw className="w-4 h-4 animate-spin" /> {label}
    </div>
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({
  message,
  onRetry,
}) => (
  <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-rose-900 text-sm">
    <div className="flex items-center gap-2 font-bold text-rose-800 mb-1">
      <IconAlertTriangle className="w-4 h-4 text-rose-700" /> Gagal memuat data
    </div>
    <p className="text-xs text-rose-700">{message}</p>
    {onRetry ? (
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 text-xs font-semibold text-rose-800 underline hover:no-underline"
      >
        Muat ulang
      </button>
    ) : null}
  </div>
);

/**
 * A simple CSS horizontal bar list. Bars are normalized against the max value.
 * Purely presentational — no chart dependency.
 */
export interface BarDatum {
  label: string;
  value: number;
  sublabel?: string;
  colorClass?: string; // tailwind bg-* utility for the bar
}

export const BarList: React.FC<{
  data: BarDatum[];
  emptyMessage?: string;
  valueFormatter?: (v: number) => string;
  maxBars?: number;
}> = ({ data, emptyMessage = 'Belum ada data', valueFormatter, maxBars = 12 }) => {
  if (!data || data.length === 0) {
    return <EmptyState title={emptyMessage} />;
  }
  const fmt = valueFormatter || ((v: number) => formatNumber(v));
  const items = data.slice(0, maxBars);
  const max = Math.max(1, ...items.map((d) => Number(d.value) || 0));
  return (
    <div className="space-y-2.5">
      {items.map((d, i) => {
        const pct = Math.max(2, Math.round(((Number(d.value) || 0) / max) * 100));
        return (
          <div key={`${d.label}-${i}`} className="flex items-center gap-3">
            <div className="w-40 shrink-0 text-xs">
              <div className="font-semibold text-slate-800 truncate">{d.label}</div>
              {d.sublabel ? <div className="text-[10px] text-slate-400 truncate">{d.sublabel}</div> : null}
            </div>
            <div className="flex-1 bg-slate-100 rounded-full h-2.5 overflow-hidden">
              <div
                className={`${d.colorClass || 'bg-emerald-600'} h-full rounded-full transition-all`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="w-24 shrink-0 text-right text-xs font-bold text-slate-700 tabular-nums">
              {fmt(Number(d.value) || 0)}
            </div>
          </div>
        );
      })}
      {data.length > maxBars ? (
        <div className="text-[11px] text-slate-400">+ {data.length - maxBars} lainnya</div>
      ) : null}
    </div>
  );
};

export type ReportPageSize = 20 | 50 | 100 | 'all';

export function paginateRows<T>(
  rows: T[],
  page: number,
  pageSize: ReportPageSize | number
): {
  paginatedRows: T[];
  safePage: number;
  totalPages: number;
  startIdx: number;
  endIdx: number;
} {
  if (pageSize === 'all') {
    return {
      paginatedRows: rows,
      safePage: 1,
      totalPages: 1,
      startIdx: 0,
      endIdx: rows.length,
    };
  }
  const numericSize = Math.max(1, Number(pageSize) || 20);
  const totalPages = Math.max(1, Math.ceil(rows.length / numericSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * numericSize;
  const endIdx = Math.min(startIdx + numericSize, rows.length);
  return {
    paginatedRows: rows.slice(startIdx, endIdx),
    safePage,
    totalPages,
    startIdx,
    endIdx,
  };
}

export interface TablePaginationFooterProps {
  totalFiltered: number;
  totalAll?: number;
  page: number;
  pageSize: ReportPageSize | number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: ReportPageSize) => void;
}

export const TablePaginationFooter: React.FC<TablePaginationFooterProps> = ({
  totalFiltered,
  totalAll,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}) => {
  const numericSize = pageSize === 'all' ? Math.max(1, totalFiltered) : Math.max(1, Number(pageSize) || 20);
  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(totalFiltered / numericSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startItem = totalFiltered === 0 ? 0 : pageSize === 'all' ? 1 : (safePage - 1) * numericSize + 1;
  const endItem =
    totalFiltered === 0 ? 0 : pageSize === 'all' ? totalFiltered : Math.min(safePage * numericSize, totalFiltered);

  // Build visible page numbers with ellipsis: [1, '...', safePage - 1, safePage, safePage + 1, '...', totalPages]
  const pageButtons: (number | 'ellipsis-start' | 'ellipsis-end')[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pageButtons.push(i);
  } else {
    pageButtons.push(1);
    if (safePage > 3) pageButtons.push('ellipsis-start');
    const startMiddle = Math.max(2, safePage - 1);
    const endMiddle = Math.min(totalPages - 1, safePage + 1);
    for (let i = startMiddle; i <= endMiddle; i++) pageButtons.push(i);
    if (safePage < totalPages - 2) pageButtons.push('ellipsis-end');
    pageButtons.push(totalPages);
  }

  return (
    <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-3">
      <div>
        {totalFiltered === 0 ? (
          <span>Menampilkan 0 data</span>
        ) : (
          <span>
            Menampilkan <strong className="font-semibold text-slate-700">{startItem}–{endItem}</strong> dari{' '}
            <strong className="font-semibold text-slate-700">{formatNumber(totalFiltered)}</strong> data
            {totalAll !== undefined && totalAll !== totalFiltered ? (
              <span className="text-slate-400"> (difilter dari {formatNumber(totalAll)} total data)</span>
            ) : null}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {pageSize !== 'all' && totalPages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => onPageChange(Math.max(1, safePage - 1))}
              title="Halaman sebelumnya"
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer"
            >
              <IconChevronLeft className="w-3.5 h-3.5" />
            </button>
            {pageButtons.map((item) =>
              typeof item === 'string' ? (
                <span key={item} className="px-1.5 text-slate-400 select-none">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  onClick={() => onPageChange(item)}
                  className={`min-w-[28px] h-7 px-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                    item === safePage
                      ? 'bg-emerald-800 text-white shadow-2xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {item}
                </button>
              )
            )}
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
              title="Halaman berikutnya"
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer"
            >
              <IconChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {onPageSizeChange && (
          <select
            value={String(pageSize)}
            onChange={(e) => {
              const v = e.target.value;
              onPageSizeChange(v === 'all' ? 'all' : (Number(v) as 20 | 50 | 100));
              onPageChange(1);
            }}
            aria-label="Jumlah baris per halaman"
            className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 font-semibold focus:outline-hidden focus:ring-1 focus:ring-emerald-600 cursor-pointer"
          >
            <option value="20">20 / halaman</option>
            <option value="50">50 / halaman</option>
            <option value="100">100 / halaman</option>
            <option value="all">Semua</option>
          </select>
        )}
      </div>
    </div>
  );
};
