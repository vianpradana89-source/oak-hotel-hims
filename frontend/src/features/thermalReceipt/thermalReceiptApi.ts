/**
 * Thermal Receipt — API Layer
 *
 * Thin wrappers around existing endpoints.
 * No backend changes needed — all endpoints already exist.
 */
import { depositApi, identityCustodyApi } from '../deposits/depositApi';
import type {
  FolioFinancials,
  ThermalChargeLineItem,
  ThermalDeposit,
  ThermalIdentityRecord,
  ThermalReceiptReservation,
} from './thermalReceiptTypes';

/** Fetch folio + authoritative financials for a reservation. */
export async function fetchFolioFinancials(
  reservationId: number,
  propertyId: number,
  authFetch: (url: string, init?: RequestInit) => Promise<Response>
): Promise<FolioFinancials> {
  const res = await authFetch(
    `/api/reservations/${reservationId}/folio?property_id=${propertyId}`
  );
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error((json as any)?.message ?? `HTTP ${res.status}`);
  }
  const json = await res.json();
  const fin = json?.data?.authoritative_financials;
  const resDto = json?.data?.reservation;
  const rawEntries: any[] = Array.isArray(json?.data?.entries)
    ? json.data.entries
    : Array.isArray(json?.data?.folio)
      ? json.data.folio
      : [];

  const activeEntries = [...rawEntries]
    .filter((ent) => {
      if (!ent || ent.is_voided) return false;
      const statusUpper = String(ent.status || 'POSTED').toUpperCase();
      if (statusUpper === 'VOIDED' || statusUpper === 'REVERSED') return false;
      const entryTypeUpper = String(ent.entry_type || '').toUpperCase();
      if (entryTypeUpper === 'REVERSAL') return false;
      return true;
    })
    .sort((a, b) => Number(a.id || 0) - Number(b.id || 0));

  let roomChargeSum = 0;
  let creditDiscountSum = 0;
  const additionalCharges: ThermalChargeLineItem[] = [];
  const systemDebitTypes = new Set(['PAYMENT_VOID', 'PAYMENT_REVERSAL', 'REFUND_DEBIT', 'DEPOSIT_UNAPPLY']);

  for (const ent of activeEntries) {
    const dir = String(ent.direction || ent.amount_type || 'DEBIT').toUpperCase();
    const entryTypeUpper = String(ent.entry_type || ent.source_type || '').toUpperCase();
    const sourceTypeUpper = String(ent.source_type || '').toUpperCase();
    const amt = Math.max(0, Math.round(Number(ent.amount || 0)));
    if (amt <= 0) continue;

    if (dir === 'CREDIT') {
      if (entryTypeUpper === 'DISCOUNT' || sourceTypeUpper === 'GLOBAL_DISCOUNT') {
        creditDiscountSum += amt;
      }
      continue;
    }

    if (systemDebitTypes.has(entryTypeUpper)) {
      continue;
    }

    const isRoomCharge = entryTypeUpper === 'ROOM_CHARGE' || sourceTypeUpper === 'ROOM_CHARGE';
    if (isRoomCharge) {
      roomChargeSum += amt;
    } else {
      const qty = Math.max(1, Number(ent.quantity || 1));
      const baseName = String(ent.description || ent.rule_name_snapshot || ent.entry_type || 'Layanan Tambahan').trim();
      const label = qty > 1 && !baseName.includes(`${qty}`) ? `${baseName} (${qty}x)` : baseName;
      additionalCharges.push({
        id: Number(ent.id) || undefined,
        label,
        amount: amt,
      });
    }
  }

  const totalPrice = Math.round(Number(fin?.total_price ?? 0));
  const additionalTotal = additionalCharges.reduce((s, item) => s + item.amount, 0);
  const resDiscount = Math.max(
    creditDiscountSum,
    Math.round(Number(resDto?.discount_amount || resDto?.global_discount_amount || 0))
  );
  const effectiveRoomCharge =
    roomChargeSum > 0
      ? roomChargeSum
      : Math.max(0, totalPrice + resDiscount - additionalTotal);

  return {
    total_price: fin?.total_price ?? 0,
    amount_paid: fin?.amount_paid ?? 0,
    applied_deposit: fin?.applied_deposit ?? 0,
    remaining_balance: fin?.remaining_balance ?? 0,
    payment_status: (fin?.payment_status ?? 'UNPAID') as FolioFinancials['payment_status'],
    room_charge: effectiveRoomCharge,
    additional_charges: additionalCharges,
    discount_amount: resDiscount,
    stay_type: resDto?.stay_type ?? null,
  };
}

/** Fetch deposit list for a reservation. */
export async function fetchDeposits(
  reservationId: number,
  propertyId: number
): Promise<ThermalDeposit[]> {
  return depositApi.list(reservationId, propertyId).then((raw: any[]) =>
    raw.map((d) => ({
      id: d.id,
      deposit_number: d.deposit_number,
      original_amount: d.original_amount,
      payment_method: d.payment_method,
      status: d.status,
      received_by: d.received_by,
      notes: d.notes ?? null,
      created_at: d.created_at,
    }))
  );
}

/** Fetch identity custody records for a reservation. */
export async function fetchIdentityCustody(
  reservationId: number,
  propertyId: number
): Promise<ThermalIdentityRecord[]> {
  return identityCustodyApi.list(reservationId, propertyId).then((raw: any[]) =>
    raw.map((r) => ({
      id: r.id,
      document_type: r.document_type,
      document_holder_name: r.document_holder_name,
      document_number_masked: r.document_number_masked ?? null,
      status: r.status,
      received_by: r.received_by,
      storage_location: r.storage_location ?? null,
      notes: r.notes ?? null,
      returned_by: r.returned_by ?? null,
      returned_at: r.returned_at ?? null,
      created_at: r.created_at,
    }))
  );
}

/** Extract reservation fields needed for thermal receipt rendering. */
export function extractReservationContext(
  reservation: any
): ThermalReceiptReservation {
  return {
    id: reservation.id,
    bid: reservation.bid || reservation.legacy_booking_number || null,
    guest_name: reservation.guest_name || reservation.primary_guest?.name || '',
    room_number: reservation.room_number ?? null,
    room_type_name: reservation.room_type_name ?? null,
    check_in: reservation.check_in ?? '',
    check_out: reservation.check_out ?? '',
    nights: reservation.nights || 0,
    guest_count: reservation.guest_count || 1,
    source: reservation.source ?? null,
    status: reservation.status ?? 'BOOKED',
  };
}
