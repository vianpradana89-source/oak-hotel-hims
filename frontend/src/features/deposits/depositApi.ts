export type DepositStatus = 'RECEIVED' | 'PARTIALLY_USED' | 'CLOSED' | 'CANCELLED';
export type DepositEventType = 'RECEIVED' | 'APPLY' | 'REFUND' | 'REVERSAL' | 'UNAPPLY';
export type DepositPurpose = 'ADVANCE_PAYMENT' | 'SECURITY_DEPOSIT';
export type IdentityDocumentType = 'KTP' | 'SIM' | 'PASSPORT' | 'OTHER';
export type GuaranteeScope = 'ROOM_RESERVATION' | 'BOOKING_GROUP';

export interface DepositBalance {
  effective_received: number;
  applied: number;
  refunded: number;
  reversed_received: number;
  remaining: number;
  status: DepositStatus;
}

export interface DepositEvent {
  id: number;
  deposit_id: number;
  event_type: DepositEventType;
  amount: number;
  performed_by: string;
  notes?: string | null;
  created_at: string;
  reversed_event_type?: string | null;
  /**
   * DEPOSIT-PURPOSE-PHASE-B: for UNAPPLY events, the id of the APPLY event
   * being reversed. Present when event_type === 'UNAPPLY'.
   */
  reversal_of_event_id?: number | null;
}

export interface Deposit {
  id: number;
  property_id: number;
  reservation_id: number;
  booking_id?: number | null;
  scope?: GuaranteeScope | null;
  deposit_number: string;
  original_amount: number;
  payment_method: string;
  status: DepositStatus;
  /**
   * Deposit purpose classification.
   * - 'ADVANCE_PAYMENT' = Uang Muka / DP
   * - 'SECURITY_DEPOSIT' = Jaminan
   * - null/undefined   = LEGACY / belum terklasifikasi (baris lama, hanya read)
   */
  purpose?: DepositPurpose | null;
  received_by: string;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  events: DepositEvent[];
  balance: DepositBalance;
  releaseEligible?: boolean;
  releaseBlockReason?: string | null;
  activeChildCount?: number;
  groupLifecycleStatus?: string;
}

export interface IdentityCustodyRecord {
  id: number;
  property_id: number;
  reservation_id: number;
  booking_id?: number | null;
  scope?: GuaranteeScope | null;
  document_type: IdentityDocumentType;
  document_holder_name: string;
  document_number_masked?: string | null;
  status: 'HELD' | 'RETURNED';
  received_by: string;
  storage_location?: string | null;
  notes?: string | null;
  returned_by?: string | null;
  returned_at?: string | null;
  created_at: string;
  updated_at: string;
  releaseEligible?: boolean;
  releaseBlockReason?: string | null;
  activeChildCount?: number;
  groupLifecycleStatus?: string;
}

const AUTH_TOKEN_KEY = 'oak_hims_auth_token';
function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${localStorage.getItem(AUTH_TOKEN_KEY) || ''}` };
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) throw new Error('Sesi login telah berakhir. Silakan login kembali.');
    if (res.status === 403) throw new Error(json?.message || 'Anda tidak memiliki izin untuk melakukan tindakan ini.');
    throw new Error(json?.message || `Request failed (${res.status})`);
  }
  return json.data ?? json;
}

export const depositApi = {
  list: (reservationId: number, propertyId: number) =>
    apiFetch<Deposit[]>(
      `/api/reservations/${reservationId}/deposits?property_id=${propertyId}`,
      { headers: authHeaders() }
    ),

  receive: (data: {
    property_id: number; reservation_id: number; amount: number;
    payment_method: string; idempotency_key: string; notes?: string;
    file?: File; evidence_note?: string;
    scope?: GuaranteeScope;
    /**
     * DEPOSIT-PURPOSE-PHASE-A: WAJIB untuk create deposit baru.
     * 'ADVANCE_PAYMENT' (Uang Muka/DP) | 'SECURITY_DEPOSIT' (Jaminan).
     * Missing/invalid -> backend menolak 400 VALIDATION_ERROR.
     */
    purpose: DepositPurpose;
  }) => {
    const fd = new FormData();
    fd.append('property_id', String(data.property_id));
    fd.append('reservation_id', String(data.reservation_id));
    fd.append('amount', String(data.amount));
    fd.append('payment_method', data.payment_method);
    fd.append('idempotency_key', data.idempotency_key);
    fd.append('purpose', data.purpose);
    if (data.notes) fd.append('notes', data.notes);
    if (data.file) fd.append('file', data.file);
    if (data.evidence_note) fd.append('evidence_note', data.evidence_note);
    if (data.scope) fd.append('scope', data.scope);
    return apiFetch<any>('/api/deposits', {
      method: 'POST', body: fd, headers: authHeaders(),
    });
  },

  apply: (depositId: number, data: {
    property_id: number; reservation_id: number; amount: number;
    idempotency_key: string; notes?: string;
  }) =>
    apiFetch<any>(`/api/deposits/${depositId}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    }),

  applyGroup: (depositId: number, data: {
    property_id: number; reservation_id: number; amount?: number;
    mode?: 'AUTO_GROUP' | 'SINGLE';
    allocations?: Array<{ reservationId: number; amount: number }>;
    idempotency_key: string; notes?: string;
  }) =>
    apiFetch<any>(`/api/deposits/${depositId}/apply-group`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    }),

  refund: (depositId: number, data: {
    property_id: number; reservation_id: number; amount: number;
    payment_method: string; idempotency_key: string; notes?: string;
    file?: File; evidence_note?: string;
  }) => {
    const fd = new FormData();
    fd.append('property_id', String(data.property_id));
    fd.append('reservation_id', String(data.reservation_id));
    fd.append('amount', String(data.amount));
    fd.append('payment_method', data.payment_method);
    fd.append('idempotency_key', data.idempotency_key);
    if (data.notes) fd.append('notes', data.notes);
    if (data.file) fd.append('file', data.file);
    if (data.evidence_note) fd.append('evidence_note', data.evidence_note);
    return apiFetch<any>(`/api/deposits/${depositId}/refund`, {
      method: 'POST', body: fd, headers: authHeaders(),
    });
  },

  reverse: (depositId: number, data: {
    property_id: number; reservation_id: number;
    idempotency_key: string; reason: string;
  }) =>
    apiFetch<any>(`/api/deposits/${depositId}/reverse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    }),

  unapply: (depositId: number, data: {
    property_id: number; reservation_id: number; amount: number;
    /**
     * DEPOSIT-PURPOSE-PHASE-B: MANDATORY. The specific DEPOSIT_APPLY event
     * id this UNAPPLY targets. Backend rejects missing/invalid value with
     * 400 VALIDATION_ERROR.
     */
    apply_event_id: number;
    idempotency_key: string; notes?: string;
  }) =>
    apiFetch<any>(`/api/deposits/${depositId}/unapply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    }),
};

export const identityCustodyApi = {
  list: (reservationId: number, propertyId: number) =>
    apiFetch<IdentityCustodyRecord[]>(
      `/api/reservations/${reservationId}/identity-custody?property_id=${propertyId}`,
      { headers: authHeaders() }
    ),

  hold: (data: {
    property_id: number; reservation_id: number;
    document_type: IdentityDocumentType; document_holder_name: string;
    storage_location?: string; notes?: string;
    scope?: GuaranteeScope;
  }) =>
    apiFetch<IdentityCustodyRecord>('/api/identity-custody', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    }),

  returnDoc: (custodyId: number, propertyId: number) =>
    apiFetch<IdentityCustodyRecord>(`/api/identity-custody/${custodyId}/return`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ property_id: propertyId }),
    }),
};
