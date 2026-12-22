import type { Pool, PoolClient } from 'pg';
import { isPlatformSuperAdmin } from '../auth/authService';
import { AVAILABLE_MENUS, type MenuDefinition } from './rolePermissionsService';

export type AccessAction = 'view' | 'detail' | 'create' | 'edit' | 'delete' | 'export' | 'import' | 'approve';
export type AccessEffect = 'ALLOW' | 'DENY';
export type AccessSource = 'PLATFORM_SUPER_ADMIN' | 'USER_OVERRIDE' | 'ROLE_DEFAULT' | 'DEFAULT_DENY';

export const ACCESS_ACTIONS: AccessAction[] = ['view', 'detail', 'create', 'edit', 'delete', 'export', 'import', 'approve'];

export const PLATFORM_SUPER_ADMIN_ROLE_NAME = 'Super Admin';

/**
 * Canonical Action mapping across all navigation resources & approvals.
 *
 * The navigation resource list is NOT redefined here: it is taken from
 * AVAILABLE_MENUS. This table only declares which already-existing atomic
 * `permissions.key` rows back each operator-facing action.
 */
const RESOURCE_PERMISSION_KEYS: Record<string, Record<AccessAction, string[]>> = {
  'Kalender': {
    view: ['reservations.view', 'rooms.view'],
    detail: ['reservations.view', 'rooms.view'],
    create: ['reservations.create'],
    edit: ['reservations.edit'],
    delete: ['reservations.delete'],
    export: ['reservations.export', 'reservations.view'],
    import: ['reservations.create'],
    approve: ['reservations.approve'],
  },
  'Pemeriksaan Kamar Pre-Checkout': {
    view: ['room_check.view'],
    detail: ['room_check.view'],
    create: ['room_check.create'],
    edit: ['room_check.edit'],
    delete: ['room_check.edit'],
    export: ['room_check.view'],
    import: ['room_check.create'],
    approve: ['room_check.edit'],
  },
  'Dokumen & Print': {
    view: ['documents.view'],
    detail: ['documents.view'],
    create: ['documents.create'],
    edit: ['documents.edit'],
    delete: ['documents.delete'],
    export: ['documents.view'],
    import: ['documents.create'],
    approve: ['documents.edit'],
  },
  'Transaksi': {
    view: ['folios.view'],
    detail: ['folios.view'],
    create: ['folios.create'],
    edit: ['folios.edit'],
    delete: ['folios.delete'],
    export: ['folios.export', 'folios.view'],
    import: ['folios.create'],
    approve: ['folios.approve'],
  },
  'Pelanggan': {
    view: ['guests.view'],
    detail: ['guests.view'],
    create: ['guests.create'],
    edit: ['guests.edit'],
    delete: ['guests.delete'],
    export: ['guests.export', 'guests.view'],
    import: ['guests.import', 'guests.create'],
    approve: ['guests.approve'],
  },
  'Housekeeping': {
    view: ['housekeeping.view'],
    detail: ['housekeeping.view'],
    create: ['housekeeping.create'],
    edit: ['housekeeping.edit'],
    delete: ['housekeeping.delete'],
    export: ['housekeeping.view'],
    import: ['housekeeping.create'],
    approve: ['housekeeping.approve'],
  },
  'HRD': {
    view: ['hrd.employees.view', 'hrd.attendance.view'],
    detail: ['hrd.employees.view'],
    create: ['hrd.employees.create'],
    edit: ['hrd.employees.edit', 'hrd.attendance.edit'],
    delete: ['hrd.employees.delete'],
    export: ['hrd.employees.view'],
    import: ['hrd.employees.create'],
    approve: ['hrd.employees.approve'],
  },
  'POS': {
    view: ['pos.view'],
    detail: ['pos.view'],
    create: ['pos.create'],
    edit: ['pos.edit', 'pos.discount.edit'],
    delete: ['pos.delete'],
    export: ['pos.view'],
    import: ['pos.create'],
    approve: ['pos.approve'],
  },
  'Daftar Purchase Order': {
    view: ['purchase_orders.view', 'pos.view'],
    detail: ['purchase_orders.detail', 'purchase_orders.view', 'pos.view'],
    create: ['purchase_orders.create', 'pos.create'],
    edit: ['purchase_orders.edit', 'pos.edit'],
    delete: ['purchase_orders.delete', 'pos.delete'],
    export: ['purchase_orders.export', 'purchase_orders.view', 'pos.view'],
    import: ['purchase_orders.create'],
    approve: ['purchase_orders.approve', 'pos.approve'],
  },
  'Supplier': {
    view: ['suppliers.view'],
    detail: ['suppliers.detail', 'suppliers.view'],
    create: ['suppliers.create'],
    edit: ['suppliers.edit'],
    delete: ['suppliers.delete'],
    export: ['suppliers.export', 'suppliers.view'],
    import: ['suppliers.create'],
    approve: ['suppliers.approve', 'suppliers.edit'],
  },
  'Voucher Pembayaran': {
    view: ['payment_vouchers.view'],
    detail: ['payment_vouchers.detail', 'payment_vouchers.view'],
    create: ['payment_vouchers.create'],
    edit: ['payment_vouchers.edit'],
    delete: ['payment_vouchers.delete'],
    export: ['payment_vouchers.export', 'payment_vouchers.view'],
    import: ['payment_vouchers.create'],
    approve: ['payment_vouchers.approve', 'payment_vouchers.edit'],
  },
  'Penerimaan Barang': {
    view: ['goods_receipts.view', 'inventory.view'],
    detail: ['goods_receipts.detail', 'goods_receipts.view', 'inventory.view'],
    create: ['goods_receipts.create', 'inventory.create'],
    edit: ['goods_receipts.edit', 'inventory.edit'],
    delete: ['goods_receipts.delete', 'inventory.delete'],
    export: ['goods_receipts.view', 'inventory.view'],
    import: ['goods_receipts.create'],
    approve: ['goods_receipts.create'],
  },
  'Produk & Inventori': {
    view: ['inventory.view'],
    detail: ['inventory.view'],
    create: ['inventory.create'],
    edit: ['inventory.edit'],
    delete: ['inventory.delete'],
    export: ['inventory.export', 'inventory.view'],
    import: ['inventory.import', 'inventory.create'],
    approve: ['inventory.edit'],
  },
  'Master Produk': {
    view: ['inventory.view'],
    detail: ['inventory.view'],
    create: ['inventory.create'],
    edit: ['inventory.edit'],
    delete: ['inventory.delete'],
    export: ['inventory.export', 'inventory.view'],
    import: ['inventory.import', 'inventory.create'],
    approve: ['inventory.approve'],
  },
  'Analisis Food Cost': {
    view: ['inventory.view', 'reports.view'],
    detail: ['inventory.view', 'reports.view'],
    create: ['inventory.create'],
    edit: ['inventory.edit'],
    delete: ['inventory.delete'],
    export: ['reports.export', 'reports.view', 'inventory.view'],
    import: ['inventory.create'],
    approve: ['inventory.edit'],
  },
  'Master Kamar': {
    view: ['rooms.view'],
    detail: ['rooms.view'],
    create: ['rooms.create'],
    edit: ['rooms.edit'],
    delete: ['rooms.delete'],
    export: ['rooms.view'],
    import: ['rooms.create'],
    approve: ['rooms.approve'],
  },
  'Akuntansi': {
    view: ['accounting.view', 'reports.view'],
    detail: ['accounting.detail', 'accounting.view', 'reports.view'],
    create: ['accounting.create', 'reports.create'],
    edit: ['accounting.edit', 'reports.edit'],
    delete: ['accounting.delete', 'reports.delete'],
    export: ['accounting.export', 'accounting.view', 'reports.view'],
    import: ['accounting.create'],
    approve: ['accounting.edit'],
  },
  'Laporan': {
    view: ['reports.view'],
    detail: ['reports.view'],
    create: ['reports.create'],
    edit: ['reports.edit'],
    delete: ['reports.delete'],
    export: ['reports.export', 'reports.view'],
    import: ['reports.create'],
    approve: ['reports.approve'],
  },
  'Log Aktivitas': {
    view: ['activity_logs.view', 'reports.view', 'settings.view'],
    detail: ['activity_logs.view', 'reports.view', 'settings.view'],
    create: ['settings.create'],
    edit: ['settings.edit'],
    delete: ['settings.delete'],
    export: ['activity_logs.export', 'reports.export', 'reports.view', 'settings.view'],
    import: ['settings.create'],
    approve: ['settings.approve'],
  },
  'Employee Mobile': {
    view: ['employee_mobile.view'],
    detail: ['employee_mobile.view'],
    create: ['employee_mobile.create'],
    edit: ['employee_mobile.edit'],
    delete: ['employee_mobile.delete'],
    export: ['employee_mobile.view'],
    import: ['employee_mobile.create'],
    approve: ['employee_mobile.approve'],
  },
  'Pengaturan': {
    view: ['settings.view'],
    detail: ['settings.view'],
    create: ['settings.create'],
    edit: ['settings.edit'],
    delete: ['settings.delete'],
    export: ['settings.view'],
    import: ['settings.create'],
    approve: ['settings.approve'],
  },
  'DOKU': {
    view: ['doku.view'],
    detail: ['doku.detail', 'doku.view'],
    create: ['doku.create'],
    edit: ['doku.edit'],
    delete: ['doku.delete'],
    export: ['doku.export', 'doku.view'],
    import: ['doku.create'],
    approve: ['doku.approve', 'doku.edit'],
  },
  'Persetujuan PO': {
    view: ['purchase_orders.view', 'pos.view'],
    detail: ['purchase_orders.view', 'pos.view'],
    create: ['purchase_orders.approve', 'pos.approve'],
    edit: ['purchase_orders.approve', 'pos.approve'],
    delete: ['purchase_orders.delete', 'pos.delete'],
    export: ['purchase_orders.view'],
    import: ['purchase_orders.create'],
    approve: ['purchase_orders.approve', 'pos.approve'],
  },
  'Persetujuan Komplimentari': {
    view: ['reservations.complimentary.view', 'reservations.view'],
    detail: ['reservations.complimentary.view'],
    create: ['reservations.complimentary.approve'],
    edit: ['reservations.complimentary.approve'],
    delete: ['reservations.complimentary.revoke'],
    export: ['reservations.complimentary.view'],
    import: ['reservations.complimentary.request'],
    approve: ['reservations.complimentary.approve'],
  },
};

export interface AccessResourceDefinition extends MenuDefinition {
  permission_keys: Record<AccessAction, string[]>;
}

export const ACCESS_RESOURCES: AccessResourceDefinition[] = AVAILABLE_MENUS.map(menu => {
  const permissionKeys = RESOURCE_PERMISSION_KEYS[menu.key];
  if (!permissionKeys) {
    throw new Error(`Navigasi '${menu.key}' belum memiliki pemetaan hak akses View/Edit/Delete.`);
  }
  return { ...menu, permission_keys: permissionKeys };
});

const ACCESS_RESOURCE_BY_KEY = new Map(ACCESS_RESOURCES.map(resource => [resource.key, resource]));

export function isKnownAccessResource(resource: string): boolean {
  return ACCESS_RESOURCE_BY_KEY.has(resource);
}

export function getPermissionKeysFor(resource: string, action: AccessAction): string[] {
  return ACCESS_RESOURCE_BY_KEY.get(resource)?.permission_keys[action] || [];
}

/**
 * Resolves atomic permission keys explicitly ALLOWED or DENIED via `user_permission_overrides`
 * for a given user (`userId`) and optional `propertyId`.
 * If any resource+action override grants a shared atomic key (e.g. `inventory.create`),
 * `allowed` takes precedence over `denied` on another resource sharing the same atomic key.
 */
export async function getUserOverridePermissionSets(
  client: Pool | PoolClient,
  userId: number,
  propertyId?: number | null
): Promise<{ allowed: Set<string>; denied: Set<string> }> {
  const allowed = new Set<string>();
  const denied = new Set<string>();
  if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) {
    return { allowed, denied };
  }
  try {
    const propFilter =
      propertyId !== undefined && propertyId !== null && Number.isInteger(Number(propertyId)) && Number(propertyId) > 0
        ? Number(propertyId)
        : null;
    const res = await client.query(
      `SELECT resource, action, effect
         FROM user_permission_overrides
        WHERE user_id = $1
          AND ($2::int IS NULL OR property_id = $2)`,
      [Number(userId), propFilter]
    );
    for (const row of res.rows || []) {
      if (!isKnownAccessResource(row.resource)) continue;
      const keys = getPermissionKeysFor(row.resource, row.action as AccessAction);
      if (row.effect === 'ALLOW') {
        for (const k of keys) allowed.add(k);
      } else if (row.effect === 'DENY') {
        for (const k of keys) denied.add(k);
      }
    }
    for (const k of allowed) {
      denied.delete(k);
    }
  } catch {
    // non-fatal if table does not exist yet
  }
  return { allowed, denied };
}

export type AccessGrid = Record<string, Record<AccessAction, boolean>>;
export type EffectiveAccessGrid = Record<string, Record<AccessAction, { allowed: boolean; source: AccessSource }>>;

function emptyGrid(value: boolean): AccessGrid {
  const grid: AccessGrid = {};
  for (const resource of ACCESS_RESOURCES) {
    grid[resource.key] = {
      view: value,
      detail: value,
      create: value,
      edit: value,
      delete: value,
      export: value,
      import: value,
      approve: value,
    };
  }
  return grid;
}

function badRequest(message: string, code: string, statusCode = 400): Error {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * Resolves which View/Edit/Delete cells a role grants, by checking the atomic
 * permission keys the role actually holds. A cell is granted when the role
 * holds ANY of the mapped keys for that action.
 */
async function getRoleAccessGrid(client: Pool | PoolClient, roleId: number): Promise<AccessGrid> {
  const granted = await client.query(
    `SELECT p.key
     FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = $1 AND rp.granted = TRUE`,
    [roleId]
  );
  const grantedKeys = new Set<string>(granted.rows.map((row: any) => row.key));

  const grid = emptyGrid(false);
  for (const resource of ACCESS_RESOURCES) {
    for (const action of ACCESS_ACTIONS) {
      grid[resource.key][action] = resource.permission_keys[action].some(key => grantedKeys.has(key));
    }
  }
  return grid;
}

export interface AccessRoleSummary {
  id: number;
  name: string;
  description: string | null;
  property_id: number | null;
  is_system_role: boolean;
  is_active: boolean;
  is_platform_super_admin: boolean;
  is_protected: boolean;
  access: AccessGrid;
}

let roomCheckPermissionsSeeded = false;
export async function ensureRoomCheckPermissions(client: Pool | PoolClient): Promise<void> {
  if (roomCheckPermissionsSeeded) return;
  try {
    await client.query(`
      INSERT INTO permissions (resource, action, key, description, is_system)
      VALUES
        ('room_check', 'view',   'room_check.view',   'Hak akses VIEW pada Pemeriksaan Kamar Pre-Checkout', TRUE),
        ('room_check', 'create', 'room_check.create', 'Hak akses CREATE pada Pemeriksaan Kamar Pre-Checkout', TRUE),
        ('room_check', 'edit',   'room_check.edit',   'Hak akses EDIT pada Pemeriksaan Kamar Pre-Checkout', TRUE),
        ('payment_vouchers', 'view',    'payment_vouchers.view',    'Hak akses VIEW pada Voucher Pembayaran', TRUE),
        ('payment_vouchers', 'detail',  'payment_vouchers.detail',  'Hak akses DETAIL pada Voucher Pembayaran', TRUE),
        ('payment_vouchers', 'create',  'payment_vouchers.create',  'Hak akses CREATE pada Voucher Pembayaran', TRUE),
        ('payment_vouchers', 'edit',    'payment_vouchers.edit',    'Hak akses EDIT pada Voucher Pembayaran', TRUE),
        ('payment_vouchers', 'delete',  'payment_vouchers.delete',  'Hak akses DELETE pada Voucher Pembayaran', TRUE),
        ('payment_vouchers', 'export',  'payment_vouchers.export',  'Hak akses EXPORT pada Voucher Pembayaran', TRUE),
        ('payment_vouchers', 'approve', 'payment_vouchers.approve', 'Hak akses APPROVE pada Voucher Pembayaran', TRUE),
        ('suppliers', 'view',    'suppliers.view',    'Hak akses VIEW pada Supplier', TRUE),
        ('suppliers', 'detail',  'suppliers.detail',  'Hak akses DETAIL pada Supplier', TRUE),
        ('suppliers', 'create',  'suppliers.create',  'Hak akses CREATE pada Supplier', TRUE),
        ('suppliers', 'edit',    'suppliers.edit',    'Hak akses EDIT pada Supplier', TRUE),
        ('suppliers', 'delete',  'suppliers.delete',  'Hak akses DELETE pada Supplier', TRUE),
        ('suppliers', 'export',  'suppliers.export',  'Hak akses EXPORT pada Supplier', TRUE),
        ('suppliers', 'approve', 'suppliers.approve', 'Hak akses APPROVE pada Supplier', TRUE),
        ('doku', 'view',    'doku.view',    'Hak akses VIEW pada DOKU', TRUE),
        ('doku', 'detail',  'doku.detail',  'Hak akses DETAIL pada DOKU', TRUE),
        ('doku', 'create',  'doku.create',  'Hak akses CREATE pada DOKU', TRUE),
        ('doku', 'edit',    'doku.edit',    'Hak akses EDIT pada DOKU', TRUE),
        ('doku', 'delete',  'doku.delete',  'Hak akses DELETE pada DOKU', TRUE),
        ('doku', 'export',  'doku.export',  'Hak akses EXPORT pada DOKU', TRUE),
        ('doku', 'approve', 'doku.approve', 'Hak akses APPROVE pada DOKU', TRUE)
      ON CONFLICT (key) DO NOTHING;

      INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
      SELECT r.id, p.id, TRUE, 'MIGRATION_ROOM_CHECK_FO_HK'
      FROM roles r
      CROSS JOIN permissions p
      WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'owner', 'admin', 'front office', 'receptionist', 'housekeeping')
        AND p.key IN ('room_check.view', 'room_check.create', 'room_check.edit')
      ON CONFLICT DO NOTHING;

      DO $$
      BEGIN
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version VARCHAR(255) PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'payment_vouchers_rbac_seed_v1') THEN
          INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
          SELECT r.id, p.id, TRUE, 'MIGRATION_PAYMENT_VOUCHERS_V1'
          FROM roles r
          CROSS JOIN permissions p
          WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'owner', 'admin', 'accounting', 'finance', 'purchasing')
            AND p.key IN (
              'payment_vouchers.view',
              'payment_vouchers.detail',
              'payment_vouchers.create',
              'payment_vouchers.edit',
              'payment_vouchers.delete',
              'payment_vouchers.export',
              'payment_vouchers.approve'
            )
          ON CONFLICT DO NOTHING;

          INSERT INTO schema_migrations (version)
          VALUES ('payment_vouchers_rbac_seed_v1')
          ON CONFLICT (version) DO NOTHING;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'suppliers_doku_rbac_seed_v1') THEN
          INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
          SELECT r.id, p.id, TRUE, 'MIGRATION_SUPPLIERS_DOKU_V1'
          FROM roles r
          CROSS JOIN permissions p
          WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'owner', 'admin', 'accounting', 'finance', 'purchasing')
            AND p.key IN (
              'suppliers.view',
              'suppliers.detail',
              'suppliers.create',
              'suppliers.edit',
              'suppliers.delete',
              'suppliers.export',
              'suppliers.approve'
            )
          ON CONFLICT DO NOTHING;

          INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
          SELECT r.id, p.id, TRUE, 'MIGRATION_SUPPLIERS_DOKU_V1'
          FROM roles r
          CROSS JOIN permissions p
          WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'owner', 'admin', 'accounting', 'finance', 'front office', 'receptionist')
            AND p.key IN (
              'doku.view',
              'doku.detail',
              'doku.create',
              'doku.edit',
              'doku.export',
              'doku.approve'
            )
          ON CONFLICT DO NOTHING;

          INSERT INTO schema_migrations (version)
          VALUES ('suppliers_doku_rbac_seed_v1')
          ON CONFLICT (version) DO NOTHING;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = 'pos_discount_edit_grant_v1') THEN
          INSERT INTO permissions (resource, action, key, description, is_system)
          VALUES ('pos', 'discount.edit', 'pos.discount.edit', 'Hak memberikan diskon pada pesanan POS', TRUE)
          ON CONFLICT (key) DO NOTHING;

          -- Berikan pos.discount.edit ke role Front Office, General Manager, Super Admin, POS / Resto
          INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
          SELECT r.id, p.id, TRUE, 'MIGRATION_POS_DISCOUNT_EDIT_V1'
          FROM roles r
          CROSS JOIN permissions p
          WHERE LOWER(BTRIM(r.name)) IN ('super admin', 'general manager', 'front office', 'receptionist', 'pos / resto', 'resto')
            AND p.key = 'pos.discount.edit'
          ON CONFLICT (role_id, permission_id) DO UPDATE SET granted = TRUE;

          -- Sinkronkan juga semua role yang telah memiliki pos.edit atau pos.create
          INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
          SELECT DISTINCT rp.role_id, p_target.id, TRUE, 'MIGRATION_POS_DISCOUNT_EDIT_V1'
          FROM role_permissions rp
          JOIN permissions p_src ON p_src.id = rp.permission_id AND p_src.key IN ('pos.edit', 'pos.create')
          JOIN permissions p_target ON p_target.key = 'pos.discount.edit'
          WHERE rp.granted = TRUE
          ON CONFLICT (role_id, permission_id) DO UPDATE SET granted = TRUE;

          INSERT INTO schema_migrations (version)
          VALUES ('pos_discount_edit_grant_v1')
          ON CONFLICT (version) DO NOTHING;
        END IF;
      END $$;
    `);
    roomCheckPermissionsSeeded = true;
  } catch {
    // non-fatal
  }
}

/**
 * Property-scoped role list: the property's own roles plus platform system
 * roles, which are visible everywhere but protected from property edits.
 */
export async function getRoleAccessMatrix(
  client: Pool | PoolClient,
  propertyId: number
): Promise<{ property_id: number; resources: AccessResourceDefinition[]; roles: AccessRoleSummary[] }> {
  await ensureRoomCheckPermissions(client);
  const rolesRes = await client.query(
    `SELECT id, name, description, property_id, is_system_role, is_active
     FROM roles
     WHERE property_id = $1 OR property_id IS NULL
     ORDER BY (property_id IS NULL) DESC, name ASC`,
    [propertyId]
  );

  const roles: AccessRoleSummary[] = [];
  for (const row of rolesRes.rows) {
    const isPlatformRole = row.property_id === null && row.is_system_role === true;
    const isPlatformSuperAdminRole =
      isPlatformRole && String(row.name || '').trim().toLowerCase() === PLATFORM_SUPER_ADMIN_ROLE_NAME.toLowerCase();

    roles.push({
      id: Number(row.id),
      name: row.name,
      description: row.description ?? null,
      property_id: row.property_id === null ? null : Number(row.property_id),
      is_system_role: row.is_system_role === true,
      is_active: row.is_active === true,
      is_platform_super_admin: isPlatformSuperAdminRole,
      is_protected: isPlatformSuperAdminRole,
      // The canonical Platform Super Admin role always resolves to full access
      // and is never stored as an editable grid.
      access: isPlatformSuperAdminRole ? emptyGrid(true) : await getRoleAccessGrid(client, Number(row.id)),
    });
  }

  return { property_id: propertyId, resources: ACCESS_RESOURCES, roles };
}

async function writeAuditLog(
  client: Pool | PoolClient,
  propertyId: number,
  action: string,
  entity: string,
  recordId: string | number,
  payload: Record<string, unknown>
): Promise<void> {
  try {
    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ('ACCESS_CONTROL', $1, $2, $3, $4, $5, $6)`,
      [action, entity, String(recordId), JSON.stringify(payload), `ACL-${Date.now()}`, propertyId]
    );
  } catch (err: any) {
    console.warn('Access control audit log warning:', err.message);
  }
}

export interface AccessActor {
  id: number;
  name: string;
  property_id: number;
  is_platform_super_admin: boolean;
}

/**
 * Replaces a role's View/Edit/Delete grid by translating it back into the
 * canonical atomic permission keys. Property isolation and Platform Super
 * Admin protection are enforced here, not in the router.
 */
export async function setRoleAccess(
  client: PoolClient,
  propertyId: number,
  roleId: number,
  requestedAccess: AccessGrid,
  actor: AccessActor
): Promise<AccessRoleSummary> {
  const roleRes = await client.query(
    `SELECT id, name, description, property_id, is_system_role, is_active
     FROM roles WHERE id = $1 FOR UPDATE`,
    [roleId]
  );
  if (roleRes.rows.length === 0) {
    throw badRequest('Role tidak ditemukan.', 'ROLE_NOT_FOUND', 404);
  }
  const role = roleRes.rows[0];

  const isPlatformRole = role.property_id === null && role.is_system_role === true;
  const isPlatformSuperAdminRole =
    isPlatformRole && String(role.name || '').trim().toLowerCase() === PLATFORM_SUPER_ADMIN_ROLE_NAME.toLowerCase();

  if (isPlatformSuperAdminRole) {
    throw badRequest(
      'Hak akses Platform Super Admin tidak dapat diubah.',
      'CANNOT_ALTER_SUPER_ADMIN_PERMISSIONS',
      403
    );
  }

  if (role.property_id !== null && Number(role.property_id) !== propertyId) {
    throw badRequest(
      'Role milik properti lain tidak dapat diubah.',
      'CROSS_PROPERTY_ROLE_FORBIDDEN',
      403
    );
  }

  // Platform system roles are shared across properties, so only a canonical
  // Platform Super Admin may reshape them.
  if (isPlatformRole && !actor.is_platform_super_admin) {
    throw badRequest(
      'Hanya Platform Super Admin yang dapat mengubah role sistem platform.',
      'PLATFORM_ROLE_FORBIDDEN',
      403
    );
  }

  const permissionRows = await client.query('SELECT id, key FROM permissions');
  const permissionIdByKey = new Map<string, number>(
    permissionRows.rows.map((row: any) => [row.key, Number(row.id)])
  );

  const grantKeys = new Set<string>();
  const revokeKeys = new Set<string>();

  for (const resource of ACCESS_RESOURCES) {
    const requested = requestedAccess[resource.key];
    for (const action of ACCESS_ACTIONS) {
      const shouldGrant = requested ? requested[action] === true : false;
      for (const key of resource.permission_keys[action]) {
        if (shouldGrant) grantKeys.add(key);
        else revokeKeys.add(key);
      }
    }
  }

  // A key shared by two granted cells must never be revoked by the other cell.
  for (const key of grantKeys) revokeKeys.delete(key);

  for (const key of grantKeys) {
    const permissionId = permissionIdByKey.get(key);
    if (!permissionId) continue;
    await client.query(
      `INSERT INTO role_permissions (role_id, permission_id, granted, created_by)
       VALUES ($1, $2, TRUE, $3)
       ON CONFLICT (role_id, permission_id) DO UPDATE SET granted = TRUE`,
      [roleId, permissionId, actor.name]
    );
  }

  const revokeIds = [...revokeKeys]
    .map(key => permissionIdByKey.get(key))
    .filter((id): id is number => typeof id === 'number');
  if (revokeIds.length > 0) {
    await client.query(
      'DELETE FROM role_permissions WHERE role_id = $1 AND permission_id = ANY($2::int[])',
      [roleId, revokeIds]
    );
  }

  await writeAuditLog(client, propertyId, 'ROLE_ACCESS_UPDATED', 'role_permissions', roleId, {
    role_id: roleId,
    role_name: role.name,
    actor_user_id: actor.id,
    actor_name: actor.name,
    granted_keys: [...grantKeys].sort(),
  });

  const refreshed = await getRoleAccessMatrix(client, propertyId);
  const updated = refreshed.roles.find(item => item.id === roleId);
  if (!updated) {
    throw badRequest('Role tidak ditemukan setelah pembaruan.', 'ROLE_NOT_FOUND', 404);
  }
  return updated;
}

export interface UserOverrideRecord {
  resource: string;
  action: AccessAction;
  effect: AccessEffect;
  reason: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
}

export interface EffectiveAccessResult {
  user_id: number;
  property_id: number;
  full_name: string;
  username: string;
  role_id: number | null;
  role_name: string | null;
  is_platform_super_admin: boolean;
  resources: AccessResourceDefinition[];
  role_access: AccessGrid;
  overrides: UserOverrideRecord[];
  effective: EffectiveAccessGrid;
}

async function loadPropertyUser(
  client: Pool | PoolClient,
  propertyId: number,
  userId: number
): Promise<any> {
  const res = await client.query(
    `SELECT u.id, u.property_id, u.username, u.full_name, u.is_active,
            r.id AS role_id, r.name AS role_name, r.is_active AS role_is_active,
            r.is_system_role, r.property_id AS role_property_id
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1`,
    [userId]
  );
  if (res.rows.length === 0) {
    throw badRequest('Pengguna tidak ditemukan.', 'USER_NOT_FOUND', 404);
  }
  const user = res.rows[0];
  if (Number(user.property_id) !== propertyId) {
    throw badRequest(
      'Pengguna milik properti lain tidak dapat diakses.',
      'CROSS_PROPERTY_USER_FORBIDDEN',
      403
    );
  }
  return user;
}

/**
 * Canonical effective-permission resolver.
 *
 * Priority: Platform Super Admin > explicit user override > role default > deny.
 * Every consumer (API enforcement, dashboard nav, mobile nav) must resolve
 * through this function so there is exactly one permission truth.
 */
export async function resolveEffectiveAccess(
  client: Pool | PoolClient,
  propertyId: number,
  userId: number
): Promise<EffectiveAccessResult> {
  await ensureRoomCheckPermissions(client);
  const user = await loadPropertyUser(client, propertyId, userId);
  const isUserActive = user.is_active !== false;
  const platformSuperAdmin =
    isUserActive &&
    Boolean(user.role_id) &&
    user.role_is_active === true &&
    user.is_system_role === true &&
    user.role_property_id === null &&
    String(user.role_name || '').trim().toLowerCase() === 'super admin';

  const roleAccess =
    !platformSuperAdmin && isUserActive && user.role_id && user.role_is_active === true
      ? await getRoleAccessGrid(client, Number(user.role_id))
      : emptyGrid(platformSuperAdmin);

  const overrideRes =
    !platformSuperAdmin
      ? await client.query(
          `SELECT resource, action, effect, reason, updated_at, updated_by_name
           FROM user_permission_overrides
           WHERE property_id = $1 AND user_id = $2`,
          [propertyId, userId]
        )
      : { rows: [] as any[] };
  const overrides: UserOverrideRecord[] = overrideRes.rows
    .filter((row: any) => isKnownAccessResource(row.resource))
    .map((row: any) => ({
      resource: row.resource,
      action: row.action as AccessAction,
      effect: row.effect as AccessEffect,
      reason: row.reason ?? null,
      updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      updated_by_name: row.updated_by_name ?? null,
    }));

  const overrideByCell = new Map<string, AccessEffect>();
  for (const override of overrides) {
    overrideByCell.set(`${override.resource}::${override.action}`, override.effect);
  }

  const effective: EffectiveAccessGrid = {};
  for (const resource of ACCESS_RESOURCES) {
    effective[resource.key] = {} as EffectiveAccessGrid[string];
    for (const action of ACCESS_ACTIONS) {
      if (!isUserActive) {
        effective[resource.key][action] = { allowed: false, source: 'DEFAULT_DENY' };
        continue;
      }
      if (platformSuperAdmin) {
        effective[resource.key][action] = { allowed: true, source: 'PLATFORM_SUPER_ADMIN' };
        continue;
      }
      const override = overrideByCell.get(`${resource.key}::${action}`);
      if (override) {
        effective[resource.key][action] = { allowed: override === 'ALLOW', source: 'USER_OVERRIDE' };
        continue;
      }
      if (roleAccess[resource.key][action]) {
        effective[resource.key][action] = { allowed: true, source: 'ROLE_DEFAULT' };
        continue;
      }
      effective[resource.key][action] = { allowed: false, source: 'DEFAULT_DENY' };
    }
  }

  return {
    user_id: Number(user.id),
    property_id: propertyId,
    full_name: user.full_name || user.username,
    username: user.username,
    role_id: user.role_id === null || user.role_id === undefined ? null : Number(user.role_id),
    role_name: user.role_name ?? null,
    is_platform_super_admin: platformSuperAdmin,
    resources: ACCESS_RESOURCES,
    role_access: platformSuperAdmin ? emptyGrid(true) : roleAccess,
    overrides,
    effective,
  };
}

export async function hasEffectivePermission(
  client: Pool | PoolClient,
  propertyId: number,
  userId: number,
  resource: string,
  action: AccessAction
): Promise<boolean> {
  if (!isKnownAccessResource(resource)) {
    return await isPlatformSuperAdmin(client, userId);
  }
  const resolved = await resolveEffectiveAccess(client, propertyId, userId);
  if (resolved.is_platform_super_admin) return true;
  return resolved.effective[resource]?.[action]?.allowed === true;
}

export async function hasAnyEffectivePermission(
  client: Pool | PoolClient,
  propertyId: number,
  userId: number,
  resources: string[],
  action: AccessAction
): Promise<boolean> {
  const resolved = await resolveEffectiveAccess(client, propertyId, userId);
  if (resolved.is_platform_super_admin) return true;

  // If the first resource is 'Pemeriksaan Kamar Pre-Checkout', 'Supplier', or 'DOKU' and the user has an explicit DENY override on it,
  // respect the explicit user override even if fallback resources are allowed.
  if (
    resources[0] === 'Pemeriksaan Kamar Pre-Checkout' ||
    resources[0] === 'Supplier' ||
    resources[0] === 'DOKU'
  ) {
    const checkCell = resolved.effective[resources[0]]?.[action];
    if (checkCell && checkCell.source === 'USER_OVERRIDE' && checkCell.allowed === false) {
      return false;
    }
  }

  for (const resource of resources) {
    if (resolved.effective[resource]?.[action]?.allowed === true) {
      return true;
    }
  }
  return false;
}

export interface UserOverrideInput {
  resource: string;
  action: AccessAction;
  effect: AccessEffect | 'INHERIT';
  reason?: string | null;
}

export async function setUserOverrides(
  client: PoolClient,
  propertyId: number,
  userId: number,
  inputs: UserOverrideInput[],
  actor: AccessActor
): Promise<EffectiveAccessResult> {
  const user = await loadPropertyUser(client, propertyId, userId);

  // A canonical Platform Super Admin's authority is not expressible as a
  // property-scoped override, so storing one would be misleading.
  if (await isPlatformSuperAdmin(client, userId)) {
    throw badRequest(
      'Hak akses Platform Super Admin tidak dapat dibatasi melalui override pengguna.',
      'CANNOT_OVERRIDE_SUPER_ADMIN',
      403
    );
  }

  for (const input of inputs) {
    if (!isKnownAccessResource(input.resource)) {
      throw badRequest(`Resource '${input.resource}' tidak dikenal.`, 'UNKNOWN_ACCESS_RESOURCE', 422);
    }
    if (!ACCESS_ACTIONS.includes(input.action)) {
      throw badRequest(`Aksi '${input.action}' tidak valid.`, 'UNKNOWN_ACCESS_ACTION', 422);
    }
    if (input.effect !== 'ALLOW' && input.effect !== 'DENY' && input.effect !== 'INHERIT') {
      throw badRequest(`Nilai override '${input.effect}' tidak valid.`, 'UNKNOWN_ACCESS_EFFECT', 422);
    }

    if (input.effect === 'INHERIT') {
      await client.query(
        `DELETE FROM user_permission_overrides
         WHERE property_id = $1 AND user_id = $2 AND resource = $3 AND action = $4`,
        [propertyId, userId, input.resource, input.action]
      );
      continue;
    }

    await client.query(
      `INSERT INTO user_permission_overrides
         (property_id, user_id, resource, action, effect, reason,
          created_by_user_id, created_by_name, updated_by_user_id, updated_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7, $8)
       ON CONFLICT (property_id, user_id, resource, action)
       DO UPDATE SET effect = $5, reason = $6, updated_at = NOW(),
                     updated_by_user_id = $7, updated_by_name = $8`,
      [propertyId, userId, input.resource, input.action, input.effect, input.reason ?? null, actor.id, actor.name]
    );
  }

  await writeAuditLog(client, propertyId, 'USER_OVERRIDE_CHANGED', 'user_permission_overrides', userId, {
    target_user_id: userId,
    target_username: user.username,
    actor_user_id: actor.id,
    actor_name: actor.name,
    changes: inputs,
  });

  return resolveEffectiveAccess(client, propertyId, userId);
}

export async function resetUserOverrides(
  client: PoolClient,
  propertyId: number,
  userId: number,
  actor: AccessActor
): Promise<EffectiveAccessResult> {
  const user = await loadPropertyUser(client, propertyId, userId);

  const removed = await client.query(
    'DELETE FROM user_permission_overrides WHERE property_id = $1 AND user_id = $2',
    [propertyId, userId]
  );

  await writeAuditLog(client, propertyId, 'USER_OVERRIDE_RESET', 'user_permission_overrides', userId, {
    target_user_id: userId,
    target_username: user.username,
    actor_user_id: actor.id,
    actor_name: actor.name,
    removed_count: removed.rowCount ?? 0,
  });

  return resolveEffectiveAccess(client, propertyId, userId);
}

export interface AccessUserSummary {
  user_id: number;
  username: string;
  full_name: string;
  employee_id: number | null;
  employee_name: string | null;
  role_id: number | null;
  role_name: string | null;
  is_active: boolean;
  is_platform_super_admin: boolean;
  override_count: number;
}

export async function listAccessUsers(
  client: Pool | PoolClient,
  propertyId: number
): Promise<AccessUserSummary[]> {
  const res = await client.query(
    `SELECT u.id, u.username, u.full_name, u.is_active, u.employee_id,
            e.full_name AS employee_name,
            r.id AS role_id, r.name AS role_name,
            r.is_system_role, r.property_id AS role_property_id,
            (SELECT COUNT(*) FROM user_permission_overrides o
              WHERE o.property_id = u.property_id AND o.user_id = u.id) AS override_count
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     LEFT JOIN hr_employees e ON e.id = u.employee_id
     WHERE u.property_id = $1
     ORDER BY u.full_name ASC, u.username ASC`,
    [propertyId]
  );

  return res.rows.map((row: any) => ({
    user_id: Number(row.id),
    username: row.username,
    full_name: row.full_name || row.username,
    employee_id: row.employee_id === null || row.employee_id === undefined ? null : Number(row.employee_id),
    employee_name: row.employee_name ?? null,
    role_id: row.role_id === null || row.role_id === undefined ? null : Number(row.role_id),
    role_name: row.role_name ?? null,
    is_active: row.is_active === true,
    is_platform_super_admin:
      row.role_property_id === null &&
      row.is_system_role === true &&
      String(row.role_name || '').trim().toLowerCase() === PLATFORM_SUPER_ADMIN_ROLE_NAME.toLowerCase(),
    override_count: Number(row.override_count || 0),
  }));
}
