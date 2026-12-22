import { useCallback, useEffect, useRef, useState } from 'react';
import { roomMasterApi } from './roomMasterApi';
import RoomCategoriesView from './RoomCategoriesView';
import RoomTypesView from './RoomTypesView';
import PhysicalRoomsView from './PhysicalRoomsView';
import RatePlansView from './RatePlansView';
import RateCalendarView from './RateCalendarView';
import LayananTambahanView from './LayananTambahanView';
import { EmptyState } from './roomMasterUi';
import type { ActiveRoomReservation, PhysicalRoom, RoomCategory, RoomType } from './roomMasterTypes';
import './roomMaster.css';

type Tab = 'categories' | 'types' | 'rooms' | 'rate-plans' | 'rate-calendar' | 'stay-charges';

interface Props {
  propertyId: number | null;
  onViewReservation: (reservation: ActiveRoomReservation) => void | Promise<void>;
  initialTab?: Tab;
}

export default function RoomMasterPage({ propertyId, onViewReservation, initialTab = 'categories' }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [selectedCalendarPlanId, setSelectedCalendarPlanId] = useState<number | null>(null);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [rooms, setRooms] = useState<PhysicalRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; code: string; message: string } | null>(null);
  const loadVersionRef = useRef(0);

  const load = useCallback(async () => {
    if (!propertyId) {
      setCategories([]);
      setRoomTypes([]);
      setRooms([]);
      setLoading(false);
      return;
    }
    const version = loadVersionRef.current + 1;
    loadVersionRef.current = version;
    setLoading(true);
    setLoadError(null);
    try {
      const [categoryList, types, roomList] = await Promise.all([
        roomMasterApi.listRoomCategories(propertyId),
        roomMasterApi.listRoomTypes(propertyId),
        roomMasterApi.listRooms(propertyId)
      ]);
      if (loadVersionRef.current === version) {
        setCategories(categoryList);
        setRoomTypes(types);
        setRooms(roomList);
      }
    } catch (err) {
      if (loadVersionRef.current === version) {
        const message = err instanceof Error ? err.message : 'Gagal memuat data room master.';
        setLoadError(message);
      }
    } finally {
      if (loadVersionRef.current === version) setLoading(false);
    }
  }, [propertyId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Success feedback self-dismisses; errors stay until acknowledged.
  useEffect(() => {
    if (banner?.kind !== 'success') return;
    const timer = window.setTimeout(() => setBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const activeRooms = rooms.filter((r) => r.is_active).length;

  function handleChanged(message: string) {
    setBanner({ kind: 'success', code: 'OK', message });
    void load();
  }

  function handleCategoriesReordered(nextCategories: RoomCategory[]) {
    setCategories(nextCategories);
    setBanner({ kind: 'success', code: 'OK', message: 'Urutan kategori kamar disimpan.' });
  }

  function handleRoomTypesReordered(nextRoomTypes: RoomType[]) {
    setRoomTypes(nextRoomTypes);
    setBanner({ kind: 'success', code: 'OK', message: 'Urutan tipe kamar disimpan.' });
  }

  function handleOpenCalendarForPlan(planId: number) {
    setSelectedCalendarPlanId(planId);
    setTab('rate-calendar');
  }

  return (
    <div className="rm-page">
      <div className="rm-page-head">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-900/10 text-[#123524] flex items-center justify-center shrink-0 mt-0.5">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 leading-tight">Master Kamar</h1>
            <p className="text-xs text-slate-500 mt-0.5">Kelola kategori, tipe / varian, kamar fisik, rate plan, dan kalender tarif.</p>
          </div>
        </div>
        <div className="rm-subnav" role="tablist" aria-label="Bagian Kamar">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'categories'}
            className={tab === 'categories' ? 'active' : ''}
            onClick={() => setTab('categories')}
          >
            Kategori Kamar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'types'}
            className={tab === 'types' ? 'active' : ''}
            onClick={() => setTab('types')}
          >
            Tipe / Varian Kamar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rooms'}
            className={tab === 'rooms' ? 'active' : ''}
            onClick={() => setTab('rooms')}
          >
            Kamar Fisik
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rate-plans'}
            className={tab === 'rate-plans' ? 'active' : ''}
            onClick={() => setTab('rate-plans')}
          >
            Rate Plan
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rate-calendar'}
            className={tab === 'rate-calendar' ? 'active' : ''}
            onClick={() => setTab('rate-calendar')}
          >
            Rate Calendar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'stay-charges'}
            className={tab === 'stay-charges' ? 'active' : ''}
            onClick={() => setTab('stay-charges')}
          >
            Layanan Tambahan
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={banner.kind === 'success' ? 'rm-alert rm-alert--success' : 'rm-alert rm-alert--error'}
        >
          <span>
            {banner.message}
            {banner.kind === 'error' && <span className="rm-alert-code">{banner.code}</span>}
          </span>
          <button type="button" className="rm-alert-dismiss" onClick={() => setBanner(null)}>×</button>
        </div>
      )}

      <div className="rm-summary-grid">
        <div className="rm-card">
          <div className="rm-card-label">Total Kategori</div>
          <div className="rm-card-value">{categories.length}</div>
        </div>
        <div className="rm-card">
          <div className="rm-card-label">Total Tipe Kamar</div>
          <div className="rm-card-value">{roomTypes.length}</div>
        </div>
        <div className="rm-card">
          <div className="rm-card-label">Total Kamar Fisik</div>
          <div className="rm-card-value">{rooms.length}</div>
        </div>
        <div className="rm-card">
          <div className="rm-card-label">Kamar Aktif</div>
          <div className="rm-card-value">{activeRooms}</div>
        </div>
      </div>

      {tab === 'categories' ? (
        <RoomCategoriesView
          propertyId={propertyId}
          categories={categories}
          loading={loading}
          error={loadError}
          onRefresh={() => void load()}
          onChanged={handleChanged}
          onReordered={handleCategoriesReordered}
          bannerError={banner?.kind === 'error' ? { code: banner.code, message: banner.message } : null}
          onClearBanner={() => setBanner(null)}
        />
      ) : tab === 'types' ? (
        <RoomTypesView
          propertyId={propertyId}
          categories={categories}
          roomTypes={roomTypes}
          loading={loading}
          error={loadError}
          onRefresh={() => void load()}
          onChanged={handleChanged}
          onReordered={handleRoomTypesReordered}
          bannerError={banner?.kind === 'error' ? { code: banner.code, message: banner.message } : null}
          onClearBanner={() => setBanner(null)}
        />
      ) : tab === 'rooms' ? (
        <PhysicalRoomsView
          propertyId={propertyId}
          rooms={rooms}
          categories={categories}
          roomTypes={roomTypes}
          loading={loading}
          error={loadError}
          onRefresh={() => void load()}
          onChanged={handleChanged}
          bannerError={banner?.kind === 'error' ? { code: banner.code, message: banner.message } : null}
          onClearBanner={() => setBanner(null)}
          onViewReservation={onViewReservation}
        />
      ) : tab === 'rate-plans' ? (
        <RatePlansView
          propertyId={propertyId}
          roomTypes={roomTypes}
          onChanged={handleChanged}
          onOpenCalendar={handleOpenCalendarForPlan}
        />
      ) : tab === 'rate-calendar' ? (
        <RateCalendarView
          propertyId={propertyId}
          roomTypes={roomTypes}
          initialRatePlanId={selectedCalendarPlanId}
          onChanged={handleChanged}
          onRoomTypesReordered={handleRoomTypesReordered}
          onOpenRatePlans={() => setTab('rate-plans')}
        />
      ) : !propertyId ? (
        <EmptyState
          title="Properti belum dipilih"
          hint="Pilih properti aktif sebelum mengelola Layanan Tambahan. Sistem tidak memakai properti cadangan."
        />
      ) : (
        <LayananTambahanView
          propertyId={propertyId}
          onChanged={handleChanged}
        />
      )}
    </div>
  );
}
