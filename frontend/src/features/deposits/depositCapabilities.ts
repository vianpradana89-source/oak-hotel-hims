/**
 * UI advisory capability mapping for Deposit & Guarantee actions.
 *
 * Backend authorization remains authoritative via requireRole(['Front Office'])
 * in depositRouter.ts and identityCustodyRouter.ts.
 *
 * requireRole behavior (source: authMiddleware.ts:59):
 *   Super Admin  → always bypasses (line 59)
 *   General Manager → always bypasses (line 59)
 *   Front Office → in allowedRoles
 *   All other roles → HTTP 403
 *
 * This helper mirrors that exact behavior for UI gating.
 * It does NOT introduce a false granular RBAC system.
 */

import { normalizeRole } from '../auth/permissions';
import type { EffectiveAccessResponse } from '../auth/accessControl';

export interface DepositGuaranteeCapabilities {
  canViewSummary: boolean;
  canReceiveDeposit: boolean;
  canApplyDeposit: boolean;
  canUnapplyDeposit: boolean;
  canRefundDeposit: boolean;
  canReverseDeposit: boolean;
  canHoldIdentity: boolean;
  canReturnIdentity: boolean;
}

export function getDepositGuaranteeCapabilities(
  roleName?: string | null,
  effectiveAccess?: EffectiveAccessResponse | null
): DepositGuaranteeCapabilities {
  if (effectiveAccess?.is_platform_super_admin) {
    return {
      canViewSummary: true,
      canReceiveDeposit: true,
      canApplyDeposit: true,
      canUnapplyDeposit: true,
      canRefundDeposit: true,
      canReverseDeposit: true,
      canHoldIdentity: true,
      canReturnIdentity: true,
    };
  }

  const transaksiAccess = effectiveAccess?.effective?.['Transaksi'];
  const kalenderAccess = effectiveAccess?.effective?.['Kalender'];

  if (transaksiAccess || kalenderAccess) {
    const canView = transaksiAccess?.view?.allowed === true || kalenderAccess?.view?.allowed === true;
    const canTransact =
      transaksiAccess?.create?.allowed === true ||
      transaksiAccess?.edit?.allowed === true ||
      kalenderAccess?.create?.allowed === true ||
      kalenderAccess?.edit?.allowed === true;
    const canDelete = transaksiAccess?.delete?.allowed === true || kalenderAccess?.delete?.allowed === true;

    return {
      canViewSummary: canView,
      canReceiveDeposit: canTransact,
      canApplyDeposit: canTransact,
      canUnapplyDeposit: canTransact,
      canRefundDeposit: canTransact,
      canReverseDeposit: canDelete || canTransact,
      canHoldIdentity: canTransact,
      canReturnIdentity: canTransact,
    };
  }

  const norm = normalizeRole(roleName);
  switch (norm) {
    case 'Super Admin':
    case 'General Manager':
    case 'Front Office':
      return {
        canViewSummary: true,
        canReceiveDeposit: true,
        canApplyDeposit: true,
        canUnapplyDeposit: true,
        canRefundDeposit: true,
        canReverseDeposit: true,
        canHoldIdentity: true,
        canReturnIdentity: true,
      };
    default:
      return {
        canViewSummary: false,
        canReceiveDeposit: false,
        canApplyDeposit: false,
        canUnapplyDeposit: false,
        canRefundDeposit: false,
        canReverseDeposit: false,
        canHoldIdentity: false,
        canReturnIdentity: false,
      };
  }
}
