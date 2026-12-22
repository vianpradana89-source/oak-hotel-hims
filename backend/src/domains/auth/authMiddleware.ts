import type { Request, Response, NextFunction } from 'express';
import { verifyToken, isPlatformSuperAdmin, type AuthUserPayload } from './authService';
import { getUserOverridePermissionSets } from '../settings/accessControlService';

export interface AuthenticatedRequest extends Request {
  user?: AuthUserPayload;
}

const ALLOWED_ONBOARDING_PATHS = [
  '/api/auth/onboarding-status',
  '/api/auth/complete-initial-password',
  '/api/auth/me',
  '/api/auth/logout',
  '/api/auth/face-enrollment',
  '/api/employee-mobile/me/face-enrollment'
];

// Paths that must be matched exactly (no subpath expansion via startsWith).
// Face-enrollment endpoints must not leak into unrelated subpaths.
const EXACT_MATCH_ONBOARDING_PATHS = new Set([
  '/api/auth/face-enrollment',
  '/api/employee-mobile/me/face-enrollment'
]);

export function isOnboardingAllowedPath(url: string): boolean {
  const cleanPath = (url || '').split('?')[0];
  return ALLOWED_ONBOARDING_PATHS.some(p => {
    if (EXACT_MATCH_ONBOARDING_PATHS.has(p)) {
      return cleanPath === p;
    }
    return cleanPath === p || cleanPath.startsWith(p + '/');
  });
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      status: 'ERROR',
      code: 'UNAUTHORIZED',
      message: 'Akses ditolak. Silakan login terlebih dahulu untuk mengakses sistem HIMS.'
    });
    return;
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = verifyToken(token);
    req.user = decoded;

    // Strict ONBOARDING scope gate: onboarding tokens cannot access operational routes
    if (decoded.scope === 'ONBOARDING') {
      const url = req.originalUrl || req.url || '';
      if (!isOnboardingAllowedPath(url)) {
        res.status(403).json({
          status: 'ERROR',
          code: 'ACCOUNT_ONBOARDING_INCOMPLETE',
          message: 'Akses ditolak: Anda harus menyelesaikan proses onboarding akun terlebih dahulu.'
        });
        return;
      }
    }

    next();
  } catch (err: any) {
    res.status(401).json({
      status: 'ERROR',
      code: 'INVALID_TOKEN',
      message: 'Sesi login telah kedaluwarsa atau token tidak valid. Silakan login kembali.'
    });
  }
}

export function onboardingSecurityGuard(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const decoded = verifyToken(token);
      (req as any).user = decoded;
      if (decoded && decoded.scope === 'ONBOARDING') {
        const url = req.originalUrl || req.url || '';
        if (!isOnboardingAllowedPath(url)) {
          res.status(403).json({
            status: 'ERROR',
            code: 'ACCOUNT_ONBOARDING_INCOMPLETE',
            message: 'Akses ditolak: Anda harus menyelesaikan proses onboarding akun terlebih dahulu.'
          });
          return;
        }
      }
    } catch {
      // Let downstream route handlers/middlewares handle invalid tokens
    }
  }
  next();
}

/**
 * Display/compatibility normalization for legacy role spellings.
 *
 * OWNER and ADMIN deliberately normalize to 'General Manager', never to
 * 'Super Admin': they are property-level executive roles and must not inherit
 * Platform Super Admin authority. Platform Super Admin is decided exclusively
 * by the canonical database rule in assertPlatformSuperAdmin.
 */
export function normalizeRoleName(roleName?: string | null): string {
  if (!roleName) return 'Crew';
  const r = roleName.trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (r === 'SUPERADMIN') return 'Super Admin';
  if (r === 'OWNER' || r === 'ADMIN') return 'General Manager';
  if (r === 'GM' || r === 'GENERALMANAGER' || r === 'MANAGER') return 'General Manager';
  if (r === 'FRONTOFFICE' || r === 'FO' || r === 'RECEPTIONIST') return 'Front Office';
  if (r === 'HOUSEKEEPING' || r === 'HK') return 'Housekeeping';
  if (r === 'ACCOUNTING' || r === 'FINANCE' || r === 'ACCOUNTANT') return 'Accounting';
  if (r === 'POSRESTO' || r === 'POS' || r === 'POSCREW' || r === 'FB' || r === 'FOODANDBEVERAGE') return 'POS / Resto';
  if (r === 'HRDADMIN' || r === 'HRD') return 'HRD Admin';
  return roleName;
}

function resolvePool(): any {
  try {
    return require('../../index').pool;
  } catch {
    return null;
  }
}

/**
 * Verifies a Super Admin claim against the canonical database rule.
 *
 * The DB round-trip only happens for tokens actually claiming Super Admin, so
 * ordinary roles keep their previous zero-query cost while a forged or
 * property-scoped "Super Admin" role cannot buy a bypass.
 */
async function claimsVerifiedPlatformSuperAdmin(user: AuthUserPayload | undefined): Promise<boolean> {
  if (!user) return false;
  if (normalizeRoleName(user.role) !== 'Super Admin') return false;
  const db = resolvePool();
  if (!db) return false;
  return isPlatformSuperAdmin(db, user.id);
}

export function requireRole(allowedRoles: string[]) {
  const normalizedAllowed = allowedRoles.map(normalizeRoleName);
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({
        status: 'ERROR',
        code: 'UNAUTHORIZED',
        message: 'Akses ditolak. Silakan login terlebih dahulu.'
      });
      return;
    }

    const userRole = normalizeRoleName(req.user.role);

    // Canonical Platform Super Admin always has full bypass
    if (await claimsVerifiedPlatformSuperAdmin(req.user)) {
      next();
      return;
    }

    // Strict MOBILE_ONLY boundary: MOBILE_ONLY users cannot access desktop PMS role-protected operational endpoints
    if (req.user.access_type === 'MOBILE_ONLY') {
      res.status(403).json({
        status: 'ERROR',
        code: 'MOBILE_ONLY_RESTRICTED',
        message: 'Akses ditolak: Akun dengan tipe akses MOBILE_ONLY tidak diizinkan mengakses fitur desktop PMS ini.'
      });
      return;
    }

    if (userRole === 'General Manager' || normalizedAllowed.includes(userRole)) {
      next();
      return;
    }

    res.status(403).json({
      status: 'ERROR',
      code: 'FORBIDDEN',
      message: `Akses ditolak. Fitur ini memerlukan salah satu hak akses: ${allowedRoles.join(', ')}.`
    });
  };
}

export async function requirePmsAccess(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) {
    res.status(401).json({
      status: 'ERROR',
      code: 'UNAUTHORIZED',
      message: 'Akses ditolak. Silakan login terlebih dahulu.'
    });
    return;
  }

  if (await claimsVerifiedPlatformSuperAdmin(req.user)) {
    next();
    return;
  }

  if (req.user.access_type === 'MOBILE_ONLY') {
    res.status(403).json({
      status: 'ERROR',
      code: 'MOBILE_ONLY_RESTRICTED',
      message: 'Akses ditolak: Akun dengan tipe akses MOBILE_ONLY tidak diizinkan mengakses workspace operasional desktop PMS.'
    });
    return;
  }

  next();
}

export function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      req.user = verifyToken(token);
    } catch {
      // Ignore token error for optional auth
    }
  }
  next();
}

export async function hasPermission(
  user: AuthUserPayload | undefined,
  permissionKey: string,
  clientOrPool?: any
): Promise<boolean> {
  if (!user) return false;

  // Dynamically resolve pool to avoid circular dependencies
  const db = clientOrPool || resolvePool();
  if (!db) return false;

  if (user.id) {
    const activeCheck = await db.query(
      `SELECT is_active, account_status FROM users WHERE id = $1 LIMIT 1`,
      [user.id]
    );
    if (
      activeCheck.rows.length === 0 ||
      activeCheck.rows[0].is_active === false ||
      activeCheck.rows[0].account_status === 'DISABLED'
    ) {
      return false;
    }
  }

  if (normalizeRoleName(user.role) === 'Super Admin' && await isPlatformSuperAdmin(db, user.id)) {
    return true;
  }

  // 1. Check per-user permission overrides (Hak Akses Pengguna) first
  if (user.id) {
    const overrides = await getUserOverridePermissionSets(db, Number(user.id), user.property_id ? Number(user.property_id) : null);
    if (overrides.allowed.has(permissionKey)) {
      return true;
    }
    if (overrides.denied.has(permissionKey)) {
      return false;
    }
  }

  // 2. Fall back to role-level permissions (Hak Akses Role)
  if (user.role_id) {
    const res = await db.query(
      `SELECT rp.granted
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = $1 AND p.key = $2 AND rp.granted = TRUE`,
      [user.role_id, permissionKey]
    );
    if ((res.rowCount ?? 0) > 0) return true;
  }

  if (user.role) {
    const res = await db.query(
      `SELECT rp.granted
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       JOIN roles r ON r.id = rp.role_id
       WHERE r.name = $1 AND p.key = $2 AND rp.granted = TRUE`,
      [user.role, permissionKey]
    );
    if ((res.rowCount ?? 0) > 0) return true;
  }

  return false;
}

export function requirePermission(permissionKey: string) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({
        status: 'ERROR',
        code: 'UNAUTHORIZED',
        message: 'Akses ditolak. Silakan login terlebih dahulu.'
      });
      return;
    }

    if (await claimsVerifiedPlatformSuperAdmin(req.user)) {
      next();
      return;
    }

    // Strict MOBILE_ONLY boundary: MOBILE_ONLY users cannot access desktop PMS permissions
    if (req.user.access_type === 'MOBILE_ONLY') {
      res.status(403).json({
        status: 'ERROR',
        code: 'MOBILE_ONLY_RESTRICTED',
        message: 'Akses ditolak: Akun dengan tipe akses MOBILE_ONLY tidak diizinkan mengakses fitur operasional desktop PMS.'
      });
      return;
    }

    try {
      const allowed = await hasPermission(req.user, permissionKey);
      if (allowed) {
        next();
        return;
      }

      res.status(403).json({
        status: 'ERROR',
        code: 'FORBIDDEN',
        message: `Akses ditolak. Akun Anda tidak memiliki izin '${permissionKey}'.`
      });
    } catch (err: any) {
      console.error('Permission check failure:', err);
      res.status(500).json({
        status: 'ERROR',
        code: 'AUTH_ERROR',
        message: 'Gagal memverifikasi izin hak akses.'
      });
    }
  };
}
