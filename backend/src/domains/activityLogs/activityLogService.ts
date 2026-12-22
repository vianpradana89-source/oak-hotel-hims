import type { Pool } from 'pg';
import type { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../auth/authService';

export type ActivityActionType =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'APPROVAL'
  | 'STATUS_CHANGE'
  | 'AUTH';

export interface ActivityLogEntryInput {
  property_id: number;
  user_id?: number | null;
  user_name: string;
  user_role: string;
  action_type: ActivityActionType;
  action_label?: string | null;
  entity_type: string;
  reference_no?: string | null;
  description: string;
  before_data?: any;
  after_data?: any;
  metadata?: any;
}

export interface ActivityLogRow {
  id: string;
  property_id: number;
  user_id: number | null;
  user_name: string;
  user_role: string;
  action_type: ActivityActionType;
  action_label: string;
  entity_type: string;
  reference_no: string | null;
  description: string;
  before_data: any | null;
  after_data: any | null;
  metadata: any | null;
  created_at: string;
  formatted_time: string;
}

let schemaInitialized = false;

export async function ensureActivityLogSchema(pool: Pool): Promise<void> {
  if (schemaInitialized) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS system_activity_logs (
        id BIGSERIAL PRIMARY KEY,
        property_id INTEGER NOT NULL DEFAULT 1,
        user_id INTEGER,
        user_name VARCHAR(150) NOT NULL DEFAULT 'Staff',
        user_role VARCHAR(100) NOT NULL DEFAULT 'Staff',
        action_type VARCHAR(40) NOT NULL,
        action_label VARCHAR(60),
        entity_type VARCHAR(80) NOT NULL,
        reference_no VARCHAR(120),
        description TEXT NOT NULL,
        before_data JSONB,
        after_data JSONB,
        metadata JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sys_act_logs_prop_created
        ON system_activity_logs(property_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sys_act_logs_action
        ON system_activity_logs(property_id, action_type);
      CREATE INDEX IF NOT EXISTS idx_sys_act_logs_entity
        ON system_activity_logs(property_id, entity_type);
    `);
    schemaInitialized = true;
  } catch (err) {
    console.error('[activityLogService] Failed to ensure schema:', err);
  }
}

export async function recordActivityLog(pool: Pool, entry: ActivityLogEntryInput): Promise<void> {
  try {
    await ensureActivityLogSchema(pool);
    await pool.query(
      `INSERT INTO system_activity_logs
        (property_id, user_id, user_name, user_role, action_type, action_label, entity_type, reference_no, description, before_data, after_data, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())`,
      [
        Number(entry.property_id) || 1,
        entry.user_id ?? null,
        (entry.user_name || 'Staff').slice(0, 150),
        (entry.user_role || 'Staff').slice(0, 100),
        entry.action_type,
        entry.action_label ? entry.action_label.slice(0, 60) : null,
        (entry.entity_type || 'Sistem').slice(0, 80),
        entry.reference_no ? String(entry.reference_no).slice(0, 120) : null,
        entry.description || '-',
        entry.before_data ? JSON.stringify(entry.before_data) : null,
        entry.after_data ? JSON.stringify(entry.after_data) : null,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
      ]
    );
  } catch (err) {
    console.error('[activityLogService] Failed to record activity log:', err);
  }
}

const IGNORED_POST_PATTERNS = [
  /\/duplicate-check$/,
  /\/match$/,
  /\/edit-preview$/,
  /\/reprice-preview$/,
  /\/edit-availability$/,
  /\/room-move-preview$/,
  /\/room-move-availability$/,
  /\/non-op-bulk\/preview$/,
  /\/api\/auth\/refresh$/,
  /\/api\/auth\/me$/,
];

function formatIdrShort(val: any): string {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '';
  return 'Rp ' + Math.round(n).toLocaleString('id-ID');
}

function sanitizePayload(obj: any): any {
  if (!obj || typeof obj !== 'object') return null;
  const clone: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/password|token|secret|photo_data_url|base64|file/i.test(k)) continue;
    if (typeof v === 'string' && v.length > 500) {
      clone[k] = v.slice(0, 500) + '...';
    } else {
      clone[k] = v;
    }
  }
  return Object.keys(clone).length > 0 ? clone : null;
}

async function resolveActorInfo(
  pool: Pool,
  req: Request
): Promise<{ userId: number | null; userName: string; userRole: string; propertyId: number }> {
  let userId: number | null = (req as any).user?.id ? Number((req as any).user.id) : null;
  let propertyId =
    Number(req.body?.property_id || req.query?.property_id || (req as any).user?.property_id) || 1;

  if (!userId) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const decoded = verifyToken(authHeader.slice(7).trim());
        if (decoded?.id) userId = Number(decoded.id);
        if (decoded?.property_id && !req.body?.property_id && !req.query?.property_id) {
          propertyId = Number(decoded.property_id) || 1;
        }
      } catch {
        // ignore invalid token
      }
    }
  }

  if (userId) {
    try {
      const uRes = await pool.query(
        `SELECT u.id, u.full_name, u.username, COALESCE(r.name, 'Staff') AS role_name
           FROM users u
           LEFT JOIN roles r ON r.id = u.role_id
          WHERE u.id = $1
          LIMIT 1`,
        [userId]
      );
      if ((uRes.rowCount ?? 0) > 0) {
        const u = uRes.rows[0];
        return {
          userId: Number(u.id),
          userName: String(u.full_name || u.username || 'Staff').trim(),
          userRole: String(u.role_name || 'Staff').trim(),
          propertyId,
        };
      }
    } catch {
      // fallback below
    }
  }

  const bodyActor =
    req.body?.actor_name ||
    req.body?.updated_by ||
    req.body?.created_by_name ||
    req.body?.created_by ||
    req.headers['x-actor-name'];
  const fallbackName =
    typeof bodyActor === 'string' && bodyActor.trim() !== '' && !/^\d+$/.test(bodyActor.trim())
      ? bodyActor.trim()
      : 'Staff';

  return {
    userId: null,
    userName: fallbackName,
    userRole: (req as any).user?.role || 'Staff',
    propertyId,
  };
}

function classifyHttpMutation(
  method: string,
  path: string,
  body: any,
  responseBody: any
): {
  actionType: ActivityActionType;
  actionLabel: string;
  entityType: string;
  referenceNo: string | null;
  description: string;
} | null {
  const m = method.toUpperCase();
  const b = body && typeof body === 'object' ? body : {};
  const resData =
    responseBody?.data ||
    responseBody?.reservation ||
    responseBody?.booking ||
    responseBody?.transaction ||
    responseBody?.order ||
    responseBody ||
    {};

  // 1. Auth / Login & Attendance
  if (/^\/api\/auth\/login/.test(path)) {
    const uname = b.username || b.email || resData?.user?.full_name || 'Pengguna';
    return {
      actionType: 'AUTH',
      actionLabel: 'Login',
      entityType: 'HRD & Absensi',
      referenceNo: null,
      description: `Login ke sistem HIMS (${uname})`,
    };
  }
  if (/^\/api\/attendance\/(check-in|check-out)/.test(path)) {
    const isIn = path.includes('check-in');
    return {
      actionType: 'AUTH',
      actionLabel: isIn ? 'Absen Masuk' : 'Absen Pulang',
      entityType: 'HRD & Absensi',
      referenceNo: null,
      description: `Melakukan ${isIn ? 'Absen Masuk' : 'Absen Pulang'} melalui Employee Mobile`,
    };
  }

  // 2. Booking & Reservations (Kalender & Kamar)
  if (/^\/api\/(bookings|reservations)/.test(path)) {
    const bid =
      resData?.bid ||
      resData?.booking_number ||
      b.bid ||
      b.booking_number ||
      (path.match(/\/api\/reservations\/(\d+)/)?.[1]
        ? `RES-${path.match(/\/api\/reservations\/(\d+)/)?.[1]}`
        : null);
    const guestName =
      resData?.guest_name ||
      b.guest_name ||
      b.guest?.full_name ||
      b.guest?.name ||
      resData?.guest?.full_name ||
      '';
    const roomInfo =
      resData?.room_number || b.room_number
        ? `Kamar ${resData?.room_number || b.room_number}`
        : '';
    const stayDates =
      (b.check_in || resData?.check_in) && (b.check_out || resData?.check_out)
        ? `(${String(b.check_in || resData?.check_in).slice(0, 10)} s/d ${String(b.check_out || resData?.check_out).slice(0, 10)})`
        : '';

    if (/\/cancel$/.test(path)) {
      return {
        actionType: 'DELETE',
        actionLabel: 'Dihapus',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Membatalkan / menghapus booking ${bid || ''} ${guestName ? `(${guestName})` : ''} ${b.cancel_reason || b.reason ? `— Alasan: ${b.cancel_reason || b.reason}` : ''}`.trim(),
      };
    }
    if (/\/check-in$/.test(path) || (m === 'PATCH' && String(b.status).toUpperCase() === 'CHECKED_IN')) {
      return {
        actionType: 'STATUS_CHANGE',
        actionLabel: 'Check-in',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Proses Check-in tamu ${guestName || ''} ${roomInfo ? `di ${roomInfo}` : ''} ${bid ? `(${bid})` : ''}`.trim(),
      };
    }
    if (/\/check-out$/.test(path) || (m === 'PATCH' && String(b.status).toUpperCase() === 'CHECKED_OUT')) {
      return {
        actionType: 'STATUS_CHANGE',
        actionLabel: 'Check-out',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Proses Check-out tamu ${guestName || ''} ${roomInfo ? `dari ${roomInfo}` : ''} ${bid ? `(${bid})` : ''}`.trim(),
      };
    }
    if (/\/room-move$/.test(path)) {
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Pindah kamar reservasi ${guestName || bid || ''} ${b.reason ? `— Alasan: ${b.reason}` : ''}`.trim(),
      };
    }
    if (/\/payments$/.test(path)) {
      const amt = formatIdrShort(b.amount || b.payment_amount);
      return {
        actionType: 'CREATE',
        actionLabel: 'Dibuat',
        entityType: 'Transaksi & Folio',
        referenceNo: bid,
        description: `Menerima pembayaran reservasi ${bid || ''} ${guestName ? `(${guestName})` : ''} ${amt ? `sebesar ${amt}` : ''} (${b.payment_method || 'Tunai'})`.trim(),
      };
    }
    if (m === 'POST') {
      return {
        actionType: 'CREATE',
        actionLabel: 'Dibuat',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Membuat booking ${guestName || 'Tamu'} ${roomInfo ? `di ${roomInfo}` : ''} ${stayDates} ${bid ? `[${bid}]` : ''}`.trim(),
      };
    }
    if (m === 'PUT' || m === 'PATCH') {
      const changes: string[] = [];
      if (b.check_in || b.check_out) changes.push(`tanggal ${String(b.check_in || '').slice(0, 10)} – ${String(b.check_out || '').slice(0, 10)}`);
      if (b.discount_amount !== undefined) changes.push(`diskon ${formatIdrShort(b.discount_amount) || 'Rp 0'}`);
      if (b.total_price !== undefined) changes.push(`total ${formatIdrShort(b.total_price)}`);
      if (b.guest_name) changes.push(`tamu ${b.guest_name}`);
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Ubah booking ${guestName || bid || ''}${roomInfo ? ` (${roomInfo})` : ''}${changes.length ? `: ${changes.join(', ')}` : ''}`.trim(),
      };
    }
    if (m === 'DELETE') {
      return {
        actionType: 'DELETE',
        actionLabel: 'Dihapus',
        entityType: 'Booking',
        referenceNo: bid,
        description: `Menghapus booking ${bid || ''} ${guestName ? `(${guestName})` : ''}`.trim(),
      };
    }
  }

  // 3. Transactions & Folio
  if (/^\/api\/transactions/.test(path)) {
    const txNo =
      resData?.transaction_no ||
      b.transaction_no ||
      (path.match(/\/api\/transactions\/(\d+)/)?.[1]
        ? `TRX-#${path.match(/\/api\/transactions\/(\d+)/)?.[1]}`
        : null);
    const party = b.party_name || resData?.party_name || b.supplier_name || '';
    const amt = formatIdrShort(b.net_amount || b.gross_amount || b.amount || resData?.net_amount);

    if (/\/(soft-delete|hard-delete|void)$/.test(path) || m === 'DELETE') {
      const isPerm = path.includes('hard-delete') || m === 'DELETE';
      return {
        actionType: 'DELETE',
        actionLabel: 'Dihapus',
        entityType: 'Transaksi & Folio',
        referenceNo: txNo,
        description: `${isPerm ? 'Menghapus permanen' : 'Menghapus'} transaksi ${txNo || ''} ${party ? `(${party})` : ''} ${b.reason ? `— Alasan: "${b.reason}"` : ''}`.trim(),
      };
    }
    if (/\/expenses/.test(path) && m === 'POST') {
      return {
        actionType: 'CREATE',
        actionLabel: 'Dibuat',
        entityType: 'Transaksi & Folio',
        referenceNo: txNo,
        description: `Mengajukan pengeluaran operasional ${party ? `ke ${party}` : ''} ${b.description ? `(${b.description})` : ''} ${amt ? `sebesar ${amt}` : ''}`.trim(),
      };
    }
    if (/\/purchases/.test(path) && m === 'POST') {
      return {
        actionType: 'CREATE',
        actionLabel: 'Dibuat',
        entityType: 'Purchase Order',
        referenceNo: txNo,
        description: `Membuat transaksi pembelian ${party ? `(${party})` : ''} ${amt ? `sebesar ${amt}` : ''}`.trim(),
      };
    }
    if (m === 'POST') {
      return {
        actionType: 'CREATE',
        actionLabel: 'Dibuat',
        entityType: 'Transaksi & Folio',
        referenceNo: txNo,
        description: `Mencatat transaksi baru ${txNo || ''} ${b.description || party || ''} ${amt ? `(${amt})` : ''}`.trim(),
      };
    }
    if (m === 'PUT' || m === 'PATCH') {
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Transaksi & Folio',
        referenceNo: txNo,
        description: `Mengubah data transaksi ${txNo || ''} ${b.description || party || ''}`.trim(),
      };
    }
  }

  // 4. Purchase Orders, Goods Receipts, Suppliers, Inventory
  if (/^\/api\/pos\/purchase-orders/.test(path)) {
    const poNo = resData?.order?.po_number || resData?.po_number || b.po_number || null;
    if (/\/status$/.test(path)) {
      const action = String(b.action || b.status || '').toUpperCase();
      const isApprove = action.includes('APPROV') || action.includes('SUBMIT');
      const isReject = action.includes('REJECT');
      const isDelete = action.includes('CANCEL') || action.includes('ARCHIVE');
      return {
        actionType: isDelete ? 'DELETE' : isApprove || isReject ? 'APPROVAL' : 'UPDATE',
        actionLabel: isDelete ? 'Dihapus' : isReject ? 'Ditolak' : isApprove ? 'Disetujui' : 'Diubah',
        entityType: 'Purchase Order',
        referenceNo: poNo,
        description: `${isDelete ? 'Membatalkan/mengarsipkan' : isReject ? 'Menolak' : isApprove ? 'Menyetujui/mengajukan' : 'Mengubah status'} Purchase Order ${poNo || ''}`.trim(),
      };
    }
    if (m === 'POST') {
      return {
        actionType: 'CREATE',
        actionLabel: 'Dibuat',
        entityType: 'Purchase Order',
        referenceNo: poNo,
        description: `Membuat pengajuan Purchase Order (PO) baru ${poNo || ''} ${b.notes ? `— ${b.notes}` : ''}`.trim(),
      };
    }
    if (m === 'PUT' || m === 'PATCH') {
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Purchase Order',
        referenceNo: poNo,
        description: `Mengubah / merevisi Purchase Order ${poNo || ''}`.trim(),
      };
    }
  }

  if (/^\/api\/pos\/goods-receipts/.test(path)) {
    const grnNo = resData?.receipt?.grn_number || resData?.grn_number || b.grn_number || null;
    if (/\/post$/.test(path)) {
      return {
        actionType: 'APPROVAL',
        actionLabel: 'Disetujui',
        entityType: 'Persediaan & Stok',
        referenceNo: grnNo,
        description: `Mem-posting Penerimaan Barang (GRN) ${grnNo || ''} ke stok gudang`,
      };
    }
    if (/\/cancel$/.test(path)) {
      return {
        actionType: 'DELETE',
        actionLabel: 'Dihapus',
        entityType: 'Persediaan & Stok',
        referenceNo: grnNo,
        description: `Membatalkan dokumen Penerimaan Barang (GRN) ${grnNo || ''}`,
      };
    }
    return {
      actionType: m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'Persediaan & Stok',
      referenceNo: grnNo,
      description: `${m === 'POST' ? 'Membuat' : 'Mengubah'} Penerimaan Barang (GRN) ${grnNo || ''}`.trim(),
    };
  }

  if (/^\/api\/(suppliers|pos\/suppliers)/.test(path)) {
    const sName = b.name || resData?.name || '';
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'Purchase Order',
      referenceNo: b.code || resData?.code || null,
      description: `${m === 'DELETE' ? 'Menghapus' : m === 'POST' ? 'Menambahkan' : 'Mengubah'} data Supplier ${sName}`.trim(),
    };
  }

  if (/^\/api\/pos\/(stock|inventory|menu|products|recipes)/.test(path)) {
    const itemName = b.name || b.product_name || resData?.name || '';
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'Persediaan & Stok',
      referenceNo: b.sku || b.code || null,
      description: `${m === 'DELETE' ? 'Menghapus' : m === 'POST' ? 'Menambahkan / mencatat' : 'Mengubah'} data Persediaan / Produk ${itemName}`.trim(),
    };
  }

  // 5. POS Orders (Kasir POS & Minibar)
  if (/^\/api\/pos\/orders/.test(path)) {
    const orderNo = resData?.order_number || b.order_number || null;
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'POS & Minibar',
      referenceNo: orderNo,
      description: `${m === 'DELETE' ? 'Membatalkan/menghapus' : m === 'POST' ? 'Membuat' : 'Mengubah'} pesanan POS / Resto ${orderNo || ''} ${b.customer_name ? `(${b.customer_name})` : ''}`.trim(),
    };
  }

  // 6. Accounting (Akuntansi: Hutang, Piutang, Bank, COA, Aset)
  if (/^\/api\/(reports\/accounting|accounting)/.test(path)) {
    const refId = path.split('/').pop() || null;
    if (/\/approval$/.test(path)) {
      const st = String(b.approval_status || '').toUpperCase();
      const label = st === 'APPROVED' ? 'Disetujui' : st === 'REJECTED' ? 'Ditolak' : 'Diubah';
      return {
        actionType: 'APPROVAL',
        actionLabel: label,
        entityType: 'Akuntansi',
        referenceNo: null,
        description: `Mengubah status persetujuan pengajuan hutang/pengeluaran menjadi ${label}`,
      };
    }
    if (/\/settle$/.test(path)) {
      const amt = formatIdrShort(b.amount || b.paid_amount);
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Akuntansi',
        referenceNo: null,
        description: `Melakukan pelunasan Hutang/Piutang ${amt ? `sebesar ${amt}` : ''} (${b.payment_method || 'Transfer/Kas'})`.trim(),
      };
    }
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'Akuntansi',
      referenceNo: b.transaction_no || b.account_number || refId,
      description: `${m === 'DELETE' ? 'Menghapus' : m === 'POST' ? 'Menambahkan' : 'Mengubah'} data Akuntansi ${b.supplier_name || b.customer_name || b.account_name || b.asset_name || ''}`.trim(),
    };
  }

  // 7. Housekeeping, Room Status, Operational Blocks
  if (/^\/api\/(housekeeping|rooms\/[^/]+\/status|room-operational-blocks|maintenance)/.test(path)) {
    const roomNo = b.room_number || resData?.room_number || path.match(/\/rooms\/(\d+)/)?.[1] || '';
    if (/\/room-operational-blocks/.test(path)) {
      return {
        actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
        actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
        entityType: 'Housekeeping',
        referenceNo: roomNo ? `Kamar ${roomNo}` : null,
        description: `${m === 'DELETE' ? 'Membuka blokir' : 'Memblokir'} status kamar (OOO/OOS) ${roomNo ? `Kamar ${roomNo}` : ''} ${b.reason ? `— ${b.reason}` : ''}`.trim(),
      };
    }
    return {
      actionType: 'STATUS_CHANGE',
      actionLabel: 'Diubah',
      entityType: 'Housekeeping',
      referenceNo: roomNo ? `Kamar ${roomNo}` : null,
      description: `Memperbarui tugas / status kebersihan kamar ${roomNo} ${b.status || b.cleanliness_status ? `menjadi ${b.status || b.cleanliness_status}` : ''}`.trim(),
    };
  }

  // 8. Master Kamar
  if (/^\/api\/(room-types|room-categories|rooms|stay-charges)/.test(path)) {
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'Master Kamar',
      referenceNo: b.room_number || b.name || null,
      description: `${m === 'DELETE' ? 'Menghapus' : m === 'POST' ? 'Menambahkan' : 'Mengubah'} konfigurasi Master Kamar ${b.room_number || b.name || ''}`.trim(),
    };
  }

  // 9. HRD & Users
  if (/^\/api\/(hr|hrd|schedule|users)/.test(path)) {
    const targetName = b.full_name || b.name || b.employee_name || resData?.full_name || '';
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'HRD & Absensi',
      referenceNo: b.employee_code || b.username || null,
      description: `${m === 'DELETE' ? 'Menghapus' : m === 'POST' ? 'Menambahkan' : 'Mengubah'} data Karyawan / Jadwal / Pengguna ${targetName}`.trim(),
    };
  }

  // 10. Pengaturan & Hak Akses
  if (/^\/api\/(access-control|settings|properties|role-permissions)/.test(path)) {
    if (/\/access-control\/users\//.test(path)) {
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Pengaturan',
        referenceNo: null,
        description: `Mengubah Hak Akses Pengguna (Override Modul: ${b.resource || 'Semua'})`,
      };
    }
    if (/\/access-control\/roles\//.test(path)) {
      return {
        actionType: 'UPDATE',
        actionLabel: 'Diubah',
        entityType: 'Pengaturan',
        referenceNo: null,
        description: `Mengubah matriks Hak Akses Role (${b.name || 'Role'})`,
      };
    }
    return {
      actionType: 'UPDATE',
      actionLabel: 'Diubah',
      entityType: 'Pengaturan',
      referenceNo: null,
      description: `Memperbarui Pengaturan Properti & Sistem (${path.replace('/api/', '')})`,
    };
  }

  // 11. Tamu / CRM
  if (/^\/api\/(guests|guest-profiles)/.test(path)) {
    const gName = b.full_name || b.name || resData?.full_name || '';
    return {
      actionType: m === 'DELETE' ? 'DELETE' : m === 'POST' ? 'CREATE' : 'UPDATE',
      actionLabel: m === 'DELETE' ? 'Dihapus' : m === 'POST' ? 'Dibuat' : 'Diubah',
      entityType: 'Booking',
      referenceNo: null,
      description: `${m === 'DELETE' ? 'Menghapus' : m === 'POST' ? 'Menambahkan' : 'Mengubah'} profil tamu CRM ${gName}`.trim(),
    };
  }

  return null;
}

export function createActivityLogMiddleware(pool: Pool) {
  return (req: Request, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return next();
    }
    const reqPath = (req.originalUrl || req.url || '').split('?')[0];
    if (!reqPath.startsWith('/api/')) {
      return next();
    }
    if (IGNORED_POST_PATTERNS.some((rx) => rx.test(reqPath))) {
      return next();
    }

    let capturedBody: any = null;
    const origJson = res.json.bind(res);
    res.json = (body: any) => {
      capturedBody = body;
      return origJson(body);
    };

    res.on('finish', () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      void (async () => {
        try {
          const classified = classifyHttpMutation(method, reqPath, req.body, capturedBody);
          if (!classified) return;
          const actor = await resolveActorInfo(pool, req);
          await recordActivityLog(pool, {
            property_id: actor.propertyId,
            user_id: actor.userId,
            user_name: actor.userName,
            user_role: actor.userRole,
            action_type: classified.actionType,
            action_label: classified.actionLabel,
            entity_type: classified.entityType,
            reference_no: classified.referenceNo,
            description: classified.description,
            after_data: sanitizePayload(req.body),
            metadata: {
              method,
              path: reqPath,
              status_code: res.statusCode,
            },
          });
        } catch (err) {
          console.error('[activityLogMiddleware] error:', err);
        }
      })();
    });

    next();
  };
}

export interface ListActivityLogsParams {
  propertyId: number;
  search?: string;
  actionType?: string;
  entityType?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export async function listActivityLogs(
  pool: Pool,
  params: ListActivityLogsParams
): Promise<{
  items: ActivityLogRow[];
  total: number;
  page: number;
  limit: number;
}> {
  await ensureActivityLogSchema(pool);

  const propertyId = Number(params.propertyId) || 1;
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(2000, Math.max(10, Number(params.limit) || 100));
  const offset = (page - 1) * limit;

  const sqlParams: any[] = [propertyId];
  const filterClauses: string[] = [];

  if (params.actionType && params.actionType !== 'ALL') {
    sqlParams.push(params.actionType.toUpperCase());
    filterClauses.push(`u_log.action_type = $${sqlParams.length}`);
  }

  if (params.entityType && params.entityType !== 'ALL') {
    sqlParams.push(params.entityType);
    filterClauses.push(`LOWER(u_log.entity_type) = LOWER($${sqlParams.length})`);
  }

  if (params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)) {
    sqlParams.push(params.startDate);
    filterClauses.push(`(u_log.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $${sqlParams.length}::date`);
  }

  if (params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)) {
    sqlParams.push(params.endDate);
    filterClauses.push(`(u_log.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $${sqlParams.length}::date`);
  }

  if (params.search && params.search.trim() !== '') {
    sqlParams.push(`%${params.search.trim()}%`);
    const pIdx = `$${sqlParams.length}`;
    filterClauses.push(
      `(u_log.user_name ILIKE ${pIdx} OR u_log.user_role ILIKE ${pIdx} OR u_log.entity_type ILIKE ${pIdx} OR COALESCE(u_log.reference_no, '') ILIKE ${pIdx} OR u_log.description ILIKE ${pIdx})`
    );
  }

  const whereSql = filterClauses.length > 0 ? `WHERE ${filterClauses.join(' AND ')}` : '';

  const unifiedCte = `
    WITH unified_logs AS (
      -- 1. Explicit captured activity logs
      SELECT
        'LOG-' || sal.id::text AS id,
        sal.property_id,
        sal.user_id,
        COALESCE(NULLIF(BTRIM(sal.user_name), ''), 'Staff') AS user_name,
        COALESCE(NULLIF(BTRIM(sal.user_role), ''), 'Staff') AS user_role,
        sal.action_type,
        COALESCE(
          NULLIF(BTRIM(sal.action_label), ''),
          CASE sal.action_type
            WHEN 'CREATE' THEN 'Dibuat'
            WHEN 'UPDATE' THEN 'Diubah'
            WHEN 'DELETE' THEN 'Dihapus'
            WHEN 'APPROVAL' THEN 'Disetujui'
            WHEN 'STATUS_CHANGE' THEN 'Diubah'
            WHEN 'AUTH' THEN 'Login'
            ELSE 'Diubah'
          END
        ) AS action_label,
        sal.entity_type,
        sal.reference_no,
        sal.description,
        sal.before_data,
        sal.after_data,
        sal.metadata,
        sal.created_at
      FROM system_activity_logs sal
      WHERE sal.property_id = $1

      UNION ALL

      -- 2. Historical Bookings / Reservations (Created / Updated / Cancelled)
      SELECT
        'HIST-RES-' || r.id::text AS id,
        COALESCE(rm.property_id, b.property_id, $1) AS property_id,
        u_bk.id AS user_id,
        COALESCE(
          NULLIF(BTRIM(u_bk.full_name), ''),
          CASE WHEN BTRIM(COALESCE(b.created_by, '')) !~ '^[0-9]+$' AND BTRIM(COALESCE(b.created_by, '')) <> '' THEN BTRIM(b.created_by) ELSE NULL END,
          'Front Office'
        ) AS user_name,
        COALESCE(NULLIF(BTRIM(r_bk.name), ''), 'Front Office') AS user_role,
        CASE
          WHEN UPPER(COALESCE(r.status, '')) = 'CANCELLED' THEN 'DELETE'
          WHEN b.updated_at IS NOT NULL AND b.created_at IS NOT NULL AND b.updated_at > b.created_at + INTERVAL '2 minutes' THEN 'UPDATE'
          ELSE 'CREATE'
        END AS action_type,
        CASE
          WHEN UPPER(COALESCE(r.status, '')) = 'CANCELLED' THEN 'Dihapus'
          WHEN b.updated_at IS NOT NULL AND b.created_at IS NOT NULL AND b.updated_at > b.created_at + INTERVAL '2 minutes' THEN 'Diubah'
          ELSE 'Dibuat'
        END AS action_label,
        'Booking' AS entity_type,
        COALESCE(b.bid, r.booking_number, 'RES-' || r.id::text) AS reference_no,
        CASE
          WHEN UPPER(COALESCE(r.status, '')) = 'CANCELLED' THEN
            'Menghapus / membatalkan booking ' || COALESCE(b.bid, r.booking_number, '') || ' (' || COALESCE(r.guest_name, 'Tamu') || ', Kamar ' || COALESCE(rm.room_number, '-') || ' ' || COALESCE(rt.name, '') || ')'
          WHEN b.updated_at IS NOT NULL AND b.created_at IS NOT NULL AND b.updated_at > b.created_at + INTERVAL '2 minutes' THEN
            'Simpan / ubah booking ' || COALESCE(r.guest_name, 'Tamu') || ' (' || COALESCE(rm.room_number, '-') || ' ' || COALESCE(rt.name, '') || ', ' || to_char(r.check_in::date, 'YYYY-MM-DD') || ' s/d ' || to_char(r.check_out::date, 'YYYY-MM-DD') || ') — Total Rp ' || TRIM(TO_CHAR(COALESCE(r.total_price, 0), 'FM999G999G999G990'))
          ELSE
            'Membuat booking ' || COALESCE(r.guest_name, 'Tamu') || ' di kamar ' || COALESCE(rm.room_number, '-') || ' ' || COALESCE(rt.name, '') || ' pada ' || to_char(r.check_in::date, 'YYYY-MM-DD') || ' s/d ' || to_char(r.check_out::date, 'YYYY-MM-DD')
        END AS description,
        NULL::jsonb AS before_data,
        jsonb_build_object(
          'bid', COALESCE(b.bid, r.booking_number),
          'guest_name', r.guest_name,
          'room_number', rm.room_number,
          'room_type', rt.name,
          'check_in', to_char(r.check_in::date, 'YYYY-MM-DD'),
          'check_out', to_char(r.check_out::date, 'YYYY-MM-DD'),
          'status', r.status,
          'total_price', r.total_price
        ) AS after_data,
        NULL::jsonb AS metadata,
        COALESCE(r.checked_out_at::timestamptz, r.checked_in_at::timestamptz, b.updated_at, b.created_at, r.check_in::timestamptz, NOW()) AS created_at
      FROM reservations r
      LEFT JOIN bookings b ON b.id = r.booking_id
      LEFT JOIN users u_bk ON u_bk.id::text = BTRIM(COALESCE(b.created_by, ''))
      LEFT JOIN roles r_bk ON r_bk.id = u_bk.role_id
      LEFT JOIN rooms rm ON rm.id = r.room_id
      LEFT JOIN room_types rt ON rt.id = rm.room_type_id
      WHERE COALESCE(rm.property_id, b.property_id, $1) = $1

      UNION ALL

      -- 3. Historical Transactions (Purchases, Expenses, Incomes, Deleted Transactions)
      SELECT
        'HIST-TRX-' || t.id::text AS id,
        t.property_id,
        u_tx.id AS user_id,
        COALESCE(
          NULLIF(BTRIM(u_tx.full_name), ''),
          CASE WHEN BTRIM(COALESCE(t.deleted_by_name_snapshot, t.created_by, '')) !~ '^[0-9]+$' AND BTRIM(COALESCE(t.deleted_by_name_snapshot, t.created_by, '')) <> '' THEN BTRIM(COALESCE(t.deleted_by_name_snapshot, t.created_by, '')) ELSE NULL END,
          'Staff'
        ) AS user_name,
        COALESCE(NULLIF(BTRIM(r_tx.name), ''), 'Staff') AS user_role,
        CASE
          WHEN t.deleted_at IS NOT NULL OR UPPER(COALESCE(t.transaction_status, '')) IN ('VOIDED', 'CANCELLED') THEN 'DELETE'
          WHEN UPPER(COALESCE(t.approval_status, '')) = 'APPROVED' AND t.transaction_type IN ('EXPENSE', 'PURCHASE') THEN 'APPROVAL'
          ELSE 'CREATE'
        END AS action_type,
        CASE
          WHEN t.deleted_at IS NOT NULL OR UPPER(COALESCE(t.transaction_status, '')) IN ('VOIDED', 'CANCELLED') THEN 'Dihapus'
          WHEN UPPER(COALESCE(t.approval_status, '')) = 'APPROVED' AND t.transaction_type IN ('EXPENSE', 'PURCHASE') THEN 'Disetujui'
          ELSE 'Dibuat'
        END AS action_label,
        CASE
          WHEN t.transaction_type = 'PURCHASE' THEN 'Purchase Order'
          WHEN t.transaction_type = 'EXPENSE' THEN 'Transaksi & Folio'
          ELSE 'Transaksi & Folio'
        END AS entity_type,
        t.transaction_no AS reference_no,
        CASE
          WHEN t.deleted_at IS NOT NULL THEN
            'Menghapus transaksi ' || COALESCE(t.transaction_no, '') || ' (' || COALESCE(t.party_name, t.description, '-') || ') sebesar Rp ' || TRIM(TO_CHAR(COALESCE(t.net_amount, 0), 'FM999G999G999G990')) || CASE WHEN t.delete_reason IS NOT NULL AND BTRIM(t.delete_reason) <> '' THEN ' — Alasan: "' || t.delete_reason || '"' ELSE '' END
          WHEN t.transaction_type = 'EXPENSE' THEN
            'Mengajukan pengeluaran ' || COALESCE(t.transaction_no, '') || ' — ' || COALESCE(t.party_name, '') || ' (' || COALESCE(t.description, t.category_name, 'Operasional') || ') sebesar Rp ' || TRIM(TO_CHAR(COALESCE(t.net_amount, 0), 'FM999G999G999G990'))
          WHEN t.transaction_type = 'PURCHASE' THEN
            'Mencatat pembelian / PO ' || COALESCE(t.source_reference, t.transaction_no, '') || ' — ' || COALESCE(t.party_name, '') || ' (' || COALESCE(t.description, '') || ') sebesar Rp ' || TRIM(TO_CHAR(COALESCE(t.net_amount, 0), 'FM999G999G999G990'))
          ELSE
            'Mencatat transaksi ' || COALESCE(t.transaction_no, '') || ' — ' || COALESCE(t.description, t.party_name, '') || ' sebesar Rp ' || TRIM(TO_CHAR(COALESCE(t.net_amount, 0), 'FM999G999G999G990'))
        END AS description,
        NULL::jsonb AS before_data,
        jsonb_build_object(
          'transaction_no', t.transaction_no,
          'transaction_type', t.transaction_type,
          'party_name', t.party_name,
          'description', t.description,
          'net_amount', t.net_amount,
          'payment_status', t.payment_status,
          'deleted_at', t.deleted_at,
          'delete_reason', t.delete_reason
        ) AS after_data,
        NULL::jsonb AS metadata,
        COALESCE(t.deleted_at, t.updated_at, t.created_at, NOW()) AS created_at
      FROM transactions t
      LEFT JOIN users u_tx ON u_tx.id::text = BTRIM(COALESCE(t.created_by, ''))
      LEFT JOIN roles r_tx ON r_tx.id = u_tx.role_id
      WHERE t.property_id = $1

      UNION ALL

      -- 4. Historical Purchase Orders (PO)
      SELECT
        'HIST-PO-' || po.id::text AS id,
        po.property_id,
        u_po.id AS user_id,
        COALESCE(
          NULLIF(BTRIM(u_po.full_name), ''),
          CASE WHEN BTRIM(COALESCE(po.submitted_by_name_snapshot, '')) NOT IN ('', 'Front Desk Staff', 'Staff') THEN BTRIM(po.submitted_by_name_snapshot) ELSE NULL END,
          NULLIF(BTRIM(u_po.username), ''),
          'Staff'
        ) AS user_name,
        COALESCE(NULLIF(BTRIM(r_po.name), ''), 'Staff') AS user_role,
        CASE
          WHEN po.archived_at IS NOT NULL OR po.status = 'CANCELLED' THEN 'DELETE'
          WHEN po.approval_status = 'APPROVED' THEN 'APPROVAL'
          WHEN po.approval_status = 'REJECTED' THEN 'APPROVAL'
          ELSE 'CREATE'
        END AS action_type,
        CASE
          WHEN po.archived_at IS NOT NULL OR po.status = 'CANCELLED' THEN 'Dihapus'
          WHEN po.approval_status = 'APPROVED' THEN 'Disetujui'
          WHEN po.approval_status = 'REJECTED' THEN 'Ditolak'
          ELSE 'Dibuat'
        END AS action_label,
        'Purchase Order' AS entity_type,
        po.po_number AS reference_no,
        'Purchase Order ' || po.po_number || ' (' || COALESCE(s.name, ps.name, 'Supplier') || ') senilai Rp ' || TRIM(TO_CHAR(COALESCE(po.total_amount, po.total_estimated_amount, 0), 'FM999G999G999G990')) || ' — Status: ' || COALESCE(po.approval_status, po.status) AS description,
        NULL::jsonb AS before_data,
        jsonb_build_object(
          'po_number', po.po_number,
          'supplier', COALESCE(s.name, ps.name),
          'total_amount', COALESCE(po.total_amount, po.total_estimated_amount, 0),
          'status', po.status,
          'approval_status', po.approval_status
        ) AS after_data,
        NULL::jsonb AS metadata,
        COALESCE(po.archived_at, po.approved_at, po.updated_at, po.created_at, NOW()) AS created_at
      FROM pos_purchase_orders po
      LEFT JOIN users u_po ON u_po.id::text = COALESCE(po.submitted_by_user_id::text, BTRIM(po.created_by::text))
      LEFT JOIN roles r_po ON r_po.id = u_po.role_id
      LEFT JOIN suppliers s ON s.id = po.supplier_id AND s.property_id = po.property_id
      LEFT JOIN pos_suppliers ps ON ps.id = COALESCE(po.legacy_pos_supplier_id, po.supplier_id) AND ps.property_id = po.property_id
      WHERE po.property_id = $1

      UNION ALL

      -- 5. Historical Employee Attendance (Absensi)
      SELECT
        'HIST-ATT-' || ea.id::text AS id,
        ea.property_id,
        u_att.id AS user_id,
        COALESCE(NULLIF(BTRIM(emp.full_name), ''), NULLIF(BTRIM(u_att.full_name), ''), 'Karyawan') AS user_name,
        COALESCE(NULLIF(BTRIM(r_att.name), ''), NULLIF(BTRIM(emp.position), ''), 'Staff') AS user_role,
        'AUTH' AS action_type,
        CASE WHEN ea.clock_out_at IS NOT NULL THEN 'Absen Pulang' ELSE 'Absen Masuk' END AS action_label,
        'HRD & Absensi' AS entity_type,
        to_char(ea.work_date, 'YYYY-MM-DD') AS reference_no,
        CASE
          WHEN ea.clock_out_at IS NOT NULL THEN
            'Melakukan Absen Masuk (' || COALESCE(to_char(ea.clock_in_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'), '-') || ') & Absen Pulang (' || to_char(ea.clock_out_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI') || ') — Jadwal ' || COALESCE(ea.shift_name_snapshot, 'Reguler')
          ELSE
            'Melakukan Absen Masuk (' || COALESCE(to_char(ea.clock_in_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'), '-') || ') — Jadwal ' || COALESCE(ea.shift_name_snapshot, 'Reguler')
        END AS description,
        NULL::jsonb AS before_data,
        jsonb_build_object(
          'work_date', to_char(ea.work_date, 'YYYY-MM-DD'),
          'status', ea.attendance_status,
          'shift', ea.shift_name_snapshot
        ) AS after_data,
        NULL::jsonb AS metadata,
        COALESCE(ea.clock_out_at, ea.clock_in_at, ea.created_at, NOW()) AS created_at
      FROM employee_attendance ea
      LEFT JOIN hr_employees emp ON emp.id = ea.employee_id
      LEFT JOIN users u_att ON u_att.employee_id = ea.employee_id
      LEFT JOIN roles r_att ON r_att.id = u_att.role_id
      WHERE ea.property_id = $1
    )
  `;

  const countRes = await pool.query(
    `${unifiedCte}
     SELECT COUNT(*)::int AS total
       FROM unified_logs u_log
       ${whereSql}`,
    sqlParams
  );
  const total = Number(countRes.rows[0]?.total || 0);

  const dataParams = [...sqlParams, limit, offset];
  const rowsRes = await pool.query(
    `${unifiedCte}
     SELECT u_log.*,
            to_char(u_log.created_at AT TIME ZONE 'Asia/Jakarta', 'DD/MM/YYYY HH24:MI') AS formatted_time
       FROM unified_logs u_log
       ${whereSql}
      ORDER BY u_log.created_at DESC
      LIMIT $${dataParams.length - 1}
     OFFSET $${dataParams.length}`,
    dataParams
  );

  return {
    items: rowsRes.rows.map((r) => ({
      id: String(r.id),
      property_id: Number(r.property_id),
      user_id: r.user_id != null ? Number(r.user_id) : null,
      user_name: String(r.user_name || 'Staff'),
      user_role: String(r.user_role || 'Staff'),
      action_type: r.action_type as ActivityActionType,
      action_label: String(r.action_label || 'Diubah'),
      entity_type: String(r.entity_type || 'Sistem'),
      reference_no: r.reference_no ? String(r.reference_no) : null,
      description: String(r.description || '-'),
      before_data: r.before_data ?? null,
      after_data: r.after_data ?? null,
      metadata: r.metadata ?? null,
      created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      formatted_time: String(r.formatted_time || ''),
    })),
    total,
    page,
    limit,
  };
}
