import { useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Pencil, Power, Trash2 } from 'lucide-react';
import { roomMasterApi } from './roomMasterApi';
import { describeApiError, EmptyState, ErrorState, LoadingState, MasterStatusBadge } from './roomMasterUi';
import type { RoomCategory, RoomType } from './roomMasterTypes';
import RoomTypeModal from './RoomTypeModal';
import ConfirmDeleteModal from './ConfirmDeleteModal';

interface Props {
  propertyId: number | null;
  categories: RoomCategory[];
  roomTypes: RoomType[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onChanged: (message: string) => void;
  onReordered?: (roomTypes: RoomType[]) => void;
  bannerError: { code: string; message: string } | null;
  onClearBanner: () => void;
}

type ModalState = { kind: 'create' } | { kind: 'edit'; target: RoomType } | null;
type DropTarget = { id: number; edge: 'before' | 'after' } | null;

export default function RoomTypesView({
  propertyId,
  categories,
  roomTypes,
  loading,
  error,
  onRefresh,
  onChanged,
  onReordered,
  bannerError,
  onClearBanner
}: Props) {
  const [modal, setModal] = useState<ModalState>(null);
  const [rowBusyId, setRowBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ code: string; message: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoomType | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [reorderSaving, setReorderSaving] = useState(false);
  const [reorderAnnouncement, setReorderAnnouncement] = useState('');
  const reorderInFlightRef = useRef(false);

  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories]
  );

  const visibleTypes = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return roomTypes.filter((rt) => {
      if (statusFilter === 'active' && !rt.is_active) return false;
      if (statusFilter === 'inactive' && rt.is_active) return false;
      if (categoryFilter !== 'all' && String(rt.room_category_id ?? '') !== categoryFilter) return false;
      const category = rt.room_category_id == null ? null : categoryById.get(rt.room_category_id);
      if (needle && !`${rt.code} ${rt.name} ${category?.code ?? ''} ${category?.name ?? ''}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [roomTypes, statusFilter, categoryFilter, categoryById, search]);

  const canReorder = !loading
    && !reorderSaving
    && rowBusyId === null
    && statusFilter === 'all'
    && categoryFilter === 'all'
    && search.trim() === ''
    && modal === null
    && deleteTarget === null
    && roomTypes.length > 1;

  async function saveOrder(nextRoomTypes: RoomType[], movedType: RoomType) {
    if (reorderInFlightRef.current || !propertyId) return;
    reorderInFlightRef.current = true;
    setReorderSaving(true);
    setRowError(null);
    try {
      const saved = await roomMasterApi.reorderRoomTypes(propertyId, {
        property_id: propertyId,
        room_type_ids: nextRoomTypes.map((rt) => rt.id)
      });
      if (onReordered) {
        onReordered(saved);
      } else {
        onChanged('Urutan tipe kamar disimpan.');
      }
      const position = saved.findIndex((rt) => rt.id === movedType.id) + 1;
      setReorderAnnouncement(`${movedType.name} dipindahkan ke posisi ${position} dari ${saved.length}.`);
    } catch (err) {
      const described = describeApiError(err);
      setRowError({
        code: described.code,
        message: `Urutan tidak berubah. ${described.message}`
      });
    } finally {
      reorderInFlightRef.current = false;
      setReorderSaving(false);
      setDraggedId(null);
      setDropTarget(null);
    }
  }

  function reorderedList(sourceId: number, targetId: number, edge: 'before' | 'after') {
    if (sourceId === targetId) return null;
    const source = roomTypes.find((rt) => rt.id === sourceId);
    if (!source) return null;
    const remaining = roomTypes.filter((rt) => rt.id !== sourceId);
    const targetIndex = remaining.findIndex((rt) => rt.id === targetId);
    if (targetIndex < 0) return null;
    const insertAt = targetIndex + (edge === 'after' ? 1 : 0);
    remaining.splice(insertAt, 0, source);
    return remaining.every((rt, index) => rt.id === roomTypes[index]?.id) ? null : remaining;
  }

  function handleDrop(event: DragEvent<HTMLTableRowElement>, target: RoomType) {
    event.preventDefault();
    if (!canReorder) return;
    const sourceId = Number(event.dataTransfer.getData('text/room-type-id') || draggedId);
    const bounds = event.currentTarget.getBoundingClientRect();
    const edge = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    const next = reorderedList(sourceId, target.id, edge);
    if (next) {
      const moved = roomTypes.find((rt) => rt.id === sourceId);
      if (moved) void saveOrder(next, moved);
    } else {
      setDraggedId(null);
      setDropTarget(null);
    }
  }

  function moveByOffset(rt: RoomType, delta: number) {
    if (!canReorder) return;
    const currentIndex = roomTypes.findIndex((item) => item.id === rt.id);
    if (currentIndex < 0) return;
    const targetIndex = Math.max(0, Math.min(roomTypes.length - 1, currentIndex + delta));
    if (targetIndex === currentIndex) return;
    const next = [...roomTypes];
    next.splice(currentIndex, 1);
    next.splice(targetIndex, 0, rt);
    void saveOrder(next, rt);
  }

  function handleKeyboardReorder(event: KeyboardEvent<HTMLButtonElement>, rt: RoomType) {
    if (!canReorder || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = roomTypes.findIndex((item) => item.id === rt.id);
    const targetIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? roomTypes.length - 1
        : event.key === 'ArrowUp'
          ? Math.max(0, currentIndex - 1)
          : Math.min(roomTypes.length - 1, currentIndex + 1);
    if (targetIndex === currentIndex) return;
    const next = [...roomTypes];
    next.splice(currentIndex, 1);
    next.splice(targetIndex, 0, rt);
    void saveOrder(next, rt);
  }

  async function toggleActive(roomType: RoomType) {
    if (!propertyId) return;
    setRowBusyId(roomType.id);
    setRowError(null);
    try {
      await roomMasterApi.updateRoomType(roomType.id, propertyId, { is_active: !roomType.is_active });
      onChanged(`Tipe ${roomType.code} ${roomType.is_active ? 'dinonaktifkan' : 'diaktifkan'}.`);
    } catch (err) {
      setRowError(describeApiError(err));
    } finally {
      setRowBusyId(null);
    }
  }

  return (
    <div className="rm-panel">
      <div className="rm-panel-toolbar">
        <div>
          <div className="rm-toolbar-title">Daftar Tipe / Varian Kamar</div>
          <div className="rm-reorder-hint">
            {reorderSaving
              ? 'Menyimpan urutan tipe kamar...'
              : canReorder
                ? 'Tarik pegangan atau gunakan panah atas/bawah untuk mengatur urutan tampilan (posisi #1, #2, dst).'
                : 'Tampilkan semua tipe tanpa filter untuk mengatur urutan.'}
          </div>
        </div>
        <button type="button" className="rm-btn rm-btn--primary" onClick={() => setModal({ kind: 'create' })}>
          + Tambah Tipe Kamar
        </button>
      </div>

      <div className="rm-toolbar-filters rm-toolbar-filters--panel">
        <select
          className="rm-filter"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter kategori kamar"
          disabled={reorderSaving}
        >
          <option value="all">Semua Kategori</option>
          {categories.map((category) => (
            <option key={category.id} value={String(category.id)}>
              {category.code} · {category.name}{category.is_active ? '' : ' (nonaktif)'}
            </option>
          ))}
        </select>
        <select
          className="rm-filter"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          aria-label="Filter status tipe kamar"
          disabled={reorderSaving}
        >
          <option value="all">Aktif &amp; Nonaktif</option>
          <option value="active">Aktif saja</option>
          <option value="inactive">Nonaktif saja</option>
        </select>
        <input
          className="rm-filter rm-filter--search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kode / nama tipe…"
          aria-label="Cari tipe kamar"
          disabled={reorderSaving}
        />
        <span className="rm-filter-count">
          {visibleTypes.length} / {roomTypes.length} tipe
        </span>
      </div>

      <div className="rm-sr-only" aria-live="polite">{reorderAnnouncement}</div>

      {(bannerError || rowError) && (
        <div className={`rm-alert rm-alert--error`} style={{ margin: '12px 14px 0' }}>
          <span>
            {(rowError ?? bannerError)!.message}
            <span className="rm-alert-code">{(rowError ?? bannerError)!.code}</span>
          </span>
          <button
            type="button"
            className="rm-alert-dismiss"
            onClick={() => (bannerError ? onClearBanner() : setRowError(null))}
          >
            ×
          </button>
        </div>
      )}

      {loading ? (
        <LoadingState label="Memuat tipe kamar…" />
      ) : error ? (
        <ErrorState message={error} onRetry={onRefresh} />
      ) : visibleTypes.length === 0 ? (
        <EmptyState
          title={roomTypes.length === 0 ? 'Belum ada tipe kamar' : 'Tidak ada tipe yang cocok dengan filter'}
          hint={roomTypes.length === 0 ? 'Tambahkan tipe kamar pertama untuk memulai.' : undefined}
        />
      ) : (
        <div className="rm-table-wrap">
          <table className="rm-table rm-category-table">
            <thead>
              <tr>
                <th style={{ width: '110px' }}>Urutan</th>
                <th>Kode</th>
                <th>Nama Tipe</th>
                <th>Kategori</th>
                <th>Tipe Kasur</th>
                <th>Okupansi</th>
                <th>Kamar Aktif/Total</th>
                <th>Puncak Reservasi</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {visibleTypes.map((rt) => {
                const fullIdx = roomTypes.findIndex((item) => item.id === rt.id);
                const position = fullIdx >= 0 ? fullIdx + 1 : 0;
                const rowDropTarget = dropTarget?.id === rt.id ? dropTarget.edge : null;
                const category = rt.room_category_id == null ? null : categoryById.get(rt.room_category_id);
                const occupancy = [
                  rt.capacity != null ? `${rt.capacity} org` : null,
                  rt.max_adults != null || rt.max_children != null
                    ? `${rt.max_adults ?? '?'}A·${rt.max_children ?? '?'}C`
                    : null
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <tr
                    key={rt.id}
                    className={[
                      draggedId === rt.id ? 'rm-category-row--dragging' : '',
                      rowDropTarget === 'before' ? 'rm-category-row--drop-before' : '',
                      rowDropTarget === 'after' ? 'rm-category-row--drop-after' : ''
                    ].filter(Boolean).join(' ')}
                    onDragOver={(event) => {
                      if (!canReorder || draggedId === null || draggedId === rt.id) return;
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setDropTarget({ id: rt.id, edge: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after' });
                    }}
                    onDrop={(event) => handleDrop(event, rt)}
                  >
                    <td className="rm-order-cell">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className="rm-drag-handle"
                          draggable={canReorder}
                          disabled={!canReorder}
                          aria-label={`Atur urutan ${rt.name}. Posisi ${position} dari ${roomTypes.length}.`}
                          title={canReorder ? 'Tarik atau gunakan panah untuk mengubah urutan' : 'Hapus filter untuk mengubah urutan'}
                          onKeyDown={(event) => handleKeyboardReorder(event, rt)}
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = 'move';
                            event.dataTransfer.setData('text/room-type-id', String(rt.id));
                            setDraggedId(rt.id);
                          }}
                          onDragEnd={() => {
                            setDraggedId(null);
                            setDropTarget(null);
                          }}
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </button>
                        <span className="inline-flex items-center justify-center min-w-[24px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 text-[11px] font-bold">
                          #{position}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={!canReorder || fullIdx <= 0}
                            onClick={() => moveByOffset(rt, -1)}
                            title="Naikkan posisi"
                            className="p-1 rounded text-stone-500 hover:text-emerald-800 hover:bg-stone-100 disabled:opacity-30 disabled:pointer-events-none"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={!canReorder || fullIdx >= roomTypes.length - 1}
                            onClick={() => moveByOffset(rt, 1)}
                            title="Turunkan posisi"
                            className="p-1 rounded text-stone-500 hover:text-emerald-800 hover:bg-stone-100 disabled:opacity-30 disabled:pointer-events-none"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="rm-cell-strong">{rt.code}</td>
                    <td className="rm-type-name">{rt.name}</td>
                    <td>
                      {category ? (
                        <>
                          <span className="rm-type-name">{category.name}</span>{' '}
                          <span className="rm-cell-muted">({category.code})</span>
                        </>
                      ) : (
                        <span className="rm-cell-muted">Belum dikategorikan</span>
                      )}
                    </td>
                    <td className="rm-cell-muted">{rt.bed_type || '—'}</td>
                    <td>{occupancy || '—'}</td>
                    <td>
                      <span className="rm-cell-strong">{rt.active_physical_rooms ?? 0}</span>
                      <span className="rm-cell-muted"> / {rt.physical_room_count ?? 0}</span>
                    </td>
                    <td className={Number(rt.future_reserved_peak ?? 0) > 0 ? 'rm-cell-strong' : 'rm-cell-muted'}>
                      {rt.future_reserved_peak ?? 0}
                    </td>
                    <td><MasterStatusBadge active={Boolean(rt.is_active)} /></td>
                    <td>
                      <span className="rm-actions-cell">
                        <button
                          type="button"
                          className="rm-btn rm-btn--ghost"
                          title="Detail / Edit Tipe Kamar"
                          onClick={() => setModal({ kind: 'edit', target: rt })}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          className={`rm-btn ${rt.is_active ? 'rm-btn--danger' : 'rm-btn--ghost'}`}
                          disabled={rowBusyId === rt.id}
                          title={rt.is_active ? 'Nonaktifkan tipe kamar' : 'Aktifkan tipe kamar'}
                          onClick={() => void toggleActive(rt)}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          className="rm-btn rm-btn--delete"
                          disabled={rowBusyId === rt.id}
                          title="Hapus permanen (hanya jika belum memiliki riwayat)"
                          onClick={() => setDeleteTarget(rt)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal?.kind === 'create' && (
        <RoomTypeModal
          mode="create"
          propertyId={propertyId}
          categories={categories}
          onClose={(changed) => {
            setModal(null);
            if (changed) onChanged('Tipe kamar baru dibuat.');
          }}
        />
      )}
      {modal?.kind === 'edit' && (
        <RoomTypeModal
          mode="edit"
          propertyId={propertyId}
          roomType={modal.target}
          categories={categories}
          onClose={(changed) => {
            setModal(null);
            if (changed) onChanged(`Tipe ${modal.target.code} diperbarui.`);
          }}
        />
      )}

      {deleteTarget && (
        <ConfirmDeleteModal
          title={`Hapus Tipe Kamar ${deleteTarget.code}?`}
          description="Penghapusan permanen akan menghapus tipe kamar ini beserta seluruh kamar fisik, riwayat reservasi, kalender, dan datanya di laporan."
          onConfirm={async () => {
            if (propertyId !== null) {
              await roomMasterApi.deleteRoomType(deleteTarget.id, propertyId);
            }
          }}
          onCancelled={() => setDeleteTarget(null)}
          onDeleted={() => {
            setDeleteTarget(null);
            onChanged(`Tipe ${deleteTarget.code} dihapus.`);
          }}
        />
      )}
    </div>
  );
}
